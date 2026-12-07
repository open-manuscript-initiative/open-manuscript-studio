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


def android_picker():
    def snapshot():
        # During cold start and activity transitions Android briefly has no accessibility root.
        try:
            run('adb', 'shell', 'uiautomator', 'dump', '/sdcard/network-window.xml')
            return ET.fromstring(run('adb', 'shell', 'cat', '/sdcard/network-window.xml'))
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, ET.ParseError):
            return ET.Element('hierarchy')

    def reported(label):
        log = run('adb', 'logcat', '-d', '-t', '3500')
        return '[network-picker] ' + label in log

    def find(label):
        for node in snapshot().iter('node'):
            if label in (node.get('text'), node.get('content-desc')):
                return node
        return None

    def tap(node):
        x1, y1, x2, y2 = map(int, re.findall(r'\d+', node.get('bounds')))
        run('adb', 'shell', 'input', 'tap', str((x1+x2)//2), str((y1+y2)//2))

    run('adb', 'push', str(fixture), '/sdcard/Download/' + fixture.name)
    run('adb', 'shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
        '-d', 'file:///sdcard/Download/' + fixture.name)
    run('adb', 'shell', 'monkey', '-p', 'org.openmanuscript.studio', '1')
    wait(lambda: reported(ready) or find(ready) is not None, ready)
    width, height = map(int, re.findall(r'(\d+)x(\d+)', run('adb', 'shell', 'wm', 'size'))[-1])
    run('adb', 'shell', 'input', 'tap', str(width//2), str(height//2))
    def choose():
        tree = snapshot()
        nodes = list(tree.iter('node'))
        file = next((n for n in nodes if fixture.name in (n.get('text'), n.get('content-desc'))), None)
        if file is not None:
            tap(file)
            return True
        for label in ('Downloads', 'Show roots', 'Show navigation drawer'):
            target = next((n for n in nodes if label in (n.get('text'), n.get('content-desc')) and n.get('package','').endswith('documentsui')), None)
            if target is not None:
                tap(target)
                break
        return False
    wait(choose, 'Android document selection')
    def approved():
        if reported(passed):
            return True
        tree = snapshot()
        for node in tree.iter('node'):
            if passed in (node.get('text'), node.get('content-desc')):
                return True
            if node.get('text') in ('OPEN', 'SELECT') and node.get('package','').endswith('documentsui'):
                tap(node)
        return False
    wait(approved, passed)


if sys.argv[1] == 'android':
    try:
        android_picker()
    except Exception:
        subprocess.run(['adb', 'shell', 'cat', '/sdcard/network-window.xml'])
        log = run('adb', 'logcat', '-d', '-t', '5000')
        print('\n'.join(line for line in log.splitlines() if '[network-picker]' in line or 'FATAL EXCEPTION' in line), flush=True)
        raise
else:
    with subprocess.Popen([sys.argv[1]]) as process:
        try:
            windows_picker() if sys.platform == 'win32' else linux_picker()
        finally:
            process.terminate()
print(passed, flush=True)
