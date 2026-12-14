#!/usr/bin/env python3
"""One owned, real render request and independent synthetic-PDF verification.

Private configuration arrives on stdin. Stdout contains only the bounded receipt;
no document text, destinations, credentials, subprocess output or raw exceptions.
"""
from contextlib import ExitStack
import hashlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import selectors
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time


_SPEC = importlib.util.spec_from_file_location(
    "lcc_processing_publication", Path(__file__).resolve().parents[1] / "workstation-publication-candidate.py")
publication = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(publication)
LinuxWorkstationSampler = publication.sampling.LinuxWorkstationSampler

PROTOCOL = "omi-processing-driver/1"
MAX_INPUT = 16 * 1024
MAX_CONTROL = 16 * 1024
MAX_PDF = 8 * 1024 * 1024
MAX_TEXT = 4 * 1024 * 1024
MAX_RECEIPT = 32 * 1024
CONTROL_TIMEOUT = 5
RENDER_TIMEOUT = 160
TRIAL_TIMEOUT = 240
PAGE_EVIDENCE_SHA256 = "46929c7a6346bef066b9ce1a5e0e08842d6b9d1ec71b163169d859732526c1ff"
FIXTURE = {
    "id": "synthetic-fixed-layout-v1",
    "htmlSha256": "4fcc2b748ad6c59621d56b374fade94d5533d5d187b419052a644a4bd362385e",
    "jobSha256": "c7aa7379fed320148dc0ec6cbbbfc1d609a0e4d4189047ee97396387ce64a546",
    "htmlBytes": 80047, "jobBytes": 80227, "physicalPages": 74,
    "articleCount": 8, "syntheticNoteMarkers": 152,
}
OPERATIONS = {"renderPdf", "pressPdf", "pressProof", "inspectPdf", "slicePdf", "importPdf", "validateJats"}


class DriverError(Exception):
    def __init__(self, code, phase):
        super().__init__(code)
        self.code, self.phase = code, phase


def fail(code, phase):
    raise DriverError(code, phase)


def exact_object(value, keys):
    return type(value) is dict and set(value) == set(keys)


def digest(value):
    return hashlib.sha256(value).hexdigest()


def loopback_origin(value):
    match = re.fullmatch(r"http://127\.0\.0\.1:([1-9][0-9]{0,4})", value) if type(value) is str else None
    if not match or not 1 <= int(match[1]) <= 65535:
        fail("LCC_DRIVER_DESTINATION_INVALID", "input")
    return int(match[1])


def private_directory(value):
    if type(value) is not str or len(value) > 1024 or "\0" in value:
        fail("LCC_DRIVER_DIRECTORY_INVALID", "input")
    path = Path(value)
    try:
        entry = path.lstat()
        if (not path.is_absolute() or path.resolve(strict=True) != path or
                not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid() or entry.st_mode & 0o077):
            fail("LCC_DRIVER_DIRECTORY_INVALID", "input")
    except OSError:
        fail("LCC_DRIVER_DIRECTORY_INVALID", "input")
    return path, (entry.st_dev, entry.st_ino)


def process_record(pid):
    if type(pid) is not int or pid <= 1:
        fail("LCC_DRIVER_PROCESS_INVALID", "input")
    try:
        path = Path("/proc") / str(pid)
        if path.stat().st_uid != os.getuid():
            fail("LCC_DRIVER_PROCESS_INVALID", "input")
        with (path / "stat").open("rb") as handle:
            value = handle.read(8193)
        if len(value) > 8192:
            fail("LCC_DRIVER_PROCESS_INVALID", "input")
        row = publication.sampling.parse_proc_stat(value)
        if row[0] != pid:
            fail("LCC_DRIVER_PROCESS_INVALID", "input")
        return row
    except (OSError, ValueError):
        fail("LCC_DRIVER_PROCESS_INVALID", "input")


class Lifetime:
    def __init__(self, parent_pid):
        if parent_pid != os.getppid() or type(parent_pid) is not int:
            fail("LCC_DRIVER_PARENT_CHANGED", "lifecycle")
        self.parent = parent_pid
        self.start_ticks = process_record(parent_pid)[2]
        self.deadline = time.monotonic() + TRIAL_TIMEOUT

    def check(self):
        if time.monotonic() >= self.deadline:
            fail("LCC_DRIVER_DEADLINE", "lifecycle")
        try:
            alive = os.getppid() == self.parent and process_record(self.parent)[2] == self.start_ticks
        except DriverError:
            alive = False
        if not alive:
            fail("LCC_DRIVER_PARENT_CHANGED", "lifecycle")


def validate_instruction(value):
    if (sys.platform != "linux" or not exact_object(value, {
            "protocol", "mode", "apiOrigin", "processorOrigin", "origin", "token", "roots",
            "verificationDirectory", "parentPid"}) or value["protocol"] != PROTOCOL or
            value["mode"] not in ("local", "shared") or value["origin"] != "http://127.0.0.1"):
        fail("LCC_DRIVER_INPUT_INVALID", "input")
    loopback_origin(value["apiOrigin"])
    loopback_origin(value["processorOrigin"])
    if ((value["mode"] == "local" and (value["processorOrigin"] != "http://127.0.0.1:43871" or
                                      value["apiOrigin"] == value["processorOrigin"])) or
            (value["mode"] == "shared" and value["processorOrigin"] != value["apiOrigin"])):
        fail("LCC_DRIVER_DESTINATION_INVALID", "input")
    pattern = r"[a-f0-9]{64}" if value["mode"] == "local" else r"[A-Za-z0-9_-]{32,128}"
    if type(value["token"]) is not str or not re.fullmatch(pattern, value["token"]):
        fail("LCC_DRIVER_INPUT_INVALID", "input")
    lifetime = Lifetime(value["parentPid"])
    if not exact_object(value["roots"], {"api", "processor"}):
        fail("LCC_DRIVER_INPUT_INVALID", "input")
    identities = {}
    directories = []
    for kind in ("api", "processor"):
        root = value["roots"][kind]
        if not exact_object(root, {"pid", "workspace"}):
            fail("LCC_DRIVER_INPUT_INVALID", "input")
        row = process_record(root["pid"])
        if row[0] in (os.getpid(), lifetime.parent):
            fail("LCC_DRIVER_PROCESS_INVALID", "input")
        ancestor = row
        for _ in range(64):
            if ancestor[1] == lifetime.parent:
                break
            ancestor = process_record(ancestor[1])
        else:
            fail("LCC_DRIVER_PROCESS_INVALID", "input")
        path, identity = private_directory(root["workspace"])
        identities[kind] = (row[0], row[2], path, identity)
        directories.append(path)
    verification, identity = private_directory(value["verificationDirectory"])
    if (identities["api"][0] == identities["processor"][0] or any(
            a == b or a in b.parents or b in a.parents
            for index, a in enumerate([*directories, verification])
            for b in [*directories, verification][index + 1:])):
        fail("LCC_DRIVER_DIRECTORY_INVALID", "input")
    if any(verification.iterdir()):
        fail("LCC_DRIVER_DIRECTORY_INVALID", "input")
    return lifetime, identities, (verification, identity)


def fixture_request():
    html, ranges = publication.long_issue_fixture()
    job = json.dumps({"html": html.decode("utf-8")}, ensure_ascii=False).encode("utf-8")
    expected_ranges = [(1, 10), (11, 20), (21, 29), (30, 38), (39, 47), (48, 56), (57, 65), (66, 74)]
    if (len(html) != FIXTURE["htmlBytes"] or digest(html) != FIXTURE["htmlSha256"] or
            len(job) != FIXTURE["jobBytes"] or digest(job) != FIXTURE["jobSha256"] or
            [(item["firstPage"], item["lastPage"]) for item in ranges] != expected_ranges):
        fail("LCC_DRIVER_FIXTURE_CHANGED", "fixture")
    return job


def http_request(config, path, body, limit, timeout, phase, lifetime):
    """Direct numeric-loopback HTTP only; one attempt, bounded bytes and wall time."""
    lifetime.check()
    connection = http.client.HTTPConnection("127.0.0.1", loopback_origin(config["processorOrigin"]), timeout=timeout)
    deadline = min(time.monotonic() + timeout, lifetime.deadline)
    stopped = threading.Event()
    state = {"socket": None, "failure": None}

    def guard():
        while not stopped.wait(0.025):
            try:
                lifetime.check()
                if time.monotonic() >= deadline:
                    fail("LCC_DRIVER_HTTP_TIMEOUT", phase)
            except DriverError as error:
                state["failure"] = error
                owned = state["socket"]
                if owned is not None:
                    try:
                        owned.shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass
                connection.close()
                return

    thread = threading.Thread(target=guard, daemon=True)
    thread.start()
    try:
        headers = {"Authorization": "Bearer " + config["token"], "Origin": config["origin"],
                   "Connection": "close", "Accept": "application/pdf" if body is not None else
                   "text/plain" if config["mode"] == "local" else "application/json"}
        if body is not None:
            headers.update({"Content-Type": "application/json", "Content-Length": str(len(body))})
        connection.connect()
        state["socket"] = connection.sock
        lifetime.check()
        connection.request("POST" if body is not None else "GET", path, body=body, headers=headers)
        response = connection.getresponse()
        if response.status != 200:
            fail("LCC_DRIVER_HTTP_STATUS", phase)
        values = {}
        for key, value in response.getheaders():
            key = key.lower()
            if key in values:
                fail("LCC_DRIVER_HTTP_HEADERS", phase)
            values[key] = value
        declared = values.get("content-length")
        if declared is not None and (not re.fullmatch(r"[0-9]{1,10}", declared) or int(declared) > limit):
            fail("LCC_DRIVER_RESPONSE_TOO_LARGE", phase)
        if values.get("content-encoding", "identity").lower() != "identity":
            fail("LCC_DRIVER_HTTP_HEADERS", phase)
        data = bytearray()
        while True:
            lifetime.check()
            if state["failure"]:
                raise state["failure"]
            chunk = response.read1(min(65536, limit + 1 - len(data)))
            if not chunk:
                break
            data.extend(chunk)
            if len(data) > limit:
                fail("LCC_DRIVER_RESPONSE_TOO_LARGE", phase)
        if state["failure"]:
            raise state["failure"]
        if declared is not None and len(data) != int(declared):
            fail("LCC_DRIVER_HTTP_INCOMPLETE", phase)
        return values, bytes(data)
    except DriverError:
        raise
    except TimeoutError:
        # The socket can time out before the polling guard wakes up.
        # Preserve a lifetime failure already established by the guard.
        if state["failure"]:
            raise state["failure"]
        fail("LCC_DRIVER_HTTP_TIMEOUT", phase)
    except Exception:
        if state["failure"]:
            raise state["failure"]
        fail("LCC_DRIVER_HTTP_FAILED", phase)
    finally:
        stopped.set()
        connection.close()
        thread.join(timeout=1)


def media_type(headers):
    return headers.get("content-type", "").split(";", 1)[0].strip().lower()


def control_request(config, lifetime):
    local = config["mode"] == "local"
    headers, data = http_request(config, "/capability" if local else "/api/v1/publication/compute-policy",
                                 None, MAX_CONTROL, CONTROL_TIMEOUT, "control", lifetime)
    if local:
        if media_type(headers) != "text/plain" or data != b"omi-workstation-pdf/1":
            fail("LCC_DRIVER_HANDSHAKE_INVALID", "control")
    else:
        if media_type(headers) != "application/json":
            fail("LCC_DRIVER_POLICY_INVALID", "control")
        try:
            policy = json.loads(data.decode("utf-8"), object_pairs_hook=unique_object)
        except (ValueError, UnicodeError):
            fail("LCC_DRIVER_POLICY_INVALID", "control")
        if (not exact_object(policy, {"protocol", "mode", "operations"}) or
                policy["protocol"] != "omi-server-compute-policy/1" or policy["mode"] != "shared" or
                not exact_object(policy["operations"], OPERATIONS) or
                any(type(flag) is not bool for flag in policy["operations"].values()) or
                policy["operations"]["renderPdf"] is not True):
            fail("LCC_DRIVER_POLICY_INVALID", "control")
    return {"kind": "workstation-handshake" if local else "server-compute-policy", "status": 200,
            "requestBodyBytes": 0, "responseBodyBytes": len(data)}


def check_roots(identities):
    for pid, ticks, path, identity in identities.values():
        if process_record(pid)[2] != ticks or private_directory(str(path))[1] != identity:
            fail("LCC_DRIVER_PROCESS_CHANGED", "sampling")


def measured_render(config, job, lifetime, identities, result):
    samplers = {}
    try:
        check_roots(identities)
        with ExitStack() as stack:
            for kind, (pid, _, path, _) in identities.items():
                samplers[kind] = stack.enter_context(LinuxWorkstationSampler(pid, path))
            result["control"] = control_request(config, lifetime)
            lifetime.check()
            started = time.perf_counter_ns()
            path = "/render/pdf" if config["mode"] == "local" else "/api/publication/render/pdf"
            headers, pdf = http_request(config, path, job, MAX_PDF, RENDER_TIMEOUT, "render", lifetime)
            elapsed = (time.perf_counter_ns() - started) // 1_000_000
            if (media_type(headers) != "application/pdf" or not pdf.startswith(b"%PDF-") or
                    headers.get("x-omi-pdf-renderer") != "vivliostyle-cli" or
                    headers.get("x-omi-pdf-renderer-version") != "11.0.4"):
                fail("LCC_DRIVER_RENDER_INVALID", "render")
            result["request"] = {"status": 200, "elapsedMs": elapsed, "requestBodyBytes": len(job),
                                 "responseBodyBytes": len(pdf), "responseSha256": digest(pdf),
                                 "renderer": "vivliostyle-cli", "rendererVersion": "11.0.4"}
        check_roots(identities)
        return pdf
    finally:
        if len(samplers) == 2 and all(value.finished_ns is not None for value in samplers.values()):
            result["samples"] = {kind: value.report() for kind, value in samplers.items()}


def require_samples(samples):
    if samples is None:
        fail("LCC_DRIVER_SAMPLING_INCOMPLETE", "sampling")
    for value in samples.values():
        if (value["processSamples"] < 2 or value["workspaceScans"] < 2 or value["sampleLimitReached"] or
                any(value[key] is None for key in ("sampledPeakSummedRssBytes", "observedCpuDeltaMsLowerBound",
                    "observedMeanCorePermilleLowerBound", "sampledPeakWorkspaceApparentBytes",
                    "sampledPeakWorkspaceAllocatedBytes"))):
            fail("LCC_DRIVER_SAMPLING_INCOMPLETE", "sampling")


def run_tool(command, directory, limit, timeout, lifetime):
    lifetime.check()
    deadline = min(time.monotonic() + timeout, lifetime.deadline)
    child = None
    try:
        child = subprocess.Popen(command, cwd=directory, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"})
        data = bytearray()
        with selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ)
            while selector.get_map():
                lifetime.check()
                if time.monotonic() >= deadline:
                    fail("LCC_DRIVER_VERIFICATION_TIMEOUT", "verification")
                for key, _ in selector.select(0.05):
                    chunk = os.read(key.fileobj.fileno(), min(65536, limit + 1 - len(data)))
                    if not chunk:
                        selector.unregister(key.fileobj)
                    else:
                        data.extend(chunk)
                        if len(data) > limit:
                            fail("LCC_DRIVER_VERIFICATION_TOO_LARGE", "verification")
        child.wait(timeout=max(0.001, deadline - time.monotonic()))
        if child.returncode != 0:
            fail("LCC_DRIVER_VERIFICATION_FAILED", "verification")
        return bytes(data)
    except DriverError:
        raise
    except Exception:
        fail("LCC_DRIVER_VERIFICATION_FAILED", "verification")
    finally:
        if child is not None:
            if child.poll() is None:
                child.kill()
            child.wait(timeout=5)
            child.stdout.close()


def verify_page_text(raw):
    try:
        pages = raw.decode("utf-8").split("\f")
        if len(pages) != FIXTURE["physicalPages"] + 1 or pages[-1].strip():
            fail("LCC_DRIVER_PAGE_EVIDENCE_INVALID", "verification")
        pages.pop()
        publication.verify_long_issue_pages(json.dumps({"pageCount": 74, "pages": pages}).encode("utf-8"), 1, 74)
        layout = [{"page": re.findall(r"OMIPAGE\d{3}", page)[0],
                   "notes": re.findall(r"OMINOTE\d{3}", page)} for page in pages]
        sha = digest(json.dumps(layout, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        if sha != PAGE_EVIDENCE_SHA256:
            fail("LCC_DRIVER_PAGE_EVIDENCE_INVALID", "verification")
        return {"pageCount": 74, "pageMarkers": 74, "noteMarkers": 152,
                "pageEvidenceSha256": sha, "allMarkersVerified": True}
    except DriverError:
        raise
    except (ValueError, UnicodeError, IndexError):
        fail("LCC_DRIVER_PAGE_EVIDENCE_INVALID", "verification")


def inspect_pdf(pdf, verification, lifetime):
    directory, identity = verification
    if private_directory(str(directory))[1] != identity:
        fail("LCC_DRIVER_DIRECTORY_CHANGED", "verification")
    path = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", suffix=".pdf", prefix="render-", dir=directory, delete=False) as handle:
            path = Path(handle.name)
            handle.write(pdf)
        count = run_tool(["/usr/bin/qpdf", "--show-npages", str(path)], directory, 64, 20, lifetime)
        if count.strip() != b"74":
            fail("LCC_DRIVER_PAGE_COUNT_INVALID", "verification")
        text = run_tool(["/usr/bin/pdftotext", "-enc", "UTF-8", "-layout", str(path), "-"],
                        directory, MAX_TEXT, 40, lifetime)
        return verify_page_text(text)
    finally:
        if path is not None:
            path.unlink()


def unique_object(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError("Duplicate JSON field")
        value[key] = item
    return value


def run(config):
    mode = config.get("mode") if type(config) is dict else None
    result = {"protocol": PROTOCOL, "status": "failed", "mode": mode if mode in ("local", "shared") else "shared",
              "fixture": dict(FIXTURE), "control": None, "request": None, "inspection": None,
              "samples": None, "failure": None}
    phase = "input"
    try:
        lifetime, identities, verification = validate_instruction(config)
        phase = "fixture"
        job = fixture_request()
        phase = "sampling"
        pdf = measured_render(config, job, lifetime, identities, result)
        require_samples(result["samples"])
        lifetime.check()
        phase = "verification"
        result["inspection"] = inspect_pdf(pdf, verification, lifetime)
        lifetime.check()
        result["status"] = "completed"
    except DriverError as error:
        result["failure"] = {"code": error.code, "phase": error.phase}
    except Exception:
        result["failure"] = {"code": "LCC_DRIVER_FAILED", "phase": phase}
    return result


def main():
    def interrupted(_signum, _frame):
        fail("LCC_DRIVER_INTERRUPTED", "lifecycle")
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    try:
        raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        config = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object) if len(raw) <= MAX_INPUT else None
    except (ValueError, UnicodeError):
        config = None
    except DriverError:
        config = None
    result = run(config)
    encoded = json.dumps(result, separators=(",", ":"), allow_nan=False).encode("utf-8")
    if len(encoded) > MAX_RECEIPT:
        result = run(None)
        encoded = json.dumps(result, separators=(",", ":")).encode("utf-8")
    sys.stdout.buffer.write(encoded + b"\n")
    return 0 if result["status"] == "completed" else 1


if __name__ == "__main__":
    sys.exit(main())
