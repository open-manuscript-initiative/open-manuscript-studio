//! One-shot Windows shell activation. No IPC-supplied path and no expanded
//! filesystem scope: the file path can originate only from process startup.
use std::{
    ffi::OsString,
    fs::File,
    io::Read,
    path::{Component, Path, PathBuf, Prefix},
    sync::Mutex,
};

const MAX_IMPORT_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Default)]
pub struct WindowsOpenedDocument(Mutex<Option<PathBuf>>);

impl WindowsOpenedDocument {
    pub fn from_args(args: impl IntoIterator<Item = OsString>) -> Self {
        Self(Mutex::new(args.into_iter().map(PathBuf::from).find(|path| is_omi_path(path))))
    }

    pub fn take_path(&self) -> Result<Option<PathBuf>, String> {
        Ok(self.0.lock().map_err(|_| "Unable to access the Windows document activation.".to_string())?.take())
    }
}

fn is_omi_path(path: &Path) -> bool {
    if !path.is_absolute() || !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("omi")) {
        return false;
    }
    // Permit explicit drive and UNC documents, but not device namespaces,
    // named pipes, relative paths or alternate data streams.
    let mut components = path.components();
    if !matches!(components.next(), Some(Component::Prefix(prefix))
        if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
            || matches!(prefix.kind(), Prefix::UNC(_, share) | Prefix::VerbatimUNC(_, share)
                if !share.eq_ignore_ascii_case("pipe") && !share.eq_ignore_ascii_case("mailslot"))) {
        return false;
    }
    components.all(|component| match component {
        Component::RootDir => true,
        Component::Normal(value) => !value.to_string_lossy().contains(':'),
        _ => false,
    })
}

pub fn read_document(path: Option<PathBuf>) -> Result<Vec<u8>, String> {
    let Some(path) = path else { return Ok(Vec::new()); };
    read_bounded_file(&path, MAX_IMPORT_BYTES)
}

fn read_bounded_file(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let metadata = std::fs::metadata(path).map_err(|_| "Unable to access the selected OMI document.")?;
    if !metadata.is_file() || metadata.len() > limit {
        return Err("The selected OMI document is not a regular file or exceeds the import limit.".into());
    }
    let file = File::open(path).map_err(|_| "Unable to open the selected OMI document.")?;
    let metadata = file.metadata().map_err(|_| "Unable to inspect the selected OMI document.")?;
    if !metadata.is_file() || metadata.len() > limit {
        return Err("The selected OMI document is not a regular file or exceeds the import limit.".into());
    }
    // Cap reads as well as the initial length check (the source may grow).
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes).map_err(|_| "Unable to read the selected OMI document.")?;
    if bytes.is_empty() || bytes.len() as u64 > limit {
        return Err("The selected OMI document is empty or exceeds the import limit.".into());
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "windows")]
    #[test]
    fn only_explicit_omi_paths_are_admitted_and_taken_once() {
        let args = [
            OsString::from("--debug"),
            OsString::from("openmanuscript://auth/orcid"),
            OsString::from(r"relative.omi"),
            OsString::from(r"C:\documents\generic.json"),
            OsString::from(r"\\.\pipe\document.omi"),
            OsString::from(r"C:\foo.omi:stream.omi"),
            OsString::from(r"C:\documents\Árvíztűrő tükörfúrógép.OMI"),
        ];
        let document = WindowsOpenedDocument::from_args(args);
        assert_eq!(document.take_path().unwrap(), Some(PathBuf::from(r"C:\documents\Árvíztűrő tükörfúrógép.OMI")));
        assert_eq!(document.take_path().unwrap(), None);
        assert!(is_omi_path(Path::new(r"\\server\share\document.omi")));
        assert!(!is_omi_path(Path::new(r"C:\documents\..\document.omi")));
        assert!(!is_omi_path(Path::new(r"\\server\pipe\document.omi")));
    }

    #[test]
    fn reads_only_bounded_nonempty_regular_files_without_writing() {
        let dir = std::env::temp_dir().join(format!("omi-activation-test-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("source.omi");
        std::fs::write(&file, b"manuscript").unwrap();
        assert_eq!(read_bounded_file(&file, 10).unwrap(), b"manuscript");
        assert!(read_bounded_file(&file, 9).is_err());
        assert!(read_bounded_file(&dir, 10).is_err());
        assert_eq!(std::fs::read(&file).unwrap(), b"manuscript");
        std::fs::write(&file, b"").unwrap();
        assert!(read_bounded_file(&file, 10).is_err());
        assert_eq!(read_document(None).unwrap(), Vec::<u8>::new());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
