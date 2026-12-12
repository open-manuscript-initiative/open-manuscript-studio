"""Verify official per-user EXE removal followed by candidate machine-wide MSI."""
import argparse
import json
import ntpath
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile


def msi_location(registrations, wix_version, allowed_locations):
    """Accept exactly one machine registration at an expected, test-owned path."""
    versions = {wix_version, '.'.join(wix_version.split('.')[:3])}
    if len(registrations) != 1:
        raise RuntimeError(f'Expected one MSI registration, found {registrations}')
    scope, version, registered = next(iter(registrations))
    if scope != 'machine' or version not in versions:
        raise RuntimeError(f'Unexpected MSI scope or version: {scope}, {version}')
    for path in allowed_locations:
        if ntpath.normcase(ntpath.normpath(registered)) == ntpath.normcase(ntpath.normpath(path)):
            return path
    raise RuntimeError(f'MSI installed outside the expected test locations: {registered}')


def protected_msi_location(registrations, wix_version, machine_location):
    """The default machine-wide installation must not reuse a user-writable path."""
    return msi_location(registrations, wix_version, (machine_location,))


def verify_retained_nsis_path(location):
    """Prove that the pinned historical uninstaller left the HKCU path behind."""
    import winreg

    # The pinned 0.3.0-beta.13 EXE derives its manufacturer from its bundle ID.
    key = r'Software\openmanuscript\Open Manuscript Studio'
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key, 0,
                        winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as handle:
        value, kind = winreg.QueryValueEx(handle, '')
    if kind != winreg.REG_SZ or ntpath.normcase(ntpath.normpath(value)) != ntpath.normcase(ntpath.normpath(location)):
        raise RuntimeError('Historical NSIS installation path was not retained in HKCU')
    print('Verified historical HKCU install path remains before MSI installation', flush=True)


def run(previous, candidate):
    shared = runpy.run_path(str(Path(__file__).with_name('windows-msi-transition.py')))
    upgrade = shared['_shared']
    require, digest, installations = (shared[name] for name in ('require', 'digest', 'installations'))
    installed_version, native_phase, historical_fixture = (shared[name] for name in (
        'installed_version', 'native_phase', 'historical_fixture'))
    remove_test_install, msi_command, verify_msi_acl = (shared[name] for name in (
        'remove_test_install', 'msi_command', 'verify_msi_acl'))
    wait_until = upgrade['wait_until']
    product, bundle_id, baseline = (shared[name] for name in ('PRODUCT', 'BUNDLE_ID', 'BASELINE'))
    require(os.environ.get('RUNNER_ENVIRONMENT') == 'github-hosted',
            'EXE-to-MSI regression requires a disposable GitHub-hosted Windows runner')
    require(previous.suffix.lower() == '.exe' and candidate.suffix.lower() == '.msi',
            'Expected the pinned EXE and candidate MSI')
    require(digest(previous) == upgrade['BASELINE_SHA256'], 'Historical EXE SHA-256 mismatch')
    local = Path(os.environ['LOCALAPPDATA'])
    program_files = Path(os.environ.get('ProgramW6432') or os.environ['ProgramFiles'])
    location, machine_location = local / product, program_files / product
    app, uninstall = location / 'open-manuscript-studio.exe', location / 'uninstall.exe'
    data, roaming = local / bundle_id, Path(os.environ['APPDATA']) / bundle_id
    handoff = data / 'installer-ui-languages.txt'
    allowed = (location, machine_location)
    require(location != machine_location and not installations()
            and not any(path.exists() for path in (*allowed, data, roaming)),
            'Refusing to overwrite an existing Studio install or profile')
    config = json.loads(Path('src-tauri/tauri.conf.json').read_text(encoding='utf8'))
    version = config['version']
    wix_version = config['bundle']['windows']['wix']['version']
    require(config['identifier'] == bundle_id and config['productName'] == product,
            'Bundle identity changed; review migration explicitly')
    require(tuple(map(int, version.split('-')[0].split('.'))) > (0, 3, 0),
            'Expected a newer candidate version')
    documents_root = Path(subprocess.check_output([
        'powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; '
        '[Environment]::GetFolderPath("MyDocuments")',
    ], encoding='utf8').strip())
    require(documents_root.is_absolute(), 'Windows Documents folder is unavailable')
    documents_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='omi-exe-msi-') as scratch, \
            tempfile.TemporaryDirectory(prefix='omi-exe-msi-', dir=documents_root) as user_docs:
        fixture, checkpoint = Path(scratch) / 'baseline.omi.json', Path(scratch) / 'session.json'
        historical_fixture(fixture)
        try:
            subprocess.run([previous, '/S', '/NS'], timeout=120, check=True)
            old_binary = installed_version(baseline, location, app)
            require(not handoff.exists(), 'Baseline unexpectedly has an installer language handoff')
            private_docs = data / 'upgrade-test-documents'
            private_docs.mkdir(parents=True, exist_ok=False)
            docs = [Path(user_docs) / 'Kézirat.omi.json', private_docs / 'Arbeitskopie.omi.json']
            for document in docs:
                shutil.copyfile(fixture, document)
            before = {document: digest(document) for document in docs}

            def check_files():
                for document, expected in before.items():
                    require(document.is_file() and digest(document) == expected,
                            f'Local document lost or modified: {document.name}')

            native_phase(app, 'seed', fixture, checkpoint)
            native_phase(app, 'old-restart', fixture, checkpoint)
            check_files()
            # The historical NSIS uninstaller preserves app data by default.
            # Do not pass /DELETEAPPDATA or rewrite its retained install-path registry value.
            require(uninstall.is_file(), 'Historical EXE uninstaller is missing')
            subprocess.run([uninstall, '/S'], timeout=120, check=True)
            wait_until(lambda: not app.exists() and not uninstall.exists() and not installations(),
                       'Historical EXE was not removed')
            require(data.is_dir() and not handoff.exists(), 'EXE removal changed the native user profile')
            check_files()
            print('Verified EXE removal and retained documents before MSI installation', flush=True)
            verify_retained_nsis_path(location)
            msi_command(candidate, '/i')
            target = protected_msi_location(installations(), wix_version, machine_location)
            new_app = target / app.name
            require(new_app.is_file() and digest(new_app) != old_binary,
                    'MSI did not install a different application binary')
            require(not uninstall.exists() and not app.exists(),
                    'An old NSIS binary or uninstaller remains')
            require(not handoff.exists(), 'MSI fabricated an installer language handoff')
            verify_msi_acl(target)
            print('Machine-wide MSI installed under protected Program Files, ignoring retained HKCU path', flush=True)
            check_files()
            native_phase(new_app, 'upgrade', fixture, checkpoint, *docs)
            check_files()
            native_phase(new_app, 'new-restart', fixture, checkpoint, *docs)
            check_files()
            require(not handoff.exists(), 'MSI transition fabricated a language handoff')
            print(f'PASS: official {baseline} EXE -> {version} MSI; native profile, session and documents', flush=True)
        finally:
            registrations = installations()
            if any(scope == 'machine' for scope, _, _ in registrations):
                # Refuse to remove an unknown product or installation path.
                target = msi_location(registrations, wix_version, allowed)
                msi_command(candidate, '/x')
                wait_until(lambda: not (target / app.name).exists() and not installations(),
                           'Candidate MSI was not removed')
            remove_test_install(location, app, data, roaming)
            require(not (machine_location / app.name).exists() and not installations(),
                    'Studio remains installed after transition cleanup')
            if machine_location.exists():
                machine_location.rmdir()  # Never recursively remove a Program Files directory.


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('previous', type=Path)
    parser.add_argument('candidate', type=Path)
    args = parser.parse_args()
    run(args.previous.resolve(strict=True), args.candidate.resolve(strict=True))
