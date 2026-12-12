"""Verify pinned machine-wide MSI upgrades and explicit migration to EXE on disposable CI."""
import argparse
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile

# Reuse the already validated installed-WebView2 and historical-fixture probes.
_shared = runpy.run_path(str(Path(__file__).with_name('windows-upgrade.py')))
require, digest, installations, installed_version, native_phase, historical_fixture, remove_test_install = (
    _shared[name] for name in ('require', 'digest', 'installations', 'installed_version', 'native_phase',
                              'historical_fixture', 'remove_test_install'))
PRODUCT, BUNDLE_ID, BASELINE = (_shared[name] for name in ('PRODUCT', 'BUNDLE_ID', 'BASELINE'))
MSI_SHA256 = '2974f792b0317bd9f4415da464cd03873bab50544cf16822ad43f98899d1a724'
# Windows Installer ignores the fourth field when comparing ProductVersion.
MSI_VERSIONS = {'0.3.0.13', '0.3.0'}


def expected_msi(registrations, location, versions=MSI_VERSIONS):
    path = os.path.normcase(os.path.normpath(location))
    return len(registrations) == 1 and any(
        scope == 'machine' and version in versions and registered == path
        for scope, version, registered in registrations)


def msi_command(package, operation):
    require(operation in ('/i', '/x'), 'Unexpected Windows Installer operation')
    # A reboot-required result is not proof of a completed transition.
    result = subprocess.run(['msiexec.exe', operation, str(package), '/qn', '/norestart'], timeout=180)
    require(result.returncode == 0, f'MSI {operation} failed or requires restart: {result.returncode}')


def verify_msi_acl(location):
    # Match the workflow's PowerShell 7 host. Through Python, Windows
    # PowerShell inherits PS7 module paths and cannot load its Get-Acl module.
    subprocess.run(['pwsh.exe', '-NoProfile', '-NonInteractive', '-File',
                    'tests/windows-msi-acl.ps1', '-InstallDirectory', str(location)],
                   timeout=60, check=True)


def run(previous, candidate):
    require(os.environ.get('RUNNER_ENVIRONMENT') == 'github-hosted',
            'MSI transition requires a disposable GitHub-hosted Windows runner')
    require(previous.suffix.lower() == '.msi' and candidate.suffix.lower() in ('.exe', '.msi'),
            'Expected the pinned MSI and a candidate EXE or MSI')
    candidate_is_msi = candidate.suffix.lower() == '.msi'
    require(digest(previous) == MSI_SHA256, 'Historical MSI SHA-256 mismatch')
    local = Path(os.environ['LOCALAPPDATA'])
    program_files = Path(os.environ.get('ProgramW6432') or os.environ['ProgramFiles'])
    old_location, location = program_files / PRODUCT, local / PRODUCT
    old_app, app = (path / 'open-manuscript-studio.exe' for path in (old_location, location))
    data, roaming = local / BUNDLE_ID, Path(os.environ['APPDATA']) / BUNDLE_ID
    handoff = data / 'installer-ui-languages.txt'
    require(old_location != location and not installations()
            and not any(path.exists() for path in (old_location, location, data, roaming)),
            'Refusing to overwrite an existing Studio install or profile')
    config = json.loads(Path('src-tauri/tauri.conf.json').read_text(encoding='utf8'))
    version = config['version']
    wix_version = config['bundle']['windows']['wix']['version']
    candidate_versions = {wix_version, '.'.join(wix_version.split('.')[:3])}
    require(config['identifier'] == BUNDLE_ID and config['productName'] == PRODUCT,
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
    with tempfile.TemporaryDirectory(prefix='omi-msi-transition-') as scratch, \
            tempfile.TemporaryDirectory(prefix='omi-msi-transition-', dir=documents_root) as user_docs:
        fixture, checkpoint = Path(scratch) / 'baseline.omi.json', Path(scratch) / 'session.json'
        historical_fixture(fixture)
        try:
            msi_command(previous, '/i')
            require(expected_msi(installations(), old_location) and old_app.is_file(),
                    f'Expected the historical machine-wide MSI, found {installations()}')
            old_binary = digest(old_app)
            require(not handoff.exists(), 'MSI unexpectedly wrote a language handoff')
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

            native_phase(old_app, 'seed', fixture, checkpoint)
            native_phase(old_app, 'old-restart', fixture, checkpoint)
            check_files()
            if candidate_is_msi:
                # Exercise a genuine WiX MajorUpgrade, without removing the old MSI ourselves.
                msi_command(candidate, '/i')
                require(expected_msi(installations(), old_location, candidate_versions),
                        f'Expected one upgraded machine-wide MSI, found {installations()}')
                require(old_app.is_file() and digest(old_app) != old_binary and not app.exists(),
                        'Candidate MSI did not replace the historical binary')
                verify_msi_acl(old_location)
                new_app, target_kind = old_app, 'MSI'
            else:
                # Explicit two-step migration, not an implicit WiX-to-NSIS uninstall.
                msi_command(previous, '/x')
                require(not old_app.exists() and not installations(), 'Historical MSI was not removed')
                require(data.is_dir() and not handoff.exists(), 'MSI removal changed the native user profile')
                check_files()
                print('Verified MSI removal and retained documents before EXE installation', flush=True)
                subprocess.run([candidate, '/S', '/NS'], timeout=120, check=True)
                require(installed_version(version, location, app) != old_binary,
                        'Candidate EXE did not replace the historical binary')
                require(not old_app.exists(), 'EXE transition retained the old program')
                new_app, target_kind = app, 'EXE'
            require(not handoff.exists(), 'MSI upgrade or transition fabricated language preferences')
            check_files()
            native_phase(new_app, 'upgrade', fixture, checkpoint, *docs)
            check_files()
            native_phase(new_app, 'new-restart', fixture, checkpoint, *docs)
            check_files()
            require(not handoff.exists(), 'MSI upgrade or transition fabricated a language handoff')
            print(f'PASS: official {BASELINE} MSI -> {version} {target_kind}; native profile, session and documents', flush=True)
        finally:
            # Only remove the exact historical or candidate MSI at the known machine path.
            if expected_msi(installations(), old_location):
                msi_command(previous, '/x')
            elif candidate_is_msi and expected_msi(installations(), old_location, candidate_versions):
                msi_command(candidate, '/x')
            remove_test_install(location, app, data, roaming)
            require(not old_app.exists() and not installations(), 'Historical MSI remains installed')
            if old_location.exists():
                # Never recursively remove anything in Program Files.
                old_location.rmdir()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('previous', type=Path)
    parser.add_argument('candidate', type=Path)
    args = parser.parse_args()
    run(args.previous.resolve(strict=True), args.candidate.resolve(strict=True))
