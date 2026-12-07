use super::invalid;
use std::{
    collections::BTreeMap,
    ffi::CString,
    fs::{self, File, OpenOptions},
    io,
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{
            ffi::OsStrExt,
            fs::{MetadataExt, OpenOptionsExt},
        },
    },
    path::{Path, PathBuf},
};

pub(super) struct Directory {
    path: PathBuf,
    file: File,
}
fn basename(path: &Path) -> io::Result<CString> {
    CString::new(path.as_os_str().as_bytes()).map_err(|_| invalid("Invalid save basename"))
}
impl Directory {
    pub fn open(path: &Path, _replacing: bool) -> io::Result<Self> {
        let path = fs::canonicalize(path)?;
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
            .open(&path)?;
        Ok(Self { path, file })
    }
    fn open_at(&self, name: &Path, flags: i32) -> io::Result<File> {
        let name = basename(name)?;
        // Single basename relative to a held directory; never follows a final symlink.
        let fd = unsafe {
            libc::openat(
                self.file.as_raw_fd(),
                name.as_ptr(),
                flags | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o600 as libc::c_uint,
            )
        };
        if fd < 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(unsafe { File::from_raw_fd(fd) })
        }
    }
    pub fn open_target(&self, name: &Path) -> io::Result<File> {
        self.open_at(name, libc::O_RDWR | libc::O_NONBLOCK)
    }
    pub fn create_stage(&self, name: &Path) -> io::Result<File> {
        self.open_at(name, libc::O_RDWR | libc::O_CREAT | libc::O_EXCL)
    }
    pub fn location_current(&self) -> bool {
        match (fs::metadata(&self.path), self.file.metadata()) {
            (Ok(a), Ok(b)) => a.is_dir() && a.dev() == b.dev() && a.ino() == b.ino(),
            _ => false,
        }
    }
    pub fn matches(&self, name: &Path, file: &File) -> bool {
        let Ok(name) = basename(name) else {
            return false;
        };
        let Ok(metadata) = file.metadata() else {
            return false;
        };
        let mut stat: libc::stat = unsafe { std::mem::zeroed() };
        (unsafe {
            libc::fstatat(
                self.file.as_raw_fd(),
                name.as_ptr(),
                &mut stat,
                libc::AT_SYMLINK_NOFOLLOW,
            ) == 0
        }) && stat.st_dev as u64 == metadata.dev()
            && stat.st_ino as u64 == metadata.ino()
            && stat.st_mode & libc::S_IFMT == libc::S_IFREG
    }
    pub fn remove(&self, name: &Path) -> io::Result<()> {
        if unsafe { libc::unlinkat(self.file.as_raw_fd(), basename(name)?.as_ptr(), 0) } == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
    pub fn publish(&self, stage: &Path, target: &Path, existing: bool) -> io::Result<()> {
        let a = basename(stage)?;
        let b = basename(target)?;
        let fd = self.file.as_raw_fd();
        let result = if existing {
            unsafe { libc::renameat(fd, a.as_ptr(), fd, b.as_ptr()) }
        } else {
            unsafe { libc::linkat(fd, a.as_ptr(), fd, b.as_ptr(), 0) }
        };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }
        if !existing {
            let _ = self.remove(stage);
        }
        Ok(())
    }
    pub fn sync(&self) -> bool {
        self.file.sync_all().is_ok()
    }
}

pub(super) fn validate_target(file: &File) -> io::Result<()> {
    let m = file.metadata()?;
    if !m.is_file() || m.nlink() != 1 || m.mode() & 0o7000 != 0 || m.permissions().readonly() {
        return Err(invalid(
            "Save requires a writable regular file with one link and no special mode",
        ));
    }
    Ok(())
}

fn list(file: &File, buffer: &mut [u8]) -> isize {
    #[cfg(target_os = "linux")]
    unsafe {
        libc::flistxattr(file.as_raw_fd(), buffer.as_mut_ptr().cast(), buffer.len())
    }
    #[cfg(target_os = "macos")]
    unsafe {
        libc::flistxattr(
            file.as_raw_fd(),
            buffer.as_mut_ptr().cast(),
            buffer.len(),
            0,
        )
    }
}
fn get(file: &File, name: &CString, buffer: &mut [u8]) -> isize {
    #[cfg(target_os = "linux")]
    unsafe {
        libc::fgetxattr(
            file.as_raw_fd(),
            name.as_ptr(),
            buffer.as_mut_ptr().cast(),
            buffer.len(),
        )
    }
    #[cfg(target_os = "macos")]
    unsafe {
        libc::fgetxattr(
            file.as_raw_fd(),
            name.as_ptr(),
            buffer.as_mut_ptr().cast(),
            buffer.len(),
            0,
            0,
        )
    }
}
pub(super) fn attributes(file: &File) -> io::Result<BTreeMap<Vec<u8>, Vec<u8>>> {
    let length = list(file, &mut []);
    if length < 0 {
        let error = io::Error::last_os_error();
        if error.raw_os_error() == Some(libc::ENOTSUP) {
            return Ok(BTreeMap::new());
        }
        return Err(error);
    }
    if length > 1024 * 1024 {
        return Err(invalid("Extended metadata exceeds save limit"));
    }
    let mut names = vec![0; length as usize];
    if length != 0 && list(file, &mut names) != length {
        return Err(invalid("Extended metadata changed during save"));
    }
    let mut output = BTreeMap::new();
    let mut total = 0;
    for raw in names.split(|&b| b == 0).filter(|s| !s.is_empty()) {
        let name = CString::new(raw).unwrap();
        let length = get(file, &name, &mut []);
        if length < 0 {
            return Err(io::Error::last_os_error());
        }
        total += length as usize;
        if total > 16 * 1024 * 1024 {
            return Err(invalid("Extended metadata exceeds save limit"));
        }
        let mut value = vec![0; length as usize];
        if get(file, &name, &mut value) != length {
            return Err(invalid("Extended metadata changed during save"));
        }
        output.insert(raw.to_vec(), value);
    }
    Ok(output)
}

pub(super) fn copy_security(original: &File, stage: &File) -> io::Result<()> {
    let a = original.metadata()?;
    let b = stage.metadata()?;
    if a.uid() != b.uid() {
        return Err(invalid("Cannot preserve manuscript ownership"));
    }
    if a.gid() != b.gid() && unsafe { libc::fchown(stage.as_raw_fd(), a.uid(), a.gid()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    stage.set_permissions(a.permissions())?;
    let source = attributes(original)?;
    let inherited = attributes(stage)?;
    for name in inherited.keys().filter(|name| !source.contains_key(*name)) {
        let name = CString::new(name.as_slice()).unwrap();
        #[cfg(target_os = "linux")]
        let result = unsafe { libc::fremovexattr(stage.as_raw_fd(), name.as_ptr()) };
        #[cfg(target_os = "macos")]
        let result = unsafe { libc::fremovexattr(stage.as_raw_fd(), name.as_ptr(), 0) };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }
    }
    for (name, value) in &source {
        if inherited.get(name) == Some(value) {
            continue;
        }
        let name = CString::new(name.as_slice()).unwrap();
        #[cfg(target_os = "linux")]
        let result = unsafe {
            libc::fsetxattr(
                stage.as_raw_fd(),
                name.as_ptr(),
                value.as_ptr().cast(),
                value.len(),
                0,
            )
        };
        #[cfg(target_os = "macos")]
        let result = unsafe {
            libc::fsetxattr(
                stage.as_raw_fd(),
                name.as_ptr(),
                value.as_ptr().cast(),
                value.len(),
                0,
                0,
            )
        };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }
    }
    #[cfg(target_os = "macos")]
    {
        if unsafe {
            libc::fcopyfile(
                original.as_raw_fd(),
                stage.as_raw_fd(),
                std::ptr::null_mut(),
                libc::COPYFILE_ACL,
            )
        } != 0
        {
            return Err(io::Error::last_os_error());
        }
        if acl_text(original)? != acl_text(stage)? {
            return Err(invalid("Cannot preserve manuscript ACL"));
        }
    }
    if attributes(stage)? != source || stage.metadata()?.mode() != a.mode() {
        return Err(invalid("Cannot preserve manuscript access metadata"));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn acl_get_fd_np(fd: libc::c_int, kind: libc::c_uint) -> *mut libc::c_void;
    fn acl_get_entry(
        acl: *mut libc::c_void,
        id: libc::c_int,
        entry: *mut *mut libc::c_void,
    ) -> libc::c_int;
    fn acl_to_text(acl: *mut libc::c_void, length: *mut libc::ssize_t) -> *mut libc::c_char;
    fn acl_free(value: *mut libc::c_void) -> libc::c_int;
}
#[cfg(target_os = "macos")]
pub(super) fn acl_text(file: &File) -> io::Result<Vec<u8>> {
    let acl = unsafe { acl_get_fd_np(file.as_raw_fd(), 0x100) };
    if acl.is_null() {
        let error = io::Error::last_os_error();
        return if error.raw_os_error() == Some(libc::ENOENT) {
            Ok(Vec::new())
        } else {
            Err(error)
        };
    }
    let mut entry = std::ptr::null_mut();
    let entry_result = unsafe { acl_get_entry(acl, 0, &mut entry) };
    if entry_result == -1 && io::Error::last_os_error().raw_os_error() == Some(libc::EINVAL) {
        unsafe {
            acl_free(acl);
        }
        return Ok(Vec::new());
    }
    let mut length = 0;
    let text = unsafe { acl_to_text(acl, &mut length) };
    let error = io::Error::last_os_error();
    let result = if text.is_null() || length < 0 {
        Err(error)
    } else {
        Ok(unsafe { std::slice::from_raw_parts(text.cast(), length as usize) }.to_vec())
    };
    unsafe {
        if !text.is_null() {
            acl_free(text.cast());
        }
        acl_free(acl);
    }
    result
}
