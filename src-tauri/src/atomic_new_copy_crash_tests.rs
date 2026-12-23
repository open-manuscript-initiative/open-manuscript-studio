//! Process-boundary regression for the real platform PreparedCopy backend.
//! Only the owned child test executable is terminated. No production IPC,
//! existing application process or user profile is involved.
use super::{verify_rescue_transport, CopyKind, PreparedCopy};
use std::{
    fs,
    io,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::{Duration, Instant},
};

const CANDIDATE: &[u8] = b"synthetic complete manuscript bytes";
static SEQ: AtomicU64 = AtomicU64::new(0);

struct TestDir(PathBuf);
impl TestDir {
    fn new() -> Self {
        loop {
            let path = std::env::temp_dir().join(format!(
                "omi-atomic-crash-{}-{}", std::process::id(), SEQ.fetch_add(1, Ordering::Relaxed)));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(e) => panic!("test directory: {e}"),
            }
        }
    }
}
impl Drop for TestDir {
    fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
}

struct OwnedChild(Child);
impl Drop for OwnedChild {
    fn drop(&mut self) {
        if matches!(self.0.try_wait(), Ok(None)) {
            let _ = self.0.kill();
        }
        let _ = self.0.wait();
    }
}

#[test]
fn crash_fixture_child() {
    // The test runner calls this normally too; only the explicitly spawned
    // child receives these environment variables.
    let Some(directory) = std::env::var_os("OMI_NEW_COPY_CRASH_DIRECTORY") else { return; };
    let directory = PathBuf::from(directory);
    let phase = std::env::var("OMI_NEW_COPY_CRASH_PHASE").unwrap();
    let target = directory.join("candidate.omi.json");
    let prepared = PreparedCopy::prepare(&target, CANDIDATE).unwrap();
    let _hold = match phase.as_str() {
        "prepared" => Some(prepared),
        "published" => {
            prepared.publish().unwrap();
            None
        }
        "collision" => {
            // Introduce another writer's destination after preparation.
            fs::write(&target, b"prior destination").unwrap();
            assert!(prepared.publish().is_err());
            None
        }
        _ => panic!("unknown boundary"),
    };
    fs::write(directory.join("boundary-ready"), b"ready").unwrap();
    loop { thread::park(); }
}

#[test]
fn forced_process_termination_preserves_publication_boundaries() {
    // Validate the actual native backend used by the dialog command, not
    // the separate experimental existing-file staging implementation.
    for phase in ["prepared", "published", "collision"] {
        let directory = TestDir::new();
        let marker = directory.0.join("boundary-ready");
        let target = directory.0.join("candidate.omi.json");
        let mut child = OwnedChild(Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "atomic_new_copy::crash_tests::crash_fixture_child", "--nocapture"])
            .env("OMI_NEW_COPY_CRASH_DIRECTORY", &directory.0)
            .env("OMI_NEW_COPY_CRASH_PHASE", phase)
            .stdin(Stdio::null())
            .spawn().unwrap());
        let deadline = Instant::now() + Duration::from_secs(30);
        while !marker.exists() {
            assert!(child.0.try_wait().unwrap().is_none(), "{phase}: child exited before acknowledgement");
            assert!(Instant::now() < deadline, "{phase}: boundary timed out");
            thread::sleep(Duration::from_millis(20));
        }
        child.0.kill().unwrap();
        assert!(!child.0.wait().unwrap().success());
        match phase {
            "prepared" => assert!(!target.exists(), "unpublished target must not exist"),
            "published" => assert_eq!(fs::read(&target).unwrap(), CANDIDATE),
            "collision" => assert_eq!(fs::read(&target).unwrap(), b"prior destination"),
            _ => unreachable!(),
        }

        let entries: Vec<_> = fs::read_dir(&directory.0).unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|p| p != &marker && p != &target)
            .collect();
        if phase != "prepared" || cfg!(target_os = "linux") {
            assert!(entries.is_empty(), "{phase}: unexpected named stages: {entries:?}");
        } else {
            // Windows retains its named stage; macOS retains the private
            // stage directory. Both were fully written at this boundary.
            assert_eq!(entries.len(), 1);
            let path = &entries[0];
            let stage = if path.is_dir() {
                let children: Vec<_> = fs::read_dir(path).unwrap()
                    .map(|entry| entry.unwrap().path()).collect();
                assert_eq!(children.len(), 1);
                children[0].clone()
            } else {
                path.clone()
            };
            assert!(stage.file_name().unwrap().to_string_lossy().starts_with(".omi-stage-"));
            assert_eq!(fs::read(stage).unwrap(), CANDIDATE);
        }
    }
}

#[test]
fn research_rescue_preserves_transport_bytes_and_refuses_existing_names() {
    // Includes BOM, Unicode and CRLF to detect a lossy frontend/native handoff.
    let serialized = "\u{feff}{\"title\":\"Árvíz\"}\r\n";
    let bytes = serialized.as_bytes();
    let digest = "f1d77c64a86625eb2b05b296bc3ad935ece3132f32f1d98046455743389c7382";
    assert!(verify_rescue_transport(serialized, bytes.len(), digest).is_ok());
    assert!(verify_rescue_transport(serialized, bytes.len() - 1, digest).is_err());
    assert!(verify_rescue_transport(serialized.trim_start_matches('\u{feff}'), bytes.len(), digest).is_err());
    assert!(verify_rescue_transport(serialized, bytes.len(), &"0".repeat(64)).is_err());

    let directory = TestDir::new();
    let target = directory.0.join("rescue.omi-project.json");
    // A project must not be assigned the manuscript extension, nor vice versa.
    assert!(PreparedCopy::prepare(&target, bytes).is_err());
    assert!(PreparedCopy::prepare_with_kind(&directory.0.join("rescue.omi.json"), bytes, CopyKind::ResearchProject).is_err());
    let prepared = PreparedCopy::prepare_with_kind(&target, bytes, CopyKind::ResearchProject).unwrap();
    prepared.publish().unwrap();
    assert_eq!(fs::read(&target).unwrap(), bytes);
    match PreparedCopy::prepare_with_kind(&target, b"different candidate", CopyKind::ResearchProject) {
        Ok(candidate) => assert!(candidate.publish().is_err()),
        Err(_) => {} // rejecting an already-existing name during preparation is also safe
    }
    assert_eq!(fs::read(&target).unwrap(), bytes);
}
