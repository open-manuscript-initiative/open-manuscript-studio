//! macOS local APFS/HFS+ new-copy publication.
//! Never replaces an existing name. A private staging directory and file
//! may remain after a forced process termination.
use super::{invalid, AtomicCopyReceipt, CopyKind};
use std::{
    ffi::{CStr, CString},
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{ffi::OsStrExt, fs::{MetadataExt, OpenOptionsExt}},
    },
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

static SEQ: AtomicU64 = AtomicU64::new(0);

// Darwin's extended ACL APIs are not exposed by libc. These declarations
// use the opaque pointer types and constants from <sys/acl.h>.
unsafe extern "C" {
    fn acl_get_fd_np(fd: libc::c_int, kind: libc::c_uint) -> *mut libc::c_void;
    fn acl_get_entry(acl: *mut libc::c_void, entry_id: libc::c_int,
        entry: *mut *mut libc::c_void) -> libc::c_int;
    fn acl_free(object: *mut libc::c_void) -> libc::c_int;
}
const ACL_TYPE_EXTENDED: libc::c_uint = 0x100;
const ACL_FIRST_ENTRY: libc::c_int = 0;

fn private_acl(file: &File) -> io::Result<()> {
    // SAFETY: fd is live; ACL object is owned by this call, freed once.
    let acl = unsafe { acl_get_fd_np(file.as_raw_fd(), ACL_TYPE_EXTENDED) };
    if acl.is_null() {
        let error = io::Error::last_os_error();
        // Darwin returns ENOENT for a file with no extended ACL.
        return if error.raw_os_error() == Some(libc::ENOENT) { Ok(()) } else { Err(error) };
    }
    let mut entry = std::ptr::null_mut();
    let result = unsafe { acl_get_entry(acl, ACL_FIRST_ENTRY, &mut entry) };
    let error = io::Error::last_os_error();
    unsafe { acl_free(acl); }
    // Darwin returns EINVAL when an allocated ACL contains zero entries.
    if result == -1 && error.raw_os_error() == Some(libc::EINVAL) {
        Ok(())
    } else {
        Err(invalid("Inherited extended ACL is not supported for private staging"))
    }
}

fn require_private(file: &File, directory: bool) -> io::Result<()> {
    let m = file.metadata()?;
    // SAFETY: geteuid has no arguments or memory access.
    let uid = unsafe { libc::geteuid() };
    if (directory && !m.is_dir()) || (!directory && !m.is_file())
        || m.uid() != uid || m.mode() & 0o077 != 0
        || (!directory && m.nlink() != 1)
    {
        return Err(invalid("Could not establish a private staging object"));
    }
    private_acl(file)
}

fn require_local_volume(directory: &File) -> io::Result<()> {
    // SAFETY: statfs is a C integer/array structure, and fd is live.
    let mut stat: libc::statfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::fstatfs(directory.as_raw_fd(), &mut stat) } != 0 {
        return Err(io::Error::last_os_error());
    }
    let name = unsafe { CStr::from_ptr(stat.f_fstypename.as_ptr()) }.to_bytes();
    if stat.f_flags & libc::MNT_LOCAL as u32 == 0 || !matches!(name, b"apfs" | b"hfs") {
        return Err(invalid("Safe new copy requires a local APFS or HFS+ volume"));
    }
    Ok(())
}

fn open_at(dir: &File, name: &CStr, flags: libc::c_int, mode: libc::mode_t) -> io::Result<File> {
    // SAFETY: dir is held open, name is NUL terminated, mode is supplied.
    let fd = unsafe { libc::openat(dir.as_raw_fd(), name.as_ptr(), flags, mode as libc::c_int) };
    if fd < 0 { return Err(io::Error::last_os_error()); }
    // SAFETY: openat returned a new owned fd.
    Ok(unsafe { File::from_raw_fd(fd) })
}

fn same_object_at(dir: &File, name: &CStr, object: &File) -> bool {
    let Ok(meta) = object.metadata() else { return false; };
    let mut stat: libc::stat = unsafe { std::mem::zeroed() };
    let result = unsafe {
        libc::fstatat(dir.as_raw_fd(), name.as_ptr(), &mut stat, libc::AT_SYMLINK_NOFOLLOW)
    };
    result == 0 && stat.st_dev as u64 == meta.dev() && stat.st_ino as u64 == meta.ino()
}

struct Stage {
    parent: File,
    dir_name: CString,
    directory: File,
    file_name: CString,
    file: Option<File>,
    published: bool,
}

impl Drop for Stage {
    fn drop(&mut self) {
        if let Some(file) = &self.file {
            if !self.published && same_object_at(&self.directory, &self.file_name, file) {
                // Remove only the observed file inside our held private directory.
                unsafe { libc::unlinkat(self.directory.as_raw_fd(), self.file_name.as_ptr(), 0); }
            }
        }
        // Never recursively delete a stage or remove a replaced directory.
        if same_object_at(&self.parent, &self.dir_name, &self.directory) {
            unsafe { libc::unlinkat(self.parent.as_raw_fd(), self.dir_name.as_ptr(), libc::AT_REMOVEDIR); }
        }
    }
}

pub(super) struct PreparedCopy {
    parent_path: PathBuf,
    target_name: CString,
    stage: Stage,
}

impl PreparedCopy {
    pub(super) fn prepare(target: &Path, bytes: &[u8]) -> io::Result<Self> {
        Self::prepare_with_kind(target, bytes, CopyKind::Manuscript)
    }

    pub(super) fn prepare_with_kind(target: &Path, bytes: &[u8], kind: CopyKind) -> io::Result<Self> {
        if bytes.is_empty() || bytes.len() > kind.max_bytes() || !target.is_absolute() {
            return Err(invalid("Invalid copy size or destination"));
        }
        let name = target.file_name().and_then(|n| n.to_str())
            .ok_or_else(|| invalid("Unsupported file name"))?;
        if !name.to_ascii_lowercase().ends_with(kind.suffix()) {
            return Err(invalid("Choose an unused file name using the indicated copy suffix"));
        }
        let target_name = CString::new(name.as_bytes()).map_err(|_| invalid("Invalid file name"))?;
        let parent_path = fs::canonicalize(target.parent().ok_or_else(|| invalid("Missing parent"))?)?;
        let parent = OpenOptions::new().read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(&parent_path)?;
        require_local_volume(&parent)?;

        for _ in 0..128 {
            let id = SEQ.fetch_add(1, Ordering::Relaxed);
            let dir_name = CString::new(format!(".omi-stage-dir-{}-{id}", std::process::id())).unwrap();
            let file_name = CString::new(format!(".omi-stage-{}-{id}.tmp", std::process::id())).unwrap();
            // SAFETY: held parent fd and valid single basename.
            if unsafe { libc::mkdirat(parent.as_raw_fd(), dir_name.as_ptr(), 0o700) } != 0 {
                let error = io::Error::last_os_error();
                if error.kind() == io::ErrorKind::AlreadyExists { continue; }
                return Err(error);
            }
            // On an uncertain open failure retain the empty directory instead
            // of deleting an unverified pathname.
            let directory = open_at(&parent, &dir_name,
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC, 0)?;
            let mut stage = Stage { parent, dir_name, directory, file_name, file: None, published: false };
            if !same_object_at(&stage.parent, &stage.dir_name, &stage.directory) {
                return Err(invalid("Staging directory changed"));
            }
            require_private(&stage.directory, true)?;
            let file = open_at(&stage.directory, &stage.file_name,
                libc::O_RDWR | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC, 0o600)?;
            stage.file = Some(file);
            let file = stage.file.as_mut().unwrap();
            require_private(file, false)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            file.seek(SeekFrom::Start(0))?;
            let mut buffer = [0u8; 64 * 1024];
            for chunk in bytes.chunks(buffer.len()) {
                file.read_exact(&mut buffer[..chunk.len()])?;
                if &buffer[..chunk.len()] != chunk {
                    return Err(invalid("Staged copy read-back mismatch"));
                }
            }
            if file.read(&mut buffer[..1])? != 0 {
                return Err(invalid("Unexpected trailing data"));
            }
            return Ok(Self { parent_path, target_name, stage });
        }
        Err(io::Error::new(io::ErrorKind::AlreadyExists, "No staging name available"))
    }

    fn location_current(&self) -> bool {
        match (fs::metadata(&self.parent_path), self.stage.parent.metadata()) {
            (Ok(path), Ok(held)) => path.is_dir() && path.dev() == held.dev() && path.ino() == held.ino(),
            _ => false,
        }
    }

    pub(super) fn publish(mut self) -> io::Result<AtomicCopyReceipt> {
        let file = self.stage.file.as_ref().ok_or_else(|| invalid("Missing staging file"))?;
        if !self.location_current()
            || !same_object_at(&self.stage.parent, &self.stage.dir_name, &self.stage.directory)
            || !same_object_at(&self.stage.directory, &self.stage.file_name, file)
        {
            return Err(invalid("Selected directory or staging object changed"));
        }
        require_private(&self.stage.directory, true)?;
        require_private(file, false)?;
        // SAFETY: both directories are held open; both names are single
        // NUL-terminated basenames. RENAME_EXCL forbids replacement.
        let result = unsafe {
            libc::renameatx_np(self.stage.directory.as_raw_fd(), self.stage.file_name.as_ptr(),
                self.stage.parent.as_raw_fd(), self.target_name.as_ptr(), libc::RENAME_EXCL)
        };
        if result != 0 { return Err(io::Error::last_os_error()); }
        self.stage.published = true;
        let stage_synced = self.stage.directory.sync_all().is_ok();
        let parent_synced = self.stage.parent.sync_all().is_ok();
        // Publication has happened, even if a subsequent sync fails.
        Ok(AtomicCopyReceipt {
            directory_synced: stage_synced && parent_synced,
            location_current: self.location_current(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            loop {
                let p = std::env::temp_dir().join(format!("omi-macos-copy-{}-{}",
                    std::process::id(), SEQ.fetch_add(1, Ordering::Relaxed)));
                match fs::create_dir(&p) {
                    Ok(()) => return Self(p),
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
    fn cancellation_cleans_stage_without_creating_target() {
        let dir = TestDir::new();
        let target = dir.target();
        let staged = PreparedCopy::prepare(&target, b"candidate").unwrap();
        assert!(!target.exists());
        drop(staged);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
    }

    #[test]
    fn publishes_exact_private_bytes() {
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
    fn collision_after_preparation_does_not_replace() {
        let dir = TestDir::new();
        let target = dir.target();
        let staged = PreparedCopy::prepare(&target, b"candidate").unwrap();
        fs::write(&target, b"existing").unwrap();
        assert!(staged.publish().is_err());
        assert_eq!(fs::read(&target).unwrap(), b"existing");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn symlink_collision_does_not_replace() {
        let dir = TestDir::new();
        let target = dir.target();
        let real = dir.0.join("actual");
        fs::write(&real, b"existing").unwrap();
        let staged = PreparedCopy::prepare(&target, b"candidate").unwrap();
        std::os::unix::fs::symlink(&real, &target).unwrap();
        assert!(staged.publish().is_err());
        assert_eq!(fs::read(real).unwrap(), b"existing");
        assert!(fs::symlink_metadata(target).unwrap().file_type().is_symlink());
    }

    #[test]
    fn substituted_parent_cannot_redirect_publication() {
        let dir = TestDir::new();
        let selected = dir.0.join("selected");
        fs::create_dir(&selected).unwrap();
        let staged = PreparedCopy::prepare(&selected.join("copy.omi.json"), b"candidate").unwrap();
        let moved = dir.0.join("moved");
        fs::rename(&selected, &moved).unwrap();
        fs::create_dir(&selected).unwrap();
        assert!(staged.publish().is_err());
        assert_eq!(fs::read_dir(&selected).unwrap().count(), 0);
        assert_eq!(fs::read_dir(&moved).unwrap().count(), 0);
    }
}
