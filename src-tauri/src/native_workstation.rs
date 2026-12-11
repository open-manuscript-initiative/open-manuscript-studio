//! Opt-in desktop adapter for a locally administered, pinned Node runtime.
//! No WebView-controlled executable path, command line, URL or environment.
use sha2::{Digest, Sha256};
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use crate::native_workstation_package::{self as package, StoreLease};
use std::{
    env, fs::{self, File}, io::{self, BufRead, BufReader, Read},
    path::{Path, PathBuf}, process::{Child, Command, Stdio},
    sync::{atomic::{AtomicBool, Ordering}, mpsc, Mutex}, thread, time::Duration,
};

const MAX_RUNTIME_BYTES: u64 = 256 * 1024 * 1024;
const MAX_MODULE_BYTES: u64 = 64 * 1024 * 1024;
const READY_TIMEOUT: Duration = Duration::from_secs(10);
const MODULE: &str = "workstation.mjs";
const MODULE_ASSET: &str = "local-typesetter/workstation.mjs";
static RUNNING: Mutex<Option<Running>> = Mutex::new(None);
static EXITING: AtomicBool = AtomicBool::new(false);
static PACKAGE_ACTION: AtomicBool = AtomicBool::new(false);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capability {
    platform: &'static str,
    architecture: &'static str,
    configured: bool,
    running: bool,
    // This build does not distribute Node or optional publishing tools.
    bundled_runtime: bool,
    signed_store: bool,
    signed_store_trust_configured: bool,
    running_package_sequence: Option<u64>,
    package_management_enabled: bool,
    package_store_status: &'static str,
    selected_package_sequence: Option<u64>,
    previous_package_sequence: Option<u64>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Launch {
    code: String,
    started: bool,
}

struct Config {
    node: PathBuf,
    home: PathBuf,
    sha256: String,
}

struct OwnedChild(Child);
impl Drop for OwnedChild {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

struct Running {
    // Field drop order is significant: reap the child before releasing the
    // cooperative store lease. An interrupted app leaves the lock in place.
    child: OwnedChild,
    _store_lease: Option<StoreLease>,
    package_sequence: Option<u64>,
    origin: String,
    code: String,
}

fn is_hex_digest(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn allowed_origin(origin: &str) -> bool {
    matches!(origin, "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost")
        || (cfg!(debug_assertions) && origin == "http://localhost:5173")
}

fn absolute_env_path(name: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(env::var_os(name).ok_or("Workstation configuration missing.")?);
    if !path.is_absolute() {
        return Err("Workstation configuration must use absolute paths.".into());
    }
    fs::canonicalize(path).map_err(|_| "Workstation configuration path is unavailable.".into())
}

fn manual_config() -> Result<Config, String> {
    let node = absolute_env_path("OMI_WORKSTATION_NODE")?;
    let home = absolute_env_path("OMI_WORKSTATION_HOME")?;
    let sha256 = env::var("OMI_WORKSTATION_NODE_SHA256").map_err(|_| "Runtime pin is missing.")?;
    #[cfg(target_os = "windows")]
    let valid_name = node.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.eq_ignore_ascii_case("node.exe"));
    #[cfg(not(target_os = "windows"))]
    let valid_name = node.file_name().and_then(|n| n.to_str()) == Some("node");
    if !valid_name || !node.is_file() || !home.is_dir() || !home.join(MODULE).is_file()
        || !is_hex_digest(&sha256) {
        return Err("Workstation configuration or runtime pin is invalid.".into());
    }
    Ok(Config { node, home, sha256 })
}

fn external_store_requested() -> bool { env::var_os("OMI_WORKSTATION_STORE").is_some() }

fn external_store_root() -> Result<PathBuf, String> {
    let path = PathBuf::from(env::var_os("OMI_WORKSTATION_STORE").ok_or("Signed workstation store is not configured.")?);
    if !path.is_absolute() { return Err("Signed workstation store requires an absolute path.".into()); }
    // open_active checks the root before canonicalizing; do not hide links.
    Ok(path)
}

fn signed_store_allowed() -> bool {
    // Do not enable a separate executable distribution channel in a Store
    // managed installation before the platform-specific policy is approved.
    !crate::updater::desktop_updates_managed().unwrap_or(true)
}

fn managed_store_root(app: &tauri::AppHandle, module: &[u8]) -> Result<PathBuf, String> {
    let base = app.path().app_local_data_dir().map_err(|_| "Local package data directory unavailable.")?;
    Ok(base.join("workstation-packages").join(package::digest(module)))
}

fn selected_store(app: &tauri::AppHandle, module: &[u8]) -> Result<Option<PathBuf>, String> {
    if external_store_requested() { return external_store_root().map(Some); }
    let root = managed_store_root(app, module)?;
    let parent = root.parent().ok_or("Invalid managed store path.")?;
    if package::path_present(parent)? { package::directory(parent)?; }
    if package::path_present(&root)? { Ok(Some(root)) } else { Ok(None) }
}

fn management_enabled() -> bool {
    !external_store_requested() && signed_store_allowed() && package::build_key().is_ok() && package::target().is_ok()
}

fn prepare_managed_root(app: &tauri::AppHandle, module: &[u8]) -> Result<PathBuf, String> {
    let root = managed_store_root(app, module)?;
    let parent = root.parent().ok_or("Invalid managed store path.")?;
    let base = parent.parent().ok_or("Invalid local package data directory.")?;
    fs::create_dir_all(base).map_err(|_| "Cannot create local package data directory.")?;
    package::ensure_store_parent(parent)?;
    Ok(root)
}

struct PackageAction;
impl PackageAction {
    fn begin() -> Result<Self, String> {
        if !management_enabled() || EXITING.load(Ordering::Acquire) {
            return Err("In-app signed package management is not enabled.".into());
        }
        PACKAGE_ACTION.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| "Another workstation package action is in progress.")?;
        let guard = Self;
        let mut running = RUNNING.lock().map_err(|_| "Workstation state unavailable.")?;
        clean_finished(&mut running);
        if running.is_some() { return Err("Stop the local processor before changing packages.".into()); }
        Ok(guard)
    }
}
impl Drop for PackageAction {
    fn drop(&mut self) { PACKAGE_ACTION.store(false, Ordering::Release); }
}
fn check_action_commit() -> Result<std::sync::MutexGuard<'static, Option<Running>>, String> {
    let mut slot = RUNNING.lock().map_err(|_| "Workstation state unavailable.")?;
    clean_finished(&mut slot);
    if EXITING.load(Ordering::Acquire) || slot.is_some() || !management_enabled() {
        return Err("Local processor must be stopped before changing packages.".into());
    }
    Ok(slot)
}

fn install_dialog_copy(locale: &str, sequence: u64, bytes: u64) -> (&'static str, String) {
    match locale.split('-').next().unwrap_or("") {
        "hu" => ("Aláírt helyi feldolgozócsomag", format!("Telepíted és kijelölöd a(z) {sequence}. aláírt csomaggenerációt ({bytes} bájt)? A teljes csomag ellenőrzése kötelező. A feldolgozó nem indul el automatikusan.")),
        "de" => ("Signiertes lokales Verarbeitungspaket", format!("Signierte Paketgeneration {sequence} ({bytes} Byte) installieren und auswählen? Alle Dateien werden geprüft. Der Prozessor startet nicht automatisch.")),
        _ => ("Signed local processing package", format!("Install and select signed package generation {sequence} ({bytes} bytes)? Every file must pass verification. The processor will not start automatically.")),
    }
}
fn rollback_dialog_copy(locale: &str, current: u64, previous: u64) -> (&'static str, String) {
    match locale.split('-').next().unwrap_or("") {
        "hu" => ("Helyi csomag visszaállítása", format!("Visszaállítod a(z) {current}. generációról a(z) {previous}. generációra? Mindkét csomag ellenőrzése kötelező.")),
        "de" => ("Lokales Paket zurücksetzen", format!("Von Generation {current} zu Generation {previous} zurückkehren? Beide Pakete werden geprüft.")),
        _ => ("Restore local package", format!("Restore generation {previous} from generation {current}? Both packages must pass verification.")),
    }
}

#[tauri::command]
pub async fn install_native_workstation_package(webview: tauri::Webview, app: tauri::AppHandle, locale: String) -> Result<bool, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let _action = PackageAction::begin()?;
        let key = package::build_key()?;
        let asset = app.asset_resolver().get(MODULE_ASSET.to_string())
            .ok_or("This Studio build does not contain its workstation module.")?;
        let title = install_dialog_copy(&locale, 0, 0).0;
        // The source is selected by the OS dialog, never supplied by IPC.
        let Some(chosen) = app.dialog().file().set_title(title).blocking_pick_folder() else { return Ok(false); };
        let source = chosen.into_path().map_err(|_| "Select a local signed package directory.")?;
        let offer = package::review_candidate(&source, &key, asset.bytes())?;
        let (title, message) = install_dialog_copy(&locale, offer.sequence, offer.bytes);
        // No running-state mutex is held while a native dialog is displayed.
        if !app.dialog().message(message).title(title).buttons(MessageDialogButtons::OkCancel).blocking_show() {
            return Ok(false);
        }
        let _slot = check_action_commit()?;
        let root = prepare_managed_root(&app, asset.bytes())?;
        package::install_selected(&root, &source, &key, asset.bytes(), &offer)?;
        Ok(true)
    }).await.map_err(|_| "Native package installation task stopped.".to_string())?
}

#[tauri::command]
pub async fn rollback_native_workstation_package(webview: tauri::Webview, app: tauri::AppHandle, locale: String) -> Result<bool, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let _action = PackageAction::begin()?;
        let key = package::build_key()?;
        let asset = app.asset_resolver().get(MODULE_ASSET.to_string())
            .ok_or("This Studio build does not contain its workstation module.")?;
        let root = managed_store_root(&app, asset.bytes())?;
        let parent = root.parent().ok_or("Invalid managed store path.")?;
        package::directory(parent)?;
        let offer = package::inspect_selection(&root, &key, asset.bytes())?;
        let current = offer.current().ok_or("No selected workstation package.")?;
        let previous = offer.previous().ok_or("No previous workstation package.")?;
        let (title, message) = rollback_dialog_copy(&locale, current, previous);
        if !app.dialog().message(message).title(title).buttons(MessageDialogButtons::OkCancel).blocking_show() {
            return Ok(false);
        }
        let _slot = check_action_commit()?;
        package::rollback_selected(&root, &key, asset.bytes(), &offer)?;
        Ok(true)
    }).await.map_err(|_| "Native package rollback task stopped.".to_string())?
}

fn digest_file(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|_| "Cannot read configured runtime.")?;
    if !file.metadata().map_err(|_| "Cannot inspect configured runtime.")?.is_file() {
        return Err("Configured runtime is not a regular file.".into());
    }
    let mut reader = file.take(MAX_RUNTIME_BYTES + 1);
    let mut hasher = Sha256::new();
    let mut size = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let count = reader.read(&mut buffer).map_err(|_| "Cannot read configured runtime.")?;
        if count == 0 { break; }
        size += count as u64;
        if size > MAX_RUNTIME_BYTES { return Err("Configured runtime is too large.".into()); }
        hasher.update(&buffer[..count]);
    }
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect::<Vec<_>>().join(""))
}

fn verify_module(path: &Path, expected: &[u8]) -> Result<(), String> {
    if expected.is_empty() || expected.len() as u64 > MAX_MODULE_BYTES {
        return Err("Bundled workstation module is unavailable.".into());
    }
    let file = File::open(path).map_err(|_| "Cannot read installed workstation module.")?;
    if !file.metadata().map_err(|_| "Cannot inspect installed workstation module.")?.is_file() {
        return Err("Installed module is not a regular file.".into());
    }
    let mut bytes = Vec::new();
    file.take(expected.len() as u64 + 1).read_to_end(&mut bytes)
        .map_err(|_| "Cannot read installed workstation module.")?;
    if bytes != expected {
        return Err("Installed workstation module differs from this Studio build.".into());
    }
    Ok(())
}

// The ready line is emitted only after the loopback listener binds successfully.
// Do not accumulate unbounded process output or disclose its contents to logs.
fn read_ready_code(reader: &mut impl BufRead) -> Option<String> {
    let mut limited = reader.take(4096);
    let mut line = Vec::new();
    loop {
        line.clear();
        if limited.read_until(b'\n', &mut line).ok()? == 0 { return None; }
        if let Ok(value) = std::str::from_utf8(&line) {
            if let Some(code) = value.trim_end_matches(['\r', '\n']).strip_prefix("Session pairing code: ") {
                return is_hex_digest(code).then(|| code.to_owned());
            }
        }
    }
}

fn launch_process(mut command: Command) -> Result<(OwnedChild, String), String> {
    let mut child = OwnedChild(command.stdin(Stdio::null()).stdout(Stdio::piped())
        .stderr(Stdio::null()).spawn().map_err(|_| "Cannot start configured workstation runtime.")?);
    let stdout = child.0.stdout.take().ok_or("Workstation readiness channel unavailable.")?;
    let (send, receive) = mpsc::sync_channel(1);
    thread::Builder::new().name("omi-workstation-output".into()).spawn(move || {
        let mut reader = BufReader::new(stdout);
        let _ = send.send(read_ready_code(&mut reader));
        // Drain output without logging document data or the session secret.
        let _ = io::copy(&mut reader, &mut io::sink());
    }).map_err(|_| "Cannot start workstation readiness reader.")?;
    let code = receive.recv_timeout(READY_TIMEOUT).ok().flatten()
        .ok_or("Workstation did not bind and report readiness. Check the local installation and port 43871.")?;
    Ok((child, code))
}

fn clean_finished(slot: &mut Option<Running>) {
    if slot.as_mut().is_some_and(|running| !matches!(running.child.0.try_wait(), Ok(None))) {
        *slot = None;
    }
}

fn workstation_command(config: &Config, origin: &str, signed: bool) -> Command {
    let mut command = Command::new(&config.node);
    command.current_dir(&config.home).arg(config.home.join(MODULE)).arg(origin).env_clear();
    // Operator-configured tools inherit only the relevant OS/runtime settings.
    // In particular NODE_OPTIONS, NODE_PATH and unrelated API credentials are excluded.
    for (name, value) in env::vars_os() {
        let key = name.to_string_lossy().to_ascii_uppercase();
        if signed && matches!(key.as_str(), "VIVLIOSTYLE_BIN" | "VIVLIOSTYLE_CLI_JS") { continue; }
        if matches!(key.as_str(), "PATH" | "HOME" | "USERPROFILE" | "SYSTEMROOT" | "WINDIR" |
            "TEMP" | "TMP" | "TMPDIR" | "APPDATA" | "LOCALAPPDATA" | "LANG" | "LC_ALL" |
            "PATHEXT" | "HOMEDRIVE" | "HOMEPATH" | "FONTCONFIG_FILE" | "FONTCONFIG_PATH" |
            "XDG_CACHE_HOME" | "XDG_CONFIG_HOME" | "XDG_RUNTIME_DIR" | "DISPLAY" | "WAYLAND_DISPLAY")
            || ["VIVLIOSTYLE_", "PRINT_", "JATS_", "EPUBCHECK_", "PDF_"].iter().any(|prefix| key.starts_with(*prefix)) {
            command.env(name, value);
        }
    }
    if signed {
        // Never substitute an operator-supplied JS renderer in a signed tree.
        // Missing bundled CLI fails at operation time instead of using PATH.
        command.env("VIVLIOSTYLE_CLI_JS", config.home.join("node_modules/@vivliostyle/cli/dist/cli.js"));
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    command
}

#[tauri::command]
pub async fn native_workstation_capability(webview: tauri::Webview, app: tauri::AppHandle) -> Result<Capability, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let mut slot = RUNNING.lock().map_err(|_| "Workstation state unavailable.")?;
        clean_finished(&mut slot);
        let key = package::build_key();
        let signed_store_trust_configured = key.is_ok() && signed_store_allowed() && package::target().is_ok();
        let package_management_enabled = management_enabled();
        let asset = app.asset_resolver().get(MODULE_ASSET.to_string())
            .ok_or("This Studio build does not contain its workstation module.")?;
        let selected = selected_store(&app, asset.bytes());
        // A corrupt store/path is not equivalent to an absent store.
        let signed_store = !matches!(&selected, Ok(None));
        let running_package_sequence = slot.as_ref().and_then(|running| running.package_sequence);
        let mut selected_package_sequence = running_package_sequence;
        let mut previous_package_sequence = None;
        let package_store_status = if external_store_requested() {
            "external"
        } else if running_package_sequence.is_some() {
            "running"
        } else if PACKAGE_ACTION.load(Ordering::Acquire) {
            "busy"
        } else if !package_management_enabled {
            "unavailable"
        } else {
            match &selected {
                Ok(None) => "empty",
                Ok(Some(root)) => match key.as_ref().ok().and_then(|key| package::inspect_selection(root, key, asset.bytes()).ok()) {
                    Some(selection) => {
                        selected_package_sequence = selection.current();
                        previous_package_sequence = selection.previous();
                        if selected_package_sequence.is_some() { "selected" } else { "empty" }
                    }
                    None => "invalid-or-locked",
                },
                Err(_) => "invalid-or-locked",
            }
        };
        let configured = match &selected {
            Ok(None) => manual_config().is_ok(),
            Ok(Some(root)) => signed_store_trust_configured && root.is_dir()
                && (external_store_requested() || selected_package_sequence.is_some()),
            Err(_) => false,
        };
        Ok(Capability {
            platform: env::consts::OS, architecture: env::consts::ARCH,
            configured, running: slot.is_some(), bundled_runtime: false, signed_store,
            signed_store_trust_configured, running_package_sequence, package_management_enabled,
            package_store_status, selected_package_sequence, previous_package_sequence,
        })
    }).await.map_err(|_| "Workstation capability check failed.".to_string())?
}

#[tauri::command]
pub async fn start_native_workstation(
    webview: tauri::Webview, app: tauri::AppHandle, origin: String,
) -> Result<Launch, String> {
    if webview.label() != "main" || !allowed_origin(&origin) {
        return Err("Unsupported native workstation origin.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let mut slot = RUNNING.lock().map_err(|_| "Workstation state unavailable.")?;
        if EXITING.load(Ordering::Acquire) { return Err("Studio is closing.".into()); }
        if PACKAGE_ACTION.load(Ordering::Acquire) { return Err("Local package management is in progress.".into()); }
        clean_finished(&mut slot);
        if let Some(running) = slot.as_ref() {
            if running.origin != origin { return Err("Stop the existing workstation first.".into()); }
            return Ok(Launch { code: running.code.clone(), started: false });
        }
        let asset = app.asset_resolver().get(MODULE_ASSET.to_string())
            .ok_or("This Studio build does not contain its workstation module.")?;
        let selected = selected_store(&app, asset.bytes())?;
        let signed = selected.is_some();
        let (config, store_lease, package_sequence) = if let Some(root) = selected {
            if !signed_store_allowed() { return Err("Signed workstation packages are not enabled for this distribution.".into()); }
            let checked = package::open_active(&root, &package::build_key()?, asset.bytes())?;
            let config = Config { node: checked.node, home: checked.home, sha256: checked.node_sha256 };
            (config, Some(checked.lease), Some(checked.sequence))
        } else {
            // Existing explicit operator-managed runtime remains supported.
            // A failed signed-store selection never falls back to this branch.
            (manual_config()?, None, None)
        };
        if digest_file(&config.node)? != config.sha256 {
            return Err("Installed runtime does not match its SHA-256 pin.".into());
        }
        verify_module(&config.home.join(MODULE), asset.bytes())?;
        let (child, code) = launch_process(workstation_command(&config, &origin, signed))?;
        if EXITING.load(Ordering::Acquire) { return Err("Studio is closing.".into()); }
        *slot = Some(Running { child, _store_lease: store_lease, package_sequence, origin, code: code.clone() });
        Ok(Launch { code, started: true })
    }).await.map_err(|_| "Workstation startup failed.".to_string())?
}

#[tauri::command]
pub async fn stop_native_workstation(webview: tauri::Webview, expected_code: Option<String>) -> Result<(), String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let mut slot = RUNNING.lock().map_err(|_| "Workstation state unavailable.")?;
        if expected_code.as_ref().is_none_or(|code| slot.as_ref().is_some_and(|r| &r.code == code)) {
            *slot = None; // Drop kills and reaps only the owned child.
        }
        Ok(())
    }).await.map_err(|_| "Workstation stop failed.".to_string())?
}

pub fn shutdown() {
    EXITING.store(true, Ordering::Release);
    if let Ok(mut slot) = RUNNING.lock() { *slot = None; }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn restricts_native_origins_and_readiness_codes() {
        let code = "ab".repeat(32);
        assert!(allowed_origin("tauri://localhost"));
        assert!(allowed_origin("http://tauri.localhost"));
        assert!(!allowed_origin("https://studio.openmanuscript.org"));
        assert!(!allowed_origin("http://127.0.0.1:43871"));
        assert!(!allowed_origin("http://tauri.localhost.evil.example"));
        let mut ready = Cursor::new(format!("ready\r\nSession pairing code: {code}\r\n"));
        assert_eq!(read_ready_code(&mut ready), Some(code.clone()));
        assert!(read_ready_code(&mut Cursor::new("Session pairing code: wrong\n")).is_none());
        assert!(read_ready_code(&mut Cursor::new(format!("{}\nSession pairing code: {code}\n", "x".repeat(4096)))).is_none());
        assert!(!is_hex_digest(&"A".repeat(64)));
    }

    #[test]
    fn verifies_exact_module_and_runtime_bytes() {
        let dir = env::temp_dir().join(format!("omi-native-workstation-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let module = dir.join(MODULE);
        fs::write(&module, b"abc").unwrap();
        assert!(verify_module(&module, b"abc").is_ok());
        assert!(verify_module(&module, b"ab").is_err());
        assert!(verify_module(&module, b"abd").is_err());
        assert_eq!(digest_file(&module).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn signed_package_can_launch_exact_node_and_blocks_updates_until_reaped() {
        let dir = tempfile::tempdir().unwrap();
        let (key, module, store) = package::fixture(dir.path(), true);
        let checked = package::open_active(&store, &key, &module).unwrap();
        let config = Config { node: checked.node, home: checked.home, sha256: checked.node_sha256 };
        assert_eq!(digest_file(&config.node).unwrap(), config.sha256);
        verify_module(&config.home.join(MODULE), &module).unwrap();
        let (child, code) = launch_process(workstation_command(&config, "tauri://localhost", true)).unwrap();
        assert_eq!(code, "12".repeat(32));
        let running = Running { child, _store_lease: Some(checked.lease), package_sequence: Some(checked.sequence),
            origin: "tauri://localhost".into(), code };
        assert!(package::open_active(&store, &key, &module).is_err());
        drop(running);
        assert!(!store.join(".transaction.lock").exists());
        assert!(package::open_active(&store, &key, &module).is_ok());
    }

    #[test]
    fn starts_and_reaps_an_owned_node_process() {
        // Node is present in the existing desktop CI matrix. This intentionally
        // tests the production subprocess/readiness adapter, not PDF fidelity.
        let code = "12".repeat(32);
        let mut command = Command::new("node");
        command.arg("-e").arg(format!("console.log('Session pairing code: {code}'); setInterval(()=>{{}}, 1000)"));
        let (mut child, reported) = launch_process(command).unwrap();
        assert_eq!(reported, code);
        assert!(child.0.try_wait().unwrap().is_none());
        let _ = child.0.kill();
        assert!(child.0.wait().is_ok());
    }
}
