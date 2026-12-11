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

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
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

fn private_directory(path: &Path) -> Result<(), String> {
    let mut builder = DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path).map_err(|_| invalid())
}

pub(super) fn ensure_store_parent(path: &Path) -> Result<(), String> {
    if !path_present(path)? {
        // Concurrent creation by another Studio instance is harmless, provided
        // the resulting directory is ordinary. Never follow a reparse point.
        match private_directory(path) {
            Ok(()) => (),
            Err(_) if path_present(path)? => (),
            Err(error) => return Err(error),
        }
    }
    directory(path)
}

fn create_file(path: &Path) -> Result<File, String> {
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
    let mut file = create_file(path)?;
    file.write_all(bytes).map_err(|_| invalid())?;
    file.sync_all().map_err(|_| invalid())
}

fn verify_entry(path: &Path, entry: &Entry, destination: Option<&Path>, installed: bool) -> Result<(), String> {
    let (file, metadata) = open_regular(path)?;
    ensure(metadata.len() == entry.bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if installed {
            ensure((metadata.permissions().mode() & 0o111 != 0) == entry.executable)?;
        }
    }
    // A folder selected by the user may have lost its executable bits during
    // unpacking. Apply only the authenticated signed modes to the private copy.
    #[cfg(not(unix))]
    let _ = installed;
    let mut output = destination.map(create_file).transpose()?;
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

fn verify_payload(payload: &Path, manifest: &Manifest, runtime: &str, module_digest: &str,
                  destination: Option<&Path>, installed: bool) -> Result<(), String> {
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
            let copy = destination.map(|root| root.join(&path));
            if meta.is_dir() {
                ensure(dirs.contains(&path) && seen_dirs.insert(path.clone()))?;
                if let Some(copy) = copy.as_ref() { private_directory(copy)?; }
                pending.push((full, path));
            } else {
                ensure(meta.is_file() && seen_files.insert(path.clone()))?;
                let entry = files.get(&path).ok_or_else(invalid)?;
                verify_entry(&full, &manifest.files[*entry], copy.as_deref(), installed)?;
            }
        }
    }
    ensure(seen_files.len() == files.len() && seen_dirs == dirs)
}

/// Cooperates with the offline JS store. The lock is held from before reading
/// state until the owned Node child has been killed and reaped. A crash leaves
/// an explicit operator recovery lock rather than permitting an unsafe update.
pub(super) struct StoreLease { path: PathBuf, file: Option<File> }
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
        let mut lease = Self { path, file: Some(file) };
        let handle = lease.file.as_mut().ok_or_else(invalid)?;
        handle.write_all(b"omi-native-workstation-running\n").map_err(|_| invalid())?;
        handle.sync_all().map_err(|_| invalid())?;
        Ok(lease)
    }
}
impl Drop for StoreLease {
    fn drop(&mut self) {
        drop(self.file.take());
        let _ = fs::remove_file(&self.path);
    }
}

pub(super) struct VerifiedPackage {
    pub(super) home: PathBuf,
    pub(super) node: PathBuf,
    pub(super) node_sha256: String,
    pub(super) sequence: u64,
    pub(super) lease: StoreLease,
}

fn runtime_name() -> &'static str { if cfg!(target_os = "windows") { "node.exe" } else { "node" } }

fn trusted_digest(module: &[u8]) -> Result<String, String> {
    ensure(!module.is_empty() && module.len() as u64 <= MAX_MODULE)?;
    Ok(digest(module))
}

fn read_state(root: &Path, key: &[u8;32], module_digest: &str) -> Result<State, String> {
    directory(&root.join("packages"))?;
    let state: State = serde_json::from_slice(&read_bounded(&root.join("state.json"), 64*1024)?)
        .map_err(|_| invalid())?;
    ensure(state.format == STATE_FORMAT && state.target == target()? &&
        state.module_sha256 == module_digest && state.key_sha256 == key_fingerprint(key) &&
        state.high_water <= MAX_SEQUENCE)?;
    if let Some(current) = &state.current {
        ensure(hex(&current.id, 64) && sequence(current.sequence) && current.sequence <= state.high_water)?;
        if let Some(previous) = &state.previous {
            ensure(hex(&previous.id, 64) && sequence(previous.sequence) &&
                previous.sequence < current.sequence && previous.id != current.id)?;
        }
    } else {
        ensure(state.high_water == 0 && state.previous.is_none())?;
    }
    Ok(state)
}

struct SignedPackage { bytes: Vec<u8>, signature: Vec<u8>, manifest: Manifest, id: String }

fn read_signed(root: &Path, key: &[u8;32], module_digest: &str) -> Result<SignedPackage, String> {
    ensure(names(root)? == BTreeSet::from(["manifest.json".into(), "manifest.sig".into(), "payload".into()]))?;
    let bytes = read_bounded(&root.join("manifest.json"), MAX_MANIFEST)?;
    let signature = read_bounded(&root.join("manifest.sig"), 64)?;
    ensure(signature.len() == 64)?;
    UnparsedPublicKey::new(&ED25519, key).verify(&bytes, &signature).map_err(|_| invalid())?;
    let manifest: Manifest = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    ensure(manifest.format == PACKAGE_FORMAT && manifest.approval == "approved-for-distribution" &&
        hex(&manifest.source_sha, 40) && manifest.target == target()? &&
        manifest.module_sha256 == module_digest && sequence(manifest.release_sequence))?;
    index(&manifest, runtime_name(), module_digest)?;
    let id = digest(&bytes);
    Ok(SignedPackage { bytes, signature, manifest, id })
}

fn check_generation(root: &Path, generation: &Generation, key: &[u8;32], module_digest: &str) -> Result<SignedPackage, String> {
    let slot = root.join("packages").join(&generation.id);
    let signed = read_signed(&slot, key, module_digest)?;
    ensure(signed.id == generation.id && signed.manifest.release_sequence == generation.sequence)?;
    verify_payload(&slot.join("payload"), &signed.manifest, runtime_name(), module_digest, None, true)?;
    Ok(signed)
}

/// No caller-supplied key in production. The caller supplies the compile-time
/// public key and embedded module bytes; tests inject ephemeral fixture keys.
pub(super) fn open_active(root: &Path, key: &[u8;32], module: &[u8]) -> Result<VerifiedPackage, String> {
    ensure(root.is_absolute())?;
    let module_digest = trusted_digest(module)?;
    directory(root)?;
    let root = fs::canonicalize(root).map_err(|_| invalid())?;
    let lease = StoreLease::acquire(&root)?;
    let state = read_state(&root, key, &module_digest)?;
    let current = state.current.ok_or("No active signed workstation package.")?;
    // Previous generation is verified by an explicit rollback transaction,
    // not used as a fallback if the selected generation fails at startup.
    let signed = check_generation(&root, &current, key, &module_digest)?;
    let home = root.join("packages").join(&current.id).join("payload");
    let runtime = runtime_name();
    let node_entry = signed.manifest.files.iter().find(|e| e.path == runtime).ok_or_else(invalid)?;
    Ok(VerifiedPackage { node: home.join(runtime), home, node_sha256: node_entry.sha256.clone(),
        sequence: current.sequence, lease })
}

/// A signed manifest offer is metadata only; bytes are copied and verified
/// after native user confirmation, and the same exact manifest must match.
pub(super) struct InstallOffer { id: String, pub(super) sequence: u64, pub(super) bytes: u64 }
pub(super) fn review_candidate(source: &Path, key: &[u8;32], module: &[u8]) -> Result<InstallOffer, String> {
    ensure(source.is_absolute())?;
    let signed = read_signed(source, key, &trusted_digest(module)?)?;
    Ok(InstallOffer { id: signed.id, sequence: signed.manifest.release_sequence,
        bytes: signed.manifest.files.iter().map(|entry| entry.bytes).sum() })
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
}
fn selection(state: &State) -> Selection {
    Selection { current: state.current.clone(), previous: state.previous.clone(), high_water: state.high_water }
}
/// Read a selection pointer under the common lease; not a claim that every
/// byte has already been checked. Full verification precedes launch/rollback.
pub(super) fn inspect_selection(root: &Path, key: &[u8;32], module: &[u8]) -> Result<Selection, String> {
    let _lease = StoreLease::acquire(root)?;
    Ok(selection(&read_state(root, key, &trusted_digest(module)?)?))
}

fn publish_state(root: &Path, state: &State) -> Result<(), String> {
    // tempfile::persist performs same-filesystem replacement without deleting
    // the old pointer first, including on Windows. Do not report power-loss
    // durability: the directory commit may not survive a physical outage.
    let mut stage = tempfile::NamedTempFile::new_in(root).map_err(|_| invalid())?;
    serde_json::to_writer(stage.as_file_mut(), state).map_err(|_| invalid())?;
    stage.as_file_mut().write_all(b"\n").map_err(|_| invalid())?;
    stage.as_file().sync_all().map_err(|_| invalid())?;
    stage.persist(root.join("state.json")).map_err(|_| invalid())?;
    Ok(())
}

fn install_under_lease(root: &Path, source: &Path, key: &[u8;32], module_digest: &str,
                       offer: &InstallOffer) -> Result<Selection, String> {
    let mut state = read_state(root, key, module_digest)?;
    for generation in [&state.current, &state.previous].into_iter().flatten() {
        check_generation(root, generation, key, module_digest)?;
    }
    let signed = read_signed(source, key, module_digest)?;
    ensure(signed.id == offer.id && signed.manifest.release_sequence == offer.sequence)?;
    if offer.sequence <= state.high_water { return Err("Workstation package is not newer than the local release counter.".into()); }
    let packages = root.join("packages");
    let stage = tempfile::Builder::new().prefix(".stage-").tempdir_in(&packages).map_err(|_| invalid())?;
    write_new(&stage.path().join("manifest.json"), &signed.bytes)?;
    write_new(&stage.path().join("manifest.sig"), &signed.signature)?;
    let payload = stage.path().join("payload");
    private_directory(&payload)?;
    verify_payload(&source.join("payload"), &signed.manifest, runtime_name(), module_digest, Some(&payload), false)?;
    let copied = read_signed(stage.path(), key, module_digest)?;
    ensure(copied.id == offer.id)?;
    verify_payload(&payload, &copied.manifest, runtime_name(), module_digest, None, true)?;
    let next = Generation { id: signed.id, sequence: offer.sequence };
    let slot = packages.join(&next.id);
    if path_present(&slot)? {
        // Only a fully verified orphan from an interrupted transaction may
        // be reused. No selected or unselected slot is overwritten.
        check_generation(root, &next, key, module_digest)?;
    } else {
        fs::rename(stage.path(), &slot).map_err(|_| invalid())?;
    }
    state.high_water = next.sequence;
    state.previous = state.current.take();
    state.current = Some(next);
    publish_state(root, &state)?;
    Ok(selection(&state))
}

/// The first install builds an entire store out of sight and publishes it
/// only after the selected package is complete. Subsequent installs use
/// the existing store lease. A corrupt/missing state is never reinitialized.
pub(super) fn install_selected(root: &Path, source: &Path, key: &[u8;32], module: &[u8],
                               offer: &InstallOffer) -> Result<Selection, String> {
    ensure(root.is_absolute() && source.is_absolute())?;
    directory(source)?;
    let source = fs::canonicalize(source).map_err(|_| invalid())?;
    let parent = root.parent().ok_or_else(invalid)?;
    directory(parent)?;
    let parent = fs::canonicalize(parent).map_err(|_| invalid())?;
    let root = parent.join(root.file_name().ok_or_else(invalid)?);
    ensure(!source.starts_with(&root) && !root.starts_with(&source))?;
    let module_digest = trusted_digest(module)?;
    if path_present(&root)? {
        let _lease = StoreLease::acquire(&root)?;
        return install_under_lease(&root, &source, key, &module_digest, offer);
    }
    // Serialize cooperating first-install operations with a separate parent
    // lease. The final store name is absent until the complete transaction.
    let _initialization = StoreLease::acquire(&parent)?;
    if path_present(&root)? { return Err("Workstation store appeared during installation. Reopen package settings.".into()); }
    let stage = tempfile::Builder::new().prefix(".initial-").tempdir_in(&parent).map_err(|_| invalid())?;
    private_directory(&stage.path().join("packages"))?;
    let state = State { format: STATE_FORMAT.into(), target: target()?.into(),
        module_sha256: module_digest.clone(), key_sha256: key_fingerprint(key), high_water: 0,
        current: None, previous: None };
    publish_state(stage.path(), &state)?;
    let selected = install_under_lease(stage.path(), &source, key, &module_digest, offer)?;
    ensure(!path_present(&root)?)?;
    fs::rename(stage.path(), &root).map_err(|_| invalid())?;
    Ok(selected)
}

pub(super) fn rollback_selected(root: &Path, key: &[u8;32], module: &[u8], offer: &Selection) -> Result<Selection, String> {
    let _lease = StoreLease::acquire(root)?;
    let module_digest = trusted_digest(module)?;
    let mut state = read_state(root, key, &module_digest)?;
    // Bind native confirmation to the exact current and previous IDs and
    // release counter, not to whichever selection happens to exist later.
    ensure(selection(&state) == *offer)?;
    let current = state.current.as_ref().ok_or_else(invalid)?;
    let previous = state.previous.as_ref().ok_or("No previous workstation package to restore.")?;
    check_generation(root, current, key, &module_digest)?;
    check_generation(root, previous, key, &module_digest)?;
    state.current = state.previous.take();
    publish_state(root, &state)?;
    Ok(selection(&state))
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
    fn native_install_update_and_rollback_interoperate_with_js_store() {
        let dir = tempfile::tempdir().unwrap();
        let (key, module, _) = fixture(dir.path(), false);
        let source = dir.path().join("package");
        let second = dir.path().join("package-2");
        let managed = dir.path().join("managed");
        let first = review_candidate(&source, &key, &module).unwrap();
        let next = review_candidate(&second, &key, &module).unwrap();
        let payload = source.join("payload/node_modules/@omi/sample/index.mjs");
        let original = fs::read(&payload).unwrap();
        fs::write(&payload, b"tampered").unwrap();
        assert!(install_selected(&managed, &source, &key, &module, &first).is_err());
        assert!(!managed.exists(), "failed first install must not select a store");
        fs::write(&payload, original).unwrap();
        assert!(install_selected(&managed, &second, &key, &module, &first).is_err());
        assert!(!managed.exists(), "confirmation must bind exact manifest");
        assert_eq!(install_selected(&managed, &source, &key, &module, &first).unwrap().current(), Some(1));
        let running = open_active(&managed, &key, &module).unwrap();
        assert!(install_selected(&managed, &second, &key, &module, &next).is_err());
        drop(running);
        let before = inspect_selection(&managed, &key, &module).unwrap();
        let second_payload = second.join("payload/node_modules/@omi/sample/index.mjs");
        let original = fs::read(&second_payload).unwrap();
        fs::write(&second_payload, b"tampered update").unwrap();
        let state_bytes = fs::read(managed.join("state.json")).unwrap();
        assert!(install_selected(&managed, &second, &key, &module, &next).is_err());
        assert_eq!(fs::read(managed.join("state.json")).unwrap(), state_bytes);
        assert_eq!(inspect_selection(&managed, &key, &module).unwrap(), before);
        fs::write(&second_payload, original).unwrap();
        let updated = install_selected(&managed, &second, &key, &module, &next).unwrap();
        assert_eq!(updated.current(), Some(2));
        assert_eq!(updated.previous(), Some(1));
        assert!(rollback_selected(&managed, &key, &module, &before).is_err());
        let prior = managed.join("packages").join(&updated.previous.as_ref().unwrap().id)
            .join("payload/node_modules/@omi/sample/index.mjs");
        let original = fs::read(&prior).unwrap();
        fs::write(&prior, b"tampered previous").unwrap();
        let state_bytes = fs::read(managed.join("state.json")).unwrap();
        assert!(rollback_selected(&managed, &key, &module, &updated).is_err());
        assert_eq!(fs::read(managed.join("state.json")).unwrap(), state_bytes);
        fs::write(&prior, original).unwrap();
        let restored = rollback_selected(&managed, &key, &module, &updated).unwrap();
        assert_eq!(restored.current(), Some(1));
        assert_eq!(restored.previous(), None);
        assert!(install_selected(&managed, &second, &key, &module, &next).is_err());
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/workstation-package-store.mjs");
        let output = std::process::Command::new("node").arg(script).arg("inspect")
            .arg(&managed).arg(dir.path().join("trusted-key.pem")).arg(dir.path().join("trusted-workstation.mjs"))
            .output().unwrap();
        assert!(output.status.success(), "JS inspection failed: {}", String::from_utf8_lossy(&output.stderr));
        let state: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(state["highWater"], 2);
        assert_eq!(state["current"]["sequence"], 1);
        fs::remove_file(managed.join("state.json")).unwrap();
        assert!(install_selected(&managed, &second, &key, &module, &next).is_err());
    }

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
