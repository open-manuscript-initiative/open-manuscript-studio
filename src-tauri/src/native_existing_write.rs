//! The production desktop Save transaction. Never truncates a working file.
use sha2::{Digest, Sha256};
use std::{
    fs::{File, Metadata},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

#[cfg(unix)]
#[path = "native_existing_write_unix.rs"]
mod platform;
#[cfg(windows)]
#[path = "native_existing_write_windows.rs"]
mod platform;

const MAX_BYTES: usize = 256 * 1024 * 1024;
static SEQUENCE: AtomicU64 = AtomicU64::new(0);
pub struct WriteReceipt {
    pub directory_synced: bool,
    pub location_current: bool,
}
fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

fn digest(file: &mut File) -> io::Result<String> {
    file.seek(SeekFrom::Start(0))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0; 64 * 1024];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Ok(hex_digest(&hasher.finalize()))
}
fn hex_digest(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn same_file_shape(a: &Metadata, b: &Metadata) -> bool {
    if a.len() != b.len() || a.permissions().readonly() != b.permissions().readonly() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if a.dev() != b.dev()
            || a.ino() != b.ino()
            || a.uid() != b.uid()
            || a.gid() != b.gid()
            || a.mode() != b.mode()
            || a.nlink() != b.nlink()
        {
            return false;
        }
    }
    true
}

fn same_observation(a: &Metadata, b: &Metadata) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if (a.ctime(), a.ctime_nsec()) != (b.ctime(), b.ctime_nsec()) {
            return false;
        }
    }
    same_file_shape(a, b) && matches!((a.modified(), b.modified()), (Ok(x), Ok(y)) if x == y)
}

struct Stage {
    directory: platform::Directory,
    name: PathBuf,
    file: Option<File>,
    observation: Option<Metadata>,
    published: bool,
}
impl Stage {
    fn file(&self) -> &File {
        self.file.as_ref().expect("live staging handle")
    }
    fn write_part(&mut self, source: &[u8], mut offset: usize, end: usize) -> io::Result<()> {
        while offset < end {
            match self.file_mut().write(&source[offset..end]) {
                Ok(0) => return Err(io::ErrorKind::WriteZero.into()),
                Ok(written) => {
                    // ENOSPC can follow a short successful write. Track that prefix
                    // so Drop can remove our own partial stage and free its space.
                    self.observation = self.file().metadata().ok();
                    offset += written;
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                Err(error) => {
                    self.observe_failed_prefix(&source[..offset]);
                    return Err(error);
                }
            }
        }
        Ok(())
    }

    fn observe_failed_prefix(&mut self, prefix: &[u8]) {
        // A failed Linux write can advance ctime/mtime without writing a byte.
        // Confirm the pinned file still holds the exact acknowledged prefix
        // before refreshing the observation used by conservative Drop cleanup.
        let Ok(current) = self.file().metadata() else {
            return;
        };
        if current.len() != prefix.len() as u64
            || !self
                .observation
                .as_ref()
                .is_some_and(|last| same_file_shape(last, &current))
            || !digest(self.file_mut())
                .is_ok_and(|hash| hash == hex_digest(&Sha256::digest(prefix)))
        {
            return;
        }
        if self
            .file()
            .metadata()
            .is_ok_and(|last| same_observation(&current, &last))
        {
            self.observation = Some(current);
        }
    }

    fn file_mut(&mut self) -> &mut File {
        self.file.as_mut().expect("live staging handle")
    }
}
impl Drop for Stage {
    fn drop(&mut self) {
        // If a Windows handle was closed for ReplaceFileW, retain an uncertain
        // stage rather than attempting cleanup by an unpinned pathname.
        if let Some(file) = &self.file {
            if !self.published
                && self.observation.as_ref().is_some_and(|expected| {
                    file.metadata()
                        .ok()
                        .is_some_and(|actual| same_observation(expected, &actual))
                })
                && self.directory.matches(&self.name, file)
            {
                let _ = self.directory.remove(&self.name);
            }
        }
    }
}

pub fn save(path: &Path, bytes: &[u8], expected_digest: Option<&str>) -> io::Result<WriteReceipt> {
    if bytes.is_empty() || bytes.len() > MAX_BYTES || !path.is_absolute() {
        return Err(invalid("Invalid manuscript size or local destination"));
    }
    if expected_digest.is_some_and(|s| {
        s.len() != 64
            || !s
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    }) {
        return Err(invalid("Invalid working-file digest"));
    }
    let name = PathBuf::from(
        path.file_name()
            .ok_or_else(|| invalid("Missing manuscript file name"))?,
    );
    let directory = platform::Directory::open(
        path.parent()
            .ok_or_else(|| invalid("Missing parent directory"))?,
        expected_digest.is_some(),
    )?;
    let mut original = match directory.open_target(&name) {
        Ok(file) => Some(file),
        Err(error) if error.kind() == io::ErrorKind::NotFound && expected_digest.is_none() => None,
        Err(error) => return Err(error),
    };
    let observed = original.as_ref().map(File::metadata).transpose()?;
    if original.is_some() != expected_digest.is_some() {
        return Err(invalid(
            "Destination already exists; choose it explicitly before replacing it",
        ));
    }
    if let Some(file) = &mut original {
        platform::validate_target(file)?;
        if observed.as_ref().unwrap().len() > MAX_BYTES as u64
            || digest(file)? != expected_digest.unwrap()
        {
            return Err(invalid(
                "Existing manuscript changed outside this working session",
            ));
        }
    }
    let mut created = None;
    for _ in 0..128 {
        let id = SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let stage_name = PathBuf::from(format!(".omi-stage-{}-{id}.tmp", std::process::id()));
        if stage_name == name {
            continue;
        }
        match directory.create_stage(&stage_name) {
            Ok(file) => {
                created = Some((stage_name, file));
                break;
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    let (stage_name, file) =
        created.ok_or_else(|| invalid("No unused staging file name available"))?;
    let observation = file.metadata().ok();
    let mut stage = Stage {
        directory,
        name: stage_name,
        file: Some(file),
        observation,
        published: false,
    };
    if let Some(file) = &original {
        platform::copy_security(file, stage.file())?;
    }
    stage.observation = stage.file().metadata().ok();
    stage.file_mut().seek(SeekFrom::Start(0))?;
    let half = bytes.len() / 2;
    stage.write_part(bytes, 0, half)?;
    boundary("writing");
    stage.write_part(bytes, half, bytes.len())?;
    stage.file().sync_all()?;
    stage.file_mut().seek(SeekFrom::Start(0))?;
    let mut buffer = [0; 64 * 1024];
    for chunk in bytes.chunks(buffer.len()) {
        stage.file_mut().read_exact(&mut buffer[..chunk.len()])?;
        if &buffer[..chunk.len()] != chunk {
            return Err(invalid("Staged manuscript failed read-back verification"));
        }
    }
    if stage.file_mut().read(&mut buffer[..1])? != 0 {
        return Err(invalid("Unexpected trailing staging data"));
    }
    stage.observation = stage.file().metadata().ok();
    boundary("verified");
    if !stage.directory.location_current() || !stage.directory.matches(&stage.name, stage.file()) {
        return Err(invalid("Save directory or staging object changed"));
    }
    let expected = hex_digest(&Sha256::digest(bytes));
    let staged_before = stage
        .observation
        .clone()
        .ok_or_else(|| invalid("Cannot inspect staged manuscript"))?;
    if !same_observation(&staged_before, &stage.file().metadata()?)
        || digest(stage.file_mut())? != expected
        || !same_observation(&staged_before, &stage.file().metadata()?)
    {
        return Err(invalid("Staged manuscript changed before publication"));
    }
    if let Some(file) = &mut original {
        let baseline = observed.as_ref().unwrap();
        if !stage.directory.matches(&name, file)
            || !same_observation(baseline, &file.metadata()?)
            || digest(file)? != expected_digest.unwrap()
            || !same_observation(baseline, &file.metadata()?)
        {
            return Err(invalid("Existing manuscript changed while saving"));
        }
    }
    if !stage.directory.location_current()
        || !stage.directory.matches(&stage.name, stage.file())
        || !same_observation(&staged_before, &stage.file().metadata()?)
    {
        return Err(invalid(
            "Staged manuscript or directory changed before replacement",
        ));
    }
    let replacing = original.is_some();
    #[cfg(windows)]
    let source_security = original
        .as_ref()
        .map(platform::security_snapshot)
        .transpose()?;
    #[cfg(windows)]
    let stage_identity = platform::identity_token(stage.file())?;
    #[cfg(windows)]
    {
        // ReplaceFileW requires the original and replacement data handles to
        // be closed, even when opened with FILE_SHARE_DELETE. The selected
        // directory stays pinned; verify the reopened file against this ID.
        drop(original.take());
        drop(stage.file.take());
    }
    stage.directory.publish(&stage.name, &name, replacing)?;
    stage.published = true;
    #[cfg(windows)]
    {
        let published = stage.directory.open_target(&name)?;
        if platform::identity_token(&published)? != stage_identity {
            return Err(invalid(
                "Published manuscript identity changed; keep the recovery checkpoint",
            ));
        }
        if let Some(security) = &source_security {
            stage
                .directory
                .restore_security(&name, stage_identity, security)?;
        }
        stage.file = Some(published);
    }
    boundary("published");
    let directory_synced = stage.directory.sync();
    let mut current = stage.directory.open_target(&name)?;
    if !stage.directory.matches(&name, stage.file()) || digest(&mut current)? != expected {
        return Err(invalid(
            "Published manuscript could not be verified; keep the recovery checkpoint",
        ));
    }
    boundary("complete");
    Ok(WriteReceipt {
        directory_synced,
        location_current: stage.directory.location_current(),
    })
}

#[cfg(not(test))]
fn boundary(_: &str) {}
#[cfg(test)]
fn boundary(phase: &str) {
    if std::env::var("OMI_SAVE_TEST_BOUNDARY").as_deref() == Ok(phase) {
        if let Some(marker) = std::env::var_os("OMI_SAVE_TEST_MARKER") {
            let file = File::create(marker).unwrap();
            file.sync_all().unwrap();
            loop {
                if std::env::var_os("OMI_SAVE_TEST_RELEASE").is_some_and(|p| Path::new(&p).exists())
                {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        }
    }
}

#[cfg(test)]
#[path = "native_existing_write_tests.rs"]
mod tests;
