//! Linux-only new-copy publication. Never overwrites an existing name.
//! The destination is chosen in a fresh native dialog, not supplied by IPC.
//! O_TMPFILE has no recoverable directory entry until linkat succeeds.

use serde::Serialize;
use std::{
    ffi::CString,
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{ffi::OsStrExt, fs::{MetadataExt, OpenOptionsExt}},
    },
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
use tauri_plugin_dialog::DialogExt;

const MAX_COPY_BYTES: usize = 256 * 1024 * 1024;
static DIALOG_ACTIVE: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AtomicCopyReceipt {
    directory_synced: bool,
    location_current: bool,
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

struct PreparedCopy {
    parent: PathBuf,
    directory: File,
    name: CString,
    file: File,
}

impl PreparedCopy {
    fn prepare(target: &Path, bytes: &[u8]) -> io::Result<Self> {
        if bytes.is_empty() || bytes.len() > MAX_COPY_BYTES || !target.is_absolute() {
            return Err(invalid("Invalid manuscript copy size or destination"));
        }
        let name = target.file_name().ok_or_else(|| invalid("Missing file name"))?;
        let text_name = name.to_str().ok_or_else(|| invalid("Unsupported file name"))?;
        if !text_name.to_ascii_lowercase().ends_with(".omi.json") {
            return Err(invalid("Choose a new file name ending in .omi.json"));
        }
        let name = CString::new(name.as_bytes()).map_err(|_| invalid("Invalid file name"))?;
        let parent = fs::canonicalize(target.parent().ok_or_else(|| invalid("Missing parent"))?)?;
        let directory = OpenOptions::new().read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
            .open(&parent)?;
        let directory_fd = directory.as_raw_fd();
        // SAFETY: directory_fd is owned and remains open, "." is NUL
        // terminated, and the mode argument is required by O_TMPFILE.
        let fd = unsafe {
            libc::openat(
                directory_fd,
                c".".as_ptr(),
                libc::O_TMPFILE | libc::O_RDWR | libc::O_CLOEXEC,
                0o600 as libc::mode_t,
            )
        };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: openat returned a new, nonnegative, uniquely owned fd.
        let mut file = unsafe { File::from_raw_fd(fd) };
        let metadata = file.metadata()?;
        if !metadata.is_file() || metadata.nlink() != 0 || metadata.mode() & 0o077 != 0 {
            return Err(invalid("Could not establish a private anonymous staging file"));
        }
        file.write_all(bytes)?;
        file.sync_all()?;

        // Verify the exact bytes without allocating a second document-sized
        // buffer. Only after successful verification can the name be published.
        file.seek(SeekFrom::Start(0))?;
        let mut buffer = [0u8; 64 * 1024];
        for chunk in bytes.chunks(buffer.len()) {
            file.read_exact(&mut buffer[..chunk.len()])?;
            if &buffer[..chunk.len()] != chunk {
                return Err(invalid("Staged copy read-back mismatch"));
            }
        }
        if file.read(&mut buffer[..1])? != 0 {
            return Err(invalid("Staged copy contains unexpected trailing data"));
        }
        Ok(Self { parent, directory, name, file })
    }

    fn location_current(&self) -> bool {
        match (fs::metadata(&self.parent), self.directory.metadata()) {
            (Ok(path), Ok(opened)) => path.is_dir() && path.dev() == opened.dev()
                && path.ino() == opened.ino(),
            _ => false,
        }
    }

    fn publish(self) -> io::Result<AtomicCopyReceipt> {
        if !self.location_current() {
            return Err(invalid("Selected directory changed before publication"));
        }
        let source = CString::new(format!("/proc/self/fd/{}", self.file.as_raw_fd()))
            .map_err(|_| invalid("Invalid anonymous file descriptor"))?;
        // SAFETY: the source names this still-open anonymous fd; the target
        // is a single basename relative to the still-open directory fd.
        // linkat never replaces an existing name, including a symlink.
        let result = unsafe {
            libc::linkat(
                libc::AT_FDCWD,
                source.as_ptr(),
                self.directory.as_raw_fd(),
                self.name.as_ptr(),
                libc::AT_SYMLINK_FOLLOW,
            )
        };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }

        // Publication already happened. A failed directory sync or a later
        // rename is an uncertain durability/location result, not a rollback.
        let directory_synced = self.directory.sync_all().is_ok();
        Ok(AtomicCopyReceipt {
            directory_synced,
            location_current: self.location_current(),
        })
    }
}

struct DialogGuard;
impl Drop for DialogGuard {
    fn drop(&mut self) {
        DIALOG_ACTIVE.store(false, Ordering::Release);
    }
}

#[tauri::command]
pub async fn save_atomic_new_copy(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    serialized: String,
) -> Result<Option<AtomicCopyReceipt>, String> {
    if webview.label() != "main" {
        return Err("Only the Studio main WebView may save a new copy.".into());
    }
    if serialized.is_empty() || serialized.len() > MAX_COPY_BYTES {
        return Err("Manuscript copy exceeds the supported size limit.".into());
    }
    DIALOG_ACTIVE.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .map_err(|_| "Another atomic copy dialog is active.".to_string())?;
    let guard = DialogGuard;
    let parent = webview.window();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let selected = app.dialog().file()
            .set_parent(&parent)
            .set_file_name("manuscript-copy.omi.json")
            .add_filter("Open Manuscript", &["json"])
            .blocking_save_file();
        let Some(selected) = selected else { return Ok(None); };
        let target = selected.into_path()
            .map_err(|_| "Choose a local filesystem destination.".to_string())?;
        let prepared = PreparedCopy::prepare(&target, serialized.as_bytes())
            .map_err(|error| format!("Atomic copy preparation failed: {error}. No direct-write fallback was attempted."))?;
        prepared.publish().map(Some)
            .map_err(|error| format!("Atomic copy publication failed: {error}. Choose an unused name on a supported filesystem; no existing file was overwritten."))
    }).await.map_err(|error| format!("Atomic copy task did not complete: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU64;
    static SEQ: AtomicU64 = AtomicU64::new(0);

    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            loop {
                let path = std::env::temp_dir().join(format!(
                    "omi-linux-copy-{}-{}", std::process::id(),
                    SEQ.fetch_add(1, Ordering::Relaxed)
                ));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("test directory: {error}"),
                }
            }
        }
        fn target(&self) -> PathBuf { self.0.join("copy.omi.json") }
    }
    impl Drop for TestDir {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn unpublished_copy_has_no_name_and_drop_leaves_no_orphan() {
        let dir = TestDir::new();
        let target = dir.target();
        let staged = PreparedCopy::prepare(&target, b"synthetic candidate").unwrap();
        assert!(!target.exists());
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
        drop(staged);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
    }

    #[test]
    fn publication_is_private_and_contains_verified_bytes() {
        let dir = TestDir::new();
        let target = dir.target();
        let bytes = vec![b'x'; 200_000];
        let result = PreparedCopy::prepare(&target, &bytes).unwrap().publish().unwrap();
        assert!(result.location_current);
        assert_eq!(fs::read(&target).unwrap(), bytes);
        assert_eq!(fs::metadata(&target).unwrap().mode() & 0o077, 0);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn collision_after_preparation_never_overwrites() {
        let dir = TestDir::new();
        let target = dir.target();
        let staged = PreparedCopy::prepare(&target, b"new").unwrap();
        fs::write(&target, b"existing").unwrap();
        assert_eq!(staged.publish().unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(target).unwrap(), b"existing");
    }

    #[test]
    fn symlink_collision_never_overwrites() {
        let dir = TestDir::new();
        let target = dir.target();
        let real = dir.0.join("actual");
        fs::write(&real, b"existing").unwrap();
        std::os::unix::fs::symlink(&real, &target).unwrap();
        let staged = PreparedCopy::prepare(&target, b"new").unwrap();
        assert_eq!(staged.publish().unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(real).unwrap(), b"existing");
        assert!(fs::symlink_metadata(target).unwrap().file_type().is_symlink());
    }

    #[test]
    fn substituted_directory_cannot_redirect_publication() {
        let dir = TestDir::new();
        let sub = dir.0.join("selected");
        fs::create_dir(&sub).unwrap();
        let target = sub.join("copy.omi.json");
        let staged = PreparedCopy::prepare(&target, b"new").unwrap();
        let moved = dir.0.join("moved");
        fs::rename(&sub, &moved).unwrap();
        fs::create_dir(&sub).unwrap();
        assert!(staged.publish().is_err());
        assert_eq!(fs::read_dir(sub).unwrap().count(), 0);
        assert_eq!(fs::read_dir(moved).unwrap().count(), 0);
    }
}
