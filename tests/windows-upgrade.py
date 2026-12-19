"""Upgrade the pinned public EXE to the candidate on a disposable Windows VM."""
import argparse
from contextlib import closing, contextmanager
import hashlib
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import runpy
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import winreg

# Reuse the packaged EXE smoke test's process-scoped Win32 window helpers.
_smoke = runpy.run_path(str(Path(__file__).with_name('windows-installer.py')))
windows, close_studio, install = (_smoke[key] for key in ('windows', 'close_studio', 'install'))

BASELINE = '0.3.0-beta.13'
BASELINE_SHA256 = '3b36fa8fb356c62ee2a282102908d214319ba004f656728ae5764f53f3d0d3e7'
BASELINE_FIXTURE_BLOB = '7480c3ecb0cd34cb06004631c6f8ba6112e37d69'
BASELINE_COMMIT = 'df3366ea6c1f916b4b74f16ee33ca00494345a8f'
PRODUCT = 'Open Manuscript Studio'
BUNDLE_ID = 'org.openmanuscript.studio'
UNINSTALL_KEY = r'Software\Microsoft\Windows\CurrentVersion\Uninstall'
FIXTURE = 'tests/fixtures/reference-manuscript-all-features.omi.json'
WEBVIEW_POLICY = r'Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments'


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def installations():
    """Studio registrations, deduplicated across the 32/64-bit registry views."""
    found = set()
    for hive, label in ((winreg.HKEY_CURRENT_USER, 'user'), (winreg.HKEY_LOCAL_MACHINE, 'machine')):
        for view in (winreg.KEY_WOW64_32KEY, winreg.KEY_WOW64_64KEY):
            access = winreg.KEY_READ | view
            try:
                parent = winreg.OpenKey(hive, UNINSTALL_KEY, 0, access)
            except FileNotFoundError:
                continue
            with parent:
                for index in range(winreg.QueryInfoKey(parent)[0]):
                    with winreg.OpenKey(parent, winreg.EnumKey(parent, index), 0, access) as entry:
                        try:
                            if winreg.QueryValueEx(entry, 'DisplayName')[0] != PRODUCT:
                                continue
                        except FileNotFoundError:
                            continue
                        # A matching but incomplete registration still blocks a fresh test.
                        version = winreg.QueryValueEx(entry, 'DisplayVersion')[0]
                        location = winreg.QueryValueEx(entry, 'InstallLocation')[0].strip('"')
                        found.add((label, version, os.path.normcase(os.path.normpath(location))))
    return found


def installed_version(expected, location, app):
    require(app.is_file() and app.stat().st_size > 0, 'Installed Studio executable is missing')
    require(installations() == {('user', expected, os.path.normcase(os.path.normpath(location)))},
            f'Expected one NSIS registration at {expected}, found {installations()}')
    return digest(app)


def free_port():
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        return listener.getsockname()[1]


def port_closed(port):
    with socket.socket() as client:
        client.settimeout(0.2)
        return client.connect_ex(('127.0.0.1', port)) != 0


def wait_until(predicate, message, seconds=20):
    deadline = time.monotonic() + seconds
    while not predicate():
        if time.monotonic() >= deadline:
            raise RuntimeError(message)
        time.sleep(0.25)


@contextmanager
def webview_policy(app, arguments):
    """Temporary app-scoped policy on the disposable x64 runner, not an app setting."""
    require(os.environ.get('RUNNER_ENVIRONMENT') == 'github-hosted',
            'WebView2 test policy is restricted to a GitHub-hosted runner')
    # WebView2 150+ ignores environment/HKCU overrides for elevated hosts.
    # https://github.com/MicrosoftEdge/WebView2Feedback/issues/5645
    # HKLM is the documented admin-controlled channel; never set a wildcard.
    names = (app.name, BUNDLE_ID)
    access = winreg.KEY_READ | winreg.KEY_WRITE | winreg.KEY_WOW64_64KEY
    with winreg.CreateKeyEx(winreg.HKEY_LOCAL_MACHINE, WEBVIEW_POLICY, 0, access) as key:
        for name in (*names, '*'):
            try:
                winreg.QueryValueEx(key, name)
            except FileNotFoundError:
                continue
            raise RuntimeError(f'Refusing to overwrite an existing WebView2 policy: {name}')
        written = []
        try:
            for name in names:
                winreg.SetValueEx(key, name, 0, winreg.REG_SZ, arguments)
                written.append(name)
            yield
        finally:
            for name in written:
                winreg.DeleteValue(key, name)


def seed_page_state(port):
    """Inspect loopback CDP targets without attaching a debugger or navigating."""
    with closing(HTTPConnection('127.0.0.1', port, timeout=4)) as client:
        client.request('GET', '/json/list')
        try:
            response = client.getresponse()
            require(response.status == 200, f'WebView2 target list returned HTTP {response.status}')
            data = response.read(1024 * 1024 + 1)
        except TimeoutError:
            # A busy WebView2 can accept the GET before its first page is
            # ready. Poll this same process and port within the original
            # startup deadline. A responding listener rules out relaunch.
            return 'target list timed out'
        require(len(data) <= 1024 * 1024, 'WebView2 target list too large')
    targets = json.loads(data)
    require(isinstance(targets, list) and all(isinstance(t, dict) and isinstance(t.get('type'), str)
                                              for t in targets), 'Invalid WebView2 target list')
    pages = [t.get('url') for t in targets if t['type'] in ('page', 'webview')]
    require(all(isinstance(url, str) for url in pages), 'Invalid WebView2 page URL')
    if any(url.startswith('http://tauri.localhost/') for url in pages):
        return 'ready'
    if not pages:
        return 'no page'
    return 'blank page' if all(url in ('', 'about:blank') for url in pages) else 'other page'


def seed_page_ready(studio, port, seconds=90):
    """Only uninterrupted connection refusal permits a clean pre-seed relaunch."""
    start = time.monotonic()
    report = 15
    state = None
    while True:
        require(studio.poll() is None, f'Baseline exited before WebView2 was ready: {studio.returncode}')
        elapsed = time.monotonic() - start
        if elapsed >= report:
            children = sum(parent == studio.pid and name.lower() == 'msedgewebview2.exe'
                           for _, parent, name in _smoke['process_entries']())
            print(f'seed: still waiting for WebView2 after {elapsed:.1f}s '
                  f'(direct WebView2 children={children}, port={port}, '
                  f'state={state or "connection refused"})', flush=True)
            report += 15
        if elapsed >= seconds:
            require(state is None, f'WebView2 did not expose the Studio page in {seconds}s ({state})')
            return False
        try:
            state = seed_page_state(port)
        except ConnectionRefusedError:
            require(state is None, 'WebView2 listener disappeared before the Studio page was ready')
        if state == 'ready':
            print(f'seed: WebView2 exposed the Studio page after {time.monotonic() - start:.1f}s',
                  flush=True)
            return True
        time.sleep(0.25)


def native_ui_check(app, phase, command):
    """Use the real default WebView2 profile; never substitute Edge/localStorage."""
    require(port_closed(9), 'Expected the test-only loopback proxy port to be closed')
    port = free_port()
    require(port_closed(port), 'Expected an unused loopback CDP port')
    if native_launch(app, phase, command, port):
        return
    # Only continuous connection refusals before the old application's first
    # UI check can reach this point. No restart, migration or assertion retries.
    require(phase == 'seed', 'Unexpected missing native UI check')
    print('::warning::Historical WebView2 refused every connection before seeding. '
          'Retrying its cleanly closed launch once on a fresh loopback port.', flush=True)
    require(port_closed(9), 'Expected the test-only loopback proxy port to be closed')
    retry_port = free_port()
    require(retry_port != port and port_closed(retry_port), 'Expected a fresh loopback CDP port')
    require(native_launch(app, phase, command, retry_port),
            'Historical WebView2 listener unavailable after two clean launches')


def native_launch(app, phase, command, port):
    env = os.environ.copy()
    # Use the same app-scoped admin policy for all phases, with a new loopback
    # port for each launch. A closed local proxy blocks external web requests.
    arguments = (
        f'--remote-debugging-port={port} --remote-debugging-address=127.0.0.1 '
        '--proxy-server=http://127.0.0.1:9 '
        '--proxy-bypass-list=tauri.localhost;ipc.localhost;asset.localhost;localhost;127.0.0.1'
    )
    # An environment override can shadow registry values on non-elevated hosts.
    env.pop('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', None)
    env.pop('WEBVIEW2_USER_DATA_FOLDER', None)
    env['HTTP_PROXY'] = env['HTTPS_PROXY'] = env['ALL_PROXY'] = 'http://127.0.0.1:9'
    env['NO_PROXY'] = '127.0.0.1,localhost,tauri.localhost,ipc.localhost,asset.localhost'
    with webview_policy(app, arguments):
        started = time.time_ns() // 1_000_000
        studio = subprocess.Popen([app], cwd=app.parent, env=env)
        print(f'{phase}: launched installed Studio (pid={studio.pid}, loopback CDP port={port})', flush=True)
        exit_grace = 0
        try:
            def window_ready():
                require(studio.poll() is None, f'Studio exited during {phase} startup: {studio.returncode}')
                return bool(windows(studio.pid).get('tauri window'))

            wait_until(window_ready, f'Studio main window did not appear in {phase}', seconds=30)
            print(f'{phase}: native main window is visible', flush=True)
            ready = phase != 'seed' or seed_page_ready(studio, port)
            if ready:
                require(studio.poll() is None, f'Studio exited before the {phase} UI check')
                subprocess.run(command(port, started), env=env, timeout=150, check=True)
            require(studio.poll() is None, f'Studio exited unexpectedly in {phase}')
            # Only a successfully checked historical install gets extra exit
            # time. Keep candidate checks and failed startup cleanup strict.
            if ready and phase in ('seed', 'old-restart'):
                exit_grace = 30
        finally:
            try:
                close_studio(studio, timeout=15, exit_grace=exit_grace)
            except TimeoutError as error:
                subprocess.run(['taskkill', '/PID', str(studio.pid), '/T', '/F'],
                               timeout=15, check=False)
                studio.wait(timeout=10)
                raise RuntimeError(f'{phase}: {error}. Storage flush is unverified.') from error
            wait_until(lambda: port_closed(port), 'WebView2 debug listener survived shutdown')
        require(studio.returncode == 0, f'Studio exited with {studio.returncode} in {phase}')
    return ready


def native_phase(app, phase, fixture, checkpoint, *documents):
    return native_ui_check(app, phase, lambda port, started: [
        'node', '--experimental-strip-types', '--import', './tests/register-ts-extension-loader.mjs',
        'tests/windows-upgrade-ui.mjs', str(port), phase, str(started), fixture, checkpoint, *documents,
    ])


def historical_fixture(destination):
    # Read the exact fixture from the old release commit, not a mutable main file.
    raw = subprocess.check_output(['git', 'show', f'{BASELINE_COMMIT}:{FIXTURE}'])
    blob = hashlib.sha1(f'blob {len(raw)}\0'.encode('ascii') + raw).hexdigest()
    require(blob == BASELINE_FIXTURE_BLOB, 'Historical OMI fixture does not match the pinned blob')
    destination.write_bytes(raw)


def remove_test_install(location, app, data, roaming):
    uninstall = location / 'uninstall.exe'
    if uninstall.is_file():
        subprocess.run([uninstall, '/S', '/DELETEAPPDATA'], timeout=60, check=True)
        wait_until(lambda: not app.exists() and not uninstall.exists() and not installations(),
                   'Test uninstall failed')
    else:
        require(not app.exists() and not installations(), 'Missing uninstaller for a partial installation')
    # These exact directories were absent before the test, on a GitHub-hosted VM.
    # Wait for the NSIS self-deleting uninstaller and WebView2 filesystem handles.
    for path in (location, data, roaming):
        def removed():
            try:
                shutil.rmtree(path)
            except FileNotFoundError:
                pass
            except OSError:
                return False
            return not path.exists()
        wait_until(removed, f'Test-only directory could not be removed: {path.name}')


def run(previous, candidate, mode='silent'):
    require(mode in ('silent', 'interactive', 'uninstall-first'), 'Unknown upgrade mode')
    root = Path(os.environ['LOCALAPPDATA'])
    location = root / PRODUCT
    data = root / BUNDLE_ID
    roaming = Path(os.environ['APPDATA']) / BUNDLE_ID
    app = location / 'open-manuscript-studio.exe'
    handoff = data / 'installer-ui-languages.txt'
    require(os.environ.get('RUNNER_ENVIRONMENT') == 'github-hosted',
            'Upgrade regression requires a disposable GitHub-hosted Windows runner')
    require(not any(path.exists() for path in (location, data, roaming)) and not installations(),
            'Refusing to overwrite an existing Studio install or user profile')
    require(digest(previous) == BASELINE_SHA256, 'Public installer SHA-256 mismatch')
    require(digest(candidate) != BASELINE_SHA256, 'Candidate is the same EXE as the baseline')
    config = json.loads(Path('src-tauri/tauri.conf.json').read_text(encoding='utf8'))
    version = config['version']
    require(config['identifier'] == BUNDLE_ID and config['productName'] == PRODUCT,
            'Installer identity changed; review this migration test explicitly')
    require(version != BASELINE, 'Candidate version must differ from the official baseline')
    require(tuple(map(int, version.split('-')[0].split('.'))) > (0, 3, 0),
            'Expected an upgrade to a newer Studio version')
    # Windows can redirect the Documents known folder; use the actual OS location.
    documents_root = Path(subprocess.check_output([
        'powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; '
        '[Environment]::GetFolderPath("MyDocuments")',
    ], encoding='utf8').strip())
    require(documents_root.is_absolute(), 'Windows Documents folder is unavailable')
    documents_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='omi-upgrade-') as scratch, \
            tempfile.TemporaryDirectory(prefix='omi-upgrade-', dir=documents_root) as user_docs:
        scratch = Path(scratch)
        fixture = scratch / 'baseline.omi.json'
        checkpoint = scratch / 'session.json'
        historical_fixture(fixture)
        try:
            subprocess.run([previous, '/S', '/NS'], timeout=120, check=True)
            old_binary = installed_version(BASELINE, location, app)
            require(not handoff.exists(), 'Baseline unexpectedly has an installer language handoff')
            private_docs = data / 'upgrade-test-documents'
            private_docs.mkdir(parents=True, exist_ok=False)
            docs = [Path(user_docs) / 'Kézirat.omi.json', private_docs / 'Arbeitskopie.omi.json']
            for document in docs:
                shutil.copyfile(fixture, document)
            before = {document: digest(document) for document in docs}

            def check_files():
                for document, expected in before.items():
                    require(document.is_file(), f'Local document disappeared: {document.name}')
                    require(digest(document) == expected, f'Local document bytes changed: {document.name}')

            native_phase(app, 'seed', fixture, checkpoint)
            native_phase(app, 'old-restart', fixture, checkpoint)
            check_files()
            require(not handoff.exists(), 'Baseline launch unexpectedly wrote installer handoff')
            if mode == 'uninstall-first':
                def check_uninstalled():
                    require(not app.exists() and not installations(),
                            'The historical version was not removed before reinstall')
                    require(data.is_dir() and not handoff.exists(),
                            'The old uninstaller removed or changed the native user profile')
                    check_files()
                    print('Verified old program removal and surviving files before reinstall', flush=True)

                install(candidate, upgrade=True, uninstall_first=location / 'uninstall.exe',
                        after_uninstall=check_uninstalled)
            elif mode == 'interactive':
                install(candidate, upgrade=True)
            else:
                subprocess.run([candidate, '/S', '/UPDATE', '/NS'], timeout=120, check=True)
            new_binary = installed_version(version, location, app)
            require(old_binary != new_binary, 'Upgrade did not replace the application binary')
            require(not handoff.exists(), 'Version upgrade created an installer language handoff')
            check_files()
            native_phase(app, 'upgrade', fixture, checkpoint, *docs)
            check_files()
            native_phase(app, 'new-restart', fixture, checkpoint, *docs)
            check_files()
            require(not handoff.exists(), 'Upgrade fabricated an installer language handoff')
            print(f'PASS: official {BASELINE} -> {version} ({mode}); native settings, recovered session, '
                  'local OMI files, language migration and restart', flush=True)
        finally:
            failure = sys.exception()
            try:
                remove_test_install(location, app, data, roaming)
            except Exception as cleanup_error:
                if failure is None:
                    raise
                failure.add_note(f'Test cleanup also failed: {cleanup_error}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('previous', type=Path)
    parser.add_argument('candidate', type=Path)
    parser.add_argument('--mode', choices=('silent', 'interactive', 'uninstall-first'), default='silent')
    args = parser.parse_args()
    run(args.previous.resolve(strict=True), args.candidate.resolve(strict=True), args.mode)
