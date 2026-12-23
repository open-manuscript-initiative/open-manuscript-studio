//! Windows/NTFS new-copy publication, never existing-file replacement.
//! A named sibling inherits directory ACLs. The handle is exclusive until
//! verified publication; process death can leave a named partial stage.
//! No path-based cleanup is permitted.
use super::{invalid, AtomicCopyReceipt, CopyKind};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    mem::{offset_of, size_of},
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
    ptr,
    sync::atomic::{AtomicU64, Ordering},
};
use windows_sys::Win32::Storage::FileSystem::{
    GetFileInformationByHandle, GetVolumeInformationByHandleW, SetFileInformationByHandle,
    BY_HANDLE_FILE_INFORMATION, DELETE, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_DISPOSITION_INFO, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
    FILE_READ_ATTRIBUTES, FILE_RENAME_INFO, FILE_SHARE_READ, FILE_SHARE_WRITE,
    FileDispositionInfo, FileRenameInfo,
};

static SEQ: AtomicU64 = AtomicU64::new(0);

fn info(file: &File) -> io::Result<BY_HANDLE_FILE_INFORMATION> {
    // SAFETY: the C structure is integer-only, the handle remains owned.
    let mut value: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut value) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(value)
}

fn identity(value: &BY_HANDLE_FILE_INFORMATION) -> (u32, u32, u32) {
    (value.dwVolumeSerialNumber, value.nFileIndexHigh, value.nFileIndexLow)
}

fn open_directory(path: &Path) -> io::Result<File> {
    // Do not share DELETE: prevent normal directory renames while pinned.
    let file = OpenOptions::new().read(true)
        .access_mode(FILE_READ_ATTRIBUTES)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    let value = info(&file)?;
    if value.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0
        || value.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
    {
        return Err(invalid("Selected directory is not an ordinary directory"));
    }
    Ok(file)
}

fn require_ntfs(file: &File) -> io::Result<()> {
    let mut name = [0u16; 32];
    // SAFETY: the name buffer is writable, other outputs are optional.
    let ok = unsafe {
        GetVolumeInformationByHandleW(file.as_raw_handle(), ptr::null_mut(), 0,
            ptr::null_mut(), ptr::null_mut(), ptr::null_mut(),
            name.as_mut_ptr(), name.len() as u32)
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    let end = name.iter().position(|&n| n == 0).unwrap_or(name.len());
    if !String::from_utf16_lossy(&name[..end]).eq_ignore_ascii_case("NTFS") {
        return Err(invalid("Safe new copy currently requires NTFS"));
    }
    Ok(())
}

struct Stage {
    file: File,
    published: bool,
}

impl Drop for Stage {
    fn drop(&mut self) {
        if self.published { return; }
        // Delete only the file referenced by our open handle. If the OS
        // refuses cleanup, retain the stage; do not delete by pathname.
        // windows-sys 0.101 exposes Win32 BOOLEAN as u8 (1 means delete).
        let disposition = FILE_DISPOSITION_INFO { DeleteFile: 1 };
        unsafe {
            SetFileInformationByHandle(self.file.as_raw_handle(), FileDispositionInfo,
                (&disposition as *const FILE_DISPOSITION_INFO).cast(),
                size_of::<FILE_DISPOSITION_INFO>() as u32);
        }
    }
}

pub(super) struct PreparedCopy {
    parent: PathBuf,
    directory: File,
    destination: Vec<u16>,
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
        if !name.to_ascii_lowercase().ends_with(kind.suffix())
            || name.contains([':', '/', '\\', '\0'])
        {
            return Err(invalid("Choose an unused ordinary file name using the indicated copy suffix"));
        }
        let parent = fs::canonicalize(target.parent().ok_or_else(|| invalid("Missing parent"))?)?;
        // Canonical Windows disk paths have a verbatim drive prefix.
        // Exclude UNC and device/volume namespaces from this first implementation.
        match parent.components().next() {
            Some(std::path::Component::Prefix(prefix))
                if matches!(prefix.kind(), std::path::Prefix::VerbatimDisk(_)) => {}
            _ => return Err(invalid("Choose an ordinary drive directory, not a UNC or device path")),
        }
        let directory = open_directory(&parent)?;
        require_ntfs(&directory)?;
        // Win32 FileRenameInfo accepts an absolute destination with a NULL
        // RootDirectory. Retain the canonical drive path, including the
        // verbatim prefix, so names are not resolved against the process CWD.
        let destination = parent.join(name).as_os_str().encode_wide().collect::<Vec<_>>();

        for _ in 0..128 {
            let id = SEQ.fetch_add(1, Ordering::Relaxed);
            let path = parent.join(format!(".omi-stage-{}-{id}.tmp", std::process::id()));
            // GENERIC_READ | GENERIC_WRITE | DELETE. Exclusive access and
            // CREATE_NEW; existing stage names are never opened or truncated.
            let file = match OpenOptions::new().read(true).write(true).create_new(true)
                .access_mode(0x8000_0000 | 0x4000_0000 | DELETE)
                .share_mode(0)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
                .open(&path)
            {
                Ok(file) => file,
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            };
            let mut stage = Stage { file, published: false };
            let stage_info = info(&stage.file)?;
            let dir_info = info(&directory)?;
            if stage_info.nNumberOfLinks != 1
                || stage_info.dwVolumeSerialNumber != dir_info.dwVolumeSerialNumber
                || stage_info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT) != 0
            {
                return Err(invalid("Unexpected staging file identity"));
            }

            stage.file.write_all(bytes)?;
            stage.file.sync_all()?;
            stage.file.seek(SeekFrom::Start(0))?;
            let mut buffer = [0u8; 64 * 1024];
            for chunk in bytes.chunks(buffer.len()) {
                stage.file.read_exact(&mut buffer[..chunk.len()])?;
                if &buffer[..chunk.len()] != chunk {
                    return Err(invalid("Staged copy read-back mismatch"));
                }
            }
            if stage.file.read(&mut buffer[..1])? != 0 {
                return Err(invalid("Unexpected trailing data"));
            }
            return Ok(Self { parent, directory, destination, stage });
        }
        Err(io::Error::new(io::ErrorKind::AlreadyExists, "No staging name available"))
    }

    fn location_current(&self) -> bool {
        let observed = open_directory(&self.parent).and_then(|f| info(&f));
        match (observed, info(&self.directory)) {
            (Ok(a), Ok(b)) => identity(&a) == identity(&b),
            _ => false,
        }
    }

    pub(super) fn publish(mut self) -> io::Result<AtomicCopyReceipt> {
        if !self.location_current() {
            return Err(invalid("Selected directory changed before publication"));
        }

        // Aligned storage for FILE_RENAME_INFO with its variable UTF-16 tail.
        // Zero initialization leaves ReplaceIfExists false. No replace flags.
        let offset = offset_of!(FILE_RENAME_INFO, FileName);
        let name_bytes = self.destination.len() * size_of::<u16>();
        let length = size_of::<FILE_RENAME_INFO>().max(offset + name_bytes + size_of::<u16>());
        let mut storage = vec![0usize; length.div_ceil(size_of::<usize>())];
        let rename = storage.as_mut_ptr().cast::<FILE_RENAME_INFO>();
        // SAFETY: storage is pointer-aligned, zeroed, and large enough for
        // the C header and UTF-16 tail including a terminating zero.
        let ok = unsafe {
            // The held directory is still pinned and checked above. The
            // non-null relative-root form returned Win32 error 87 in CI.
            (*rename).RootDirectory = ptr::null_mut();
            (*rename).FileNameLength = name_bytes as u32;
            ptr::copy_nonoverlapping(self.destination.as_ptr(),
                storage.as_mut_ptr().cast::<u8>().add(offset).cast::<u16>(), self.destination.len());
            SetFileInformationByHandle(self.stage.file.as_raw_handle(), FileRenameInfo,
                rename.cast(), length as u32)
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        self.stage.published = true;
        // Flush the file again after publication, but this is not proof of
        // directory durability. Never report a post-rename failure as rollback.
        let _ = self.stage.file.sync_all();
        Ok(AtomicCopyReceipt { directory_synced: false, location_current: self.location_current() })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            loop {
                let path = std::env::temp_dir().join(format!("omi-windows-copy-{}-{}",
                    std::process::id(), SEQ.fetch_add(1, Ordering::Relaxed)));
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
    fn cancellation_cleans_owned_stage_and_does_not_create_target() {
        let dir = TestDir::new();
        let target = dir.target();
        let prepared = PreparedCopy::prepare(&target, b"candidate").unwrap();
        assert!(!target.exists());
        drop(prepared);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
    }

    #[test]
    fn verified_new_copy_is_published_without_changing_directory() {
        let dir = TestDir::new();
        let target = dir.target();
        let bytes = vec![b'x'; 200_000];
        let receipt = PreparedCopy::prepare(&target, &bytes).unwrap().publish().unwrap();
        assert!(receipt.location_current);
        assert!(!receipt.directory_synced);
        assert_eq!(fs::read(&target).unwrap(), bytes);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn collision_after_preparation_does_not_overwrite_existing_file() {
        let dir = TestDir::new();
        let target = dir.target();
        let prepared = PreparedCopy::prepare(&target, b"candidate").unwrap();
        fs::write(&target, b"existing").unwrap();
        let error = prepared.publish().unwrap_err();
        assert_ne!(error.raw_os_error(), Some(87), "invalid parameters are not a valid collision test");
        assert_eq!(fs::read(&target).unwrap(), b"existing");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn existing_hard_link_target_remains_unchanged() {
        let dir = TestDir::new();
        let target = dir.target();
        let actual = dir.0.join("actual");
        fs::write(&actual, b"existing").unwrap();
        fs::hard_link(&actual, &target).unwrap();
        let prepared = PreparedCopy::prepare(&target, b"candidate").unwrap();
        let error = prepared.publish().unwrap_err();
        assert_ne!(error.raw_os_error(), Some(87), "invalid parameters are not a valid collision test");
        assert_eq!(fs::read(&actual).unwrap(), b"existing");
        assert_eq!(fs::read(&target).unwrap(), b"existing");
    }

    #[test]
    fn publishes_to_selected_unicode_directory_not_process_cwd() {
        let dir = TestDir::new();
        let selected = dir.0.join("Árvíztűrő kéziratok");
        fs::create_dir(&selected).unwrap();
        let target = selected.join("Tanulmány ő.omi.json");
        let receipt = PreparedCopy::prepare(&target, b"candidate").unwrap().publish().unwrap();
        assert!(receipt.location_current);
        assert_eq!(fs::read(&target).unwrap(), b"candidate");
        assert_eq!(fs::read_dir(&selected).unwrap().count(), 1);
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
    }

    #[test]
    fn refuses_alternate_stream_name_and_non_omi_suffix() {
        let dir = TestDir::new();
        for name in ["file.txt", "file:stream.omi.json"] {
            assert!(PreparedCopy::prepare(&dir.0.join(name), b"candidate").is_err());
        }
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 0);
    }
}
