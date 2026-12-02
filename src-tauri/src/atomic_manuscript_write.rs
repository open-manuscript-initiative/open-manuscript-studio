//! Isolated desktop filesystem staging experiment.
//! Not exposed as Tauri IPC and not yet used by production Save. Before
//! integration, preserve platform ACLs/metadata and enforce the dialog scope
//! across staging and commit. These tests are not power-loss evidence.

use std::{
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

static NEXT_STAGE: AtomicU64 = AtomicU64::new(0);

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

fn inspect_target(path: &Path) -> io::Result<Option<Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.file_type().is_file() || meta.permissions().readonly() => {
            Err(invalid("Target must be a writable regular file"))
        }
        Ok(meta) => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if meta.nlink() != 1 || meta.mode() & 0o7000 != 0 {
                    return Err(invalid("Hard-linked or special-mode target is unsupported"));
                }
            }
            Ok(Some(meta))
        },
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

// A conservative observation, not an OS-level compare-and-swap. It rejects
// common external changes but cannot eliminate concurrent filesystem races.
fn same_observation(before: &Option<Metadata>, after: &Option<Metadata>) -> bool {
    match (before, after) {
        (None, None) => true,
        (Some(a), Some(b)) => {
            if a.len() != b.len() || a.permissions().readonly() != b.permissions().readonly() {
                return false;
            }
            match (a.modified(), b.modified()) {
                (Ok(x), Ok(y)) if x == y => {}
                _ => return false,
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if a.dev() != b.dev() || a.ino() != b.ino()
                    || a.ctime() != b.ctime() || a.ctime_nsec() != b.ctime_nsec()
                    || a.mode() != b.mode() || a.uid() != b.uid()
                    || a.gid() != b.gid() || a.nlink() != b.nlink()
                {
                    return false;
                }
            }
            true
        }
        _ => false,
    }
}

struct StagedWrite {
    target: PathBuf,
    temporary: PathBuf,
    original: Option<Metadata>,
    stage_observation: Option<Metadata>,
    committed: bool,
}

impl StagedWrite {
    fn prepare(target: &Path, bytes: &[u8]) -> io::Result<Self> {
        if !target.is_absolute() || target.file_name().is_none() {
            return Err(invalid("Absolute file target required"));
        }
        let parent = target.parent().ok_or_else(|| invalid("Missing parent"))?;
        let original = inspect_target(target)?;
        if original.is_some() {
            // Do not bypass an existing file's write permission merely because
            // the enclosing directory permits renaming it.
            drop(OpenOptions::new().write(true).open(target)?);
        }
        for _ in 0..128 {
            let id = NEXT_STAGE.fetch_add(1, Ordering::Relaxed);
            let temporary = parent.join(format!(".omi-stage-{}-{id}.tmp", std::process::id()));
            if temporary == target {
                continue;
            }
            let mut options = OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = match options.open(&temporary) {
                Ok(file) => file,
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            };
            let mut staged = Self {
                target: target.to_owned(),
                temporary,
                original,
                stage_observation: None,
                committed: false,
            };
            // Close the handle before cleanup, including on Windows.
            let written = file.write_all(bytes).and_then(|_| file.sync_all());
            // Record the opened file's metadata, never a later occupant of
            // the pathname. If identity cannot be checked, leave the stage.
            staged.stage_observation = file.metadata().ok();
            drop(file);
            written?;
            if !staged.stage_matches() {
                return Err(invalid("Staging file changed before preparation completed"));
            }
            return Ok(staged);
        }
        Err(io::Error::new(io::ErrorKind::AlreadyExists, "No staging name available"))
    }

    fn stage_matches(&self) -> bool {
        let Some(expected) = &self.stage_observation else {
            return false;
        };
        let Ok(current) = fs::symlink_metadata(&self.temporary) else {
            return false;
        };
        if !current.file_type().is_file() {
            return false;
        }
        // On Unix this includes the inode/device, mode, owner and link count.
        // On other platforms std metadata is a weaker observation.
        same_observation(&Some(expected.clone()), &Some(current))
    }

    fn commit(mut self) -> io::Result<bool> {
        if !self.stage_matches() {
            return Err(invalid("Staging file changed before commit"));
        }
        if !same_observation(&self.original, &inspect_target(&self.target)?) {
            return Err(io::Error::new(io::ErrorKind::AlreadyExists, "Target changed during staging"));
        }
        #[cfg(unix)]
        if let Some(original) = &self.original {
            use std::os::unix::fs::{MetadataExt, PermissionsExt};
            let stage = self.stage_observation.as_ref().ok_or_else(|| invalid("Missing stage observation"))?;
            // No chown or ACL rewriting: reject ownership mismatches. Keep
            // staging private until the last commit preparation step.
            if original.uid() != stage.uid() || original.gid() != stage.gid() {
                return Err(invalid("Cannot preserve target owner and group"));
            }
            let file = OpenOptions::new().write(true).open(&self.temporary)?;
            if !same_observation(&self.stage_observation, &Some(file.metadata()?)) {
                return Err(invalid("Staging file changed before permission preservation"));
            }
            file.set_permissions(fs::Permissions::from_mode(original.mode() & 0o777))?;
            file.sync_all()?;
            self.stage_observation = Some(file.metadata()?);
            drop(file);
        }
        if !self.stage_matches() || !same_observation(&self.original, &inspect_target(&self.target)?) {
            return Err(invalid("Target or staging file changed before replacement"));
        }
        // Both files are siblings. Never delete or truncate the old file as
        // a fallback if the filesystem refuses replacement.
        if self.original.is_none() {
            // Publish a new name without clobbering a file created after our
            // last observation. Unsupported filesystems fail closed.
            fs::hard_link(&self.temporary, &self.target)?;
            self.committed = true;
            let _ = fs::remove_file(&self.temporary);
        } else {
            fs::rename(&self.temporary, &self.target)?;
            self.committed = true;
        }
        // A directory sync happens after the commit. Its failure must not
        // imply that the preceding rename did not occur.
        #[cfg(unix)]
        {
            return Ok(self.target.parent().and_then(|p| File::open(p).ok())
                .is_some_and(|directory| directory.sync_all().is_ok()));
        }
        #[cfg(not(unix))]
        {
            Ok(false)
        }
    }
}

impl Drop for StagedWrite {
    fn drop(&mut self) {
        if !self.committed && self.stage_matches() {
            // Do not remove a changed or replaced path. A process kill or
            // uncertain identity can leave a stage for explicit inspection.
            let _ = fs::remove_file(&self.temporary);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            loop {
                let id = NEXT_STAGE.fetch_add(1, Ordering::Relaxed);
                let path = std::env::temp_dir().join(format!("omi-stage-test-{}-{id}", std::process::id()));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("test directory: {error}"),
                }
            }
        }
        fn target(&self) -> PathBuf { self.0.join("manuscript.omi.json") }
    }
    impl Drop for TestDir {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn staging_and_cancel_keep_original_bytes_and_remove_owned_stage() {
        let dir = TestDir::new();
        let target = dir.target();
        fs::write(&target, b"prior").unwrap();
        let stage = StagedWrite::prepare(&target, b"next").unwrap();
        let temporary = stage.temporary.clone();
        assert_eq!(fs::read(&target).unwrap(), b"prior");
        assert_eq!(fs::read(&temporary).unwrap(), b"next");
        drop(stage);
        assert_eq!(fs::read(&target).unwrap(), b"prior");
        assert!(!temporary.exists());
    }

    #[test]
    fn commit_replaces_existing_file_and_can_create_new_file() {
        let dir = TestDir::new();
        let target = dir.target();
        fs::write(&target, b"prior").unwrap();
        let stage = StagedWrite::prepare(&target, b"updated").unwrap();
        let temporary = stage.temporary.clone();
        stage.commit().unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"updated");
        assert!(!temporary.exists());
        let new_target = dir.0.join("new.omi.json");
        StagedWrite::prepare(&new_target, b"new").unwrap().commit().unwrap();
        assert_eq!(fs::read(new_target).unwrap(), b"new");
    }

    #[test]
    fn externally_changed_target_is_not_overwritten() {
        let dir = TestDir::new();
        let target = dir.target();
        fs::write(&target, b"prior").unwrap();
        let stage = StagedWrite::prepare(&target, b"candidate").unwrap();
        let temporary = stage.temporary.clone();
        fs::write(&target, b"externally changed").unwrap();
        assert!(stage.commit().is_err());
        assert_eq!(fs::read(&target).unwrap(), b"externally changed");
        assert!(!temporary.exists());
    }

    #[test]
    fn target_created_during_staging_is_not_overwritten() {
        let dir = TestDir::new();
        let target = dir.target();
        let stage = StagedWrite::prepare(&target, b"candidate").unwrap();
        fs::write(&target, b"external creation").unwrap();
        assert!(stage.commit().is_err());
        assert_eq!(fs::read(&target).unwrap(), b"external creation");
    }

    #[test]
    fn missing_stage_fails_commit_without_touching_original() {
        let dir = TestDir::new();
        let target = dir.target();
        fs::write(&target, b"prior").unwrap();
        let stage = StagedWrite::prepare(&target, b"candidate").unwrap();
        fs::remove_file(&stage.temporary).unwrap();
        assert!(stage.commit().is_err());
        assert_eq!(fs::read(&target).unwrap(), b"prior");
    }

    #[test]
    fn modified_stage_is_never_committed_or_automatically_deleted() {
        let dir = TestDir::new();
        let target = dir.target();
        fs::write(&target, b"prior").unwrap();
        let stage = StagedWrite::prepare(&target, b"candidate").unwrap();
        let temporary = stage.temporary.clone();
        fs::write(&temporary, b"unexpected changed stage bytes").unwrap();
        assert!(stage.commit().is_err());
        assert_eq!(fs::read(&target).unwrap(), b"prior");
        assert_eq!(fs::read(&temporary).unwrap(), b"unexpected changed stage bytes");
    }

    #[test]
    fn replaced_stage_is_not_committed_or_cleaned_up_as_ours() {
        let dir = TestDir::new();
        let target = dir.target();
        fs::write(&target, b"prior").unwrap();
        let stage = StagedWrite::prepare(&target, b"candidate").unwrap();
        let temporary = stage.temporary.clone();
        fs::remove_file(&temporary).unwrap();
        fs::write(&temporary, b"unrelated replacement content").unwrap();
        assert!(stage.commit().is_err());
        assert_eq!(fs::read(&target).unwrap(), b"prior");
        assert_eq!(fs::read(&temporary).unwrap(), b"unrelated replacement content");
    }

    #[cfg(unix)]
    #[test]
    fn existing_unix_mode_is_preserved_and_hard_link_targets_are_rejected() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TestDir::new();
        let target = dir.target();
        fs::write(&target, b"prior").unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(0o640)).unwrap();
        let stage = StagedWrite::prepare(&target, b"candidate").unwrap();
        assert_eq!(fs::metadata(&stage.temporary).unwrap().permissions().mode() & 0o777, 0o600);
        stage.commit().unwrap();
        assert_eq!(fs::metadata(&target).unwrap().permissions().mode() & 0o777, 0o640);
        let alias = dir.0.join("alias");
        fs::hard_link(&target, &alias).unwrap();
        assert!(StagedWrite::prepare(&target, b"next").is_err());
        assert_eq!(fs::read(alias).unwrap(), b"candidate");
    }

    // Spawn only this test binary in an isolated synthetic directory.
    // The marker is created strictly after the selected storage boundary.
    #[test]
    fn crash_fixture_child() {
        let Some(target) = std::env::var_os("OMI_ATOMIC_STAGE_TEST_TARGET") else {
            return;
        };
        let target = PathBuf::from(target);
        let phase = std::env::var("OMI_ATOMIC_STAGE_TEST_PHASE").unwrap();
        let marker = target.parent().unwrap().join("child-ready");
        let staged = StagedWrite::prepare(&target, b"candidate").unwrap();
        let _pending = if phase == "committed" {
            staged.commit().unwrap();
            None
        } else {
            assert_eq!(phase, "prepared");
            Some(staged)
        };
        File::create(marker).unwrap();
        loop {
            std::thread::park();
        }
    }

    #[test]
    fn abrupt_child_termination_preserves_the_observed_commit_boundary() {
        use std::{process::{Child, Command, Stdio}, time::{Duration, Instant}};
        struct OwnedChild(Child);
        impl Drop for OwnedChild {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        for phase in ["prepared", "committed"] {
            let dir = TestDir::new();
            let target = dir.target();
            fs::write(&target, b"prior").unwrap();
            let marker = dir.0.join("child-ready");
            let mut child = OwnedChild(Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "tests::crash_fixture_child", "--nocapture"])
                .env("OMI_ATOMIC_STAGE_TEST_TARGET", &target)
                .env("OMI_ATOMIC_STAGE_TEST_PHASE", phase)
                .stdin(Stdio::null())
                .spawn().unwrap());
            let deadline = Instant::now() + Duration::from_secs(30);
            while !marker.exists() {
                assert!(child.0.try_wait().unwrap().is_none(), "child exited before boundary");
                assert!(Instant::now() < deadline, "child boundary timed out");
                std::thread::sleep(Duration::from_millis(20));
            }
            child.0.kill().unwrap();
            assert!(!child.0.wait().unwrap().success());
            let expected: &[u8] = if phase == "prepared" { b"prior" } else { b"candidate" };
            assert_eq!(fs::read(&target).unwrap(), expected);
            let stages: Vec<_> = fs::read_dir(&dir.0).unwrap().filter_map(Result::ok)
                .filter(|entry| entry.file_name().to_string_lossy().starts_with(".omi-stage-"))
                .collect();
            if phase == "prepared" {
                assert_eq!(stages.len(), 1);
                assert_eq!(fs::read(stages[0].path()).unwrap(), b"candidate");
            } else {
                assert!(stages.is_empty());
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn symbolic_link_is_rejected_and_stage_is_private() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = TestDir::new();
        let target = dir.target();
        let actual = dir.0.join("actual");
        fs::write(&actual, b"prior").unwrap();
        symlink(&actual, &target).unwrap();
        assert!(StagedWrite::prepare(&target, b"candidate").is_err());
        assert_eq!(fs::read(&actual).unwrap(), b"prior");
        let stage = StagedWrite::prepare(&actual, b"candidate").unwrap();
        assert_eq!(fs::metadata(&stage.temporary).unwrap().permissions().mode() & 0o077, 0);
    }
}
