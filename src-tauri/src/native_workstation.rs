//! Opt-in desktop adapter for a locally administered, pinned Node runtime.
//! No WebView-controlled executable path, command line, URL or environment.
use sha2::{Digest, Sha256};
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use crate::native_workstation_package::{self as package, StoreLease};
use crate::native_workstation_catalog as catalog;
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
static ONLINE_PACKAGE_BUSY: AtomicBool = AtomicBool::new(false);
// An owned handle was lost without confirmed cleanup (including manual mode).
// Never automatically restart or mutate packages in this Studio session.
static NATIVE_CLEANUP_UNVERIFIED: AtomicBool = AtomicBool::new(false);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capability {
    platform: &'static str,
    architecture: &'static str,
    configured: bool,
    running: bool,
    cleanup_required: bool,
    // This build does not distribute Node or optional publishing tools.
    bundled_runtime: bool,
    signed_store: bool,
    signed_store_trust_configured: bool,
    running_package_sequence: Option<u64>,
    package_manager_available: bool,
    online_package_available: bool,
    external_store: bool,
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

// A snapshot is scoped to the process group/job Studio owns. Never return
// identifiers, command lines or paths, and never accept a caller PID.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessResources {
    protocol: &'static str,
    scope: &'static str,
    active_processes: u32,
    cpu_ms: u64,
    #[serde(rename = "memoryMiB")]
    memory_mib: u64,
}

fn mib_ceil(bytes: u64) -> u64 { bytes.div_ceil(1024 * 1024) }

#[cfg(unix)]
fn group_snapshot(processes: u32, ticks: u128, divisor: u128, bytes: u64)
    -> io::Result<ProcessResources> {
    if processes == 0 || divisor == 0 {
        return Err(io::Error::other("Process group accounting unavailable"));
    }
    let cpu_ms = u64::try_from(ticks / divisor)
        .map_err(|_| io::Error::other("Process group accounting overflow"))?;
    Ok(ProcessResources { protocol: "omi-workstation-process-resources/1",
        scope: "unix-tree-snapshot", active_processes: processes, cpu_ms,
        memory_mib: mib_ceil(bytes) })
}

// Live ancestry plus inherited process group: PDF tool subprocesses may
// create their own sessions. Include those still descended from our leader.
// Orphans reparented outside this tree and exited processes are not counted.
#[cfg(unix)]
struct ProcessSample { pid: u32, parent: u32, group: u32, start: u128, ticks: u128, bytes: u64 }

#[cfg(unix)]
fn aggregate_samples(samples: Vec<ProcessSample>, leader: u32, numerator: u128, divisor: u128)
    -> io::Result<ProcessResources> {
    use std::collections::{BTreeMap, BTreeSet, VecDeque};
    let by_pid: BTreeMap<u32, ProcessSample> = samples.into_iter().map(|s| (s.pid, s)).collect();
    let root = by_pid.get(&leader).ok_or_else(|| io::Error::other("Workstation leader not measurable"))?;
    if root.group != leader { return Err(io::Error::other("Workstation group changed")); }
    let mut children = BTreeMap::<u32, Vec<u32>>::new();
    let mut queue = VecDeque::new();
    for sample in by_pid.values() {
        // A parent cannot have started after its child. This rejects a
        // common PID reuse race in non-atomic process table snapshots.
        if sample.start >= root.start && sample.group == leader { queue.push_back(sample.pid); }
        if by_pid.get(&sample.parent).is_some_and(|parent| parent.start <= sample.start) {
            children.entry(sample.parent).or_default().push(sample.pid);
        }
    }
    let mut seen = BTreeSet::new();
    let mut ticks = 0u128;
    let mut bytes = 0u64;
    while let Some(pid) = queue.pop_front() {
        if !seen.insert(pid) { continue; }
        let sample = &by_pid[&pid];
        ticks = ticks.checked_add(sample.ticks).ok_or_else(|| io::Error::other("CPU overflow"))?;
        bytes = bytes.checked_add(sample.bytes).ok_or_else(|| io::Error::other("RSS overflow"))?;
        if let Some(descendants) = children.get(&pid) { queue.extend(descendants.iter().copied()); }
    }
    group_snapshot(seen.len() as u32, ticks.checked_mul(numerator)
        .ok_or_else(|| io::Error::other("CPU overflow"))?, divisor, bytes)
}

#[cfg(target_os = "linux")]
fn linux_stat(data: &str, pid: u32, page_bytes: u64) -> Option<ProcessSample> {
    // comm can contain spaces and closing parentheses. Everything after
    // the final ')' is the numbered stat field sequence starting at field 3.
    let (_, fields) = data.rsplit_once(')')?;
    let fields: Vec<&str> = fields.split_whitespace().take(22).collect();
    if fields.len() != 22 || matches!(fields[0], "Z" | "X" | "x") { return None; }
    Some(ProcessSample {
        pid, parent: fields[1].parse().ok()?, group: fields[2].parse().ok()?,
        start: fields[19].parse().ok()?,
        ticks: u128::from(fields[11].parse::<u64>().ok()?) + u128::from(fields[12].parse::<u64>().ok()?),
        bytes: (fields[21].parse::<i64>().ok()?.max(0) as u64).checked_mul(page_bytes)?,
    })
}

#[cfg(target_os = "linux")]
fn unix_group_resources(group: u32) -> io::Result<ProcessResources> {
    let ticks_per_sec = unsafe { libc::sysconf(libc::_SC_CLK_TCK) };
    let page_bytes = unsafe { libc::sysconf(libc::_SC_PAGESIZE) };
    if ticks_per_sec <= 0 || page_bytes <= 0 { return Err(io::Error::other("Invalid OS accounting units")); }
    let mut samples = Vec::new();
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    // Bound enumeration and each stat record. Processes may vanish during
    // this best-effort snapshot; no attempt to infer exited descendants.
    for (index, entry) in fs::read_dir("/proc")?.enumerate() {
        if index >= 65536 || std::time::Instant::now() >= deadline {
            return Err(io::Error::other("Process table scan limit"));
        }
        let entry = entry?;
        let name = entry.file_name();
        let Some(pid) = name.to_str().and_then(|s| s.parse::<u32>().ok()) else { continue; };
        let Ok(file) = File::open(entry.path().join("stat")) else { continue; };
        let mut data = Vec::new();
        if file.take(8193).read_to_end(&mut data).is_err() || data.len() > 8192 { continue; }
        if let Some(sample) = linux_stat(&String::from_utf8_lossy(&data), pid, page_bytes as u64) {
            samples.push(sample);
        }
    }
    aggregate_samples(samples, group, 1000, ticks_per_sec as u128)
}

#[cfg(target_os = "macos")]
#[allow(deprecated)] // Mach timebase is needed for libproc CPU accounting units.
fn unix_group_resources(group: u32) -> io::Result<ProcessResources> {
    // Fixed capacity, no arbitrary command invocation. Full buffers are
    // rejected rather than silently presenting a truncated table.
    let mut pids = vec![0 as libc::pid_t; 16384];
    let capacity = (pids.len() * std::mem::size_of::<libc::pid_t>()) as libc::c_int;
    let count = unsafe { libc::proc_listallpids(pids.as_mut_ptr().cast(), capacity) };
    if count <= 0 || count as usize >= pids.len() { return Err(io::Error::other("Process table unavailable")); }
    let mut timebase: libc::mach_timebase_info = unsafe { std::mem::zeroed() };
    if unsafe { libc::mach_timebase_info(&mut timebase) } != 0 || timebase.denom == 0 || timebase.numer == 0 {
        return Err(io::Error::other("Mach accounting units unavailable"));
    }
    let mut samples = Vec::new();
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    for &pid in &pids[..count as usize] {
        if std::time::Instant::now() >= deadline { return Err(io::Error::other("Process table scan limit")); }
        if pid <= 0 { continue; }
        let mut info: libc::proc_taskallinfo = unsafe { std::mem::zeroed() };
        let size = std::mem::size_of_val(&info) as libc::c_int;
        let result = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTASKALLINFO, 0,
            (&mut info as *mut libc::proc_taskallinfo).cast(), size) };
        if result != size || info.pbsd.pbi_pid != pid as u32 || info.ptinfo.pti_threadnum <= 0 { continue; }
        samples.push(ProcessSample {
            pid: pid as u32, parent: info.pbsd.pbi_ppid, group: info.pbsd.pbi_pgid,
            start: u128::from(info.pbsd.pbi_start_tvsec) * 1_000_000 + u128::from(info.pbsd.pbi_start_tvusec),
            ticks: u128::from(info.ptinfo.pti_total_user) + u128::from(info.ptinfo.pti_total_system),
            bytes: info.ptinfo.pti_resident_size,
        });
    }
    aggregate_samples(samples, group, u128::from(timebase.numer),
        u128::from(timebase.denom) * 1_000_000)
}

// Linux group membership verification, not the best-effort resource
// accounting snapshot. Unreadable records for live group members are errors.
// The caller retains the unreaped owned leader throughout this scan.
#[cfg(target_os = "linux")]
fn linux_group_quiescent(group: libc::pid_t) -> io::Result<bool> {
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    for (index, entry) in fs::read_dir("/proc")?.enumerate() {
        if index >= 65536 || std::time::Instant::now() >= deadline {
            return Err(io::Error::other("Process group scan limit"));
        }
        let entry = entry?;
        let name = entry.file_name();
        let Some(pid) = name.to_str().and_then(|s| s.parse::<libc::pid_t>().ok()) else { continue; };
        if pid <= 0 || pid == group { continue; }
        let actual = unsafe { libc::getpgid(pid) };
        if actual < 0 {
            if io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH) { continue; }
            return Err(io::Error::last_os_error());
        }
        if actual != group { continue; }
        let mut data = Vec::new();
        let read = File::open(entry.path().join("stat")).and_then(|file| file.take(8193).read_to_end(&mut data));
        if read.is_err() || data.len() > 8192 {
            let actual = unsafe { libc::getpgid(pid) };
            if actual >= 0 && actual != group { continue; }
            if actual < 0 && io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH) { continue; }
            return Err(io::Error::other("Cannot verify process group member"));
        }
        let stat = String::from_utf8_lossy(&data);
        let (_, fields) = stat.rsplit_once(')').ok_or_else(|| io::Error::other("Invalid process group record"))?;
        let mut fields = fields.split_whitespace();
        let state = fields.next().ok_or_else(|| io::Error::other("Missing process state"))?;
        let recorded_group = fields.nth(1).and_then(|v| v.parse::<libc::pid_t>().ok())
            .ok_or_else(|| io::Error::other("Missing process group"))?;
        if recorded_group != group { return Ok(false); }
        if !matches!(state, "Z" | "X" | "x") { return Ok(false); }
    }
    Ok(true)
}

// Darwin may return EPERM when signalling a group containing only exited
// members. Do not equate that error with successful termination: confirm
// group membership via the OS while the owned leader remains unreaped.
#[cfg(target_os = "macos")]
fn macos_group_quiescent(group: libc::pid_t) -> bool {
    let mut pids = vec![0 as libc::pid_t; 16384];
    let capacity = (pids.len() * std::mem::size_of::<libc::pid_t>()) as libc::c_int;
    // libproc returns zero both for an empty list and on error.
    unsafe { *libc::__error() = 0; }
    let count = unsafe { libc::proc_listpgrppids(group, pids.as_mut_ptr().cast(), capacity) };
    if count < 0 || count as usize >= pids.len() || (count == 0 && unsafe { *libc::__error() } != 0) {
        return false;
    }
    for &pid in &pids[..count as usize] {
        // Caller already confirmed the owned leader exited using waitid.
        if pid == group { continue; }
        if pid <= 0 { return false; }
        let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
        let size = std::mem::size_of_val(&info) as libc::c_int;
        let result = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0,
            (&mut info as *mut libc::proc_bsdinfo).cast(), size) };
        if result == size && info.pbi_pid == pid as u32 && info.pbi_pgid == group as u32 {
            if info.pbi_status != libc::SZOMB as u32 { return false; }
        } else {
            // A vanished or reparented member is no longer in this group.
            let actual = unsafe { libc::getpgid(pid) };
            if actual == group || (actual < 0 && io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH)) {
                return false;
            }
        }
    }
    true
}

struct Config {
    node: PathBuf,
    home: PathBuf,
    sha256: String,
}

// The job handle is private and non-inheritable. Its last close terminates
// the associated process tree, even if the native Studio process dies.
#[cfg(target_os = "windows")]
struct WindowsJob(std::os::windows::io::OwnedHandle);
#[cfg(target_os = "windows")]
impl WindowsJob {
    fn new() -> io::Result<Self> {
        use std::os::windows::io::FromRawHandle;
        use windows_sys::Win32::System::JobObjects::*;
        // SAFETY: null security attributes create a non-inheritable handle;
        // null name creates an anonymous job.
        let raw = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if raw.is_null() { return Err(io::Error::last_os_error()); }
        let job = Self(unsafe { std::os::windows::io::OwnedHandle::from_raw_handle(raw as _) });
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let result = unsafe { SetInformationJobObject(job.raw(), JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of_val(&limits) as u32) };
        if result == 0 { return Err(io::Error::last_os_error()); }
        Ok(job)
    }

    fn raw(&self) -> windows_sys::Win32::Foundation::HANDLE {
        use std::os::windows::io::AsRawHandle;
        self.0.as_raw_handle() as _
    }

    fn assign(&self, child: &Child) -> io::Result<()> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::AssignProcessToJobObject;
        if unsafe { AssignProcessToJobObject(self.raw(), child.as_raw_handle() as _) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    fn resources(&self) -> io::Result<ProcessResources> {
        use windows_sys::Win32::System::JobObjects::*;
        let mut accounting: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { std::mem::zeroed() };
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        if unsafe { QueryInformationJobObject(self.raw(), JobObjectBasicAccountingInformation,
            (&mut accounting as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
            std::mem::size_of_val(&accounting) as u32, std::ptr::null_mut()) } == 0 ||
            unsafe { QueryInformationJobObject(self.raw(), JobObjectExtendedLimitInformation,
            (&mut limits as *mut JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            std::mem::size_of_val(&limits) as u32, std::ptr::null_mut()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        // 100-ns units include terminated job members. PeakJobMemoryUsed
        // is the kernel's job memory metric, not current aggregate RSS.
        let user = u64::try_from(accounting.TotalUserTime).map_err(|_| io::Error::other("Invalid job CPU time"))?;
        let kernel = u64::try_from(accounting.TotalKernelTime).map_err(|_| io::Error::other("Invalid job CPU time"))?;
        let cpu_ms = user.checked_add(kernel).ok_or_else(|| io::Error::other("Job CPU overflow"))? / 10_000;
        Ok(ProcessResources { protocol: "omi-workstation-process-resources/1",
            scope: "windows-job-lifetime", active_processes: accounting.ActiveProcesses,
            cpu_ms, memory_mib: mib_ceil(limits.PeakJobMemoryUsed as u64) })
    }

    fn active(&self) -> io::Result<u32> {
        use windows_sys::Win32::System::JobObjects::*;
        let mut accounting: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { std::mem::zeroed() };
        if unsafe { QueryInformationJobObject(self.raw(), JobObjectBasicAccountingInformation,
            (&mut accounting as *mut JOBOBJECT_BASIC_ACCOUNTING_INFORMATION).cast(),
            std::mem::size_of_val(&accounting) as u32, std::ptr::null_mut()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(accounting.ActiveProcesses)
    }

    fn terminate_and_wait(&self) -> io::Result<()> {
        use windows_sys::Win32::System::JobObjects::TerminateJobObject;
        if self.active()? == 0 { return Ok(()); }
        if unsafe { TerminateJobObject(self.raw(), 1) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while self.active()? != 0 {
            if std::time::Instant::now() >= deadline {
                return Err(io::Error::new(io::ErrorKind::TimedOut, "Workstation job still active"));
            }
            thread::sleep(Duration::from_millis(20));
        }
        Ok(())
    }
}

struct OwnedChild {
    child: Child,
    #[cfg(target_os = "windows")]
    job: Option<WindowsJob>,
    #[cfg(unix)]
    parent_pipe: Option<std::process::ChildStdin>,
    store_lease: Option<StoreLease>,
    stopped: bool,
    stop_requested: bool,
}
impl OwnedChild {
    #[cfg(unix)]
    fn exited(&mut self) -> io::Result<bool> {
        // Keep the leader waitable until group termination. Reaping it
        // earlier could allow its numeric process-group ID to be recycled.
        loop {
            let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
            // SAFETY: owned child PID, valid output, no reaping.
            let rc = unsafe { libc::waitid(libc::P_PID, self.child.id() as libc::id_t,
                &mut info, libc::WEXITED | libc::WNOHANG | libc::WNOWAIT) };
            if rc == 0 { return Ok(unsafe { info.si_pid() } != 0); }
            let err = io::Error::last_os_error();
            if err.kind() != io::ErrorKind::Interrupted { return Err(err); }
        }
    }

    #[cfg(not(unix))]
    fn exited(&mut self) -> io::Result<bool> { self.child.try_wait().map(|s| s.is_some()) }

    fn resources(&mut self) -> io::Result<ProcessResources> {
        if self.stopped || self.exited()? {
            return Err(io::Error::other("Workstation not running"));
        }
        #[cfg(unix)]
        {
            // The unreaped owned leader anchors its process-group identity.
            // Check before and after the best-effort scan.
            let result = unix_group_resources(self.child.id())?;
            if self.exited()? { return Err(io::Error::other("Workstation exited during measurement")); }
            Ok(result)
        }
        #[cfg(target_os = "windows")]
        self.job.as_ref().ok_or_else(|| io::Error::other("Workstation job unavailable"))?.resources()
    }

    fn stop(&mut self) -> io::Result<()> {
        if self.stopped { return Ok(()); }
        self.stop_requested = true;
        #[cfg(unix)]
        {
            // Validate that the leader is still ours even if it has exited.
            // Never signal a recycled group after ECHILD or a failed wait.
            self.exited()?;
            let pgid = self.child.id() as libc::pid_t;
            // SAFETY: this child was spawned in its own process group.
            let rc = unsafe { libc::kill(-pgid, libc::SIGKILL) };
            if rc != 0 {
                let err = io::Error::last_os_error();
                if err.raw_os_error() != Some(libc::ESRCH) {
                    #[cfg(target_os = "macos")]
                    let confirmed_quiescent = err.raw_os_error() == Some(libc::EPERM) &&
                        self.exited()? && macos_group_quiescent(pgid);
                    #[cfg(not(target_os = "macos"))]
                    let confirmed_quiescent = false;
                    if !confirmed_quiescent { return Err(err); }
                }
                // No live group (or no such group): still reap the leader.
            }
            drop(self.parent_pipe.take());
            // SIGKILL delivery is not evidence that every member exited.
            // Keep the leader unreaped and its group identity anchored.
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            loop {
                if self.exited()? {
                    #[cfg(target_os = "linux")]
                    let quiescent = linux_group_quiescent(pgid)?;
                    #[cfg(target_os = "macos")]
                    let quiescent = macos_group_quiescent(pgid);
                    if quiescent { break; }
                }
                if std::time::Instant::now() >= deadline {
                    return Err(io::Error::new(io::ErrorKind::TimedOut, "Cannot verify workstation group shutdown"));
                }
                thread::sleep(Duration::from_millis(20));
            }
        }
        #[cfg(target_os = "windows")]
        if let Some(job) = &self.job {
            job.terminate_and_wait()?;
        } else if !self.exited()? {
            // Assignment failed before the startup gate could be released.
            self.child.kill()?;
        }
        self.child.wait()?;
        self.stopped = true;
        Ok(())
    }
}
impl Drop for OwnedChild {
    fn drop(&mut self) {
        if self.stop().is_err() {
            NATIVE_CLEANUP_UNVERIFIED.store(true, Ordering::Release);
            if let Some(lease) = self.store_lease.take() { lease.retain_on_disk(); }
        }
        // On successful stop, the lease drops only after the leader is reaped.
    }
}

struct Running {
    // OwnedChild retains the store lease through process cleanup.
    child: OwnedChild,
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

fn signed_store_requested() -> bool { env::var_os("OMI_WORKSTATION_STORE").is_some() }

fn signed_store_root() -> Result<PathBuf, String> {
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

fn store_root(app: &tauri::AppHandle, module: &[u8], prepare: bool) -> Result<PathBuf, String> {
    if signed_store_requested() {
        // An explicitly configured external operator store takes precedence.
        // Its parent must already exist; do not create arbitrary directories.
        return signed_store_root();
    }
    let root = managed_store_root(app, module)?;
    let parent = root.parent().ok_or("Invalid managed store path.")?;
    let base = parent.parent().ok_or("Invalid app data directory.")?;
    if prepare {
        fs::create_dir_all(base).map_err(|_| "Cannot create local package data directory.")?;
    }
    if package::path_present(base)? { package::directory(base)?; }
    if prepare { package::ensure_store_parent(parent)?; }
    else if package::path_present(parent)? { package::directory(parent)?; }
    Ok(root)
}

fn selected_store(app: &tauri::AppHandle, module: &[u8]) -> Result<Option<PathBuf>, String> {
    let root = store_root(app, module, false)?;
    if signed_store_requested() || package::path_present(&root)? { Ok(Some(root)) } else { Ok(None) }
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

// Fixed Node preload, not a document- or WebView-controlled script. The
// native parent owns the sole write end of stdin; EOF on unexpected parent
// death requests immediate termination of the inherited Unix process group.
#[cfg(unix)]
fn parent_watchdog(command: &mut Command) {
    command.arg("--import").arg("data:text/javascript,process.stdin.on('end'%2C()%3D%3Eprocess.kill(-process.pid%2C'SIGKILL'))%3Bprocess.stdin.on('error'%2C()%3D%3Eprocess.kill(-process.pid%2C'SIGKILL'))%3Bprocess.stdin.resume()%3B");
}

// Rust Command does not expose a stable Windows suspended-spawn/resume
// pair. Gate the pinned Node entry point with a fixed preload instead.
// Node starts, but no workstation module or tool runs until assignment.
// EOF before the single release byte (including a parent crash) exits.
// NODE_OPTIONS is overwritten, then removed by the preload so descendants
// do not inherit this one-time startup gate.
#[cfg(target_os = "windows")]
fn windows_startup_gate(command: &mut Command) {
    command.env("NODE_OPTIONS", "--import=data:text/javascript,delete%20process.env.NODE_OPTIONS%3Blet%20ok%3Dfalse%3Bfor%20await(const%20chunk%20of%20process.stdin)%7Bif(ok%7C%7Cchunk.length!%3D%3D1%7C%7Cchunk%5B0%5D!%3D%3D1)process.exit(125)%3Bok%3Dtrue%3B%7Dif(!ok)process.exit(125)%3B");
}

fn launch_process(mut command: Command, store_lease: Option<StoreLease>) -> Result<(OwnedChild, String), String> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0).stdin(Stdio::piped());
    }
    #[cfg(target_os = "windows")]
    let job = {
        windows_startup_gate(&mut command);
        command.stdin(Stdio::piped());
        WindowsJob::new().map_err(|_| "Cannot create protected workstation process job.")?
    };
    let mut child = command.stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_| "Cannot start configured workstation runtime.")?;
    #[cfg(unix)]
    let parent_pipe = child.stdin.take();
    #[cfg(target_os = "windows")]
    let mut gate = child.stdin.take();
    let mut child = OwnedChild { child, #[cfg(unix)] parent_pipe,
        #[cfg(target_os = "windows")] job: None, store_lease, stopped: false, stop_requested: false };
    #[cfg(target_os = "windows")]
    {
        use std::io::Write;
        job.assign(&child.child).map_err(|_| "Cannot assign workstation to protected process job.")?;
        child.job = Some(job);
        let mut pipe = gate.take().ok_or("Workstation startup gate unavailable.")?;
        pipe.write_all(&[1]).map_err(|_| "Cannot release workstation startup gate.")?;
        drop(pipe);
    }
    let stdout = child.child.stdout.take().ok_or("Workstation readiness channel unavailable.")?;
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
    if slot.as_mut().is_some_and(|running| matches!(running.child.exited(), Ok(true)) && running.child.stop().is_ok()) {
        *slot = None;
    }
    // Keep an unverified owned handle and its lease available for explicit
    // stop retry. Do not silently drop it and report an empty slot.
}

fn workstation_command(config: &Config, origin: &str, signed: bool) -> Command {
    let mut command = Command::new(&config.node);
    #[cfg(unix)]
    parent_watchdog(&mut command);
    command.current_dir(&config.home).arg(config.home.join(MODULE)).arg(origin).env_clear();
    // Operator-configured tools inherit only the relevant OS/runtime settings.
    // In particular NODE_OPTIONS, NODE_PATH and unrelated API credentials are excluded.
    for (name, value) in env::vars_os() {
        let key = name.to_string_lossy().to_ascii_uppercase();
        if signed && matches!(key.as_str(), "VIVLIOSTYLE_BIN" | "VIVLIOSTYLE_CLI_JS") { continue; }
        if matches!(key.as_str(), "PATH" | "HOME" | "USERPROFILE" | "SYSTEMROOT" | "WINDIR" |
            "TEMP" | "TMP" | "TMPDIR" | "APPDATA" | "LOCALAPPDATA" | "LANG" | "LC_ALL" |
            "PATHEXT" | "HOMEDRIVE" | "HOMEPATH" | "FONTCONFIG_FILE" | "FONTCONFIG_PATH" |
            "XDG_CACHE_HOME" | "XDG_CONFIG_HOME" | "XDG_RUNTIME_DIR" | "DISPLAY" | "WAYLAND_DISPLAY" |
            "OMI_WORKSTATION_MIN_AVAILABLE_MIB" | "OMI_WORKSTATION_RESOURCE_PROFILE" |
            "OMI_WORKSTATION_CPU_BUSY_PERCENT")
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
        let signed_store_trust_configured = package::build_key().is_ok() && signed_store_allowed() && package::target().is_ok();
        let asset = app.asset_resolver().get(MODULE_ASSET.to_string())
            .ok_or("This Studio build does not contain its workstation module.")?;
        let root = store_root(&app, asset.bytes(), false);
        let selected = selected_store(&app, asset.bytes());
        let signed_store = !matches!(&selected, Ok(None));
        let running_package_sequence = slot.as_ref().and_then(|running| running.package_sequence);
        let mut selected_package_sequence = running_package_sequence;
        let mut previous_package_sequence = None;
        let cleanup_required = NATIVE_CLEANUP_UNVERIFIED.load(Ordering::Acquire)
            || slot.as_ref().is_some_and(|running| running.child.stop_requested && !running.child.stopped);
        let package_manager_available = signed_store_trust_configured && root.is_ok() && !cleanup_required;
        let package_store_status = if running_package_sequence.is_some() {
            "running"
        } else if ONLINE_PACKAGE_BUSY.load(Ordering::Acquire) {
            "busy"
        } else if !package_manager_available {
            "unavailable"
        } else {
            match (&root, package::build_key()) {
                (Ok(root), Ok(key)) => match package::inspect_metadata(root, &key, asset.bytes()) {
                    Ok(Some(selection)) => {
                        selected_package_sequence = selection.current();
                        previous_package_sequence = selection.previous();
                        if selected_package_sequence.is_some() { "selected" } else { "empty" }
                    }
                    Ok(None) => "empty",
                    Err(issue) => issue.summary(),
                },
                _ => "invalid",
            }
        };
        let configured = match &selected {
            Ok(None) => manual_config().is_ok(),
            Ok(Some(root)) => signed_store_trust_configured && root.is_dir() && selected_package_sequence.is_some(),
            Err(_) => false,
        };
        Ok(Capability {
            platform: env::consts::OS, architecture: env::consts::ARCH,
            configured, running: slot.is_some(), cleanup_required, bundled_runtime: false, signed_store,
            signed_store_trust_configured, running_package_sequence, package_manager_available,
            online_package_available: package_manager_available && catalog::available(),
            external_store: signed_store_requested(), package_store_status,
            selected_package_sequence, previous_package_sequence,
        })
    }).await.map_err(|_| "Workstation capability check failed.".to_string())?
}

// Read-only, on-demand accounting. Independent of pairing codes and the
// HTTP resource report: only Studio's own running native job is measurable.
#[tauri::command]
pub async fn native_workstation_process_resources(webview: tauri::Webview)
    -> Result<Option<ProcessResources>, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let mut slot = RUNNING.try_lock().map_err(|_| "Workstation state unavailable.".to_string())?;
        if EXITING.load(Ordering::Acquire) { return Ok(None); }
        match slot.as_mut() {
            Some(running) => running.child.resources().map(Some)
                .map_err(|_| "Workstation process accounting unavailable.".to_string()),
            None => Ok(None),
        }
    }).await.map_err(|_| "Workstation process accounting failed.".to_string())?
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
        if ONLINE_PACKAGE_BUSY.load(Ordering::Acquire) { return Err("Local package management is in progress.".into()); }
        clean_finished(&mut slot);
        if NATIVE_CLEANUP_UNVERIFIED.load(Ordering::Acquire) { return Err("Cannot verify prior workstation shutdown. Operator recovery required.".into()); }
        if let Some(running) = slot.as_mut() {
            if running.child.stop_requested || !matches!(running.child.exited(), Ok(false)) {
                return Err("Cannot verify prior workstation shutdown. Stop the workstation before retrying.".into());
            }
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
        let (child, code) = launch_process(workstation_command(&config, &origin, signed), store_lease)?;
        if EXITING.load(Ordering::Acquire) { return Err("Studio is closing.".into()); }
        *slot = Some(Running { child, package_sequence, origin, code: code.clone() });
        Ok(Launch { code, started: true })
    }).await.map_err(|_| "Workstation startup failed.".to_string())?
}

#[tauri::command]
pub async fn stop_native_workstation(webview: tauri::Webview, expected_code: Option<String>) -> Result<(), String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let mut slot = RUNNING.lock().map_err(|_| "Workstation state unavailable.")?;
        if expected_code.as_ref().is_none_or(|code| slot.as_ref().is_some_and(|r| &r.code == code)) {
            if let Some(running) = slot.as_mut() {
                running.child.stop().map_err(|_| "Cannot verify local workstation shutdown.")?;
            }
            *slot = None;
        }
        Ok(())
    }).await.map_err(|_| "Workstation stop failed.".to_string())?
}

// The only writable store is the explicitly configured operator root. Neither
// a path, trust key, arbitrary command nor manifest is accepted from WebView IPC.
fn management_allowed() -> Result<(), String> {
    if NATIVE_CLEANUP_UNVERIFIED.load(Ordering::Acquire) { return Err("Cannot verify prior workstation shutdown. Operator recovery required.".into()); }
    if !signed_store_allowed() || package::build_key().is_err() || package::target().is_err() {
        return Err("Signed workstation package management is not enabled.".into());
    }
    if signed_store_requested() { signed_store_root()?; }
    Ok(())
}

fn manage_store<T>(app: &tauri::AppHandle, prepare: bool,
    action: impl FnOnce(&Path, &[u8;32], &[u8]) -> Result<T, String>) -> Result<T, String> {
    // Do not wait behind another long-running transaction, and never hold
    // this mutex while an OS dialog is waiting for human confirmation.
    let mut slot = RUNNING.try_lock().map_err(|_| "Workstation is busy.")?;
    if EXITING.load(Ordering::Acquire) { return Err("Studio is closing.".into()); }
    clean_finished(&mut slot);
    if slot.is_some() { return Err("Stop the workstation before managing its packages.".into()); }
    management_allowed()?;
    let key = package::build_key()?;
    let asset = app.asset_resolver().get(MODULE_ASSET.to_string())
        .ok_or("This Studio build does not contain its workstation module.")?;
    let root = store_root(app, asset.bytes(), prepare)?;
    action(&root, &key, asset.bytes())
}

fn confirm_package(app: &tauri::AppHandle, message: &str) -> bool {
    app.dialog().message(message).title("Open Manuscript Studio")
        .buttons(MessageDialogButtons::OkCancel).blocking_show()
}

fn install_offer_message(language: &str, sequence: u64, bytes: u64) -> String {
    format!("{}: {} · {} bytes. {}", package_message(language,
        "Install signed workstation package generation",
        "Aláírt helyi feldolgozócsomag telepítése, generáció",
        "Signierte Arbeitsplatzpaketgeneration installieren"),
        sequence, bytes, package_message(language,
            "All files are verified before activation. No automatic download or start.",
            "Aktiválás előtt minden fájl ellenőrzésre kerül. Nincs automatikus letöltés vagy indítás.",
            "Alle Dateien werden vor Aktivierung geprüft. Kein automatischer Download oder Start."))
}

fn package_message<'a>(language: &str, en: &'a str, hu: &'a str, de: &'a str) -> &'a str {
    match language { "hu" => hu, "de" => de, _ => en }
}

#[tauri::command]
pub async fn native_workstation_package_status(webview: tauri::Webview, app: tauri::AppHandle)
    -> Result<package::PackageStatus, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || manage_store(&app, false, package::inspect_store))
        .await.map_err(|_| "Workstation package inspection failed.".to_string())?
}

#[tauri::command]
pub async fn initialize_native_workstation_store(webview: tauri::Webview, app: tauri::AppHandle, language: String)
    -> Result<Option<package::PackageStatus>, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OnlinePackageGuard::acquire()?;
        management_allowed()?;
        // The default app-local store is created atomically by first install.
        // Explicit empty initialization is retained for configured external stores.
        if !signed_store_requested() { return Err("Install a package to create the managed store.".into()); }
        if !confirm_package(&app, package_message(&language,
            "Create a new local signed workstation store? Existing stores will not be reset.",
            "Létrehozod az új helyi, aláírt csomagtárat? Meglévő csomagtár nem lesz alaphelyzetbe állítva.",
            "Neuen lokalen signierten Paketspeicher erstellen? Bestehende Speicher werden nicht zurückgesetzt.")) {
            return Ok(None);
        }
        manage_store(&app, true, package::initialize_store).map(Some)
    }).await.map_err(|_| "Workstation store initialization failed.".to_string())?
}

#[tauri::command]
pub async fn install_native_workstation_package(webview: tauri::Webview, app: tauri::AppHandle,
    expected_high_water: u64, expected_current: Option<u64>, language: String) -> Result<Option<package::PackageStatus>, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OnlinePackageGuard::acquire()?;
        management_allowed()?;
        let title = package_message(&language,
            "Select the signed workstation package folder",
            "Aláírt helyi feldolgozócsomag mappájának kiválasztása",
            "Ordner des signierten Arbeitsplatzpakets auswählen");
        let Some(selected) = app.dialog().file().set_title(title).blocking_pick_folder() else {
            return Ok(None);
        };
        let source = selected.into_path().map_err(|_| "Select a local package directory.")?;
        let offer = manage_store(&app, false, |_, key, module| package::review_candidate(&source, key, module, false))?;
        let prompt = install_offer_message(&language, offer.sequence, offer.bytes);
        if !confirm_package(&app, &prompt) { return Ok(None); }
        manage_store(&app, true, |root, key, module|
            package::install_package_confirmed(root, &source, key, module, expected_high_water, expected_current, Some(&offer))).map(Some)
    }).await.map_err(|_| "Workstation package installation failed.".to_string())?
}

#[tauri::command]
pub async fn install_native_workstation_archive(webview: tauri::Webview, app: tauri::AppHandle,
    expected_high_water: u64, expected_current: Option<u64>, language: String) -> Result<Option<package::PackageStatus>, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OnlinePackageGuard::acquire()?;
        management_allowed()?;
        let title = package_message(&language,
            "Select a signed workstation package file",
            "Aláírt helyi feldolgozócsomag-fájl kiválasztása",
            "Signierte Arbeitsplatzpaketdatei auswählen");
        let Some(selected) = app.dialog().file().set_title(title)
            .add_filter("OMI Workstation", &["omi-workstation"]).blocking_pick_file() else {
            return Ok(None);
        };
        let source = selected.into_path().map_err(|_| "Select a local package file.")?;
        let offer = manage_store(&app, false, |_, key, module| package::review_candidate(&source, key, module, true))?;
        let prompt = install_offer_message(&language, offer.sequence, offer.bytes);
        if !confirm_package(&app, &prompt) { return Ok(None); }
        manage_store(&app, true, |root, key, module|
            package::install_archive_confirmed(root, &source, key, module, expected_high_water, expected_current, &offer)).map(Some)
    }).await.map_err(|_| "Workstation package installation failed.".to_string())?
}

#[tauri::command]
pub async fn rollback_native_workstation_package(webview: tauri::Webview, app: tauri::AppHandle,
    expected_current: u64, expected_previous: u64, expected_high_water: u64, language: String)
    -> Result<Option<package::PackageStatus>, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OnlinePackageGuard::acquire()?;
        management_allowed()?;
        let offer = manage_store(&app, false, package::inspect_selection)?;
        if offer.current() != Some(expected_current) || offer.previous() != Some(expected_previous) ||
            offer.high_water() != expected_high_water {
            return Err("Verify the current workstation package state again.".into());
        }
        let prompt = format!("{}: {} → {}. {}", package_message(&language,
            "Restore the previous verified package generation",
            "Korábbi ellenőrzött csomaggeneráció visszaállítása",
            "Vorherige geprüfte Paketgeneration wiederherstellen"),
            expected_current, expected_previous,
            package_message(&language, "The update counter is retained.",
                "A frissítési számláló megmarad.", "Der Aktualisierungszähler bleibt erhalten."));
        if !confirm_package(&app, &prompt) { return Ok(None); }
        manage_store(&app, false, |root, key, module|
            package::rollback_selected(root, key, module, &offer)).map(Some)
    }).await.map_err(|_| "Workstation package rollback failed.".to_string())?
}

// Online operations do not hold the in-process workstation mutex during
// HTTP transfer or human confirmation. The final transaction rechecks the
// exact verified store state and takes the cooperative lifetime lock.
struct OnlinePackageGuard;
impl OnlinePackageGuard {
    fn acquire() -> Result<Self, String> {
        if EXITING.load(Ordering::Acquire) ||
            ONLINE_PACKAGE_BUSY.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).is_err() {
            return Err("Workstation distribution is busy or Studio is closing.".into());
        }
        let guard = Self;
        management_allowed()?;
        let mut slot = RUNNING.try_lock().map_err(|_| "Workstation is busy.")?;
        clean_finished(&mut slot);
        if slot.is_some() { return Err("Stop the workstation before managing its packages.".into()); }
        Ok(guard)
    }
}
impl Drop for OnlinePackageGuard {
    fn drop(&mut self) { ONLINE_PACKAGE_BUSY.store(false, Ordering::Release); }
}
struct CatalogContext { key: [u8;32], module_digest: String }
fn catalog_context(app: &tauri::AppHandle, expected_high_water: u64,
    expected_current: Option<u64>) -> Result<CatalogContext, String> {
    if !catalog::available() { return Err("No workstation distribution channel is enabled.".into()); }
    manage_store(app, false, |root, key, module| {
        let state = package::inspect_store(root, key, module)?;
        if state.high_water != expected_high_water || state.current_sequence != expected_current {
            return Err("Verify the current workstation package state again.".into());
        }
        Ok(CatalogContext { key: *key, module_digest: package::digest(module) })
    })
}

#[tauri::command]
pub async fn check_native_workstation_catalog(webview: tauri::Webview, app: tauri::AppHandle,
    expected_high_water: u64, expected_current: Option<u64>) -> Result<Option<catalog::Offer>, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OnlinePackageGuard::acquire()?;
        let context = catalog_context(&app, expected_high_water, expected_current)?;
        tauri::async_runtime::block_on(catalog::fetch_offer(&context.key, &context.module_digest, expected_high_water))
    }).await.map_err(|_| "Workstation catalog check failed.".to_string())?
}

#[tauri::command]
pub async fn install_native_workstation_online(webview: tauri::Webview, app: tauri::AppHandle,
    expected_high_water: u64, expected_current: Option<u64>, expected_sequence: u64,
    expected_archive_sha256: String, language: String, operation_id: String) -> Result<Option<package::PackageStatus>, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OnlinePackageGuard::acquire()?;
        let session = catalog::DownloadSession::begin(operation_id)?;
        let result = (|| -> Result<Option<package::PackageStatus>, String> {
            if !is_hex_digest(&expected_archive_sha256) || expected_sequence <= expected_high_water {
                return Err("Invalid workstation package offer.".into());
            }
            let context = catalog_context(&app, expected_high_water, expected_current)?;
            let offer = tauri::async_runtime::block_on(catalog::fetch_offer(
                &context.key, &context.module_digest, expected_high_water))?
                .ok_or("No newer compatible workstation package is available.")?;
            if offer.entry.release_sequence != expected_sequence ||
                offer.entry.archive_sha256 != expected_archive_sha256 {
                return Err("The signed catalog offer changed. Check again before installing.".into());
            }
            let message = format!("{}: {}. {:.1} MiB. {}", package_message(&language,
                "Download and install the verified signed workstation package generation",
                "Az ellenőrzött aláírt feldolgozócsomag-generáció letöltése és telepítése",
                "Geprüfte signierte Arbeitsplatzpaketgeneration herunterladen und installieren"),
                offer.entry.release_sequence, offer.entry.bytes as f64 / (1024.0 * 1024.0),
                package_message(&language,
                    "This transfers only the package from the configured HTTPS channel. It does not send documents or start the processor.",
                    "Csak a csomag töltődik le a beállított HTTPS-csatornáról. Dokumentum nem kerül feltöltésre, a feldolgozó nem indul el.",
                    "Nur das Paket wird vom konfigurierten HTTPS-Kanal geladen. Keine Dokumentübertragung und kein Prozessorstart."));
            session.update(catalog::Phase::Confirming, 0, offer.entry.bytes, 0)?;
            if !confirm_package(&app, &message) { return Ok(None); }
            offer.ensure_fresh()?;
            if session.cancelled() || EXITING.load(Ordering::Acquire) { return Ok(None); }
            let download_root = manage_store(&app, true, |root, _, _| {
                let parent = root.parent().ok_or("Workstation store parent is unavailable.")?;
                package::directory(parent)?;
                let parent = fs::canonicalize(parent).map_err(|_| "Workstation store parent is unavailable.")?;
                Ok(parent.join(root.file_name().ok_or("Workstation store name is unavailable.")?))
            })?;
            let archive = tauri::async_runtime::block_on(catalog::download(&offer, &download_root,
                || session.cancelled() || EXITING.load(Ordering::Acquire),
                |phase, received, total, attempt| session.update(phase, received, total, attempt)))?;
            manage_store(&app, true, |root, key, module| {
                offer.ensure_fresh()?;
                // Atomically stop accepting cancellation at the transaction
                // boundary; an accepted cancellation can never activate a slot.
                session.begin_install(offer.entry.bytes)?;
                package::install_archive_checked(root, &archive.path, key, module, expected_high_water,
                    expected_current, Some(offer.entry.expectation()))
            }).map(Some)
        })();
        if session.cancelled() { Ok(None) } else { result }
    }).await.map_err(|_| "Online workstation package installation failed.".to_string())?
}

#[tauri::command]
pub fn native_workstation_download_progress(webview: tauri::Webview, operation_id: String)
    -> Result<Option<catalog::DownloadProgress>, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    catalog::progress(&operation_id)
}

#[tauri::command]
pub fn cancel_native_workstation_download(webview: tauri::Webview, operation_id: String)
    -> Result<bool, String> {
    if webview.label() != "main" { return Err("Invalid native workstation caller.".into()); }
    catalog::cancel(&operation_id)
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
        let (child, code) = launch_process(workstation_command(&config, "tauri://localhost", true), Some(checked.lease)).unwrap();
        assert_eq!(code, "12".repeat(32));
        let running = Running { child, package_sequence: Some(checked.sequence),
            origin: "tauri://localhost".into(), code };
        assert!(package::open_active(&store, &key, &module).is_err());
        drop(running);
        assert!(!store.join(".transaction.lock").exists());
        assert!(package::open_active(&store, &key, &module).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn native_accounting_includes_detached_live_descendants_without_double_counting() {
        let sample = |pid, parent, group, start| ProcessSample {
            pid, parent, group, start, ticks: 10, bytes: 1024 * 1024,
        };
        let report = aggregate_samples(vec![
            sample(100, 1, 100, 10), // owned leader
            sample(101, 100, 100, 11), // both group member and child
            sample(102, 101, 102, 12), // detached PDF tool
            sample(103, 102, 102, 13), // tool descendant
            sample(104, 1, 100, 14), // still in owned group
            sample(105, 1, 105, 15), // unrelated process
            sample(106, 102, 106, 9), // reused parent ID: impossible ancestry
            sample(107, 1, 100, 8), // impossible older member
        ], 100, 1000, 100).unwrap();
        assert_eq!(report.scope, "unix-tree-snapshot");
        assert_eq!(report.active_processes, 5);
        assert_eq!(report.cpu_ms, 500);
        assert_eq!(report.memory_mib, 5);
        assert!(aggregate_samples(Vec::new(), 100, 1000, 100).is_err());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn native_linux_stat_handles_process_names_and_correct_field_indices() {
        let stat = "12 (tool ) name) S 10 12 12 0 -1 0 0 0 0 0 20 30 0 0 0 0 1 0 123 0 256";
        let sample = linux_stat(stat, 12, 4096).unwrap();
        assert_eq!((sample.pid, sample.parent, sample.group), (12, 10, 12));
        assert_eq!((sample.start, sample.ticks, sample.bytes), (123, 50, 1048576));
        assert!(linux_stat("invalid", 12, 4096).is_none());
        assert!(linux_stat(&stat.replace(") S ", ") Z "), 12, 4096).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn parent_pipe_eof_and_normal_stop_terminate_inherited_process_group() {
        use std::net::{TcpStream, SocketAddr};
        use std::time::Instant;

        for parent_death in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let port_path = dir.path().join("port");
            let mut command = Command::new("node");
            parent_watchdog(&mut command);
            // Grandchild listens on an ephemeral loopback port and inherits
            // the Node leader's group. No guessed PID or process-name matching.
            let script = r#"
const { spawn } = require('node:child_process');
const worker = spawn(process.execPath, ['-e',
  "const s=require('node:net').createServer(c=>c.end());s.listen(0,'127.0.0.1',()=>console.log(s.address().port))"],
  {stdio:['ignore','pipe','ignore']});
worker.stdout.once('data', data => {
  require('node:fs').writeFileSync(process.argv[1], data.toString().trim());
  console.log('Session pairing code: ' + '12'.repeat(32));
});
setInterval(()=>{},1000);
"#;
            command.arg("-e").arg(script).arg(&port_path);
            let (mut child, _) = launch_process(command, None).unwrap();
            let port: u16 = fs::read_to_string(&port_path).unwrap().parse().unwrap();
            let address = SocketAddr::from(([127, 0, 0, 1], port));
            assert!(TcpStream::connect_timeout(&address, Duration::from_secs(1)).is_ok());
            let resources = child.resources().unwrap();
            assert_eq!(resources.scope, "unix-tree-snapshot");
            assert!(resources.active_processes >= 2 && resources.memory_mib > 0);
            // The verification must distinguish a live inherited member from
            // an exited member while the original group identity is anchored.
            #[cfg(target_os = "linux")]
            assert!(!linux_group_quiescent(child.child.id() as libc::pid_t).unwrap());
            #[cfg(target_os = "macos")]
            assert!(!macos_group_quiescent(child.child.id() as libc::pid_t));
            if parent_death {
                drop(child.parent_pipe.take());
                let deadline = Instant::now() + Duration::from_secs(5);
                while !child.exited().unwrap() {
                    assert!(Instant::now() < deadline, "parent EOF did not stop the leader");
                    thread::sleep(Duration::from_millis(20));
                }
            } else {
                child.stop().unwrap();
            }
            // In the EOF case check the grandchild before native Drop can
            // send a second group signal, so the watchdog itself is tested.
            let deadline = Instant::now() + Duration::from_secs(5);
            while TcpStream::connect_timeout(&address, Duration::from_millis(100)).is_ok() {
                assert!(Instant::now() < deadline, "grandchild still accepts connections");
                thread::sleep(Duration::from_millis(20));
            }
            child.stop().unwrap();
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_startup_gate_rejects_parent_eof_before_release() {
        let dir = tempfile::tempdir().unwrap();
        let marker = dir.path().join("entry");
        let mut command = Command::new("node");
        windows_startup_gate(&mut command);
        command.arg("-e").arg("require('node:fs').writeFileSync(process.argv[1],'started')")
            .arg(&marker).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
        let mut child = command.spawn().unwrap();
        // No release byte: emulate loss of the native parent before job
        // assignment. The module must never have run.
        drop(child.stdin.take());
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        loop {
            if let Some(status) = child.try_wait().unwrap() {
                assert!(!status.success());
                break;
            }
            if std::time::Instant::now() >= deadline {
                let _ = child.kill();
                let _ = child.wait();
                panic!("startup gate failed to exit");
            }
            thread::sleep(Duration::from_millis(20));
        }
        assert!(!marker.exists());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_job_contains_grandchild_and_terminates_on_stop_or_last_close() {
        use std::net::{TcpStream, SocketAddr};
        for close_job in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let port_path = dir.path().join("port");
            let mut command = Command::new("node");
            let script = r#"
const { spawn } = require('node:child_process');
const worker = spawn(process.execPath, ['-e',
  "const s=require('node:net').createServer(c=>c.end());s.listen(0,'127.0.0.1',()=>console.log(s.address().port))"],
  {stdio:['ignore','pipe','ignore']});
worker.stdout.once('data', data => {
  require('node:fs').writeFileSync(process.argv[1], data.toString().trim());
  console.log('Session pairing code: ' + '12'.repeat(32));
});
setInterval(()=>{},1000);
"#;
            command.arg("-e").arg(script).arg(&port_path);
            let (mut child, _) = launch_process(command, None).unwrap();
            assert!(child.job.as_ref().unwrap().active().unwrap() >= 2);
            let port: u16 = fs::read_to_string(&port_path).unwrap().parse().unwrap();
            let address = SocketAddr::from(([127, 0, 0, 1], port));
            assert!(TcpStream::connect_timeout(&address, Duration::from_secs(1)).is_ok());
            let resources = child.resources().unwrap();
            assert_eq!(resources.scope, "windows-job-lifetime");
            assert!(resources.active_processes >= 2 && resources.memory_mib > 0);
            if close_job {
                // Simulate OS closing the last job handle on parent death.
                drop(child.job.take());
                let deadline = std::time::Instant::now() + Duration::from_secs(10);
                while !child.exited().unwrap() {
                    assert!(std::time::Instant::now() < deadline, "job close did not stop leader");
                    thread::sleep(Duration::from_millis(20));
                }
            } else {
                child.stop().unwrap();
                assert_eq!(child.job.as_ref().unwrap().active().unwrap(), 0);
            }
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            while TcpStream::connect_timeout(&address, Duration::from_millis(100)).is_ok() {
                assert!(std::time::Instant::now() < deadline, "grandchild still accepts connections");
                thread::sleep(Duration::from_millis(20));
            }
            child.stop().unwrap();
        }
    }

    #[test]
    fn starts_and_reaps_an_owned_node_process() {
        // Node is present in the existing desktop CI matrix. This intentionally
        // tests the production subprocess/readiness adapter, not PDF fidelity.
        let code = "12".repeat(32);
        let mut command = Command::new("node");
        command.arg("-e").arg(format!("console.log('Session pairing code: {code}'); setInterval(()=>{{}}, 1000)"));
        let (mut child, reported) = launch_process(command, None).unwrap();
        assert_eq!(reported, code);
        assert!(!child.exited().unwrap());
        child.stop().unwrap();
        assert!(child.stopped);
    }
}
