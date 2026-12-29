"""Choose the public GraphML fixture in a real file dialog and await the imported graph."""
import pathlib
import re
import subprocess
import shutil
import sys
import time
import xml.etree.ElementTree as ET

fixture = pathlib.Path('tests/fixtures/gephi-917-mixed.graphml').resolve()
ready, passed = 'Network picker ready', 'Network picker passed'


def run(*args):
    return subprocess.check_output(args, text=True, timeout=20).strip()


def wait(probe, description, seconds=100):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        value = probe()
        if value:
            return value
        time.sleep(1)
    raise RuntimeError('Timed out waiting for ' + description)


def windows_picker():
    from pywinauto import Desktop
    desktop = Desktop(backend='win32')
    app = desktop.window(title=ready)
    app.wait('visible', timeout=100)
    app.set_focus()
    app.type_keys('{SPACE}')
    dialog = desktop.window(class_name='#32770', title_re='(?i).*open.*')
    dialog.wait('visible', timeout=30)
    dialog.child_window(class_name='Edit', found_index=0).set_edit_text(str(fixture))
    dialog.type_keys('{ENTER}')
    desktop.window(title=passed).wait('visible', timeout=100)


def linux_picker():
    def window(title):
        result = subprocess.run(['xdotool', 'search', '--onlyvisible', '--name', title], capture_output=True, text=True)
        return result.stdout.strip().splitlines()[-1] if result.returncode == 0 else None
    app = wait(lambda: window('^' + ready + '$'), ready)
    run('xdotool', 'windowactivate', '--sync', app)
    run('xdotool', 'key', 'space')
    picker = wait(lambda: window('[Oo]pen|Select File|Choose File|File Chooser'), 'GTK file chooser')
    run('xdotool', 'windowactivate', '--sync', picker)
    print('GTK chooser:', run('xdotool', 'getwindowname', picker), flush=True)
    time.sleep(1)
    # Enter the short absolute path directly in GTK's location entry.
    selected = pathlib.Path('/tmp') / fixture.name
    shutil.copyfile(fixture, selected)
    run('xdotool', 'key', 'ctrl+l')
    time.sleep(0.7)
    run('xdotool', 'key', 'ctrl+a')
    run('xdotool', 'type', '--clearmodifiers', str(selected))
    time.sleep(1)
    run('xdotool', 'key', 'Return')
    time.sleep(1)
    if window('^Open Files?$|^Choose Files?$|^File Chooser$|^Select Files?$'):
        run('xdotool', 'key', 'Return')
    def imported():
        name = run('xdotool', 'getwindowname', app)
        if name.startswith('Network picker error'):
            raise RuntimeError(name)
        return name == passed
    try:
        wait(imported, passed, 40)
    finally:
        print('Application title:', run('xdotool', 'getwindowname', app), flush=True)
        for wid in run('xdotool', 'search', '--onlyvisible', '--name', '.+').splitlines():
            print(wid, run('xdotool', 'getwindowname', wid), flush=True)


def is_android_emulator():
    try:
        if any(run('adb', 'shell', 'getprop', prop) == '1'
               for prop in ('ro.boot.qemu', 'ro.kernel.qemu')):
            return True
        # Some system images omit the QEMU properties. Require ADB's emulator
        # transport to identify the very same device as the picker commands.
        serial = run('adb', 'get-serialno')
        return bool(re.fullmatch(r'emulator-\d+', serial)) and run('adb', '-e', 'get-serialno') == serial
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return False


def android_picker():
    studio = 'org.openmanuscript.studio'
    launcher_deadline = None
    launcher_waits = 0
    launcher_restarted = False

    def snapshot(startup=False):
        nonlocal launcher_deadline, launcher_waits, launcher_restarted
        # During cold start and activity transitions Android briefly has no accessibility root.
        try:
            # A failed dump can leave the preceding activity's XML on disk.
            path = '/sdcard/network-window.xml'
            run('adb', 'shell', 'rm', '-f', path)
            run('adb', 'shell', 'uiautomator', 'dump', path)
            tree = ET.fromstring(run('adb', 'shell', 'cat', path))
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, ET.ParseError):
            return ET.Element('hierarchy')

        # A cold Pixel emulator can put the launcher's ANR over either activity.
        # Never clear a Studio or DocumentsUI failure, or tap the Close app button.
        system = [n for n in tree.iter('node') if n.get('package') == 'android']
        wait_button = next((n for n in system if n.get('resource-id') == 'android:id/aerr_wait'), None)
        if wait_button is not None or any(n.get('resource-id') == 'android:id/aerr_close' for n in system):
            title = next((n.get('text') for n in system if n.get('resource-id') == 'android:id/alertTitle'), None)
            if title != "Pixel Launcher isn't responding" or wait_button is None:
                raise RuntimeError(f'Android application not responding: {title}')
            # One deadline across startup, the WebView and the picker. A new
            # dialog must not restart the clock or exhaust a per-frame quota.
            now = time.monotonic()
            if launcher_deadline is None:
                launcher_deadline = now + 45
            if now >= launcher_deadline:
                raise RuntimeError('Pixel Launcher still not responding after 45 seconds')
            # An emulator can immediately reopen the same ANR after every Wait.
            # Restart only its launcher, once, before Studio starts. Keep the
            # original deadline and require fresh, stable windows afterwards.
            if startup and launcher_waits >= 2 and not launcher_restarted and is_android_emulator():
                launcher_restarted = True
                print('Restarting unresponsive Pixel Launcher on the emulator', flush=True)
                run('adb', 'shell', 'am', 'start', '-S', '-a', 'android.intent.action.MAIN',
                    '-c', 'android.intent.category.HOME', '-p', 'com.google.android.apps.nexuslauncher')
                return ET.Element('hierarchy')
            if tap(wait_button):
                launcher_waits += 1
                print('Waiting for Pixel Launcher after cold boot', flush=True)
                time.sleep(2)
            return ET.Element('hierarchy')
        # A transient SystemUI frame between launcher dialogs is not proof
        # of recovery. Only stable_window can complete the startup phase.
        return tree

    def reported(label):
        try:
            log = run('adb', 'logcat', '-d', '-t', '3500')
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            # ADB can go offline between the accessibility dump and logcat.
            # The existing 120 s wait will require a fresh window and confirmation.
            return False
        return '[network-picker] ' + label in log

    def tap(node, file_input=False):
        bounds = re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
        if not bounds or node.get('enabled') == 'false':
            return False
        x1, y1, x2, y2 = map(int, bounds.groups())
        if x2 <= x1 or y2 <= y1:
            return False
        # Hit the file-selector button near the top left of the tall HTML input.
        x = x1 + (x2 - x1) // (5 if file_input else 2)
        y = y1 + (y2 - y1) // (8 if file_input else 2)
        run('adb', 'shell', 'input', 'tap', str(x), str(y))
        return True

    def provider(node):
        return node.get('package', '').endswith('.documentsui')

    # sys.boot_completed can precede writable emulated storage. Verify the small
    # fixture on the device before asking the media scanner to index it.
    destination = '/sdcard/Download/' + fixture.name
    expected = fixture.read_bytes()

    def stage_fixture():
        try:
            run('adb', 'shell', 'mkdir', '-p', '/sdcard/Download')
            run('adb', 'push', str(fixture), destination)
            actual = subprocess.check_output(['adb', 'exec-out', 'cat', destination], timeout=20)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            return False
        if actual != expected:
            raise RuntimeError('GraphML fixture in Android Downloads differs from the original')
        return True

    wait(stage_fixture, 'writable Android Downloads and verified GraphML fixture', seconds=60)
    run('adb', 'shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
        '-d', 'file://' + destination)

    # Storage can be writable while the first interactive window is still
    # starting. Require two fresh dumps of the same foreground application.
    previous_package = None

    def stable_window():
        nonlocal previous_package
        package = next((n.get('package') for n in snapshot(startup=True).iter('node')
                        if n.get('package') not in (None, '', 'android', 'com.android.systemui')), None)
        stable = package is not None and package == previous_package
        previous_package = package
        return stable

    wait(stable_window, 'stable Android window after cold boot', seconds=60)
    run('adb', 'shell', 'monkey', '-p', studio, '1')
    attempts, next_attempt = 0, 0

    def open_provider():
        nonlocal attempts, next_attempt
        nodes = list(snapshot().iter('node'))
        if any(provider(n) for n in nodes):
            return True
        # Require a fresh, ready Studio view before each activation. A logcat
        # message alone can arrive before the first interactive WebView frame.
        if time.monotonic() < next_attempt or attempts >= 3:
            return False
        app = [n for n in nodes if n.get('package') == studio]
        if not any(ready in (n.get('text'), n.get('content-desc')) for n in app):
            return False
        for node in app:
            if (node.get('class') != 'android.widget.Button' or node.get('clickable') != 'true'
                    or node.get('enabled') != 'true' or not any(node.get(key, '').startswith('Import GEDCOM / JSON')
                                                               for key in ('text', 'content-desc'))):
                continue
            if attempts == 1 and node.get('focused') == 'true':
                run('adb', 'shell', 'input', 'keyevent', 'KEYCODE_SPACE')
            elif not tap(node, file_input=True):
                continue
            attempts += 1
            next_attempt = time.monotonic() + 5
            print('Activated Android file input:', attempts, node.get('bounds'), flush=True)
            break
        return False

    wait(open_provider, 'Android DocumentsUI to open')

    # A tap is not proof of selection. DocumentsUI can still be navigating
    # (or return to the device root), so keep driving the visible provider
    # until Studio actually imports the chosen fixture.
    selections = 0
    provider_attempts = {}
    drawer_pending = False
    last_file_tap = None
    last_provider = None

    def choose_and_verify():
        nonlocal selections, drawer_pending, last_file_tap, last_provider
        tree = snapshot()
        nodes = list(tree.iter('node'))
        files = [node for node in nodes if provider(node)]
        app = [node for node in nodes if node.get('package') == studio]
        if not files and app:
            for node in app:
                error = next((node.get(key, '') for key in ('text', 'content-desc')
                              if node.get(key, '').startswith('Network picker error:')), None)
                if error:
                    raise RuntimeError(error)
            if not selections:
                return False
            # The fixture publishes the same import result to the UI and console.
            return any(passed in (node.get('text'), node.get('content-desc'))
                       for node in app) or reported(passed)
        if not files:
            return False
        last_provider = tree

        parents = {child: parent for parent in nodes for child in parent if provider(child)}

        def label(node):
            return {node.get(key, '').strip().casefold() for key in ('text', 'content-desc')}

        def hierarchy(node):
            while node is not None and provider(node):
                yield node
                node = parents.get(node)

        def visible(node):
            bounds = re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
            if not bounds or node.get('enabled') == 'false':
                return False
            x1, y1, x2, y2 = map(int, bounds.groups())
            return x2 > x1 and y2 > y1

        def resource(node):
            return node.get('resource-id', '').rsplit('/', 1)[-1]

        def row(node):
            # The filename is normally a TextView inside a clickable document
            # row. Tap the actual control, rather than a potentially clipped label.
            return next((part for part in hierarchy(node)
                         if part.get('clickable') == 'true' and visible(part)), node)

        def activate(node, description):
            if provider_attempts.get(description, 0) >= 4 or not tap(node):
                return False
            provider_attempts[description] = provider_attempts.get(description, 0) + 1
            print('Android DocumentsUI:', description, node.get('bounds'),
                  resource(node), 'selected=' + node.get('selected', 'unknown'), flush=True)
            # Do not tap another view while the provider animates a transition.
            time.sleep(2)
            return True

        def in_roots(node):
            return any(resource(part) in ('roots_list', 'root_list', 'roots', 'roots_container', 'drawer_roots', 'roots_fragment', 'root_item')
                       for part in hierarchy(node))

        # When the navigation drawer opens, DocumentsUI can still expose the
        # obscured document list in its accessibility tree. A tap at a filename's
        # old bounds would hit the drawer instead of the file. Finish navigating
        # the drawer before ever handling selection or confirmation.
        drawer_open = any(visible(node) and (in_roots(node) or label(node) & {
            'hide roots', 'close roots', 'hide navigation drawer', 'close navigation drawer'
        }) for node in files)
        if drawer_pending or drawer_open:
            download_root = next((node for node in files if visible(node) and
                                  ('downloads' in label(node) or
                                   ('download' in label(node) and in_roots(node))) and
                                  (in_roots(node) or row(node).get('clickable') == 'true')), None)
            if download_root is not None:
                if activate(row(download_root), 'navigate Downloads root'):
                    drawer_pending = False
                    last_file_tap = None
                return False
            # Some emulator images expose internal storage rather than a
            # Downloads shortcut. Enter that known root, then its Download folder.
            device_root = next((node for node in files if visible(node) and
                                'sdk_gphone64_x86_64' in label(node) and
                                (in_roots(node) or row(node).get('clickable') == 'true')), None)
            if device_root is not None and activate(row(device_root), 'navigate emulator storage root'):
                drawer_pending = False
                last_file_tap = None
            return False

        # The production input accepts multiple files (for paired Gephi CSVs).
        # Android can therefore select a row first and offer a distinct Open
        # action. Accessibility text may be title case or content-description
        # only. Never toggle a selected row while awaiting that action.
        if selections:
            confirm = next((node for node in files if visible(node) and
                            (label(node) & {'open', 'select', 'done'} or
                             resource(node) in ('action_menu_select', 'menu_open', 'action_menu_open')) and
                            row(node).get('clickable') == 'true'), None)
            if confirm is not None:
                activate(row(confirm), 'confirm selection')
                return False

        file = next((node for node in files if visible(node) and fixture.name.casefold() in label(node)), None)
        if file is not None:
            file_row = row(file)
            selected = any(part.get('selected') == 'true' or part.get('checked') == 'true'
                           for part in (file, file_row))
            selection_count = any(re.fullmatch(r'[1-9]\d* selected', value) for node in files
                                  if visible(node) for value in label(node))
            if selections and (selected or selection_count):
                return False
            # Retry a missed tap only against a fresh unselected fixture row,
            # and allow the multi-select action bar time to appear first.
            if last_file_tap is not None and time.monotonic() - last_file_tap < 10:
                return False
            if selections < 4 and activate(file_row, 'select ' + fixture.name):
                selections += 1
                last_file_tap = time.monotonic()
            return False

        # A physical directory can be exposed in the internal storage root.
        for name in ('download', 'downloads', 'show roots', 'show navigation drawer'):
            target = next((node for node in files if visible(node) and name in label(node)), None)
            if target is not None and activate(row(target), 'navigate ' + name):
                drawer_pending = name in ('show roots', 'show navigation drawer')
                if not drawer_pending:
                    last_file_tap = None
                break
        return False

    try:
        wait(choose_and_verify, passed, seconds=120)
    except Exception:
        # Keep the last actual provider hierarchy even when the final dump has
        # already returned to Studio. This is a synthetic public-fixture test.
        if last_provider is not None:
            print('Last Android DocumentsUI hierarchy:', ET.tostring(last_provider, encoding='unicode'), flush=True)
        raise


def android_diagnostics():
    # Neither a disconnected emulator nor a stalled diagnostic may hide the
    # original picker exception. Keep both reads bounded and independent.
    for args in [('shell', 'cat', '/sdcard/network-window.xml'), ('logcat', '-d', '-t', '5000')]:
        try:
            output = run('adb', *args)
            if args[0] == 'logcat':
                output = '\n'.join(line for line in output.splitlines()
                                   if '[network-picker]' in line or 'FATAL EXCEPTION' in line)
            print(output, flush=True)
        except (OSError, subprocess.SubprocessError, UnicodeError) as error:
            print(f'Android {args[0]} diagnostic unavailable: {error}', flush=True)


if __name__ == '__main__':
    if sys.argv[1] == 'android':
        try:
            android_picker()
        except Exception:
            android_diagnostics()
            raise
    else:
        with subprocess.Popen([sys.argv[1]]) as process:
            try:
                windows_picker() if sys.platform == 'win32' else linux_picker()
            finally:
                process.terminate()
    print(passed, flush=True)
