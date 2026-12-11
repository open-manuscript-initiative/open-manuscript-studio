//! Independent desktop verification of the offline operator package store.
//! No WebView-controlled trust key or executable path; no package execution here.
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, DirBuilder, File, Metadata, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};

const MAX_MANIFEST: u64 = 16 * 1024 * 1024;
const MAX_FILES: usize = 60_000;
const MAX_FILE: u64 = 512 * 1024 * 1024;
const MAX_TOTAL: u64 = 4 * 1024 * 1024 * 1024;
const MAX_MODULE: u64 = 64 * 1024 * 1024;
const MAX_SEQUENCE: u64 = 9_007_199_254_740_991;
const STATE_FORMAT: &str = "omi-workstation-package-store/1";
const PACKAGE_FORMAT: &str = "omi-workstation-runtime-package/1";
const SPKI_PREFIX: &[u8] = &[0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00];

fn invalid() -> String { "Signed workstation package or store verification failed.".into() }
fn ensure(ok: bool) -> Result<(), String> { if ok { Ok(()) } else { Err(invalid()) } }

pub(super) fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}
fn hex(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn sequence(n: u64) -> bool { (1..=MAX_SEQUENCE).contains(&n) }

pub(super) fn decode_key(value: &str) -> Result<[u8; 32], String> {
    ensure(hex(value, 64))?;
    let mut key = [0; 32];
    for (i, byte) in key.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&value[2*i..2*i+2], 16).map_err(|_| invalid())?;
    }
    Ok(key)
}
pub(super) fn build_key() -> Result<[u8; 32], String> {
    decode_key(option_env!("OMI_WORKSTATION_PACKAGE_PUBLIC_KEY_HEX")
        .ok_or("This Studio build has no signed workstation package trust key.")?)
}
fn key_fingerprint(key: &[u8; 32]) -> String {
    let mut der = SPKI_PREFIX.to_vec();
    der.extend_from_slice(key);
    digest(&der)
}

pub(super) fn target() -> Result<&'static str, String> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => Ok("linux-x64"),
        ("windows", "x86_64") => Ok("windows-x64"),
        ("macos", "x86_64") => Ok("macos-x64"),
        ("macos", "aarch64") => Ok("macos-arm64"),
        _ => Err("Unsupported signed workstation package platform.".into()),
    }
}

fn ordinary(metadata: &Metadata) -> bool {
    if metadata.file_type().is_symlink() { return false; }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        // Reject all reparse points, not only symlinks recognized by Rust.
        if metadata.file_attributes() & 0x400 != 0 { return false; }
    }
    true
}
pub(super) fn directory(path: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(path).map_err(|_| invalid())?;
    ensure(ordinary(&metadata) && metadata.is_dir())
}
fn open_regular(path: &Path) -> Result<(File, Metadata), String> {
    let before = fs::symlink_metadata(path).map_err(|_| invalid())?;
    ensure(ordinary(&before) && before.is_file())?;
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(path).map_err(|_| invalid())?;
    let metadata = file.metadata().map_err(|_| invalid())?;
    ensure(ordinary(&metadata) && metadata.is_file() && metadata.len() == before.len())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        ensure(before.dev() == metadata.dev() && before.ino() == metadata.ino() && metadata.nlink() == 1)?;
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
            FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT};
        // SAFETY: integer-only output, valid owned handle.
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        ensure(unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } != 0)?;
        ensure(info.nNumberOfLinks == 1 &&
            info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT) == 0)?;
    }
    Ok((file, metadata))
}
fn read_bounded(path: &Path, max: u64) -> Result<Vec<u8>, String> {
    let (file, metadata) = open_regular(path)?;
    let len = metadata.len();
    ensure(len > 0 && len <= max)?;
    let mut bytes = Vec::new();
    file.take(len+1).read_to_end(&mut bytes).map_err(|_| invalid())?;
    ensure(bytes.len() as u64 == len)?;
    Ok(bytes)
}
fn names(path: &Path) -> Result<BTreeSet<String>, String> {
    directory(path)?;
    let mut result = BTreeSet::new();
    for entry in fs::read_dir(path).map_err(|_| invalid())? {
        let entry = entry.map_err(|_| invalid())?;
        let name = entry.file_name().into_string().map_err(|_| invalid())?;
        ensure(result.insert(name) && result.len() <= MAX_FILES)?;
    }
    Ok(result)
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Generation { id: String, sequence: u64 }

fn required_option<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where D: serde::Deserializer<'de>, T: Deserialize<'de> {
    Option::<T>::deserialize(deserializer)
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct State {
    format: String, target: String, module_sha256: String, key_sha256: String, high_water: u64,
    #[serde(deserialize_with = "required_option")]
    current: Option<Generation>,
    #[serde(deserialize_with = "required_option")]
    previous: Option<Generation>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    format: String, approval: String, source_sha: String, target: String,
    release_sequence: u64, module_sha256: String, files: Vec<Entry>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry { path: String, bytes: u64, sha256: String, executable: bool }

fn portable_path(path: &str) -> bool {
    !path.is_empty() && path.len() <= 512 && path.split('/').all(|part| {
        if part.is_empty() || part.len() > 128 || part.starts_with(' ') ||
            part.ends_with(' ') || part.ends_with('.') ||
            !part.bytes().all(|b| b.is_ascii_alphanumeric() || b"_@.+ -".contains(&b)) {
            return false;
        }
        let stem = part.split('.').next().unwrap_or("").to_ascii_lowercase();
        !matches!(stem.as_str(), "con" | "prn" | "aux" | "nul") &&
            !(stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt")) &&
                (b'1'..=b'9').contains(&stem.as_bytes()[3]))
    })
}

fn remember(casing: &mut BTreeMap<String, String>, path: &str) -> Result<(), String> {
    let key = path.to_ascii_lowercase();
    if let Some(old) = casing.get(&key) { ensure(old == path)?; }
    else { casing.insert(key, path.to_owned()); }
    Ok(())
}
fn index(manifest: &Manifest, runtime: &str, module_digest: &str) -> Result<(BTreeMap<String, usize>, BTreeSet<String>), String> {
    ensure((4..=MAX_FILES).contains(&manifest.files.len()))?;
    let mut files = BTreeMap::new();
    let mut dirs = BTreeSet::new();
    let mut casing = BTreeMap::new();
    let mut total = 0u64;
    for (i, entry) in manifest.files.iter().enumerate() {
        ensure(portable_path(&entry.path) && entry.bytes <= MAX_FILE && hex(&entry.sha256, 64))?;
        total = total.checked_add(entry.bytes).ok_or_else(invalid)?;
        ensure(total <= MAX_TOTAL && files.insert(entry.path.clone(), i).is_none())?;
        remember(&mut casing, &entry.path)?;
        for (offset, _) in entry.path.match_indices('/') {
            let path = &entry.path[..offset];
            remember(&mut casing, path)?;
            dirs.insert(path.to_owned());
            ensure(dirs.len() <= MAX_FILES)?;
        }
    }
    ensure(dirs.iter().all(|path| !files.contains_key(path)))?;
    let get = |name: &str| files.get(name).map(|i| &manifest.files[*i]);
    ensure(get(runtime).is_some_and(|e| e.executable && (1..=256*1024*1024).contains(&e.bytes)))?;
    ensure(get("workstation.mjs").is_some_and(|e| !e.executable && e.sha256 == module_digest &&
        (1..=MAX_MODULE).contains(&e.bytes)))?;
    ensure(["LICENSES.txt", "sbom.cdx.json"].iter().all(|name|
        get(name).is_some_and(|e| !e.executable && e.bytes > 0)))?;
    ensure(get(if runtime == "node" { "node.exe" } else { "node" }).is_none())?;
    Ok((files, dirs))
}

pub(super) fn path_present(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err(invalid()),
    }
}

pub(super) fn ensure_store_parent(path: &Path) -> Result<(), String> {
    if !path_present(path)? {
        match private_directory(path, false) {
            Ok(()) => (),
            Err(_) if path_present(path)? => (),
            Err(error) => return Err(error),
        }
    }
    directory(path)
}

fn private_directory(path: &Path, recursive: bool) -> Result<(), String> {
    let mut builder = DirBuilder::new();
    builder.recursive(recursive);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path).map_err(|_| invalid())
}

fn new_file(path: &Path) -> Result<File, String> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path).map_err(|_| invalid())
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = new_file(path)?;
    file.write_all(bytes).map_err(|_| invalid())?;
    file.sync_all().map_err(|_| invalid())
}

// Copy only a manifest-listed regular source into a private fresh stage.
// Hash exactly the bytes written; never execute or copy source permissions.
fn transfer_entry(path: &Path, entry: &Entry, destination: Option<&Path>) -> Result<(), String> {
    let (file, metadata) = open_regular(path)?;
    ensure(metadata.len() == entry.bytes)?;
    #[cfg(unix)]
    if destination.is_none() {
        use std::os::unix::fs::PermissionsExt;
        ensure((metadata.permissions().mode() & 0o111 != 0) == entry.executable)?;
    }
    let mut output = if let Some(path) = destination {
        private_directory(path.parent().ok_or_else(invalid)?, true)?;
        Some(new_file(path)?)
    } else { None };
    let mut reader = file.take(entry.bytes + 1);
    let mut count = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    let mut hash = Sha256::new();
    loop {
        let n = reader.read(&mut buffer).map_err(|_| invalid())?;
        if n == 0 { break; }
        count += n as u64;
        ensure(count <= entry.bytes)?;
        hash.update(&buffer[..n]);
        if let Some(output) = output.as_mut() {
            output.write_all(&buffer[..n]).map_err(|_| invalid())?;
        }
    }
    let actual: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    ensure(count == entry.bytes && actual == entry.sha256)?;
    if let Some(output) = output {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            output.set_permissions(fs::Permissions::from_mode(if entry.executable { 0o700 } else { 0o600 }))
                .map_err(|_| invalid())?;
        }
        output.sync_all().map_err(|_| invalid())?;
    }
    Ok(())
}

fn transfer_payload(payload: &Path, manifest: &Manifest, runtime: &str, module_digest: &str,
    destination: Option<&Path>) -> Result<(), String> {
    let (files, dirs) = index(manifest, runtime, module_digest)?;
    directory(payload)?;
    let mut pending = vec![(payload.to_path_buf(), String::new())];
    let mut seen_files = BTreeSet::new();
    let mut seen_dirs = BTreeSet::new();
    while let Some((base, prefix)) = pending.pop() {
        for name in names(&base)? {
            let path = if prefix.is_empty() { name.clone() } else { format!("{prefix}/{name}") };
            let full = base.join(name);
            let meta = fs::symlink_metadata(&full).map_err(|_| invalid())?;
            ensure(ordinary(&meta))?;
            if meta.is_dir() {
                ensure(dirs.contains(&path) && seen_dirs.insert(path.clone()))?;
                pending.push((full, path));
            } else {
                ensure(meta.is_file() && seen_files.insert(path.clone()))?;
                let entry = files.get(&path).ok_or_else(invalid)?;
                let target = destination.map(|root| root.join(&path));
                transfer_entry(&full, &manifest.files[*entry], target.as_deref())?;
            }
        }
    }
    ensure(seen_files.len() == files.len() && seen_dirs == dirs)
}

/// Cooperates with the offline JS store. The lock is held from before reading
/// state until the owned Node child has been killed and reaped. A crash leaves
/// an explicit operator recovery lock rather than permitting an unsafe update.
pub(super) struct StoreLease { path: PathBuf, file: Option<File>, remove_on_drop: bool }
impl StoreLease {
    fn acquire(root: &Path) -> Result<Self, String> {
        directory(root)?;
        let path = root.join(".transaction.lock");
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let file = options.open(&path).map_err(|_| "Workstation package store is busy or unavailable.")?;
        let mut lease = Self { path, file: Some(file), remove_on_drop: true };
        let handle = lease.file.as_mut().ok_or_else(invalid)?;
        handle.write_all(b"omi-native-workstation-running\n").map_err(|_| invalid())?;
        handle.sync_all().map_err(|_| invalid())?;
        Ok(lease)
    }
    // A failed process shutdown is not evidence that the store is idle.
    // Close our handle but leave the persistent marker for operator review.
    pub(super) fn retain_on_disk(mut self) { self.remove_on_drop = false; }
}
impl Drop for StoreLease {
    fn drop(&mut self) {
        drop(self.file.take());
        if self.remove_on_drop { let _ = fs::remove_file(&self.path); }
    }
}

pub(super) struct VerifiedPackage {
    pub(super) home: PathBuf,
    pub(super) node: PathBuf,
    pub(super) node_sha256: String,
    pub(super) sequence: u64,
    pub(super) lease: StoreLease,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PackageStatus {
    pub(super) initialized: bool,
    pub(super) current_sequence: Option<u64>,
    pub(super) previous_sequence: Option<u64>,
    pub(super) high_water: u64,
}

fn empty_status() -> PackageStatus {
    PackageStatus { initialized: false, current_sequence: None, previous_sequence: None, high_water: 0 }
}
fn status(state: &State) -> PackageStatus {
    PackageStatus { initialized: true,
        current_sequence: state.current.as_ref().map(|g| g.sequence),
        previous_sequence: state.previous.as_ref().map(|g| g.sequence),
        high_water: state.high_water }
}
fn binding(module: &[u8]) -> Result<(&'static str, String), String> {
    ensure(!module.is_empty() && module.len() as u64 <= MAX_MODULE)?;
    Ok((target()?, digest(module)))
}
fn runtime_name() -> &'static str { if cfg!(target_os = "windows") { "node.exe" } else { "node" } }

fn canonical_directory(path: &Path) -> Result<PathBuf, String> {
    ensure(path.is_absolute())?;
    directory(path)?;
    fs::canonicalize(path).map_err(|_| invalid())
}
fn valid_generation(g: &Generation) -> bool { hex(&g.id, 64) && sequence(g.sequence) }

fn read_state(root: &Path, key: &[u8;32], module_digest: &str, expected_target: &str) -> Result<State, String> {
    directory(&root.join("packages"))?;
    let state: State = serde_json::from_slice(&read_bounded(&root.join("state.json"), 64*1024)?)
        .map_err(|_| invalid())?;
    ensure(state.format == STATE_FORMAT && state.target == expected_target &&
        state.module_sha256 == module_digest && state.key_sha256 == key_fingerprint(key) &&
        state.high_water <= MAX_SEQUENCE)?;
    if let Some(current) = &state.current {
        ensure(valid_generation(current) && current.sequence <= state.high_water)?;
        if let Some(previous) = &state.previous {
            ensure(valid_generation(previous) && previous.sequence < current.sequence &&
                previous.id != current.id)?;
        }
    } else {
        ensure(state.high_water == 0 && state.previous.is_none())?;
    }
    Ok(state)
}

struct SignedManifest { id: String, manifest: Manifest, bytes: Vec<u8>, signature: Vec<u8> }
fn read_signed_manifest(root: &Path, key: &[u8;32], module_digest: &str, expected_target: &str)
    -> Result<SignedManifest, String> {
    ensure(names(root)? == BTreeSet::from(["manifest.json".into(), "manifest.sig".into(), "payload".into()]))?;
    let bytes = read_bounded(&root.join("manifest.json"), MAX_MANIFEST)?;
    let signature = read_bounded(&root.join("manifest.sig"), 64)?;
    parse_signed_manifest(bytes, signature, key, module_digest, expected_target)
}
fn parse_signed_manifest(bytes: Vec<u8>, signature: Vec<u8>, key: &[u8;32], module_digest: &str,
    expected_target: &str) -> Result<SignedManifest, String> {
    ensure(!bytes.is_empty() && bytes.len() as u64 <= MAX_MANIFEST && signature.len() == 64)?;
    UnparsedPublicKey::new(&ED25519, key).verify(&bytes, &signature).map_err(|_| invalid())?;
    let manifest: Manifest = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    ensure(manifest.format == PACKAGE_FORMAT && manifest.approval == "approved-for-distribution" &&
        hex(&manifest.source_sha, 40) && manifest.target == expected_target &&
        manifest.module_sha256 == module_digest && sequence(manifest.release_sequence))?;
    index(&manifest, runtime_name(), module_digest)?;
    Ok(SignedManifest { id: digest(&bytes), manifest, bytes, signature })
}
fn verify_generation(root: &Path, generation: &Generation, key: &[u8;32], module_digest: &str,
    expected_target: &str) -> Result<SignedManifest, String> {
    ensure(valid_generation(generation))?;
    let packages = root.join("packages");
    directory(&packages)?;
    let slot = packages.join(&generation.id);
    let signed = read_signed_manifest(&slot, key, module_digest, expected_target)?;
    ensure(signed.id == generation.id && signed.manifest.release_sequence == generation.sequence)?;
    transfer_payload(&slot.join("payload"), &signed.manifest, runtime_name(), module_digest, None)?;
    Ok(signed)
}
fn verify_state_generations(root: &Path, state: &State, key: &[u8;32], module_digest: &str,
    expected_target: &str) -> Result<(), String> {
    for generation in [state.current.as_ref(), state.previous.as_ref()].into_iter().flatten() {
        verify_generation(root, generation, key, module_digest, expected_target)?;
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Selection {
    current: Option<Generation>,
    previous: Option<Generation>,
    high_water: u64,
}
impl Selection {
    pub(super) fn current(&self) -> Option<u64> { self.current.as_ref().map(|g| g.sequence) }
    pub(super) fn previous(&self) -> Option<u64> { self.previous.as_ref().map(|g| g.sequence) }
    pub(super) fn high_water(&self) -> u64 { self.high_water }
}
fn selection(state: &State) -> Selection {
    Selection { current: state.current.clone(), previous: state.previous.clone(), high_water: state.high_water }
}
/// Lightweight selection metadata, not a payload verification claim.
pub(super) fn inspect_selection(root: &Path, key: &[u8;32], module: &[u8]) -> Result<Selection, String> {
    let (target, module_digest) = binding(module)?;
    let root = canonical_directory(root)?;
    let _lease = StoreLease::acquire(&root)?;
    Ok(selection(&read_state(&root, key, &module_digest, target)?))
}

pub(super) struct InstallOffer { id: String, pub(super) sequence: u64, pub(super) bytes: u64 }
pub(super) fn review_candidate(source: &Path, key: &[u8;32], module: &[u8], archive: bool)
    -> Result<InstallOffer, String> {
    let (target, module_digest) = binding(module)?;
    ensure(source.is_absolute())?;
    let (signed, bytes) = if archive {
        let (file, signed) = read_archive(source, key, &module_digest, target)?;
        (signed, file.metadata().map_err(|_| invalid())?.len())
    } else {
        let source = canonical_directory(source)?;
        let signed = read_signed_manifest(&source, key, &module_digest, target)?;
        let bytes = signed.manifest.files.iter().map(|entry| entry.bytes).sum();
        (signed, bytes)
    };
    Ok(InstallOffer { id: signed.id, sequence: signed.manifest.release_sequence, bytes })
}

fn empty_state(key: &[u8;32], module_digest: &str, target: &str) -> State {
    State { format: STATE_FORMAT.into(), target: target.into(), module_sha256: module_digest.into(),
        key_sha256: key_fingerprint(key), high_water: 0, current: None, previous: None }
}

// The native tempfile and JS mkdtemp stages share a six-character
// alphanumeric suffix. Restrict cleanup to the reserved transaction names;
// do not touch unknown entries, content-addressed slots, or links.
fn temporary_name(name: &str, prefix: &str) -> bool {
    name.strip_prefix(prefix).is_some_and(|suffix|
        suffix.len() == 6 && suffix.bytes().all(|b| b.is_ascii_alphanumeric()))
}

// Bind sibling debris to the selected store's exact filename in its
// canonical parent. Legacy unscoped stages are deliberately never collected.
fn sibling_prefix(root: &Path, kind: &str) -> Result<String, String> {
    let name = root.file_name().ok_or_else(invalid)?;
    Ok(format!(".omi-{kind}-{}-", digest(name.as_encoded_bytes())))
}

fn clean_sibling_stages(parent: &Path, prefix: &str) -> Result<(), String> {
    directory(parent)?;
    for entry in fs::read_dir(parent).map_err(|_| invalid())? {
        let entry = entry.map_err(|_| invalid())?;
        let name = entry.file_name();
        if !name.to_str().is_some_and(|s| temporary_name(s, prefix)) { continue; }
        let metadata = fs::symlink_metadata(entry.path()).map_err(|_| invalid())?;
        if ordinary(&metadata) && metadata.is_dir() {
            fs::remove_dir_all(entry.path()).map_err(|_| invalid())?;
        }
    }
    Ok(())
}

// The kernel-owned download lock cannot outlive its process. Never unlink
// its stable lock file: another process may already have it open. It is
// independent of the persistent store/parent transaction lease, because a
// processor can outlive Studio but cannot own a download archive.
pub(super) struct DownloadStage {
    // Drop the temporary directory before releasing the file lock.
    directory: tempfile::TempDir,
    _lock: File,
}
impl DownloadStage {
    pub(super) fn path(&self) -> &Path { self.directory.path() }
}

pub(super) fn prepare_download_stage(root: &Path) -> Result<DownloadStage, String> {
    ensure(root.is_absolute())?;
    let parent = canonical_directory(root.parent().ok_or_else(invalid)?)?;
    let prefix = sibling_prefix(root, "download")?;
    let lock_path = parent.join(format!("{prefix}lock"));
    let lock = if path_present(&lock_path)? {
        open_regular(&lock_path)?.0
    } else {
        // A concurrent creator may win. Fail closed; a later explicit
        // operation can retry without ever replacing the lock inode.
        new_file(&lock_path)?
    };
    lock.try_lock().map_err(|_| "Workstation package download staging is busy or unavailable.".to_string())?;
    clean_sibling_stages(&parent, &prefix)?;
    let directory = tempfile::Builder::new().prefix(&prefix).tempdir_in(&parent).map_err(|_| invalid())?;
    Ok(DownloadStage { directory, _lock: lock })
}

fn state_temporary_name(name: &str) -> bool {
    if temporary_name(name, ".state-") { return true; }
    // The offline JS writer uses a lowercase random UUID followed by .tmp.
    let Some(uuid) = name.strip_prefix(".state-").and_then(|s| s.strip_suffix(".tmp")) else {
        return false;
    };
    uuid.len() == 36 && uuid.bytes().enumerate().all(|(i, b)|
        if [8, 13, 18, 23].contains(&i) { b == b'-' }
        else { b.is_ascii_digit() || (b'a'..=b'f').contains(&b) })
}

/// Called only after taking the cooperating store lease and verifying the
/// state and both referenced generations. Never recovers a stale lock, resets
/// state, promotes an orphan slot, or touches a sibling store/download.
fn clean_interrupted_transaction(root: &Path) -> Result<(), String> {
    let packages = root.join("packages");
    for (parent, stages) in [(root, false), (packages.as_path(), true)] {
        directory(parent)?;
        for entry in fs::read_dir(parent).map_err(|_| invalid())? {
            let entry = entry.map_err(|_| invalid())?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue; };
            let candidate = if stages { temporary_name(name, ".stage-") }
                else { state_temporary_name(name) };
            if !candidate { continue; }
            let metadata = fs::symlink_metadata(entry.path()).map_err(|_| invalid())?;
            if !ordinary(&metadata) { continue; }
            // remove_dir_all does not follow directory symlinks. As with all
            // store transactions, hostile same-user filesystem races are
            // outside the private-store/cooperative-lock trust boundary.
            if stages && metadata.is_dir() {
                fs::remove_dir_all(entry.path()).map_err(|_| invalid())?;
            } else if !stages && metadata.is_file() {
                fs::remove_file(entry.path()).map_err(|_| invalid())?;
            }
        }
    }
    Ok(())
}

/// Both directory and single-file first installs publish a whole verified
/// store only on success. A preexisting damaged store is never reset.
fn with_install_root(root: &Path, key: &[u8;32], module_digest: &str, target: &str,
    expected_high_water: u64, expected_current: Option<u64>, action: impl FnOnce(&Path, &mut State) -> Result<PackageStatus, String>)
    -> Result<PackageStatus, String> {
    ensure(root.is_absolute())?;
    let parent = canonical_directory(root.parent().ok_or_else(invalid)?)?;
    let root = parent.join(root.file_name().ok_or_else(invalid)?);
    if path_present(&root)? {
        directory(&root)?;
        let _lease = StoreLease::acquire(&root)?;
        let mut state = read_state(&root, key, module_digest, target)?;
        ensure(state.high_water == expected_high_water && status(&state).current_sequence == expected_current)?;
        verify_state_generations(&root, &state, key, module_digest, target)?;
        clean_interrupted_transaction(&root)?;
        return action(&root, &mut state);
    }
    ensure(expected_high_water == 0 && expected_current.is_none())?;
    let _parent_lease = StoreLease::acquire(&parent)?;
    ensure(!path_present(&root)?)?;
    let prefix = sibling_prefix(&root, "initial")?;
    clean_sibling_stages(&parent, &prefix)?;
    let stage = tempfile::Builder::new().prefix(&prefix).tempdir_in(&parent).map_err(|_| invalid())?;
    private_directory(&stage.path().join("packages"), false)?;
    let mut state = empty_state(key, module_digest, target);
    write_new(&stage.path().join("state.json"), &serde_json::to_vec(&state).map_err(|_| invalid())?)?;
    let result = action(stage.path(), &mut state)?;
    ensure(!path_present(&root)?)?;
    fs::rename(stage.path(), &root).map_err(|_| invalid())?;
    Ok(result)
}

/// A new store must have a new directory. Never reset an existing or partial
/// store (including one whose state file is missing) or lower its high-water.
pub(super) fn initialize_store(root: &Path, key: &[u8;32], module: &[u8]) -> Result<PackageStatus, String> {
    let (expected_target, module_digest) = binding(module)?;
    ensure(root.is_absolute())?;
    let parent = root.parent().ok_or_else(invalid)?;
    directory(parent)?;
    let parent = canonical_directory(parent)?;
    let root = parent.join(root.file_name().ok_or_else(invalid)?);
    let _parent_lease = StoreLease::acquire(&parent)?;
    ensure(!path_present(&root)?)?;
    let prefix = sibling_prefix(&root, "initial")?;
    clean_sibling_stages(&parent, &prefix)?;
    let stage = tempfile::Builder::new().prefix(&prefix).tempdir_in(&parent).map_err(|_| invalid())?;
    private_directory(&stage.path().join("packages"), false)?;
    let state = empty_state(key, &module_digest, expected_target);
    write_new(&stage.path().join("state.json"), &serde_json::to_vec(&state).map_err(|_| invalid())?)?;
    ensure(!path_present(&root)?)?;
    fs::rename(stage.path(), &root).map_err(|_| invalid())?;
    Ok(status(&state))
}

// Diagnostic categories are fixed, non-sensitive codes. A lock marker is
// evidence of possible ownership, NOT evidence of a stale or dead process.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum InspectionFailure { Locked, ParentLocked, Invalid, Integrity }
impl InspectionFailure {
    pub(super) fn summary(self) -> &'static str {
        match self {
            Self::Locked => "locked",
            Self::ParentLocked => "parent-locked",
            Self::Invalid => "invalid",
            Self::Integrity => "integrity-failed",
        }
    }
    fn code(self) -> String {
        match self {
            Self::Locked => "WORKSTATION_STORE_LOCKED",
            Self::ParentLocked => "WORKSTATION_STORE_PARENT_LOCKED",
            Self::Invalid => "WORKSTATION_STORE_INVALID",
            Self::Integrity => "WORKSTATION_STORE_INTEGRITY_FAILED",
        }.into()
    }
}

fn inspect_state(root: &Path, key: &[u8;32], module: &[u8], full: bool)
    -> Result<Option<State>, InspectionFailure> {
    use InspectionFailure::*;
    let (target, module_digest) = binding(module).map_err(|_| Invalid)?;
    ensure(root.is_absolute()).map_err(|_| Invalid)?;
    if !path_present(root).map_err(|_| Invalid)? {
        let parent = root.parent().ok_or(Invalid)?;
        if path_present(parent).map_err(|_| Invalid)? {
            directory(parent).map_err(|_| Invalid)?;
            if path_present(&parent.join(".transaction.lock")).map_err(|_| Invalid)? {
                return Err(ParentLocked);
            }
        }
        // Check the destination again; an independent initial install may
        // have completed between the observations. These are snapshots only.
        if !path_present(root).map_err(|_| Invalid)? { return Ok(None); }
    }
    let root = canonical_directory(root).map_err(|_| Invalid)?;
    let _lease = StoreLease::acquire(&root).map_err(|_| {
        if path_present(&root.join(".transaction.lock")).unwrap_or(false) { Locked } else { Invalid }
    })?;
    let state = read_state(&root, key, &module_digest, target).map_err(|_| Invalid)?;
    if full {
        verify_state_generations(&root, &state, key, &module_digest, target).map_err(|_| Integrity)?;
    }
    Ok(Some(state))
}

/// Lightweight metadata snapshot for capability display. No signature or
/// payload verification claim. Launch/install still reverify independently.
pub(super) fn inspect_metadata(root: &Path, key: &[u8;32], module: &[u8])
    -> Result<Option<Selection>, InspectionFailure> {
    Ok(inspect_state(root, key, module, false)?.as_ref().map(selection))
}

/// Full verification on explicit inspection. No path, trust key, manifest
/// contents or local file names cross IPC.
pub(super) fn inspect_store(root: &Path, key: &[u8;32], module: &[u8]) -> Result<PackageStatus, String> {
    Ok(inspect_state(root, key, module, true).map_err(InspectionFailure::code)?
        .as_ref().map(status).unwrap_or_else(empty_status))
}

// A synced same-directory temporary file and atomic replacement form the
// sole activation commit point. Never truncate/delete the current pointer.
// Power-loss durability remains filesystem/platform dependent.
fn publish_state(root: &Path, state: &State) -> Result<(), String> {
    let mut staged = tempfile::Builder::new().prefix(".state-").tempfile_in(root).map_err(|_| invalid())?;
    let bytes = serde_json::to_vec(state).map_err(|_| invalid())?;
    staged.write_all(&bytes).map_err(|_| invalid())?;
    staged.as_file().sync_all().map_err(|_| invalid())?;
    staged.persist(root.join("state.json")).map_err(|_| invalid())?;
    Ok(())
}

/// Install a directory selected through the native picker. Source permissions
/// are ignored, executable modes come only from the verified signed manifest.
/// No network, archive extraction, package hooks or subprocesses.
pub(super) fn install_package(root: &Path, source: &Path, key: &[u8;32], module: &[u8],
    expected_high_water: u64, expected_current: Option<u64>) -> Result<PackageStatus, String> {
    install_package_confirmed(root, source, key, module, expected_high_water, expected_current, None)
}

pub(super) fn install_package_confirmed(root: &Path, source: &Path, key: &[u8;32], module: &[u8],
    expected_high_water: u64, expected_current: Option<u64>, offer: Option<&InstallOffer>) -> Result<PackageStatus, String> {
    let (expected_target, module_digest) = binding(module)?;
    ensure(root.is_absolute())?;
    let parent = canonical_directory(root.parent().ok_or_else(invalid)?)?;
    let root = parent.join(root.file_name().ok_or_else(invalid)?);
    let source = canonical_directory(source)?;
    ensure(!source.starts_with(&root) && !root.starts_with(&source))?;
    let signed = read_signed_manifest(&source, key, &module_digest, expected_target)?;
    if let Some(offer) = offer {
        ensure(signed.id == offer.id && signed.manifest.release_sequence == offer.sequence)?;
    }
    with_install_root(&root, key, &module_digest, expected_target, expected_high_water, expected_current,
        |root, state| commit_package(root, state, &signed, key, &module_digest, expected_target,
            |stage| stage_package(&source, stage, &signed, key, &module_digest, expected_target)))
}

const ARCHIVE_MAGIC: &[u8;8] = b"OMIWS001";
const ARCHIVE_HEADER: u64 = 12;
const SIGNATURE_BYTES: u64 = 64;

/// The transport contains no independently supplied paths or compression.
/// Verify the existing signed manifest before allocating or copying payload.
fn read_archive(source: &Path, key: &[u8;32], module_digest: &str, expected_target: &str)
    -> Result<(File, SignedManifest), String> {
    let (mut file, meta) = open_regular(source)?;
    ensure(meta.len() >= ARCHIVE_HEADER + SIGNATURE_BYTES + 1 &&
        meta.len() <= ARCHIVE_HEADER + SIGNATURE_BYTES + MAX_MANIFEST + MAX_TOTAL)?;
    let mut header = [0u8;12];
    file.read_exact(&mut header).map_err(|_| invalid())?;
    ensure(&header[..8] == ARCHIVE_MAGIC)?;
    let len = u32::from_be_bytes(header[8..12].try_into().map_err(|_| invalid())?) as u64;
    ensure(len > 0 && len <= MAX_MANIFEST &&
        ARCHIVE_HEADER + len + SIGNATURE_BYTES <= meta.len())?;
    let mut bytes = vec![0; len as usize];
    let mut signature = vec![0; SIGNATURE_BYTES as usize];
    file.read_exact(&mut bytes).map_err(|_| invalid())?;
    file.read_exact(&mut signature).map_err(|_| invalid())?;
    let signed = parse_signed_manifest(bytes, signature, key, module_digest, expected_target)?;
    let total = signed.manifest.files.iter().try_fold(0u64, |sum, entry| sum.checked_add(entry.bytes))
        .ok_or_else(invalid)?;
    ensure(total <= MAX_TOTAL && meta.len() == ARCHIVE_HEADER + len + SIGNATURE_BYTES + total)?;
    Ok((file, signed))
}

fn stage_archive(mut input: File, stage: &Path, signed: &SignedManifest, key: &[u8;32],
    module_digest: &str, expected_target: &str, expected_archive_sha: Option<&str>) -> Result<(), String> {
    // Bind the entire transport to the independently signed catalog while
    // copying from the same open handle used to read its signed manifest.
    let mut transport = Sha256::new();
    transport.update(ARCHIVE_MAGIC);
    transport.update((signed.bytes.len() as u32).to_be_bytes());
    transport.update(&signed.bytes);
    transport.update(&signed.signature);
    write_new(&stage.join("manifest.json"), &signed.bytes)?;
    write_new(&stage.join("manifest.sig"), &signed.signature)?;
    let payload = stage.join("payload");
    private_directory(&payload, false)?;
    let mut buffer = [0u8; 64*1024];
    // Paths, lengths and order all come from the already verified manifest.
    for entry in &signed.manifest.files {
        let path = payload.join(&entry.path);
        private_directory(path.parent().ok_or_else(invalid)?, true)?;
        let mut output = new_file(&path)?;
        let mut remaining = entry.bytes;
        let mut hash = Sha256::new();
        while remaining != 0 {
            let count = remaining.min(buffer.len() as u64) as usize;
            input.read_exact(&mut buffer[..count]).map_err(|_| invalid())?;
            hash.update(&buffer[..count]);
            transport.update(&buffer[..count]);
            output.write_all(&buffer[..count]).map_err(|_| invalid())?;
            remaining -= count as u64;
        }
        let actual: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        ensure(actual == entry.sha256)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            output.set_permissions(fs::Permissions::from_mode(if entry.executable { 0o700 } else { 0o600 }))
                .map_err(|_| invalid())?;
        }
        output.sync_all().map_err(|_| invalid())?;
    }
    // Reject even a single appended byte, including growth during transfer.
    ensure(input.read(&mut buffer[..1]).map_err(|_| invalid())? == 0)?;
    if let Some(expected) = expected_archive_sha {
        let actual: String = transport.finalize().iter().map(|b| format!("{b:02x}")).collect();
        ensure(actual == expected)?;
    }
    let checked = read_signed_manifest(stage, key, module_digest, expected_target)?;
    ensure(checked.id == signed.id)?;
    transfer_payload(&payload, &checked.manifest, runtime_name(), module_digest, None)
}

/// Explicit single-file installation; no auto-download and no execution.
pub(super) fn install_archive(root: &Path, source: &Path, key: &[u8;32], module: &[u8],
    expected_high_water: u64, expected_current: Option<u64>) -> Result<PackageStatus, String> {
    install_archive_checked(root, source, key, module, expected_high_water, expected_current, None)
}

pub(super) fn install_archive_confirmed(root: &Path, source: &Path, key: &[u8;32], module: &[u8],
    expected_high_water: u64, expected_current: Option<u64>, offer: &InstallOffer) -> Result<PackageStatus, String> {
    install_archive_inner(root, source, key, module, expected_high_water, expected_current, None, Some(offer))
}

pub(super) struct ArchiveExpectation<'a> {
    pub(super) manifest_sha256: &'a str,
    pub(super) archive_sha256: &'a str,
    pub(super) source_sha: &'a str,
    pub(super) release_sequence: u64,
    pub(super) bytes: u64,
}

pub(super) fn install_archive_checked(root: &Path, source: &Path, key: &[u8;32], module: &[u8],
    expected_high_water: u64, expected_current: Option<u64>, expected: Option<ArchiveExpectation<'_>>)
    -> Result<PackageStatus, String> {
    install_archive_inner(root, source, key, module, expected_high_water, expected_current, expected, None)
}

fn install_archive_inner(root: &Path, source: &Path, key: &[u8;32], module: &[u8],
    expected_high_water: u64, expected_current: Option<u64>, expected: Option<ArchiveExpectation<'_>>,
    offer: Option<&InstallOffer>) -> Result<PackageStatus, String> {
    let (expected_target, module_digest) = binding(module)?;
    ensure(root.is_absolute() && source.is_absolute())?;
    let parent = canonical_directory(root.parent().ok_or_else(invalid)?)?;
    let root = parent.join(root.file_name().ok_or_else(invalid)?);
    let meta = fs::symlink_metadata(source).map_err(|_| invalid())?;
    ensure(ordinary(&meta) && meta.is_file())?;
    let source = fs::canonicalize(source).map_err(|_| invalid())?;
    ensure(!source.starts_with(&root))?;
    let (input, signed) = read_archive(&source, key, &module_digest, expected_target)?;
    if let Some(offer) = offer {
        ensure(signed.id == offer.id && signed.manifest.release_sequence == offer.sequence &&
            input.metadata().map_err(|_| invalid())?.len() == offer.bytes)?;
    }
    if let Some(expected) = &expected {
        ensure(signed.id == expected.manifest_sha256 &&
            signed.manifest.source_sha == expected.source_sha &&
            signed.manifest.release_sequence == expected.release_sequence &&
            input.metadata().map_err(|_| invalid())?.len() == expected.bytes)?;
    }
    with_install_root(&root, key, &module_digest, expected_target, expected_high_water, expected_current,
        |root, state| commit_package(root, state, &signed, key, &module_digest, expected_target,
            |stage| stage_archive(input, stage, &signed, key, &module_digest, expected_target,
                expected.as_ref().map(|e| e.archive_sha256))))
}

fn commit_package(root: &Path, state: &mut State, signed: &SignedManifest, key: &[u8;32],
    module_digest: &str, expected_target: &str, stage_input: impl FnOnce(&Path) -> Result<(), String>)
    -> Result<PackageStatus, String> {
    let generation = Generation { id: signed.id.clone(), sequence: signed.manifest.release_sequence };
    if generation.sequence <= state.high_water {
        return Err("Workstation package is not newer than the local high-water mark.".into());
    }
    let packages = root.join("packages");
    let slot = packages.join(&generation.id);
    // Always verify the chosen input, even when reusing an existing orphan.
    let stage = tempfile::Builder::new().prefix(".stage-").tempdir_in(&packages).map_err(|_| invalid())?;
    stage_input(stage.path())?;
    match fs::symlink_metadata(&slot) {
        Ok(_) => { verify_generation(root, &generation, key, module_digest, expected_target)?; }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            fs::rename(stage.path(), &slot).map_err(|_| invalid())?;
        }
        Err(_) => return Err(invalid()),
    }
    state.high_water = generation.sequence;
    state.previous = state.current.take();
    state.current = Some(generation);
    publish_state(root, state)?;
    Ok(status(state))
}
fn stage_package(source: &Path, stage: &Path, signed: &SignedManifest, key: &[u8;32],
    module_digest: &str, expected_target: &str) -> Result<(), String> {
    write_new(&stage.join("manifest.json"), &signed.bytes)?;
    write_new(&stage.join("manifest.sig"), &signed.signature)?;
    let payload = stage.join("payload");
    private_directory(&payload, false)?;
    transfer_payload(&source.join("payload"), &signed.manifest, runtime_name(), module_digest, Some(&payload))?;
    let checked = read_signed_manifest(stage, key, module_digest, expected_target)?;
    ensure(checked.id == signed.id)?;
    transfer_payload(&payload, &checked.manifest, runtime_name(), module_digest, None)
}

/// Explicit one-generation rollback, bound to the exact status confirmed
/// by the user. Recheck both generations under the cooperative lease.
pub(super) fn rollback_store(root: &Path, key: &[u8;32], module: &[u8],
    expected_current: u64, expected_previous: u64, expected_high_water: u64) -> Result<PackageStatus, String> {
    let offer = inspect_selection(root, key, module)?;
    ensure(offer.current() == Some(expected_current) && offer.previous() == Some(expected_previous) &&
        offer.high_water() == expected_high_water)?;
    rollback_selected(root, key, module, &offer)
}

pub(super) fn rollback_selected(root: &Path, key: &[u8;32], module: &[u8], offer: &Selection)
    -> Result<PackageStatus, String> {
    let (expected_target, module_digest) = binding(module)?;
    let root = canonical_directory(root)?;
    let _lease = StoreLease::acquire(&root)?;
    let mut state = read_state(&root, key, &module_digest, expected_target)?;
    ensure(selection(&state) == *offer && state.current.is_some() && state.previous.is_some())?;
    verify_state_generations(&root, &state, key, &module_digest, expected_target)?;
    clean_interrupted_transaction(&root)?;
    state.current = state.previous.take();
    // high_water intentionally remains unchanged.
    publish_state(&root, &state)?;
    Ok(status(&state))
}

/// No caller-supplied key in production. The caller supplies the compile-time
/// public key and embedded module bytes; tests inject ephemeral fixture keys.
pub(super) fn open_active(root: &Path, key: &[u8;32], module: &[u8]) -> Result<VerifiedPackage, String> {
    let (expected_target, module_digest) = binding(module)?;
    let root = canonical_directory(root)?;
    let lease = StoreLease::acquire(&root)?;
    let state = read_state(&root, key, &module_digest, expected_target)?;
    let current = state.current.ok_or("No active signed workstation package.")?;
    // Previous generation is checked by explicit management, never substituted
    // automatically when the selected generation cannot be launched.
    let signed = verify_generation(&root, &current, key, &module_digest, expected_target)?;
    let runtime = runtime_name();
    let home = root.join("packages").join(&current.id).join("payload");
    let node_entry = signed.manifest.files.iter().find(|e| e.path == runtime).ok_or_else(invalid)?;
    Ok(VerifiedPackage { node: home.join(runtime), home, node_sha256: node_entry.sha256.clone(),
        sequence: current.sequence, lease })
}

#[cfg(test)]
pub(super) fn fixture(root: &Path, real_node: bool) -> ([u8;32], Vec<u8>, PathBuf) {
    // Exercise the real JavaScript installer, not an independently invented
    // Rust-only manifest. Test keys never become production trust.
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/native-workstation-package.mjs");
    let output = std::process::Command::new("node").arg(script).arg(root)
        .arg(if real_node { "real-node" } else { "synthetic" }).output().unwrap();
    assert!(output.status.success(), "Fixture creation failed: {}", String::from_utf8_lossy(&output.stderr));
    let key = decode_key(String::from_utf8_lossy(&output.stdout).trim()).unwrap();
    let module = fs::read(root.join("trusted-workstation.mjs")).unwrap();
    (key, module, root.join("store"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_nonportable_paths_and_keys() {
        for path in ["../outside", "/absolute", "a/..", "a\\b", "AUX.txt", "a/COM1.bin", "a/b.", "a/b ", "a//b"] {
            assert!(!portable_path(path), "{path}");
        }
        assert!(portable_path("node_modules/@omi/sample/index.mjs"));
        assert!(decode_key(&"a".repeat(64)).is_ok());
        assert!(decode_key(&"A".repeat(64)).is_err());
    }

    #[test]
    fn first_install_is_atomic_and_offline_confirmation_binds_manifest() {
        let dir = tempfile::tempdir().unwrap();
        let (key, module, _) = fixture(dir.path(), false);
        let source = dir.path().join("package");
        let second = dir.path().join("package-2");
        let root = dir.path().join("managed");
        let offer = review_candidate(&source, &key, &module, false).unwrap();
        assert!(install_package_confirmed(&root, &second, &key, &module, 0, None, Some(&offer)).is_err());
        assert!(!root.exists());
        let payload = source.join("payload/node_modules/@omi/sample/index.mjs");
        let original = fs::read(&payload).unwrap();
        fs::write(&payload, b"tampered").unwrap();
        assert!(install_package_confirmed(&root, &source, &key, &module, 0, None, Some(&offer)).is_err());
        assert!(!root.exists());
        fs::write(&payload, original).unwrap();
        assert_eq!(install_package_confirmed(&root, &source, &key, &module, 0, None, Some(&offer)).unwrap().current_sequence, Some(1));
        let snapshot = inspect_selection(&root, &key, &module).unwrap();
        assert_eq!(install_package(&root, &second, &key, &module, 1, Some(1)).unwrap().current_sequence, Some(2));
        assert!(rollback_selected(&root, &key, &module, &snapshot).is_err());
        let snapshot = inspect_selection(&root, &key, &module).unwrap();
        let previous = root.join("packages").join(&snapshot.previous.as_ref().unwrap().id)
            .join("payload/node_modules/@omi/sample/index.mjs");
        let original = fs::read(&previous).unwrap();
        fs::write(&previous, b"tampered prior").unwrap();
        assert!(rollback_selected(&root, &key, &module, &snapshot).is_err());
        fs::write(&previous, original).unwrap();
        assert_eq!(rollback_selected(&root, &key, &module, &snapshot).unwrap().current_sequence, Some(1));
        assert_eq!(inspect_store(&root, &key, &module).unwrap().high_water, 2);

        let archive = dir.path().join("package-2.omi-workstation");
        let third = dir.path().join("package-3.omi-workstation");
        let archive_root = dir.path().join("archive-first");
        let offer = review_candidate(&archive, &key, &module, true).unwrap();
        assert!(install_archive_confirmed(&archive_root, &third, &key, &module, 0, None, &offer).is_err());
        assert!(!archive_root.exists());
        let mut bytes = fs::read(&archive).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        let bad = dir.path().join("bad.omi-workstation");
        fs::write(&bad, bytes).unwrap();
        assert!(install_archive_confirmed(&archive_root, &bad, &key, &module, 0, None, &offer).is_err());
        assert!(!archive_root.exists());
        assert_eq!(install_archive_confirmed(&archive_root, &archive, &key, &module, 0, None, &offer).unwrap().current_sequence, Some(2));
        assert_eq!(open_active(&archive_root, &key, &module).unwrap().sequence, 2);
    }

    #[test]
    fn inspection_distinguishes_parent_lock_store_lock_state_and_payload_damage() {
        let dir = tempfile::tempdir().unwrap();
        let (key, module, _) = fixture(dir.path(), false);
        let root = dir.path().join("managed");
        assert!(inspect_metadata(&root, &key, &module).unwrap().is_none());
        let parent_lease = StoreLease::acquire(dir.path()).unwrap();
        assert_eq!(inspect_metadata(&root, &key, &module).unwrap_err(), InspectionFailure::ParentLocked);
        assert!(matches!(inspect_store(&root, &key, &module), Err(code) if code == "WORKSTATION_STORE_PARENT_LOCKED"));
        drop(parent_lease);
        install_package(&root, &dir.path().join("package"), &key, &module, 0, None).unwrap();

        let lease = StoreLease::acquire(&root).unwrap();
        assert_eq!(inspect_metadata(&root, &key, &module).unwrap_err(), InspectionFailure::Locked);
        assert!(matches!(inspect_store(&root, &key, &module), Err(code) if code == "WORKSTATION_STORE_LOCKED"));
        assert!(root.join(".transaction.lock").exists());
        drop(lease);

        let snapshot = inspect_metadata(&root, &key, &module).unwrap().unwrap();
        let payload = root.join("packages").join(&snapshot.current.as_ref().unwrap().id)
            .join("payload/node_modules/@omi/sample/index.mjs");
        let original = fs::read(&payload).unwrap();
        fs::write(&payload, b"tampered").unwrap();
        assert_eq!(inspect_metadata(&root, &key, &module).unwrap().unwrap().current(), Some(1));
        assert!(matches!(inspect_store(&root, &key, &module), Err(code) if code == "WORKSTATION_STORE_INTEGRITY_FAILED"));
        fs::write(&payload, original).unwrap();

        let state = root.join("state.json");
        let original = fs::read(&state).unwrap();
        fs::write(&state, b"invalid").unwrap();
        assert_eq!(inspect_metadata(&root, &key, &module).unwrap_err(), InspectionFailure::Invalid);
        assert!(matches!(inspect_store(&root, &key, &module), Err(code) if code == "WORKSTATION_STORE_INVALID"));
        assert_eq!(fs::read(&state).unwrap(), b"invalid");
        fs::write(&state, original).unwrap();
        assert_eq!(inspect_store(&root, &key, &module).unwrap().high_water, 1);
    }

    #[test]
    fn scoped_download_stage_excludes_concurrent_owner_and_cleans_only_its_debris() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("store");
        let other_root = dir.path().join("other");
        let prefix = sibling_prefix(&root, "download").unwrap();
        let debris = dir.path().join(format!("{prefix}abc123"));
        let other = dir.path().join(format!("{}abc123", sibling_prefix(&other_root, "download").unwrap()));
        let legacy = dir.path().join(".omi-download-abc123");
        let wrong_type = dir.path().join(format!("{prefix}123abc"));
        for path in [&debris, &other, &legacy] { fs::create_dir(path).unwrap(); }
        fs::write(&wrong_type, b"preserve").unwrap();
        let first = prepare_download_stage(&root).unwrap();
        assert!(!debris.exists());
        assert!(other.exists() && legacy.exists() && wrong_type.exists());
        let live = first.path().to_path_buf();
        assert!(prepare_download_stage(&root).is_err());
        assert!(live.exists());
        let second = prepare_download_stage(&other_root).unwrap();
        assert!(!other.exists() && live.exists());
        drop(second);
        drop(first);
        assert!(!live.exists());
        // Simulate process death after creating a stage; OS lock has been
        // released while the directory remains.
        fs::create_dir(&debris).unwrap();
        let resumed = prepare_download_stage(&root).unwrap();
        assert!(!debris.exists() && resumed.path().exists());
        assert!(legacy.exists() && wrong_type.exists());
    }

    #[test]
    fn scoped_first_install_cleanup_respects_parent_lease_and_store_identity() {
        let dir = tempfile::tempdir().unwrap();
        let (key, module, _) = fixture(dir.path(), false);
        let root = dir.path().join("managed");
        let other = dir.path().join("another");
        let debris = dir.path().join(format!("{}abc123", sibling_prefix(&root, "initial").unwrap()));
        let unrelated = dir.path().join(format!("{}abc123", sibling_prefix(&other, "initial").unwrap()));
        let legacy = dir.path().join(".initial-abc123");
        for path in [&debris, &unrelated, &legacy] { fs::create_dir(path).unwrap(); }
        let lease = StoreLease::acquire(dir.path()).unwrap();
        assert!(install_package(&root, &dir.path().join("package"), &key, &module, 0, None).is_err());
        assert!(debris.exists() && !root.exists());
        drop(lease);
        assert_eq!(install_package(&root, &dir.path().join("package"), &key, &module, 0, None).unwrap().current_sequence, Some(1));
        assert!(!debris.exists());
        assert!(unrelated.exists() && legacy.exists());
        assert_eq!(inspect_store(&root, &key, &module).unwrap().high_water, 1);
    }

    #[test]
    fn interrupted_store_cleanup_preserves_verified_state_and_unrelated_paths() {
        let dir = tempfile::tempdir().unwrap();
        let (key, module, _) = fixture(dir.path(), false);
        let root = dir.path().join("managed");
        let first = dir.path().join("package");
        let second = dir.path().join("package-2");
        install_package(&root, &first, &key, &module, 0, None).unwrap();
        install_package(&root, &second, &key, &module, 1, Some(1)).unwrap();
        let snapshot = inspect_selection(&root, &key, &module).unwrap();
        let stage = root.join("packages/.stage-a1B2c3");
        fs::create_dir(&stage).unwrap();
        fs::write(stage.join("partial"), b"incomplete").unwrap();
        let temporary = root.join(".state-abc123");
        let js_temporary = root.join(".state-12345678-1234-1234-1234-123456789abc.tmp");
        fs::write(&temporary, b"partial state").unwrap();
        fs::write(&js_temporary, b"partial state").unwrap();
        let unknown = root.join("packages/.stage-not-a-temp");
        fs::create_dir(&unknown).unwrap();
        let wrong_type = root.join("packages/.stage-123456");
        fs::write(&wrong_type, b"not a directory").unwrap();
        let orphan = root.join("packages").join("a".repeat(64));
        fs::create_dir(&orphan).unwrap();
        let sibling = dir.path().join(".initial-abcdef");
        fs::create_dir(&sibling).unwrap();

        // Inspection does not mutate debris, and a live (or abandoned)
        // lock is never removed by recovery.
        assert_eq!(inspect_store(&root, &key, &module).unwrap().high_water, 2);
        let lease = StoreLease::acquire(&root).unwrap();
        assert!(rollback_selected(&root, &key, &module, &snapshot).is_err());
        assert!(stage.exists() && temporary.exists());
        drop(lease);

        // A corrupt state must not authorize any deletion.
        let state_path = root.join("state.json");
        let original = fs::read(&state_path).unwrap();
        fs::write(&state_path, b"invalid").unwrap();
        assert!(rollback_selected(&root, &key, &module, &snapshot).is_err());
        assert!(stage.exists() && temporary.exists());
        fs::write(&state_path, original).unwrap();

        let status = rollback_selected(&root, &key, &module, &snapshot).unwrap();
        assert_eq!(status.current_sequence, Some(1));
        assert_eq!(status.high_water, 2);
        assert!(!stage.exists() && !temporary.exists() && !js_temporary.exists());
        assert!(unknown.exists() && wrong_type.exists() && orphan.exists() && sibling.exists());
        assert_eq!(open_active(&root, &key, &module).unwrap().sequence, 1);
        assert!(install_package(&root, &second, &key, &module, 2, Some(1)).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn interrupted_cleanup_never_follows_candidate_links() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("store");
        fs::create_dir_all(root.join("packages")).unwrap();
        let outside = dir.path().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("keep"), b"keep").unwrap();
        let link = root.join("packages/.stage-abcdef");
        symlink(&outside, &link).unwrap();
        let stage = root.join("packages/.stage-123abc");
        fs::create_dir(&stage).unwrap();
        symlink(&outside, stage.join("nested")).unwrap();
        let state_link = root.join(".state-abcdef");
        symlink(outside.join("keep"), &state_link).unwrap();
        let _lease = StoreLease::acquire(&root).unwrap();
        clean_interrupted_transaction(&root).unwrap();
        assert!(link.is_symlink() && state_link.is_symlink());
        assert!(!stage.exists());
        assert_eq!(fs::read(outside.join("keep")).unwrap(), b"keep");
    }

    #[test]
    fn native_archive_install_interoperates_and_rejects_corruption() {
        let dir = tempfile::tempdir().unwrap();
        let (key, module, store) = fixture(dir.path(), false);
        let second = dir.path().join("package-2.omi-workstation");
        let third = dir.path().join("package-3.omi-workstation");
        let before = fs::read(store.join("state.json")).unwrap();
        let active = open_active(&store, &key, &module).unwrap();
        assert!(install_archive(&store, &second, &key, &module, 1, Some(1)).is_err());
        drop(active);
        assert!(install_archive(&store, &second, &key, b"wrong Studio build", 1, Some(1)).is_err());
        assert!(install_archive(&store, &second, &key, &module, 0, None).is_err());
        let original = fs::read(&second).unwrap();
        for variant in ["magic", "manifest-length", "signature", "payload", "truncate", "trailing"] {
            let mut damaged = original.clone();
            match variant {
                "magic" => damaged[0] ^= 1,
                "manifest-length" => damaged[8..12].copy_from_slice(&u32::MAX.to_be_bytes()),
                "signature" => {
                    let len = u32::from_be_bytes(damaged[8..12].try_into().unwrap()) as usize;
                    damaged[12+len] ^= 1;
                }
                "payload" => { let last = damaged.len()-1; damaged[last] ^= 1; }
                "truncate" => { damaged.pop(); }
                "trailing" => damaged.push(0),
                _ => unreachable!(),
            }
            let bad = dir.path().join(format!("{variant}.omi-workstation"));
            fs::write(&bad, damaged).unwrap();
            assert!(install_archive(&store, &bad, &key, &module, 1, Some(1)).is_err(), "{variant}");
            assert_eq!(fs::read(store.join("state.json")).unwrap(), before);
            assert!(!store.join(".transaction.lock").exists());
        }
        let state = install_archive(&store, &second, &key, &module, 1, Some(1)).unwrap();
        assert_eq!(state.current_sequence, Some(2));
        assert_eq!(state.previous_sequence, Some(1));
        assert!(install_archive(&store, &second, &key, &module, 2, Some(2)).is_err());
        assert_eq!(open_active(&store, &key, &module).unwrap().sequence, 2);
        let back = rollback_store(&store, &key, &module, 2, 1, 2).unwrap();
        assert_eq!(back.current_sequence, Some(1));
        assert_eq!(back.high_water, 2);
        assert!(install_archive(&store, &third, &key, &module, 2, Some(2)).is_err());
        assert_eq!(install_archive(&store, &third, &key, &module, 2, Some(1)).unwrap().current_sequence, Some(3));
        assert_eq!(open_active(&store, &key, &module).unwrap().sequence, 3);
    }

    #[test]
    fn native_transactions_interoperate_with_js_and_preserve_high_water() {
        let dir = tempfile::tempdir().unwrap();
        let (key, module, js_store) = fixture(dir.path(), false);
        let store = dir.path().join("native-store");
        assert!(!inspect_store(&store, &key, &module).unwrap().initialized);
        assert!(initialize_store(&store, &key, &module).unwrap().initialized);
        assert!(initialize_store(&store, &key, &module).is_err());
        let first = dir.path().join("package");
        let second = dir.path().join("package-2");
        let third = dir.path().join("package-3");
        let state = install_package(&store, &first, &key, &module, 0, None).unwrap();
        assert_eq!(state.current_sequence, Some(1));
        assert!(install_package(&store, &second, &key, &module, 0, None).is_err());
        let active = open_active(&store, &key, &module).unwrap();
        assert!(install_package(&store, &second, &key, &module, 1, Some(1)).is_err());
        drop(active);
        let state = install_package(&store, &second, &key, &module, 1, Some(1)).unwrap();
        assert_eq!(state.previous_sequence, Some(1));
        assert_eq!(state.current_sequence, Some(2));
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/workstation-package-store.mjs");
        let output = std::process::Command::new("node").arg(script).arg("inspect")
            .arg(&store).arg(dir.path().join("trusted-key.pem")).arg(dir.path().join("trusted-workstation.mjs"))
            .output().unwrap();
        assert!(output.status.success(), "JS cannot inspect native store: {}", String::from_utf8_lossy(&output.stderr));
        let js: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(js["current"]["sequence"].as_u64(), Some(2));
        assert_eq!(js["previous"]["sequence"].as_u64(), Some(1));
        let before = fs::read(store.join("state.json")).unwrap();
        assert!(rollback_store(&store, &key, &module, 3, 1, 2).is_err());
        fs::write(third.join("payload/workstation.mjs"), b"tampered").unwrap();
        assert!(install_package(&store, &third, &key, &module, 2, Some(2)).is_err());
        assert_eq!(fs::read(store.join("state.json")).unwrap(), before);
        let back = rollback_store(&store, &key, &module, 2, 1, 2).unwrap();
        assert_eq!(back.current_sequence, Some(1));
        assert_eq!(back.high_water, 2);
        assert!(back.previous_sequence.is_none());
        assert!(install_package(&store, &second, &key, &module, 2, Some(2)).is_err());
        assert!(install_package(&store, &second, &key, &module, 2, Some(1)).is_err());
        // Also update the store originally created by the JS transaction tool.
        assert_eq!(install_package(&js_store, &second, &key, &module, 1, Some(1)).unwrap().current_sequence, Some(2));
        let checked = open_active(&js_store, &key, &module).unwrap();
        drop(checked);
        fs::remove_file(store.join("state.json")).unwrap();
        assert!(initialize_store(&store, &key, &module).is_err());
        assert!(inspect_store(&store, &key, &module).is_err());
    }

    #[test]
    fn verifies_js_store_and_holds_cooperative_lease() {
        let dir = tempfile::tempdir().unwrap();
        let (key, module, store) = fixture(dir.path(), false);
        let checked = open_active(&store, &key, &module).unwrap();
        assert_eq!(checked.sequence, 1);
        assert!(checked.node.is_file());
        assert!(store.join(".transaction.lock").exists());
        assert!(open_active(&store, &key, &module).is_err());
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/workstation-package-store.mjs");
        let output = std::process::Command::new("node").arg(script).arg("inspect")
            .arg(&store).arg(dir.path().join("trusted-key.pem")).arg(dir.path().join("trusted-workstation.mjs"))
            .output().unwrap();
        assert!(!output.status.success(), "JS transaction must not run while native lease is held");
        assert!(String::from_utf8_lossy(&output.stderr).contains("EEXIST"));
        let home = checked.home.clone();
        drop(checked);
        assert!(!store.join(".transaction.lock").exists());
        assert!(open_active(&store, &[0;32], &module).is_err());
        assert!(open_active(&store, &key, b"different build").is_err());
        let sig_path = home.parent().unwrap().join("manifest.sig");
        let signature = fs::read(&sig_path).unwrap();
        let mut bad = signature.clone();
        bad[0] ^= 1;
        fs::write(&sig_path, bad).unwrap();
        assert!(open_active(&store, &key, &module).is_err());
        fs::write(&sig_path, signature).unwrap();
        assert!(open_active(&store, &key, &module).is_ok());
        // A manifest-listed file is not permitted to be a hard link.
        let empty = home.join("node_modules/@omi/sample/empty");
        let outside = dir.path().join("outside-empty");
        fs::write(&outside, b"").unwrap();
        fs::remove_file(&empty).unwrap();
        fs::hard_link(&outside, &empty).unwrap();
        assert!(open_active(&store, &key, &module).is_err());
        fs::remove_file(&empty).unwrap();
        fs::write(&empty, b"").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&empty, fs::Permissions::from_mode(0o600)).unwrap();
        }
        fs::write(home.join("unexpected.dll"), b"unexpected").unwrap();
        assert!(open_active(&store, &key, &module).is_err());
        fs::remove_file(home.join("unexpected.dll")).unwrap();
        fs::write(home.join("node_modules/@omi/sample/index.mjs"), b"tampered").unwrap();
        assert!(open_active(&store, &key, &module).is_err());
        assert!(!store.join(".transaction.lock").exists(), "failed verification must release lease");
    }
}
