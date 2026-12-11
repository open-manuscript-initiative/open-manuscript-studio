"""Bounded Linux-only sampling for isolated synthetic workstation benchmarks.

The sampler observes, never signals, processes. PID/start-time identities
avoid counting a recycled PID. Samples are not kernel lifetime accounting.
"""
import os
from pathlib import Path
import stat
import threading
import time

INTERVAL_SECONDS = 0.05
SCAN_SECONDS = 0.20
MAX_PROC_ENTRIES = 16384
MAX_DISK_ENTRIES = 16384
MAX_TRACKED_IDENTITIES = 32768
MAX_SAMPLES = 6000


def parse_proc_stat(raw):
    """Return PID, parent PID, start ticks, CPU ticks, resident pages."""
    left, separator, right = raw.rpartition(b")")
    if not separator:
        raise ValueError("Invalid process record.")
    pid = int(left.split(b" ", 1)[0])
    fields = right.split()
    if len(fields) < 22:
        raise ValueError("Short process record.")
    parent = int(fields[1])
    start = int(fields[19])
    ticks = int(fields[11]) + int(fields[12])
    resident = max(0, int(fields[21]))
    if pid <= 0 or parent < 0 or start < 0 or ticks < 0:
        raise ValueError("Invalid process counters.")
    return pid, parent, start, ticks, resident


def proc_table(root=Path("/proc")):
    rows = {}
    complete = True
    deadline = time.monotonic() + SCAN_SECONDS
    try:
        with os.scandir(root) as entries:
            for index, entry in enumerate(entries):
                if index >= MAX_PROC_ENTRIES or time.monotonic() >= deadline:
                    complete = False
                    break
                if not entry.name.isascii() or not entry.name.isdigit():
                    continue
                try:
                    with open(Path(entry.path) / "stat", "rb") as handle:
                        raw = handle.read(8193)
                    if len(raw) > 8192:
                        raise ValueError("Oversized process record.")
                    row = parse_proc_stat(raw)
                    if row[0] != int(entry.name):
                        raise ValueError("Process identity changed.")
                    rows[row[0]] = row
                except (OSError, ValueError):
                    # Process exit, procfs permissions or a changing table.
                    complete = False
    except OSError:
        complete = False
    return rows, complete


class ProcessSamples:
    def __init__(self, leader_pid, leader_start, page_size, ticks_per_second):
        self.leader = (leader_pid, leader_start)
        self.page_size = page_size
        self.ticks_per_second = ticks_per_second
        self.observed = set()
        self.previous_ticks = {}
        self.cpu_ticks = 0
        self.rss_peak = 0
        self.process_peak = 0
        self.count = 0
        self.partial = 0

    def add(self, rows, complete):
        leader = rows.get(self.leader[0])
        if leader is None or leader[2] != self.leader[1]:
            self.partial += 1
            return
        selected = {self.leader[0]}
        children = {}
        for pid, parent, start, _, _ in rows.values():
            if (pid, start) in self.observed:
                selected.add(pid)
            parent_row = rows.get(parent)
            if parent_row is not None and parent_row[2] <= start:
                children.setdefault(parent, []).append(pid)
        pending = list(selected)
        while pending:
            parent = pending.pop()
            for pid in children.get(parent, ()):
                if pid not in selected:
                    selected.add(pid)
                    pending.append(pid)
        # Already observed descendants remain attributable if reparented,
        # only while their PID/start identity is present in the sample.
        rss = 0
        for pid in selected:
            _, _, start, ticks, resident = rows[pid]
            identity = (pid, start)
            rss += resident * self.page_size
            previous = self.previous_ticks.get(identity)
            if previous is not None:
                if ticks < previous:
                    complete = False
                else:
                    self.cpu_ticks += ticks - previous
            elif len(self.observed) >= MAX_TRACKED_IDENTITIES:
                complete = False
                continue
            self.observed.add(identity)
            # Never re-count CPU if a malformed sample regresses a counter.
            self.previous_ticks[identity] = max(ticks, previous) if previous is not None else ticks
        self.rss_peak = max(self.rss_peak, rss)
        self.process_peak = max(self.process_peak, len(selected))
        self.count += 1
        self.partial += int(not complete)

    def report(self):
        return {
            "processSamples": self.count,
            "partialOrUnavailableProcessScans": self.partial,
            "observedProcessIdentities": len(self.observed),
            "sampledPeakSummedRssBytes": self.rss_peak if self.count else None,
            "sampledPeakObservedProcesses": self.process_peak if self.count else None,
            "observedCpuDeltaMsLowerBound": self.cpu_ticks * 1000 // self.ticks_per_second if self.count >= 2 else None,
        }


def workspace_bytes(root):
    """Measure regular-file apparent and allocated bytes, without symlink
    traversal. Directory FDs anchor recursion to the benchmark root.
    Hard links are counted once. Concurrent changes make a scan partial.
    """
    deadline = time.monotonic() + SCAN_SECONDS
    seen = set()
    apparent = allocated = entries_seen = 0
    complete = True
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    def scan(fd, depth):
        nonlocal apparent, allocated, entries_seen, complete
        if depth > 64:
            complete = False
            return
        with os.scandir(fd) as entries:
            for entry in entries:
                if entries_seen >= MAX_DISK_ENTRIES or time.monotonic() >= deadline:
                    complete = False
                    return
                entries_seen += 1
                try:
                    info = entry.stat(follow_symlinks=False)
                    if stat.S_ISDIR(info.st_mode):
                        child_fd = os.open(entry.name, flags, dir_fd=fd)
                        try:
                            scan(child_fd, depth + 1)
                        finally:
                            os.close(child_fd)
                    elif stat.S_ISREG(info.st_mode):
                        key = (info.st_dev, info.st_ino)
                        if key not in seen:
                            seen.add(key)
                            apparent += info.st_size
                            allocated += info.st_blocks * 512
                except OSError:
                    complete = False
    try:
        fd = os.open(root, flags)
        try:
            scan(fd, 0)
        finally:
            os.close(fd)
    except OSError:
        return None, None, False
    return apparent, allocated, complete


class LinuxWorkstationSampler:
    """One sampler per HTTP operation. Never logs paths, PIDs or contents."""
    def __init__(self, pid, workspace):
        if not sys_is_linux():
            raise ValueError("Linux procfs sampling is required.")
        rows, _ = proc_table()
        leader = rows.get(pid)
        if leader is None:
            raise ValueError("Benchmark worker identity unavailable.")
        self.process = ProcessSamples(pid, leader[2], os.sysconf("SC_PAGE_SIZE"), os.sysconf("SC_CLK_TCK"))
        self.workspace = Path(workspace)
        self.disk_count = self.disk_partial = 0
        self.disk_apparent = self.disk_allocated = 0
        self.scans = 0
        self.limit_reached = False
        self.stop_event = threading.Event()
        self.thread = None
        self.started_ns = None
        self.finished_ns = None

    def sample(self):
        if self.scans >= MAX_SAMPLES:
            self.limit_reached = True
            return
        self.scans += 1
        rows, complete = proc_table()
        self.process.add(rows, complete)
        apparent, allocated, complete = workspace_bytes(self.workspace)
        self.disk_partial += int(not complete)
        if apparent is not None:
            self.disk_count += 1
            self.disk_apparent = max(self.disk_apparent, apparent)
            self.disk_allocated = max(self.disk_allocated, allocated)

    def _run(self):
        while not self.stop_event.wait(INTERVAL_SECONDS):
            self.sample()
            if self.limit_reached:
                return

    def __enter__(self):
        self.started_ns = time.monotonic_ns()
        self.sample()
        self.thread = threading.Thread(target=self._run, name="omi-benchmark-sampler", daemon=True)
        self.thread.start()
        return self

    def __exit__(self, exc_type, exc, traceback):
        self.stop_event.set()
        self.thread.join()
        self.sample()
        self.finished_ns = time.monotonic_ns()

    def report(self):
        elapsed_ns = (self.finished_ns - self.started_ns
                      if self.finished_ns is not None and self.started_ns is not None else 0)
        process = self.process.report()
        cpu = process["observedCpuDeltaMsLowerBound"]
        return {
            "protocol": "omi-linux-workstation-samples/1",
            "samplingIntervalMs": int(INTERVAL_SECONDS * 1000),
            "sampleLimitReached": self.limit_reached,
            "samplingWindowMs": elapsed_ns // 1_000_000,
            "observedMeanCorePermilleLowerBound": cpu * 1_000_000_000 // elapsed_ns if cpu is not None and elapsed_ns > 0 else None,
            **process,
            "workspaceScans": self.disk_count,
            "partialOrUnavailableWorkspaceScans": self.disk_partial,
            "sampledPeakWorkspaceApparentBytes": self.disk_apparent if self.disk_count else None,
            "sampledPeakWorkspaceAllocatedBytes": self.disk_allocated if self.disk_count else None,
        }


def sys_is_linux():
    import sys
    return sys.platform.startswith("linux")
