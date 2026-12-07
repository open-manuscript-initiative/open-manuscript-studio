use super::invalid;
use std::{
    fs::{self, File, OpenOptions},
    io,
    os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
    ptr,
};
use windows_sys::Win32::{
    Security::{
        GetKernelObjectSecurity, SetKernelObjectSecurity, DACL_SECURITY_INFORMATION,
        GROUP_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION,
        PROTECTED_DACL_SECURITY_INFORMATION,
    },
    Storage::FileSystem::{
        GetFileInformationByHandle, GetVolumeInformationByHandleW, MoveFileExW, ReplaceFileW,
        BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
        FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    },
};

fn info(file: &File) -> io::Result<BY_HANDLE_FILE_INFORMATION> {
    let mut value = unsafe { std::mem::zeroed() };
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut value) } == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(value)
    }
}
fn identity(value: &BY_HANDLE_FILE_INFORMATION) -> (u32, u32, u32) {
    (
        value.dwVolumeSerialNumber,
        value.nFileIndexHigh,
        value.nFileIndexLow,
    )
}
pub(super) fn identity_token(file: &File) -> io::Result<(u32, u32, u32)> {
    Ok(identity(&info(file)?))
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}
const SHARING: u32 = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
fn open_directory(path: &Path) -> io::Result<File> {
    let file = OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    let value = info(&file)?;
    if value.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0
        || value.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
    {
        return Err(invalid("Save directory is not an ordinary directory"));
    }
    Ok(file)
}
pub(super) struct Directory {
    path: PathBuf,
    file: File,
}
impl Directory {
    pub fn open(path: &Path, replacing: bool) -> io::Result<Self> {
        let path = fs::canonicalize(path)?;
        match path.components().next() {
            Some(std::path::Component::Prefix(p))
                if matches!(p.kind(), std::path::Prefix::VerbatimDisk(_)) => {}
            _ => return Err(invalid("Safe Save requires a local disk directory")),
        }
        let file = open_directory(&path)?;
        let mut name = [0u16; 32];
        if unsafe {
            GetVolumeInformationByHandleW(
                file.as_raw_handle(),
                ptr::null_mut(),
                0,
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
                name.as_mut_ptr(),
                name.len() as u32,
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        let end = name.iter().position(|&n| n == 0).unwrap_or(name.len());
        if replacing && !String::from_utf16_lossy(&name[..end]).eq_ignore_ascii_case("NTFS") {
            return Err(invalid("Safe Save currently requires NTFS"));
        }
        Ok(Self { path, file })
    }
    fn path(&self, name: &Path) -> io::Result<PathBuf> {
        if name
            .to_str()
            .is_none_or(|n| n.contains([':', '/', '\\', '\0']))
        {
            return Err(invalid("Invalid ordinary file name"));
        }
        Ok(self.path.join(name))
    }
    pub fn open_target(&self, name: &Path) -> io::Result<File> {
        OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(SHARING)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(self.path(name)?)
    }
    pub fn create_stage(&self, name: &Path) -> io::Result<File> {
        OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .access_mode(0x8000_0000 | 0x4000_0000 | 0x0004_0000 | 0x0008_0000)
            .share_mode(SHARING)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(self.path(name)?)
    }
    pub fn location_current(&self) -> bool {
        match (
            open_directory(&self.path).and_then(|f| info(&f)),
            info(&self.file),
        ) {
            (Ok(a), Ok(b)) => identity(&a) == identity(&b),
            _ => false,
        }
    }
    pub fn matches(&self, name: &Path, file: &File) -> bool {
        let Ok(path) = self.path(name) else {
            return false;
        };
        let opened = OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES)
            .share_mode(SHARING)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
            .and_then(|f| info(&f));
        match (opened, info(file)) {
            (Ok(a), Ok(b)) => {
                identity(&a) == identity(&b)
                    && a.dwFileAttributes
                        & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)
                        == 0
            }
            _ => false,
        }
    }
    pub fn remove(&self, name: &Path) -> io::Result<()> {
        fs::remove_file(self.path(name)?)
    }
    pub fn publish(&self, stage: &Path, target: &Path, existing: bool) -> io::Result<()> {
        let a = wide(&self.path(stage)?);
        let b = wide(&self.path(target)?);
        // Flags never ignore ACL/metadata merge errors. No truncate/delete fallback.
        let ok = if existing {
            unsafe {
                ReplaceFileW(
                    b.as_ptr(),
                    a.as_ptr(),
                    ptr::null(),
                    0,
                    ptr::null(),
                    ptr::null(),
                )
            }
        } else {
            unsafe { MoveFileExW(a.as_ptr(), b.as_ptr(), 0) }
        };
        if ok == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }
    // Win32 does not provide equivalent directory fsync durability here.
    pub fn sync(&self) -> bool {
        false
    }
}
pub(super) fn validate_target(file: &File) -> io::Result<()> {
    let value = info(file)?;
    if value.nNumberOfLinks != 1
        || value.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT) != 0
        || file.metadata()?.permissions().readonly()
    {
        return Err(invalid(
            "Save requires a writable regular file with one link",
        ));
    }
    Ok(())
}
pub(super) fn security_snapshot(original: &File) -> io::Result<(Vec<usize>, u32)> {
    let flags = DACL_SECURITY_INFORMATION | OWNER_SECURITY_INFORMATION | GROUP_SECURITY_INFORMATION;
    let mut length = 0;
    unsafe {
        GetKernelObjectSecurity(
            original.as_raw_handle(),
            flags,
            ptr::null_mut(),
            0,
            &mut length,
        );
    }
    if length == 0 || length > 1024 * 1024 {
        return Err(io::Error::last_os_error());
    }
    let mut storage = vec![0usize; (length as usize).div_ceil(std::mem::size_of::<usize>())];
    if unsafe {
        GetKernelObjectSecurity(
            original.as_raw_handle(),
            flags,
            storage.as_mut_ptr().cast(),
            length,
            &mut length,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok((storage, length))
}
pub(super) fn copy_security(original: &File, stage: &File) -> io::Result<()> {
    let flags = DACL_SECURITY_INFORMATION | OWNER_SECURITY_INFORMATION | GROUP_SECURITY_INFORMATION;
    let (mut storage, _) = security_snapshot(original)?;
    // Protect the empty stage before writing content; ReplaceFileW retains
    // the destination's original access policy and creation metadata.
    if unsafe {
        SetKernelObjectSecurity(
            stage.as_raw_handle(),
            flags | PROTECTED_DACL_SECURITY_INFORMATION,
            storage.as_mut_ptr().cast(),
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}
