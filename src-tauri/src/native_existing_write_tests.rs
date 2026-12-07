use super::*;
use std::fs;
use std::{
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};
struct TestDir(PathBuf);
impl TestDir {
    fn new() -> Self {
        loop {
            let path = std::env::temp_dir().join(format!(
                "omi-existing-save-{}-{}",
                std::process::id(),
                SEQUENCE.fetch_add(1, Ordering::Relaxed)
            ));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
                Err(e) => panic!("{e}"),
            }
        }
    }
    fn target(&self) -> PathBuf {
        self.0.join("working.omi.json")
    }
}
impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn document(title: &str) -> Vec<u8> {
    match title {
        "old" => include_bytes!("../../tests/native-safe-save/old.omi.json").to_vec(),
        "next" => include_bytes!("../../tests/native-safe-save/next.omi.json").to_vec(),
        "external" => include_bytes!("../../tests/native-safe-save/external.omi.json").to_vec(),
        _ => panic!("Unknown synthetic OMI fixture"),
    }
}
fn hex(bytes: &[u8]) -> String {
    hex_digest(&Sha256::digest(bytes))
}
#[test]
fn verified_replacement_and_new_destination() {
    let dir = TestDir::new();
    let path = dir.target();
    let old = document("old");
    let next = document("next");
    fs::write(&path, &old).unwrap();
    let receipt = save(&path, &next, Some(&hex(&old))).unwrap();
    assert!(receipt.location_current);
    assert_eq!(fs::read(&path).unwrap(), next);
    #[cfg(unix)]
    assert!(receipt.directory_synced);
    let another = dir.0.join("new.omi.json");
    save(&another, &old, None).unwrap();
    assert_eq!(fs::read(another).unwrap(), old);
    assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 2);
}
#[test]
fn conflict_and_unexpected_existing_destination_are_untouched() {
    let dir = TestDir::new();
    let path = dir.target();
    fs::write(&path, b"external").unwrap();
    assert!(save(&path, b"next", Some(&hex(b"prior"))).is_err());
    assert!(save(&path, b"next", None).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"external");
    assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
}
#[cfg(unix)]
#[test]
fn permissions_attributes_and_nonregular_target_guards() {
    use std::os::unix::fs::{symlink, PermissionsExt};
    let dir = TestDir::new();
    let path = dir.target();
    fs::write(&path, b"prior").unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
    let file = File::open(&path).unwrap();
    let name = std::ffi::CString::new("user.omi-save-test").unwrap();
    #[cfg(target_os = "linux")]
    let set = unsafe {
        libc::fsetxattr(
            std::os::fd::AsRawFd::as_raw_fd(&file),
            name.as_ptr(),
            b"metadata".as_ptr().cast(),
            8,
            0,
        )
    };
    #[cfg(target_os = "macos")]
    let set = unsafe {
        libc::fsetxattr(
            std::os::fd::AsRawFd::as_raw_fd(&file),
            name.as_ptr(),
            b"metadata".as_ptr().cast(),
            8,
            0,
            0,
        )
    };
    assert_eq!(set, 0);
    #[cfg(target_os = "linux")]
    {
        let mut acl = 2u32.to_le_bytes().to_vec();
        for (tag, permissions, id) in [
            (1u16, 6u16, u32::MAX),
            (2, 4, unsafe { libc::geteuid() }),
            (4, 4, u32::MAX),
            (16, 4, u32::MAX),
            (32, 0, u32::MAX),
        ] {
            acl.extend(tag.to_le_bytes());
            acl.extend(permissions.to_le_bytes());
            acl.extend(id.to_le_bytes());
        }
        let acl_name = std::ffi::CString::new("system.posix_acl_access").unwrap();
        let result = unsafe {
            libc::fsetxattr(
                std::os::fd::AsRawFd::as_raw_fd(&file),
                acl_name.as_ptr(),
                acl.as_ptr().cast(),
                acl.len(),
                0,
            )
        };
        if result != 0 {
            let error = io::Error::last_os_error();
            assert!(
                error.raw_os_error() == Some(libc::ENOTSUP)
                    && std::env::var("OMI_SAVE_TEST_REQUIRE_ACL").as_deref() != Ok("1"),
                "POSIX ACL fixture failed: {error}"
            );
            eprintln!("POSIX ACL fixture unavailable on this filesystem; owner/mode and user xattrs are assessed. Linux CI requires the ACL fixture.");
        }
    }
    #[cfg(target_os = "macos")]
    assert!(Command::new("chmod")
        .args(["+a", "everyone allow read"])
        .arg(&path)
        .status()
        .unwrap()
        .success());
    #[cfg(target_os = "macos")]
    let acl_before = platform::acl_text(&file).unwrap();
    let before = platform::attributes(&file).unwrap();
    drop(file);
    save(&path, b"next", Some(&hex(b"prior"))).unwrap();
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o640
    );
    assert_eq!(
        platform::attributes(&File::open(&path).unwrap()).unwrap(),
        before
    );
    #[cfg(target_os = "macos")]
    assert_eq!(
        platform::acl_text(&File::open(&path).unwrap()).unwrap(),
        acl_before
    );
    let alias = dir.0.join("alias");
    fs::hard_link(&path, &alias).unwrap();
    assert!(save(&path, b"bad", Some(&hex(b"next"))).is_err());
    fs::remove_file(alias).unwrap();
    let link = dir.0.join("link");
    symlink(&path, &link).unwrap();
    assert!(save(&link, b"bad", Some(&hex(b"next"))).is_err());
    assert_eq!(fs::read(&path).unwrap(), b"next");
}

#[cfg(unix)]
#[test]
fn readonly_manuscript_keeps_last_acknowledged_version() {
    use std::os::unix::fs::PermissionsExt;
    let dir = TestDir::new();
    let path = dir.target();
    let old = document("old");
    fs::write(&path, &old).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
    assert!(save(&path, &document("next"), Some(&hex(&old))).is_err());
    assert_eq!(fs::read(path).unwrap(), old);
    assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
}

#[test]
fn failed_write_timestamp_changes_only_allow_cleanup_of_our_exact_prefix() {
    for external in [false, true] {
        let dir = TestDir::new();
        let name = PathBuf::from("partial.tmp");
        let path = dir.0.join(&name);
        let directory = platform::Directory::open(&dir.0, false).unwrap();
        let file = directory.create_stage(&name).unwrap();
        let mut stage = Stage {
            directory,
            name,
            file: Some(file),
            observation: None,
            published: false,
        };
        stage.write_part(b"prefix", 0, 6).unwrap();
        if external {
            stage.file_mut().seek(SeekFrom::Start(0)).unwrap();
            stage.file_mut().write_all(b"change").unwrap();
        }
        stage
            .file()
            .set_modified(std::time::SystemTime::UNIX_EPOCH)
            .unwrap();
        stage.observe_failed_prefix(b"prefix");
        drop(stage);
        if external {
            assert_eq!(fs::read(path).unwrap(), b"change");
        } else {
            assert!(!path.exists());
        }
    }
}

#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires a dedicated 2 MiB filesystem"]
fn full_filesystem_keeps_last_acknowledged_version() {
    let dir = PathBuf::from(std::env::var_os("OMI_SAVE_SMALL_FILESYSTEM").unwrap());
    let path = dir.join("working.omi.json");
    let old = document("old");
    fs::write(&path, &old).unwrap();
    let mut next = document("next");
    // Trailing whitespace keeps this a valid OMI JSON document.
    next.resize(3 * 1024 * 1024, b' ');
    let err = save(&path, &next, Some(&hex(&old)))
        .err()
        .expect("expected ENOSPC");
    assert_eq!(err.raw_os_error(), Some(libc::ENOSPC));
    assert_eq!(fs::read(&path).unwrap(), old);
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    let retry = document("next");
    save(&path, &retry, Some(&hex(&old))).unwrap();
    assert_eq!(fs::read(path).unwrap(), retry);
}

// Only the spawned test child observes these environment variables. Production
// builds compile out every boundary hook.
#[test]
fn crash_child() {
    let Some(path) = std::env::var_os("OMI_SAVE_TEST_TARGET") else {
        return;
    };
    let path = PathBuf::from(path);
    if std::env::var("OMI_SAVE_TEST_REOPEN").as_deref() == Ok("1") {
        let bytes = fs::read(&path).unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(
            parsed["title"],
            std::env::var("OMI_SAVE_TEST_EXPECTED").unwrap()
        );
        assert_eq!(parsed["annotations"][0]["body"], "Footnote sentinel");
        assert_eq!(
            parsed["sections"][0]["blocks"][1]["visual"]["alt"],
            "Image sentinel"
        );
        return;
    }
    save(&path, &document("next"), Some(&hex(&document("old")))).unwrap();
}
struct OwnedChild(Child);
impl Drop for OwnedChild {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
#[test]
fn abrupt_writer_death_and_fresh_process_reopen_preserve_complete_document() {
    let child_test = format!(
        "{}::crash_child",
        module_path!().split_once("::").unwrap().1
    );
    for phase in ["writing", "verified", "published", "complete"] {
        let dir = TestDir::new();
        let path = dir.target();
        fs::write(&path, document("old")).unwrap();
        let marker = dir.0.join("boundary");
        let mut child = OwnedChild(
            Command::new(std::env::current_exe().unwrap())
                .args(["--exact", &child_test, "--nocapture"])
                .env("OMI_SAVE_TEST_TARGET", &path)
                .env("OMI_SAVE_TEST_BOUNDARY", phase)
                .env("OMI_SAVE_TEST_MARKER", &marker)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .spawn()
                .unwrap(),
        );
        let deadline = Instant::now() + Duration::from_secs(30);
        while !marker.exists() {
            assert!(
                child.0.try_wait().unwrap().is_none(),
                "writer exited at {phase}"
            );
            assert!(Instant::now() < deadline, "boundary timeout at {phase}");
            std::thread::sleep(Duration::from_millis(10));
        }
        child.0.kill().unwrap();
        assert!(!child.0.wait().unwrap().success());
        let expected = if ["writing", "verified"].contains(&phase) {
            "old"
        } else {
            "next"
        };
        assert_eq!(
            fs::read(&path).unwrap(),
            document(expected),
            "byte-exact after forced exit at {phase}"
        );
        let reopened = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &child_test])
            .env("OMI_SAVE_TEST_TARGET", &path)
            .env("OMI_SAVE_TEST_REOPEN", "1")
            .env("OMI_SAVE_TEST_EXPECTED", expected)
            .stdout(Stdio::null())
            .status()
            .unwrap();
        assert!(reopened.success(), "fresh process reopen at {phase}");
        let stages: Vec<_> = fs::read_dir(&dir.0)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().starts_with(".omi-stage-"))
            .collect();
        if phase == "writing" {
            assert_eq!(stages.len(), 1);
            assert!(fs::metadata(stages[0].path()).unwrap().len() < document("next").len() as u64);
        }
        if ["published", "complete"].contains(&phase) {
            assert!(stages.is_empty());
        }
    }
}

#[test]
fn external_changes_during_staging_are_rejected_without_overwriting_target() {
    let child_test = format!(
        "{}::crash_child",
        module_path!().split_once("::").unwrap().1
    );
    for change in ["target", "stage"] {
        let dir = TestDir::new();
        let path = dir.target();
        fs::write(&path, document("old")).unwrap();
        let marker = dir.0.join("boundary");
        let release = dir.0.join("release");
        let mut child = OwnedChild(
            Command::new(std::env::current_exe().unwrap())
                .args(["--exact", &child_test])
                .env("OMI_SAVE_TEST_TARGET", &path)
                .env("OMI_SAVE_TEST_BOUNDARY", "verified")
                .env("OMI_SAVE_TEST_MARKER", &marker)
                .env("OMI_SAVE_TEST_RELEASE", &release)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap(),
        );
        let deadline = Instant::now() + Duration::from_secs(30);
        while !marker.exists() {
            assert!(child.0.try_wait().unwrap().is_none());
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(10));
        }
        let stage = fs::read_dir(&dir.0)
            .unwrap()
            .filter_map(Result::ok)
            .find(|e| e.file_name().to_string_lossy().starts_with(".omi-stage-"))
            .unwrap()
            .path();
        if change == "target" {
            fs::write(&path, document("external")).unwrap();
        } else {
            fs::write(&stage, b"externally modified stage").unwrap();
        }
        fs::write(&release, []).unwrap();
        while child.0.try_wait().unwrap().is_none() {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!child.0.wait().unwrap().success());
        assert_eq!(
            fs::read(&path).unwrap(),
            document(if change == "target" {
                "external"
            } else {
                "old"
            })
        );
        if change == "stage" {
            assert_eq!(fs::read(stage).unwrap(), b"externally modified stage");
        }
    }
}

#[cfg(windows)]
#[test]
fn windows_acl_and_file_creation_time_survive_replacement() {
    let dir = TestDir::new();
    let path = dir.target();
    fs::write(&path, document("old")).unwrap();
    let original = File::open(&path).unwrap();
    let created = original.metadata().unwrap().created().unwrap();
    let security = platform::security_policy(&platform::security_snapshot(&original).unwrap());
    drop(original);
    save(&path, &document("next"), Some(&hex(&document("old")))).unwrap();
    let current = File::open(&path).unwrap();
    assert_eq!(current.metadata().unwrap().created().unwrap(), created);
    assert_eq!(
        platform::security_policy(&platform::security_snapshot(&current).unwrap()),
        security
    );
    drop(current);
    // Repeated saves must not accumulate inherited ACEs or widen access.
    save(&path, &document("old"), Some(&hex(&document("next")))).unwrap();
    assert_eq!(
        platform::security_policy(
            &platform::security_snapshot(&File::open(&path).unwrap()).unwrap()
        ),
        security
    );
}
