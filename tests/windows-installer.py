"""Install the actual Tauri EXE and check its first launch on a clean Windows CI VM."""
import ctypes as win
from ctypes import wintypes as wt
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time

user = win.WinDLL('user32', use_last_error=True)
callback = win.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)


def api(name, result, *arguments):
    fn = getattr(user, name)
    fn.restype = result
    fn.argtypes = arguments
    return fn


enumerate_windows = api('EnumWindows', wt.BOOL, callback, wt.LPARAM)
enumerate_children = api('EnumChildWindows', wt.BOOL, wt.HWND, callback, wt.LPARAM)
owner = api('GetWindowThreadProcessId', wt.DWORD, wt.HWND, win.POINTER(wt.DWORD))
visible = api('IsWindowVisible', wt.BOOL, wt.HWND)
enabled = api('IsWindowEnabled', wt.BOOL, wt.HWND)
control_id = api('GetDlgCtrlID', win.c_int, wt.HWND)
get_class = api('GetClassNameW', win.c_int, wt.HWND, wt.LPWSTR, win.c_int)
get_title = api('GetWindowTextW', win.c_int, wt.HWND, wt.LPWSTR, win.c_int)
parent = api('GetParent', wt.HWND, wt.HWND)
item = api('GetDlgItem', wt.HWND, wt.HWND, win.c_int)
send = api('SendMessageW', wt.LPARAM, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)
post = api('PostMessageW', wt.BOOL, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)

WM_COMMAND, WM_SETTEXT, WM_CLOSE = 0x111, 0x0C, 0x10
LB_SETSEL, LB_GETCOUNT, LBN_SELCHANGE = 0x185, 0x18B, 1
CB_GETCOUNT, CB_GETCURSEL = 0x146, 0x147
BM_GETCHECK, BM_SETCHECK = 0xF0, 0xF1


def windows(pid, dialog=None):
    """Only address visible controls owned by the process we just launched."""
    result = {}

    @callback
    def visit(handle, _):
        process = wt.DWORD()
        owner(handle, win.byref(process))
        if process.value == pid and visible(handle):
            name = win.create_unicode_buffer(128)
            get_class(handle, name, len(name))
            result.setdefault(name.value.lower(), []).append(handle)
        return True

    if dialog:
        enumerate_children(dialog, visit, 0)
    else:
        enumerate_windows(visit, 0)
    return result


def choose(controls):
    box, = controls['listbox']
    search, = controls['edit']
    default, = controls['combobox']

    def select(index, checked):
        send(box, LB_SETSEL, checked, index)
        send(parent(box), WM_COMMAND, control_id(box) | (LBN_SELCHANGE << 16), box)

    select(-1, False)
    for query in ('magyar', '(de)'):
        text = win.create_unicode_buffer(query)
        send(search, WM_SETTEXT, 0, win.addressof(text))
        if send(box, LB_GETCOUNT, 0, 0) != 1:
            raise RuntimeError(f'Unexpected results for {query}')
        select(0, True)
    # Hungarian was selected first. German now sorts before it.
    if send(default, CB_GETCOUNT, 0, 0) != 2 or send(default, CB_GETCURSEL, 0, 0) != 1:
        raise RuntimeError('Filtering lost the hidden selection or changed the default')


def install(setup, location):
    # NSIS requires /D to be the final argument with no quotes around the path.
    wizard = subprocess.Popen(f'"{setup}" /NS /D={location}')
    selected = False
    deadline = time.monotonic() + 120
    try:
        while wizard.poll() is None:
            if time.monotonic() >= deadline:
                raise TimeoutError(f'Windows installer stalled, languages selected={selected}')
            time.sleep(0.35)
            for dialog in windows(wizard.pid).get('#32770', []):
                forward = item(dialog, 1)  # NSIS Next, Install or Finish
                if not forward or not visible(forward) or not enabled(forward):
                    continue
                controls = windows(wizard.pid, dialog)
                if 'listbox' in controls and 'combobox' in controls and not selected:
                    choose(controls)
                    selected = True
                    print('Selected Hungarian and German through the installer search', flush=True)
                elif selected:
                    # Launch separately with a disposable WebView2 test profile.
                    for button in controls.get('button', []):
                        if send(button, BM_GETCHECK, 0, 0) == 1:
                            send(button, BM_SETCHECK, 0, 0)
                post(dialog, WM_COMMAND, 1, forward)
                break
        if wizard.returncode or not selected:
            raise RuntimeError(f'Windows setup exit={wizard.returncode}, languages selected={selected}')
    finally:
        if wizard.poll() is None:
            wizard.kill()
            wizard.wait()


def launch(app, profile, expected):
    # WebView2 does not reliably create Chromium's DevToolsActivePort file.
    # Give this instance a fresh loopback port and reuse only its test profile.
    with socket.socket() as reservation:
        reservation.bind(('127.0.0.1', 0))
        port = reservation.getsockname()[1]
    profile.mkdir(exist_ok=True)
    env = dict(os.environ, WEBVIEW2_USER_DATA_FOLDER=str(profile.resolve()),
               WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f'--remote-debugging-address=127.0.0.1 --remote-debugging-port={port}')
    studio = subprocess.Popen([app], cwd=app.parent, env=env)
    try:
        subprocess.run(['node', 'tests/windows-installed-ui.mjs', str(port), expected], timeout=75, check=True)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        print('Studio exit status:', studio.poll(), 'WebView2 profile created:', any(profile.iterdir()))
        for kind, handles in windows(studio.pid).items():
            for handle in handles:
                title = win.create_unicode_buffer(120)
                get_title(handle, title, len(title))
                print('Test window:', kind, ascii(title.value))
        raise
    finally:
        probe_failed = sys.exc_info()[0] is not None
        for handles in windows(studio.pid).values():
            for handle in handles:
                post(handle, WM_CLOSE, 0, 0)
        try:
            studio.wait(timeout=12)
        except subprocess.TimeoutExpired:
            studio.kill()
            studio.wait()
            if not probe_failed:
                raise


def run(setup):
    data = Path(os.environ['LOCALAPPDATA']) / 'org.openmanuscript.studio'
    if os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted' or data.exists():
        raise RuntimeError('This install test requires a fresh GitHub-hosted Windows runner.')
    handoff = data / 'installer-ui-languages.txt'
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        location = Path(folder) / 'Studio'
        profile = Path(folder) / 'profile'
        app = location / 'open-manuscript-studio.exe'
        uninstall = location / 'uninstall.exe'
        try:
            install(setup, location)
            initial = handoff.read_bytes()
            if json.loads(initial) != {'active': 'hu', 'locales': ['de', 'hu']}:
                raise RuntimeError('Windows setup saved the wrong default or language set')
            launch(app, profile, 'hu')  # Also switch to German in the running app.
            subprocess.run(f'"{setup}" /S /UPDATE /NS /D={location}', timeout=120, check=True)
            if handoff.read_bytes() != initial:
                raise RuntimeError('Unattended update replaced installer preferences')
            launch(app, profile, 'de')
        finally:
            if uninstall.is_file():
                subprocess.run([uninstall, '/S'], timeout=60, check=True)
                for _ in range(100):
                    if not app.exists():
                        break
                    time.sleep(0.2)
                if app.exists():
                    raise RuntimeError('Studio was not removed')
        print('Verified EXE install, language handoff, silent update, restart and removal.')


if __name__ == '__main__':
    run(Path(sys.argv[1]).resolve(strict=True))
