"""Focused driver checks; fake HTTP PDFs must never yield completed evidence."""
from contextlib import contextmanager
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import importlib.util
import json
import multiprocessing
import os
from pathlib import Path
import queue
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch


DRIVER_PATH = Path(__file__).resolve().parents[1] / "scripts/lcc-processing/driver.py"
SPEC = importlib.util.spec_from_file_location("lcc_processing_driver_test", DRIVER_PATH)
driver = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(driver)
CTX = multiprocessing.get_context("fork") if sys.platform == "linux" else None
TOKEN = "synthetic_credential_never_export_0123456789"
FAKE_PDF = b"%PDF-1.7\n% synthetic transport test, deliberately not a valid PDF\n"


def serve_http(scenario, ready, events, port=0):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, _format, *_args):
            pass

        def respond(self, status, data, media, declared=None, extra=None):
            self.send_response(status)
            self.send_header("Content-Type", media)
            self.send_header("Content-Length", str(len(data) if declared is None else declared))
            for key, value in (extra or {}).items():
                self.send_header(key, value)
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_GET(self):
            events.put({"method": "GET", "path": self.path, "origin": self.headers.get("Origin"),
                        "authorization": self.headers.get("Authorization")})
            if scenario == "slow-control":
                time.sleep(0.3)
            if scenario == "redirect":
                self.respond(302, b"", "text/plain", extra={"Location": "http://example.test/secret"})
                return
            if scenario == "oversized-control":
                self.respond(200, b"", "application/json", driver.MAX_CONTROL + 1)
                return
            if self.path == "/capability":
                self.respond(200, b"omi-workstation-pdf/1", "text/plain")
                return
            policy = {"protocol": "omi-server-compute-policy/1", "mode": "shared",
                      "operations": {key: True for key in sorted(driver.OPERATIONS)}}
            if scenario == "denied":
                policy["operations"]["renderPdf"] = False
            if scenario == "unknown-policy":
                policy["operations"]["unknownOperation"] = True
            self.respond(200, json.dumps(policy).encode(), "application/json")

        def do_POST(self):
            data = self.rfile.read(int(self.headers.get("Content-Length", "0")))
            events.put({"method": "POST", "path": self.path, "bodyBytes": len(data),
                        "bodySha256": hashlib.sha256(data).hexdigest(),
                        "origin": self.headers.get("Origin"), "authorization": self.headers.get("Authorization")})
            headers = {"X-OMI-PDF-Renderer": "vivliostyle-cli", "X-OMI-PDF-Renderer-Version": "11.0.4"}
            if scenario == "wrong-renderer":
                headers["X-OMI-PDF-Renderer-Version"] = "0.0.0"
            if scenario == "oversized-render":
                self.respond(200, b"", "application/pdf", driver.MAX_PDF + 1, headers)
            else:
                self.respond(200, FAKE_PDF, "application/pdf", extra=headers)

    try:
        server = HTTPServer(("127.0.0.1", port), Handler)
    except OSError:
        ready.send(None)
        ready.close()
        return
    ready.send(server.server_port)
    ready.close()
    server.serve_forever()


def marker_text():
    pages = []
    for number in range(1, 75):
        first = 2 * (number - 1) + min(number - 1, 4) + 1
        notes = [f"OMINOTE{index:03d}" for index in range(first, first + (3 if number <= 4 else 2))]
        pages.append(f"OMIPAGE{number:03d} " + " ".join(notes))
    return ("\f".join(pages) + "\f").encode()


@unittest.skipUnless(sys.platform == "linux", "The driver explicitly measures Linux procfs")
class ProcessingDriverTests(unittest.TestCase):
    @contextmanager
    def instruction(self, scenario="fake-pdf", local=False):
        children = []
        event_queues = []
        with tempfile.TemporaryDirectory(prefix="omi-processing-test-") as temporary:
            root = Path(temporary)
            for name in ("api", "processor", "verify"):
                (root / name).mkdir(mode=0o700)

            def start_server(selected_scenario, port=0):
                receive, send = CTX.Pipe(duplex=False)
                events = CTX.Queue()
                event_queues.append(events)
                child = CTX.Process(target=serve_http, args=(selected_scenario, send, events, port), daemon=True)
                child.start()
                children.append(child)
                send.close()
                self.assertTrue(receive.poll(5), "Test HTTP server failed to announce its listener")
                address = receive.recv()
                receive.close()
                if address is None:
                    self.skipTest("The fixed workstation test port is already occupied")
                return child, address, events

            try:
                api, api_port, api_events = start_server(scenario)
                if local:
                    processor, processor_port, processor_events = start_server(scenario, 43871)
                else:
                    processor = CTX.Process(target=time.sleep, args=(60,), daemon=True)
                    processor.start()
                    children.append(processor)
                    processor_port, processor_events = api_port, api_events
                config = {"protocol": driver.PROTOCOL, "mode": "local" if local else "shared",
                          "apiOrigin": f"http://127.0.0.1:{api_port}",
                          "processorOrigin": f"http://127.0.0.1:{processor_port}", "origin": "http://127.0.0.1",
                          "token": "a" * 64 if local else TOKEN, "parentPid": os.getpid(),
                          "roots": {"api": {"pid": api.pid, "workspace": str(root / "api")},
                                    "processor": {"pid": processor.pid, "workspace": str(root / "processor")}},
                          "verificationDirectory": str(root / "verify")}
                yield config, processor_events, api_events
            finally:
                for child in children:
                    if child.is_alive():
                        child.terminate()
                    child.join(timeout=5)
                    if child.is_alive():
                        child.kill()
                        child.join(timeout=5)
                for events in event_queues:
                    events.close()
                    events.join_thread()

    def invoke(self, config):
        outcome = subprocess.run([sys.executable, "-B", str(DRIVER_PATH)], input=json.dumps(config).encode(),
                                 cwd=config["verificationDirectory"], capture_output=True, timeout=15,
                                 env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"})
        self.assertEqual(outcome.returncode, 1, "A fake-PDF test may never claim completed evidence")
        self.assertEqual(outcome.stderr, b"")
        self.assertLessEqual(len(outcome.stdout), driver.MAX_RECEIPT + 1)
        receipt = json.loads(outcome.stdout)
        self.assertEqual(receipt["status"], "failed")
        self.assertIsNone(receipt["inspection"])
        for secret in (config["token"], config["verificationDirectory"], config["apiOrigin"], "Traceback", "not a valid PDF"):
            self.assertNotIn(secret, outcome.stdout.decode())
        return receipt

    def drain(self, events):
        observed = []
        while True:
            try:
                observed.append(events.get(timeout=0.1))
            except queue.Empty:
                return observed

    def test_exact_fixture_and_marker_proof_reject_corruption(self):
        job = driver.fixture_request()
        self.assertEqual(len(job), 80227)
        self.assertEqual(driver.digest(job), driver.FIXTURE["jobSha256"])
        with patch.object(driver.publication, "long_issue_fixture", return_value=(b"changed", [])):
            with self.assertRaises(driver.DriverError) as raised:
                driver.fixture_request()
        self.assertEqual(raised.exception.code, "LCC_DRIVER_FIXTURE_CHANGED")
        proof = driver.verify_page_text(marker_text())
        self.assertEqual(proof["pageEvidenceSha256"], driver.PAGE_EVIDENCE_SHA256)
        self.assertEqual(proof["noteMarkers"], 152)
        for altered in (marker_text().replace(b"OMIPAGE001", b"OMIPAGE002", 1),
                        marker_text().replace(b"OMINOTE001", b"OMINOTE002", 1), marker_text()[:-1]):
            with self.subTest(altered=altered[:20]), self.assertRaises(driver.DriverError):
                driver.verify_page_text(altered)

    def test_destination_and_private_input_rejections_make_no_requests(self):
        for origin in ("https://127.0.0.1:1234", "http://localhost:1234", "http://127.1:1234",
                       "http://127.0.0.1", "http://127.0.0.1:0", "http://127.0.0.1:65536",
                       "http://127.0.0.1:1234/", "http://user@127.0.0.1:1234", "http://127.0.0.1:1234?q=1"):
            with self.subTest(origin=origin), self.assertRaises(driver.DriverError):
                driver.loopback_origin(origin)
        with self.instruction() as (config, events, _):
            bad = {**config, "processorOrigin": "http://127.0.0.1:43871"}
            self.assertEqual(self.invoke(bad)["failure"]["code"], "LCC_DRIVER_DESTINATION_INVALID")
            bad = {**config, "parentPid": os.getppid()}
            self.assertEqual(self.invoke(bad)["failure"]["code"], "LCC_DRIVER_PARENT_CHANGED")
            bad = {**config, "privateRawField": "must-not-be-exported"}
            self.assertEqual(self.invoke(bad)["failure"]["code"], "LCC_DRIVER_INPUT_INVALID")
            (Path(config["verificationDirectory"]) / "existing").write_bytes(b"not owned by driver")
            self.assertEqual(self.invoke(config)["failure"]["code"], "LCC_DRIVER_DIRECTORY_INVALID")
            self.assertEqual(self.drain(events), [])

    def test_actual_http_controls_refuse_redirect_denied_unknown_and_oversized_policy(self):
        for scenario in ("redirect", "denied", "unknown-policy", "oversized-control"):
            with self.subTest(scenario=scenario), self.instruction(scenario) as (config, events, _):
                receipt = self.invoke(config)
                self.assertIsNone(receipt["control"])
                self.assertIsNone(receipt["request"])
                self.assertEqual(receipt["failure"]["phase"], "control")
                self.assertEqual([(row["method"], row["path"]) for row in self.drain(events)],
                                 [("GET", "/api/v1/publication/compute-policy")])

    def test_actual_shared_render_binds_body_and_retains_only_failed_partial_proof(self):
        with self.instruction() as (config, events, _):
            receipt = self.invoke(config)
            self.assertEqual(receipt["control"]["kind"], "server-compute-policy")
            self.assertEqual(receipt["request"]["responseSha256"], driver.digest(FAKE_PDF))
            self.assertEqual(receipt["request"]["requestBodyBytes"], 80227)
            self.assertEqual(receipt["failure"]["phase"], "verification")
            for sample in receipt["samples"].values():
                self.assertGreaterEqual(sample["processSamples"], 2)
                self.assertEqual(sample["protocol"], "omi-linux-workstation-samples/1")
            observed = self.drain(events)
            self.assertEqual([row["method"] for row in observed], ["GET", "POST"])
            self.assertEqual(observed[1]["path"], "/api/publication/render/pdf")
            self.assertEqual(observed[1]["bodySha256"], driver.FIXTURE["jobSha256"])
            self.assertTrue(all(row["authorization"] == "Bearer " + config["token"] for row in observed))
            self.assertTrue(all(row["origin"] == config["origin"] for row in observed))
            self.assertEqual(list(Path(config["verificationDirectory"]).iterdir()), [])

    def test_actual_local_handshake_and_render_make_zero_api_requests(self):
        with self.instruction(local=True) as (config, events, api_events):
            receipt = self.invoke(config)
            self.assertEqual(receipt["control"]["kind"], "workstation-handshake")
            self.assertEqual(receipt["control"]["responseBodyBytes"], len(b"omi-workstation-pdf/1"))
            self.assertEqual(receipt["failure"]["phase"], "verification")
            self.assertEqual([(row["method"], row["path"]) for row in self.drain(events)],
                             [("GET", "/capability"), ("POST", "/render/pdf")])
            self.assertEqual(self.drain(api_events), [])

    def test_render_header_and_size_failures_keep_control_without_retry(self):
        for scenario in ("wrong-renderer", "oversized-render"):
            with self.subTest(scenario=scenario), self.instruction(scenario) as (config, events, _):
                receipt = self.invoke(config)
                self.assertIsNotNone(receipt["control"])
                self.assertIsNone(receipt["request"])
                self.assertEqual(receipt["failure"]["phase"], "render")
                self.assertEqual([row["method"] for row in self.drain(events)], ["GET", "POST"])

    def test_socket_timeout_before_guard_is_distinct_from_connection_failure(self):
        lifetime = SimpleNamespace(deadline=time.monotonic() + 240, check=lambda: None)
        with self.instruction() as (config, _, _):
            for error, expected in ((TimeoutError(), "LCC_DRIVER_HTTP_TIMEOUT"),
                                    (ConnectionRefusedError(), "LCC_DRIVER_HTTP_FAILED")):
                with self.subTest(expected=expected), patch.object(
                        driver.http.client.HTTPConnection, "connect", side_effect=error) as connect:
                    with self.assertRaises(driver.DriverError) as raised:
                        driver.http_request(config, "/api/v1/publication/compute-policy", None,
                                            driver.MAX_CONTROL, 5, "control", lifetime)
                    self.assertEqual((raised.exception.code, raised.exception.phase), (expected, "control"))
                    connect.assert_called_once_with()

    def test_http_and_verification_have_real_deadlines_and_bounded_output(self):
        # Parent ownership is exercised by the real forked CLI tests above.
        # This unit isolates HTTP/subprocess deadlines, not a full receipt.
        lifetime = SimpleNamespace(deadline=time.monotonic() + 240, check=lambda: None)
        with self.instruction("slow-control") as (config, _, _):
            with self.assertRaises(driver.DriverError) as raised:
                driver.http_request(config, "/api/v1/publication/compute-policy", None, driver.MAX_CONTROL,
                                    0.05, "control", lifetime)
            self.assertEqual(raised.exception.code, "LCC_DRIVER_HTTP_TIMEOUT")
        with tempfile.TemporaryDirectory() as directory:
            for command, limit, timeout, expected in (
                    ([sys.executable, "-c", "print('x' * 1024)"], 20, 2, "LCC_DRIVER_VERIFICATION_TOO_LARGE"),
                    ([sys.executable, "-c", "import time; time.sleep(60)"], 20, 0.05, "LCC_DRIVER_VERIFICATION_TIMEOUT")):
                with self.subTest(expected=expected), self.assertRaises(driver.DriverError) as raised:
                    driver.run_tool(command, directory, limit, timeout, lifetime)
                self.assertEqual(raised.exception.code, expected)


if __name__ == "__main__":
    unittest.main()
