//! Opt-in, signed, content-free workstation distribution channel.
//! No WebView URL, credentials, manuscript, cookie or processor request.
use reqwest::{Client, Response, Url};
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{File, OpenOptions},
    io::{Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use crate::native_workstation_package::{self as package, ArchiveExpectation};

const MAGIC: &[u8;8] = b"OMIWSC01";
const MAX_CATALOG: usize = 256 * 1024;
const MAX_ENVELOPE: usize = MAX_CATALOG + 76;
const MAX_ARCHIVE: u64 = 4 * 1024 * 1024 * 1024 + 16 * 1024 * 1024 + 76;
const MAX_SEQUENCE: u64 = 9_007_199_254_740_991;
const MAX_TTL: u64 = 7 * 86400;
const MAX_DOWNLOAD_ATTEMPTS: u8 = 3;
const DOWNLOAD_DEADLINE: Duration = Duration::from_secs(20 * 60);
const TARGETS: [&str;4] = ["linux-x64", "windows-x64", "macos-x64", "macos-arm64"];

fn invalid() -> String { "Signed workstation catalog or archive verification failed.".into() }
fn ensure(ok: bool) -> Result<(), String> { if ok { Ok(()) } else { Err(invalid()) } }
fn hex(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn now() -> Result<u64, String> {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).map_err(|_| invalid())
}

// Only the distribution build can configure this origin. There are no
// catalog-provided URLs, proxy credentials, or cross-origin redirects.
fn parse_base(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| invalid())?;
    ensure(raw == url.as_str() && url.scheme() == "https" &&
        url.domain().is_some_and(|host| host.contains('.') && !host.ends_with('.')) &&
        url.port_or_known_default() == Some(443) && url.username().is_empty() &&
        url.password().is_none() && url.query().is_none() && url.fragment().is_none() &&
        url.path().ends_with('/') &&
        url.path().bytes().all(|b| b.is_ascii_alphanumeric() || b"/_-".contains(&b)))?;
    Ok(url)
}
fn base() -> Result<Url, String> {
    parse_base(option_env!("OMI_WORKSTATION_CATALOG_BASE_URL")
        .ok_or("This Studio build has no workstation distribution channel.")?)
}
pub(super) fn available() -> bool { base().is_ok() && package::target().is_ok() }

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Entry {
    target: String,
    source_sha: String,
    module_sha256: String,
    pub(super) release_sequence: u64,
    manifest_sha256: String,
    pub(super) archive_sha256: String,
    pub(super) bytes: u64,
}
impl Entry {
    fn valid(&self) -> bool {
        TARGETS.contains(&self.target.as_str()) && hex(&self.source_sha, 40) &&
            hex(&self.module_sha256, 64) && (1..=MAX_SEQUENCE).contains(&self.release_sequence) &&
            hex(&self.manifest_sha256, 64) && hex(&self.archive_sha256, 64) &&
            (77..=MAX_ARCHIVE).contains(&self.bytes)
    }
    fn asset_name(&self) -> String { format!("{}.omi-workstation", self.archive_sha256) }
    pub(super) fn expectation(&self) -> ArchiveExpectation<'_> {
        ArchiveExpectation { manifest_sha256: &self.manifest_sha256, archive_sha256: &self.archive_sha256,
            source_sha: &self.source_sha, release_sequence: self.release_sequence, bytes: self.bytes }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Catalog { format: String, issued_at: u64, expires_at: u64, entries: Vec<Entry> }
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Offer {
    #[serde(flatten)]
    pub(super) entry: Entry,
    expires_at: u64,
}
impl Offer {
    pub(super) fn ensure_fresh(&self) -> Result<(), String> { ensure(now()? < self.expires_at) }
}

fn verify_catalog(bytes: &[u8], key: &[u8;32], clock: u64) -> Result<Catalog, String> {
    ensure((77..=MAX_ENVELOPE).contains(&bytes.len()) && &bytes[..8] == MAGIC)?;
    let len = u32::from_be_bytes(bytes[8..12].try_into().map_err(|_| invalid())?) as usize;
    ensure((1..=MAX_CATALOG).contains(&len) && bytes.len() == 12 + len + 64)?;
    let json = &bytes[12..12+len];
    UnparsedPublicKey::new(&ED25519, key).verify(json, &bytes[12+len..]).map_err(|_| invalid())?;
    let catalog: Catalog = serde_json::from_slice(json).map_err(|_| invalid())?;
    ensure(catalog.format == "omi-workstation-catalog/1" && catalog.issued_at > 0 &&
        catalog.issued_at <= clock.saturating_add(300) && catalog.expires_at > clock &&
        catalog.expires_at > catalog.issued_at && catalog.expires_at - catalog.issued_at <= MAX_TTL &&
        catalog.entries.len() <= 64)?;
    let mut seen = BTreeSet::new();
    for entry in &catalog.entries {
        ensure(entry.valid() && seen.insert((&entry.target, &entry.module_sha256, entry.release_sequence)))?;
    }
    Ok(catalog)
}

fn select(catalog: Catalog, target: &str, module_digest: &str, high_water: u64) -> Option<Offer> {
    let expires_at = catalog.expires_at;
    catalog.entries.into_iter()
        .filter(|entry| entry.target == target && entry.module_sha256 == module_digest &&
            entry.release_sequence > high_water)
        .max_by_key(|entry| entry.release_sequence)
        .map(|entry| Offer { entry, expires_at })
}

fn client() -> Result<Client, String> {
    // Reuse the locked ring TLS stack; never disable certificate validation.
    let _ = rustls::crypto::ring::default_provider().install_default();
    Client::builder().https_only(true).no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(30))
        .user_agent("OpenManuscriptStudio-workstation/1")
        .build().map_err(|_| "Cannot initialize workstation distribution HTTPS client.".into())
}

async fn get(client: &Client, url: Url, deadline: Duration) -> Result<Response, String> {
    let response = client.get(url).header(reqwest::header::ACCEPT_ENCODING, "identity")
        .timeout(deadline).send().await.map_err(|_| "Workstation distribution request failed.")?;
    // In particular, do not treat 3xx or 206 as successful complete data.
    ensure(response.status() == reqwest::StatusCode::OK &&
        response.headers().get_all(reqwest::header::CONTENT_ENCODING).iter()
            .all(|value| value.as_bytes().eq_ignore_ascii_case(b"identity")))?;
    Ok(response)
}

async fn read_catalog(mut response: Response) -> Result<Vec<u8>, String> {
    ensure(response.content_length().is_none_or(|length| length <= MAX_ENVELOPE as u64))?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| invalid())? {
        ensure(chunk.len() <= MAX_ENVELOPE - bytes.len())?;
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub(super) async fn fetch_offer(key: &[u8;32], module_digest: &str, high_water: u64)
    -> Result<Option<Offer>, String> {
    ensure(hex(module_digest, 64) && high_water <= MAX_SEQUENCE)?;
    let target = package::target()?;
    let response = get(&client()?, base()?.join("catalog.omi-catalog").map_err(|_| invalid())?,
        Duration::from_secs(30)).await?;
    let bytes = read_catalog(response).await?;
    Ok(select(verify_catalog(&bytes, key, now()?)?, target, module_digest, high_water))
}

// Content-free operation state. A WebView-generated random identifier is
// used solely to correlate progress and cancellation, not to authorize a
// package, origin or trust key. Only the single native online guard starts it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum Phase { Checking, Confirming, Downloading, Retrying, Verifying, Installing }

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DownloadProgress {
    operation_id: String,
    phase: Phase,
    received_bytes: u64,
    total_bytes: u64,
    attempt: u8,
    cancel_requested: bool,
}
impl DownloadProgress {
    fn new(id: String) -> Self {
        Self { operation_id: id, phase: Phase::Checking, received_bytes: 0,
            total_bytes: 0, attempt: 0, cancel_requested: false }
    }
    fn request_cancel(&mut self) -> bool {
        if self.phase == Phase::Installing { return false; }
        self.cancel_requested = true;
        true
    }
    fn transition(&mut self, phase: Phase, received: u64, total: u64, attempt: u8)
        -> Result<(), String> {
        ensure(!self.cancel_requested && self.phase != Phase::Installing && received <= total &&
            total <= MAX_ARCHIVE && attempt <= MAX_DOWNLOAD_ATTEMPTS)?;
        self.phase = phase;
        self.received_bytes = received;
        self.total_bytes = total;
        self.attempt = attempt;
        Ok(())
    }
}
static DOWNLOAD_PROGRESS: Mutex<Option<DownloadProgress>> = Mutex::new(None);

pub(super) struct DownloadSession { id: String }
impl DownloadSession {
    pub(super) fn begin(id: String) -> Result<Self, String> {
        ensure(hex(&id, 32))?;
        let mut slot = DOWNLOAD_PROGRESS.lock().map_err(|_| invalid())?;
        ensure(slot.is_none())?;
        *slot = Some(DownloadProgress::new(id.clone()));
        Ok(Self { id })
    }
    pub(super) fn cancelled(&self) -> bool {
        DOWNLOAD_PROGRESS.lock().ok().and_then(|slot|
            slot.as_ref().filter(|p| p.operation_id == self.id).map(|p| p.cancel_requested))
            .unwrap_or(true)
    }
    pub(super) fn update(&self, phase: Phase, received: u64, total: u64, attempt: u8)
        -> Result<(), String> {
        let mut slot = DOWNLOAD_PROGRESS.lock().map_err(|_| invalid())?;
        let progress = slot.as_mut().filter(|p| p.operation_id == self.id).ok_or_else(invalid)?;
        progress.transition(phase, received, total, attempt)
    }
    pub(super) fn begin_install(&self, total: u64) -> Result<(), String> {
        let mut slot = DOWNLOAD_PROGRESS.lock().map_err(|_| invalid())?;
        let progress = slot.as_mut().filter(|p| p.operation_id == self.id).ok_or_else(invalid)?;
        // This is the cancellation commit boundary. Once installing, a
        // cancellation request cannot report success; native transactions
        // retain their previous atomic-state semantics.
        ensure(progress.phase == Phase::Verifying && progress.total_bytes == total &&
            progress.received_bytes == total)?;
        progress.transition(Phase::Installing, total, total, progress.attempt)
    }
}
impl Drop for DownloadSession {
    fn drop(&mut self) {
        if let Ok(mut slot) = DOWNLOAD_PROGRESS.lock() {
            if slot.as_ref().is_some_and(|p| p.operation_id == self.id) { *slot = None; }
        }
    }
}
pub(super) fn progress(id: &str) -> Result<Option<DownloadProgress>, String> {
    ensure(hex(id, 32))?;
    let slot = DOWNLOAD_PROGRESS.lock().map_err(|_| invalid())?;
    Ok(slot.as_ref().filter(|p| p.operation_id == id).cloned())
}
pub(super) fn cancel(id: &str) -> Result<bool, String> {
    ensure(hex(id, 32))?;
    let mut slot = DOWNLOAD_PROGRESS.lock().map_err(|_| invalid())?;
    Ok(slot.as_mut().filter(|p| p.operation_id == id).is_some_and(DownloadProgress::request_cancel))
}

/// The exact archive bound includes framing, original signed manifest and
/// every file byte. A transport digest is also checked in the native installer
/// while copying the same file handle into the private stage.
struct Transfer<W> { output: W, expected: u64, received: u64, hash: Sha256 }
impl<W: Write> Transfer<W> {
    fn new(output: W, expected: u64) -> Result<Self, String> {
        ensure((77..=MAX_ARCHIVE).contains(&expected))?;
        Ok(Self { output, expected, received: 0, hash: Sha256::new() })
    }
    fn chunk(&mut self, data: &[u8]) -> Result<(), String> {
        let next = self.received.checked_add(data.len() as u64).ok_or_else(invalid)?;
        ensure(next <= self.expected)?;
        self.output.write_all(data).map_err(|_| "Cannot write workstation package download.")?;
        self.hash.update(data);
        self.received = next;
        Ok(())
    }
    fn finish(mut self, expected_sha: &str) -> Result<W, String> {
        let actual: String = self.hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        ensure(self.received == self.expected && actual == expected_sha)?;
        self.output.flush().map_err(|_| invalid())?;
        Ok(self.output)
    }
}

pub(super) struct DownloadedArchive {
    // Keep ownership of the private stage until the installation returns.
    _directory: tempfile::TempDir,
    pub(super) path: PathBuf,
}

impl Transfer<File> {
    fn restart(&mut self) -> Result<(), String> {
        self.output.set_len(0).map_err(|_| invalid())?;
        self.output.seek(SeekFrom::Start(0)).map_err(|_| invalid())?;
        self.hash = Sha256::new();
        self.received = 0;
        Ok(())
    }
}

fn identity_encoding(response: &Response) -> bool {
    response.headers().get_all(reqwest::header::CONTENT_ENCODING).iter()
        .all(|value| value.as_bytes().eq_ignore_ascii_case(b"identity"))
}

/// Validate a complete response or an exact remaining byte range. A server
/// ignoring Range may return a complete 200; it must replace, not append to,
/// the previous partial bytes. Never accept multipart or an arbitrary 206.
fn response_offset(response: &Response, offset: u64, total: u64) -> Result<u64, String> {
    ensure(identity_encoding(response) && offset < total)?;
    let ranges = response.headers().get_all(reqwest::header::CONTENT_RANGE);
    if response.status() == reqwest::StatusCode::OK {
        ensure(ranges.iter().count() == 0 &&
            response.content_length().is_none_or(|length| length == total))?;
        return Ok(0);
    }
    ensure(offset > 0 && response.status() == reqwest::StatusCode::PARTIAL_CONTENT)?;
    let expected = format!("bytes {offset}-{}/{total}", total - 1);
    ensure(ranges.iter().count() == 1 &&
        ranges.iter().next().is_some_and(|value| value.as_bytes() == expected.as_bytes()) &&
        response.content_length().is_none_or(|length| length == total - offset))?;
    Ok(offset)
}

#[derive(Clone, Copy)]
enum AttemptFailure { Network, Invalid, Cancelled }

async fn receive_attempt(client: &Client, url: &Url, transfer: &mut Transfer<File>,
    deadline: Duration, cancelled: &impl Fn() -> bool,
    report: &impl Fn(Phase, u64, u64, u8) -> Result<(), String>, attempt: u8)
    -> Result<(), AttemptFailure> {
    if cancelled() { return Err(AttemptFailure::Cancelled); }
    let offset = transfer.received;
    let mut request = client.get(url.clone()).header(reqwest::header::ACCEPT_ENCODING, "identity")
        .timeout(deadline);
    if offset != 0 { request = request.header(reqwest::header::RANGE, format!("bytes={offset}-")); }
    let mut response = request.send().await.map_err(|_| AttemptFailure::Network)?;
    if cancelled() { return Err(AttemptFailure::Cancelled); }
    let start = response_offset(&response, offset, transfer.expected)
        .map_err(|_| AttemptFailure::Invalid)?;
    if start == 0 && offset != 0 {
        transfer.restart().map_err(|_| AttemptFailure::Invalid)?;
    }
    report(Phase::Downloading, transfer.received, transfer.expected, attempt)
        .map_err(|_| AttemptFailure::Cancelled)?;
    loop {
        if cancelled() { return Err(AttemptFailure::Cancelled); }
        let chunk = response.chunk().await.map_err(|_| AttemptFailure::Network)?;
        if cancelled() { return Err(AttemptFailure::Cancelled); }
        let Some(chunk) = chunk else { break; };
        transfer.chunk(&chunk).map_err(|_| AttemptFailure::Invalid)?;
        report(Phase::Downloading, transfer.received, transfer.expected, attempt)
            .map_err(|_| AttemptFailure::Cancelled)?;
    }
    if transfer.received != transfer.expected { return Err(AttemptFailure::Network); }
    Ok(())
}

async fn transfer_archive(client: &Client, url: &Url, file: File, entry: &Entry,
    budget: Duration, cancelled: &impl Fn() -> bool,
    report: &impl Fn(Phase, u64, u64, u8) -> Result<(), String>) -> Result<File, String> {
    let mut transfer = Transfer::new(file, entry.bytes)?;
    let started = Instant::now();
    for attempt in 1..=MAX_DOWNLOAD_ATTEMPTS {
        ensure(!cancelled())?;
        let remaining = budget.checked_sub(started.elapsed()).filter(|d| !d.is_zero())
            .ok_or("Workstation package download timed out.")?;
        report(if attempt == 1 { Phase::Downloading } else { Phase::Retrying },
            transfer.received, entry.bytes, attempt)?;
        match receive_attempt(client, url, &mut transfer, remaining, cancelled, report, attempt).await {
            Ok(()) => {
                report(Phase::Verifying, transfer.received, entry.bytes, attempt)?;
                ensure(!cancelled())?;
                return transfer.finish(&entry.archive_sha256);
            }
            Err(AttemptFailure::Network) if attempt < MAX_DOWNLOAD_ATTEMPTS &&
                transfer.received < transfer.expected && !cancelled() => {
                // Resume only transient transport failures. No retry for
                // invalid headers, bounds, local write failure or bad digest.
                // All requests share the same absolute elapsed-time budget.
            }
            Err(AttemptFailure::Cancelled) => return Err("Workstation package download cancelled.".into()),
            _ => return Err("Workstation package transfer failed verification or ended prematurely.".into()),
        }
    }
    Err(invalid())
}

pub(super) async fn download(offer: &Offer, parent: &Path, cancelled: impl Fn() -> bool,
    report: impl Fn(Phase, u64, u64, u8) -> Result<(), String>) -> Result<DownloadedArchive, String> {
    offer.ensure_fresh()?;
    ensure(offer.entry.valid() && !cancelled() && parent.is_absolute())?;
    // The owner retains this private temporary sibling for the entire
    // confirmed operation, including bounded Range retries. Handled failure
    // or user cancellation drops it; no path-based orphan scavenger.
    let directory = tempfile::Builder::new().prefix(".omi-download-").tempdir_in(parent)
        .map_err(|_| "Cannot stage workstation package download.")?;
    let path = directory.path().join("package.omi-workstation");
    let file: File = OpenOptions::new().write(true).create_new(true).open(&path).map_err(|_| invalid())?;
    let url = base()?.join(&offer.entry.asset_name()).map_err(|_| invalid())?;
    let file = transfer_archive(&client()?, &url, file, &offer.entry, DOWNLOAD_DEADLINE, &cancelled, &report).await?;
    ensure(!cancelled())?;
    file.sync_all().map_err(|_| invalid())?;
    drop(file);
    offer.ensure_fresh()?;
    Ok(DownloadedArchive { _directory: directory, path })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, io::{Read, Write}, net::TcpListener, thread};

    #[test]
    fn restricts_compile_time_channel_base_and_derives_asset_names() {
        let url = parse_base("https://packages.example.org/workstation/").unwrap();
        assert_eq!(url.join("catalog.omi-catalog").unwrap().as_str(),
            "https://packages.example.org/workstation/catalog.omi-catalog");
        for bad in ["http://packages.example.org/", "https://localhost/", "https://127.0.0.1/",
            "https://user@packages.example.org/", "https://packages.example.org:444/",
            "https://packages.example.org/catalog.json", "https://packages.example.org/a/../b/",
            "https://packages.example.org/%2e%2e/", "https://packages.example.org/?q=x"] {
            assert!(parse_base(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn verifies_actual_publisher_catalog_and_installs_only_its_exact_archive() {
        let dir = tempfile::tempdir().unwrap();
        let (key, module, store) = package::fixture(dir.path(), false);
        let bytes = fs::read(dir.path().join("catalog.omi-catalog")).unwrap();
        let clock = now().unwrap();
        let catalog = verify_catalog(&bytes, &key, clock).unwrap();
        assert_eq!(catalog.entries.len(), 2);
        let target = package::target().unwrap();
        let module_sha = package::digest(&module);
        let offer = select(catalog, target, &module_sha, 1).unwrap();
        assert_eq!(offer.entry.release_sequence, 3);
        assert!(select(verify_catalog(&bytes, &key, clock).unwrap(), target, &module_sha, 3).is_none());
        assert!(select(verify_catalog(&bytes, &key, clock).unwrap(), target, &"a".repeat(64), 1).is_none());
        assert!(select(verify_catalog(&bytes, &key, clock).unwrap(), "unsupported", &module_sha, 1).is_none());
        assert!(verify_catalog(&bytes, &[0;32], clock).is_err());
        assert!(verify_catalog(&bytes, &key, clock + 7200).is_err());
        let mut changed = bytes.clone(); changed[20] ^= 1;
        assert!(verify_catalog(&changed, &key, clock).is_err());
        changed = bytes.clone(); changed.push(0);
        assert!(verify_catalog(&changed, &key, clock).is_err());
        let first = fs::read(store.join("state.json")).unwrap();
        let archive = dir.path().join("package-3.omi-workstation");
        let archive_bytes = fs::read(&archive).unwrap();
        assert_eq!(offer.entry.archive_sha256, package::digest(&archive_bytes));
        assert_eq!(offer.entry.bytes, archive_bytes.len() as u64);
        assert_eq!(offer.entry.asset_name(), format!("{}.omi-workstation", package::digest(&archive_bytes)));
        // A valid but different signed package cannot be substituted.
        assert!(package::install_archive_checked(&store, &dir.path().join("package-2.omi-workstation"),
            &key, &module, 1, Some(1), Some(offer.entry.expectation())).is_err());
        let mut wrong = offer.entry.clone(); wrong.archive_sha256 = "f".repeat(64);
        assert!(package::install_archive_checked(&store, &archive, &key, &module, 1, Some(1),
            Some(wrong.expectation())).is_err());
        assert_eq!(fs::read(store.join("state.json")).unwrap(), first);
        assert_eq!(package::install_archive_checked(&store, &archive, &key, &module, 1, Some(1),
            Some(offer.entry.expectation())).unwrap().current_sequence, Some(3));
    }

    #[test]
    fn download_transfer_rejects_truncation_overflow_and_digest_mismatch() {
        let bytes = vec![7u8; 100];
        let sha = package::digest(&bytes);
        let mut valid = Transfer::new(Vec::new(), 100).unwrap();
        valid.chunk(&bytes[..40]).unwrap(); valid.chunk(&bytes[40..]).unwrap();
        assert_eq!(valid.finish(&sha).unwrap(), bytes);
        let mut short = Transfer::new(Vec::new(), 100).unwrap();
        short.chunk(&bytes[..99]).unwrap(); assert!(short.finish(&sha).is_err());
        let mut large = Transfer::new(Vec::new(), 100).unwrap();
        assert!(large.chunk(&[0;101]).is_err()); assert!(large.output.is_empty());
        let mut wrong = Transfer::new(Vec::new(), 100).unwrap();
        wrong.chunk(&bytes).unwrap(); assert!(wrong.finish(&"0".repeat(64)).is_err());
    }

    #[test]
    fn cancellation_and_commit_boundary_are_operation_scoped() {
        let id = "a".repeat(32);
        let other = "b".repeat(32);
        let session = DownloadSession::begin(id.clone()).unwrap();
        assert!(DownloadSession::begin(other.clone()).is_err());
        assert!(progress(&other).unwrap().is_none());
        assert!(!cancel(&other).unwrap());
        session.update(Phase::Downloading, 10, 100, 1).unwrap();
        assert_eq!(progress(&id).unwrap().unwrap().received_bytes, 10);
        assert!(cancel(&id).unwrap());
        assert!(session.cancelled());
        assert!(session.update(Phase::Verifying, 100, 100, 1).is_err());
        assert!(session.begin_install(100).is_err());
        drop(session);
        assert!(progress(&id).unwrap().is_none());
        let next = DownloadSession::begin(other.clone()).unwrap();
        next.update(Phase::Verifying, 100, 100, 2).unwrap();
        next.begin_install(100).unwrap();
        assert!(!cancel(&other).unwrap());
        assert_eq!(progress(&other).unwrap().unwrap().phase, Phase::Installing);
        assert!(!next.cancelled());
        drop(next);
        assert!(progress(&other).unwrap().is_none());
    }

    fn range_fixture(responses: Vec<(Option<String>, Vec<u8>)>) -> (Url, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let join = thread::spawn(move || {
            listener.set_nonblocking(true).unwrap();
            for (expected, response) in responses {
                let started = Instant::now();
                let mut socket = loop {
                    match listener.accept() {
                        Ok((socket, _)) => break socket,
                        Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                            assert!(started.elapsed() < Duration::from_secs(10), "Expected range retry");
                            thread::sleep(Duration::from_millis(5));
                        }
                        Err(err) => panic!("Fixture accept failed: {err}"),
                    }
                };
                socket.set_nonblocking(false).unwrap();
                socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") && request.len() < 8192 {
                    let mut byte = [0;1]; socket.read_exact(&mut byte).unwrap(); request.push(byte[0]);
                }
                let request = String::from_utf8_lossy(&request).to_ascii_lowercase();
                let range = request.lines().find_map(|line| line.strip_prefix("range: ")).map(str::to_owned);
                assert_eq!(range, expected);
                assert!(request.starts_with("get /package.omi-workstation "));
                socket.write_all(&response).unwrap();
                let _ = socket.shutdown(std::net::Shutdown::Write);
            }
        });
        (Url::parse(&format!("http://{addr}/package.omi-workstation")).unwrap(), join)
    }

    fn response_bytes(headers: &str, body: &[u8]) -> Vec<u8> {
        let mut bytes = headers.as_bytes().to_vec(); bytes.extend_from_slice(body); bytes
    }
    fn fixture_client() -> Client {
        let _ = rustls::crypto::ring::default_provider().install_default();
        Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(5)).build().unwrap()
    }
    fn fixture_entry(bytes: &[u8]) -> Entry {
        Entry { target: "linux-x64".into(), source_sha: "a".repeat(40),
            module_sha256: "b".repeat(64), release_sequence: 2,
            manifest_sha256: "c".repeat(64), archive_sha256: package::digest(bytes),
            bytes: bytes.len() as u64 }
    }

    #[test]
    fn actual_transfer_resumes_exact_range_or_safely_restarts_full_response() {
        tauri::async_runtime::block_on(async {
            let client = fixture_client();
            let bytes: Vec<u8> = (0..100).collect();
            let entry = fixture_entry(&bytes);
            for restart in [false, true] {
                let partial = response_bytes("HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\n", &bytes[..40]);
                let rest = if restart {
                    response_bytes("HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\n", &bytes)
                } else {
                    response_bytes("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 40-99/100\r\nContent-Length: 60\r\nConnection: close\r\n\r\n", &bytes[40..])
                };
                let (url, server) = range_fixture(vec![(None, partial), (Some("bytes=40-".into()), rest)]);
                let dir = tempfile::tempdir().unwrap();
                let path = dir.path().join("download");
                let file = File::create(&path).unwrap();
                let updates = Mutex::new(Vec::new());
                let output = transfer_archive(&client, &url, file, &entry, Duration::from_secs(10),
                    &|| false, &|phase, received, total, attempt| {
                        updates.lock().unwrap().push((phase, received, total, attempt)); Ok(())
                    }).await.unwrap();
                output.sync_all().unwrap(); drop(output);
                server.join().unwrap();
                assert_eq!(fs::read(path).unwrap(), bytes);
                assert!(updates.lock().unwrap().contains(&(Phase::Retrying, 40, 100, 2)));
            }
        });
    }

    #[test]
    fn invalid_resume_range_and_cancelled_transfer_fail_closed() {
        tauri::async_runtime::block_on(async {
            let client = fixture_client();
            let bytes = vec![3;100];
            let entry = fixture_entry(&bytes);
            let partial = response_bytes("HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\n", &bytes[..40]);
            let wrong = response_bytes("HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 39-98/100\r\nContent-Length: 60\r\nConnection: close\r\n\r\n", &bytes[40..]);
            let (url, server) = range_fixture(vec![(None, partial), (Some("bytes=40-".into()), wrong)]);
            let dir = tempfile::tempdir().unwrap();
            let file = File::create(dir.path().join("download")).unwrap();
            assert!(transfer_archive(&client, &url, file, &entry, Duration::from_secs(10),
                &|| false, &|_,_,_,_| Ok(())).await.is_err());
            server.join().unwrap();
            assert_eq!(fs::metadata(dir.path().join("download")).unwrap().len(), 40);

            let response = response_bytes("HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\n", &bytes);
            let (url, server) = range_fixture(vec![(None, response)]);
            let cancelled = std::sync::atomic::AtomicBool::new(false);
            let file = File::create(dir.path().join("cancelled")).unwrap();
            assert!(transfer_archive(&client, &url, file, &entry, Duration::from_secs(10),
                &|| cancelled.load(std::sync::atomic::Ordering::Acquire),
                &|_, received, _, _| {
                    if received > 0 { cancelled.store(true, std::sync::atomic::Ordering::Release); }
                    Ok(())
                }).await.is_err());
            server.join().unwrap();
        });
    }

    // Test the actual HTTP response gate using a disposable loopback HTTP
    // fixture. Production client() remains HTTPS-only and never redirects.
    fn local_response(raw: &'static [u8]) -> (Url, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let join = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") && request.len() < 8192 {
                let mut byte = [0;1]; socket.read_exact(&mut byte).unwrap(); request.push(byte[0]);
            }
            let request = String::from_utf8_lossy(&request).to_ascii_lowercase();
            assert!(request.starts_with("get /catalog.omi-catalog "));
            assert!(!request.contains("\nauthorization:") && !request.contains("\ncookie:"));
            socket.write_all(raw).unwrap();
        });
        (Url::parse(&format!("http://{addr}/catalog.omi-catalog")).unwrap(), join)
    }

    #[test]
    fn actual_response_gate_rejects_redirect_partial_encoded_and_oversize() {
        tauri::async_runtime::block_on(async {
            // reqwest's rustls-no-provider build requires the same explicit
            // provider initialization as the production HTTPS client.
            let _ = rustls::crypto::ring::default_provider().install_default();
            let c = Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(5)).build().unwrap();
            for raw in [
                &b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"[..],
                &b"HTTP/1.1 206 Partial Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"[..],
                &b"HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"[..],
            ] {
                let (url, server) = local_response(raw);
                assert!(get(&c, url, Duration::from_secs(5)).await.is_err());
                server.join().unwrap();
            }
            let (url, server) = local_response(b"HTTP/1.1 200 OK\r\nContent-Length: 999999\r\nConnection: close\r\n\r\n");
            assert!(read_catalog(get(&c, url, Duration::from_secs(5)).await.unwrap()).await.is_err());
            server.join().unwrap();
            let (url, server) = local_response(b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc");
            assert_eq!(read_catalog(get(&c, url, Duration::from_secs(5)).await.unwrap()).await.unwrap(), b"abc");
            server.join().unwrap();
        });
    }
}
