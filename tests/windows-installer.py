"""Exercise the actual Tauri wizard and its handoff on a clean Windows CI VM."""
import ctypes as win
from ctypes import wintypes as wt
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import time

user = win.WinDLL('user32', use_last_error=True)
kernel = win.WinDLL('kernel32', use_last_error=True)
callback = win.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)


def api(name, result, *arguments, library=user):
    fn = getattr(library, name)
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
get_style = api('GetWindowLongW', win.c_long, wt.HWND, win.c_int)
parent = api('GetParent', wt.HWND, wt.HWND)
item = api('GetDlgItem', wt.HWND, wt.HWND, win.c_int)
send = api('SendMessageW', wt.LPARAM, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)
post = api('PostMessageW', wt.BOOL, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)


class PROCESSENTRY32W(win.Structure):
    _fields_ = [
        ('dwSize', wt.DWORD), ('cntUsage', wt.DWORD), ('th32ProcessID', wt.DWORD),
        ('th32DefaultHeapID', win.c_size_t), ('th32ModuleID', wt.DWORD),
        ('cntThreads', wt.DWORD), ('th32ParentProcessID', wt.DWORD),
        ('pcPriClassBase', wt.LONG), ('dwFlags', wt.DWORD), ('szExeFile', wt.WCHAR * 260),
    ]


create_snapshot = api('CreateToolhelp32Snapshot', wt.HANDLE, wt.DWORD, wt.DWORD, library=kernel)
first_process = api('Process32FirstW', wt.BOOL, wt.HANDLE, win.POINTER(PROCESSENTRY32W), library=kernel)
next_process = api('Process32NextW', wt.BOOL, wt.HANDLE, win.POINTER(PROCESSENTRY32W), library=kernel)
open_process = api('OpenProcess', wt.HANDLE, wt.DWORD, wt.BOOL, wt.DWORD, library=kernel)
query_process_image = api('QueryFullProcessImageNameW', wt.BOOL, wt.HANDLE, wt.DWORD,
                          wt.LPWSTR, win.POINTER(wt.DWORD), library=kernel)
wait_process = api('WaitForSingleObject', wt.DWORD, wt.HANDLE, wt.DWORD, library=kernel)
close_handle = api('CloseHandle', wt.BOOL, wt.HANDLE, library=kernel)

TH32CS_SNAPPROCESS = 0x2
INVALID_HANDLE_VALUE = win.c_void_p(-1).value
ERROR_NO_MORE_FILES, ERROR_INVALID_PARAMETER = 18, 87
PROCESS_QUERY_LIMITED_INFORMATION, SYNCHRONIZE = 0x1000, 0x100000
WAIT_OBJECT_0, WAIT_TIMEOUT = 0, 258

WM_COMMAND, WM_SETTEXT, WM_GETTEXT, WM_CLOSE = 0x111, 0x0C, 0x0D, 0x10
LB_SETSEL, LB_GETCOUNT, LBN_SELCHANGE = 0x185, 0x18B, 1
CB_GETCOUNT, CB_GETCURSEL = 0x146, 0x147
BM_GETCHECK, BM_SETCHECK = 0xF0, 0xF1
GWL_STYLE, BS_TYPEMASK = -16, 0xF
RADIO_STYLES = (4, 9)  # BS_RADIOBUTTON, BS_AUTORADIOBUTTON
CHECKBOX_STYLES = (2, 3, 5, 6)  # checkbox, autocheckbox, 3state, auto3state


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


def close_studio(studio, timeout, *, exit_grace=0):
    """Request normal shutdown. Optional extra time only waits for an accepted close."""
    deadline = time.monotonic() + timeout
    queued = set()
    last_error = None
    seen = False
    while studio.poll() is None:
        if time.monotonic() >= deadline:
            if queued:
                # The historical WebView2 host may still be shutting down after
                # the UI check. Never send another close or touch a prompt here.
                if exit_grace > 0:
                    visible_now = windows(studio.pid)
                    print(f'WM_CLOSE pending after {timeout}s (pid={studio.pid}, '
                          f'main windows={len(visible_now.get("tauri window", []))}, '
                          f'dialogs={len(visible_now.get("#32770", []))}). '
                          f'Waiting up to {exit_grace}s for the same process.', flush=True)
                    remaining = deadline + exit_grace - time.monotonic()
                    if remaining > 0:
                        try:
                            return studio.wait(timeout=remaining)
                        except subprocess.TimeoutExpired:
                            pass
                    timeout += exit_grace
                reason = 'WM_CLOSE queued but Studio did not exit'
            elif last_error is not None:
                reason = f'WM_CLOSE rejected (Win32 error {last_error})'
            elif seen:
                reason = 'Studio window remained disabled'
            else:
                reason = 'No visible Studio window found'
            raise TimeoutError(f'{reason} within {timeout}s')

        # A window can disappear between enumeration and PostMessageW. Only
        # retry a rejected post or a new window belonging to this process.
        # Never act on a modal dialog or queue a second close for a handle.
        for handle in windows(studio.pid).get('tauri window', []):
            seen = True
            if handle in queued or not enabled(handle):
                continue
            if post(handle, WM_CLOSE, 0, 0):
                queued.add(handle)
            else:
                last_error = win.get_last_error()
        remaining = deadline - time.monotonic()
        if remaining > 0:
            try:
                return studio.wait(timeout=min(0.25, remaining))
            except subprocess.TimeoutExpired:
                pass
    return studio.returncode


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


def button_kind(button):
    return get_style(button, GWL_STYLE) & BS_TYPEMASK


def button_text(button):
    # WM_GETTEXT, rather than GetWindowText, reads a control in another process.
    buffer = win.create_unicode_buffer(512)
    send(button, WM_GETTEXT, len(buffer), win.addressof(buffer))
    return buffer.value.replace('&', '').strip()


def select_upgrade(buttons, *, uninstall_first=False):
    """Choose the explicit maintenance operation, never rely on the default."""
    radios = [button for button in buttons if button_kind(button) in RADIO_STYLES]
    if not radios:
        return False
    labels = {button_text(button): button for button in radios}
    if len(radios) != 2 or set(labels) != {'Uninstall before installing', 'Do not uninstall'}:
        raise RuntimeError(f'Unexpected Windows upgrade choices: {list(labels)}')
    choice = 'Uninstall before installing' if uninstall_first else 'Do not uninstall'
    target = labels[choice]
    other = next(button for button in radios if button != target)
    if not enabled(target):
        raise RuntimeError(f'The {choice} upgrade option is disabled')
    send(other, BM_SETCHECK, 0, 0)
    send(target, BM_SETCHECK, 1, 0)
    send(parent(target), WM_COMMAND, control_id(target), target)
    if send(other, BM_GETCHECK, 0, 0) != 0 or send(target, BM_GETCHECK, 0, 0) != 1:
        raise RuntimeError(f'Could not select {choice}')
    print(f'Selected {choice} in the interactive upgrade wizard', flush=True)
    return True


def keep_application_data(buttons):
    """The historical uninstaller must offer, but not select, data deletion."""
    matches = [button for button in buttons if button_kind(button) in CHECKBOX_STYLES
               and button_text(button) == 'Delete the application data']
    if len(matches) != 1:
        raise RuntimeError('Expected exactly one application-data deletion checkbox')
    checkbox = matches[0]
    if send(checkbox, BM_GETCHECK, 0, 0) != 0:
        if not enabled(checkbox):
            raise RuntimeError('Application-data deletion cannot be unchecked')
        send(checkbox, BM_SETCHECK, 0, 0)
    if send(checkbox, BM_GETCHECK, 0, 0) != 0:
        raise RuntimeError('Application-data deletion is still selected')
    print('Verified that the historical uninstaller will retain application data', flush=True)


def process_entries():
    """Take a native process snapshot without starting PowerShell or WMI per poll."""
    snapshot = create_snapshot(TH32CS_SNAPPROCESS, 0)
    if snapshot == INVALID_HANDLE_VALUE:
        raise win.WinError(win.get_last_error())
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = win.sizeof(entry)
        found = []
        present = first_process(snapshot, win.byref(entry))
        while present:
            found.append((entry.th32ProcessID, entry.th32ParentProcessID, entry.szExeFile))
            present = next_process(snapshot, win.byref(entry))
        error = win.get_last_error()
        if error != ERROR_NO_MORE_FILES:
            raise win.WinError(error)
        return found
    finally:
        close_handle(snapshot)


def process_image(pid):
    """Read an owned child's image, tolerating only a confirmed process exit."""
    process = open_process(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, False, pid)
    if not process:
        error = win.get_last_error()
        if error == ERROR_INVALID_PARAMETER:  # Exited between the snapshot and OpenProcess.
            return None
        raise win.WinError(error)
    try:
        def exited():
            status = wait_process(process, 0)
            if status == WAIT_OBJECT_0:
                return True
            if status != WAIT_TIMEOUT:
                raise win.WinError(win.get_last_error())
            return False

        if exited():
            return None
        image = win.create_unicode_buffer(32768)
        size = wt.DWORD(len(image))
        if not query_process_image(process, 0, image, win.byref(size)):
            error = win.get_last_error()
            if exited():
                return None
            raise win.WinError(error)
        if not image.value or not size.value:
            raise RuntimeError('Child process executable path is empty')
        return image.value
    finally:
        close_handle(process)


def exact_child_process(parent_pid, expected):
    """Match one direct child by basename and full image path, or fail closed."""
    matches = [pid for pid, parent_pid_entry, name in process_entries()
               if parent_pid_entry == parent_pid and name.casefold() == expected.name.casefold()]
    if not matches:
        return None
    if len(matches) != 1:
        raise RuntimeError('Unexpected duplicate child process')
    pid, = matches
    image = process_image(pid)
    if image is None:
        return None
    if Path(image).resolve() != expected.resolve():
        raise RuntimeError('Child executable path does not match the expected installation')
    return pid


def uninstaller_child(wizard_pid, expected):
    """Find only the exact old EXE spawned by Tauri with _?= during maintenance."""
    if expected.name.casefold() != 'uninstall.exe':
        raise RuntimeError('Expected the historical Studio uninstaller')
    return exact_child_process(wizard_pid, expected)


def advance_uninstaller(pid, confirmed):
    """Drive the old uninstaller; never confirm any other process or dialog."""
    for dialog in windows(pid).get('#32770', []):
        forward = item(dialog, 1)
        if not forward or not visible(forward) or not enabled(forward):
            continue
        caption = button_text(forward)
        controls = windows(pid, dialog)
        if caption == 'Uninstall' and not confirmed:
            keep_application_data(controls.get('button', []))
            if not post(dialog, WM_COMMAND, 1, forward):
                raise RuntimeError('Could not confirm the historical uninstaller')
            return True
        if caption == 'Close' and confirmed:
            if not post(dialog, WM_COMMAND, 1, forward):
                raise RuntimeError('Could not close the completed historical uninstaller')
            break
    return confirmed


def classify_installer_page(controls, caption):
    """Recognize a complete Studio page before queuing a navigation command.

    NSIS keeps the outer dialog and Next button while replacing its page
    controls. An enabled Next button alone is not evidence that the new page
    is ready: advancing at that point can accept the default uninstall choice.
    """
    if caption not in ('Next >', 'Install', 'Finish'):
        return None
    buttons = controls.get('button', [])
    radios = [button for button in buttons if button_kind(button) in RADIO_STYLES]
    if caption == 'Finish':
        # MUI changes the button caption before constructing the Finish page.
        # Wait for both options so the application cannot launch behind the test.
        checkboxes = [button for button in buttons if button_kind(button) in CHECKBOX_STYLES]
        labels = {button_text(button) for button in checkboxes}
        complete = any(button_text(label) == 'Completing Open Manuscript Studio Setup'
                       for label in controls.get('static', []))
        if complete and not radios and len(checkboxes) == 2 and labels == {
                'Run Open Manuscript Studio', 'Create desktop shortcut'}:
            return 'finish'
        return None
    if radios:
        # A page can be observed while only its first radio has been created.
        return 'maintenance' if caption == 'Next >' and len(radios) == 2 else None
    if all(controls.get(kind) for kind in ('listbox', 'combobox', 'edit')):
        return 'languages'
    if controls.get('msctls_progress32'):
        return 'installation'
    if controls.get('edit') and any(button_text(button) == 'Browse...' for button in buttons):
        return 'directory'
    if caption == 'Next >' and any(
            button_text(label) == 'Welcome to Open Manuscript Studio Setup'
            for label in controls.get('static', [])):
        return 'welcome'
    return None


def install(setup, *, upgrade=False, uninstall_first=None, after_uninstall=None):
    if uninstall_first is not None:
        if not upgrade or after_uninstall is None or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
            raise RuntimeError('Uninstall-first is restricted to the disposable upgrade test')
    elif after_uninstall is not None:
        raise RuntimeError('Unexpected uninstall checkpoint')
    wizard = subprocess.Popen([setup, '/NS'])
    selected = False
    confirmed = False
    completed_uninstall = False
    advanced_pages = set()
    last_page = None
    selection = ('uninstall-first upgrade' if uninstall_first is not None else
                 'in-place upgrade' if upgrade else 'language selection')
    deadline = time.monotonic() + 120
    try:
        while wizard.poll() is None:
            if time.monotonic() >= deadline:
                raise TimeoutError(f'Windows installer stalled, {selection} seen={selected}, '
                                   f'last page={last_page}, advanced={sorted(advanced_pages)}')
            time.sleep(0.35)
            if uninstall_first is not None and selected and not completed_uninstall:
                child = uninstaller_child(wizard.pid, uninstall_first)
                if child is not None:
                    confirmed = advance_uninstaller(child, confirmed)
                    continue
                # A maintenance click alone is not proof of uninstallation.
                if not confirmed:
                    continue
                # ExecWait returns to the candidate only after the old
                # uninstaller exits. Verify the removal and retained data
                # before letting the candidate advance past this boundary.
                if not windows(wizard.pid).get('#32770'):
                    continue
                after_uninstall()
                completed_uninstall = True
            for dialog in windows(wizard.pid).get('#32770', []):
                if not enabled(dialog):
                    continue
                forward = item(dialog, 1)  # NSIS Next, Install or Finish
                if not forward or not visible(forward) or not enabled(forward):
                    continue
                controls = windows(wizard.pid, dialog)
                caption = button_text(forward)
                page = classify_installer_page(controls, caption)
                last_page = (page, caption, sorted(controls),
                             [button_text(button) for button in controls.get('button', [])])
                # PostMessage is asynchronous. Do not queue another click while
                # the same page is still visible, even if it stays enabled.
                if page is None or page in advanced_pages:
                    continue
                if upgrade:
                    if page == 'languages':
                        raise RuntimeError('Upgrade unexpectedly reopened the installer language page')
                    if page == 'maintenance':
                        selected = select_upgrade(controls.get('button', []),
                                                  uninstall_first=uninstall_first is not None)
                    elif not selected and page != 'welcome':
                        raise RuntimeError(f'Upgrade reached {page} before choosing the maintenance operation')
                elif page == 'maintenance':
                    raise RuntimeError('Fresh install unexpectedly opened the maintenance page')
                elif page == 'languages':
                    choose(controls)
                    selected = True
                    print('Selected Hungarian and German through the installer search', flush=True)
                if page == 'finish':
                    if not selected:
                        raise RuntimeError(f'Windows setup reached Finish before {selection}')
                    # Launch the installed executable separately below. Never
                    # clear maintenance radios or controls on a partial page.
                    for button in controls.get('button', []):
                        if button_kind(button) in CHECKBOX_STYLES:
                            send(button, BM_SETCHECK, 0, 0)
                            if send(button, BM_GETCHECK, 0, 0) != 0:
                                raise RuntimeError('Could not clear the Windows installer Finish option')
                if not post(dialog, WM_COMMAND, 1, forward):
                    raise RuntimeError(f'Could not advance the Windows installer {page} page')
                advanced_pages.add(page)
                print(f'Advanced Windows installer page: {page}', flush=True)
                break
        if wizard.returncode or not selected:
            raise RuntimeError(f'Windows setup exit={wizard.returncode}, {selection} seen={selected}')
        if uninstall_first is not None and not completed_uninstall:
            raise RuntimeError('Historical uninstall and data-retention boundary was not observed')
    finally:
        if wizard.poll() is None:
            # An unexpected old uninstaller can block cleanup even during an
            # in-place test. Stop only the process tree started by this driver.
            try:
                subprocess.run(['taskkill', '/PID', str(wizard.pid), '/T', '/F'], timeout=15, check=False)
            except (OSError, subprocess.TimeoutExpired) as error:
                print(f'::warning::Could not stop the installer process tree: {error}', flush=True)
            if wizard.poll() is None:
                wizard.kill()
            wizard.wait(timeout=10)


def native_window(app):
    """Start the installed binary as shipped, with no debugging flags."""
    studio = subprocess.Popen([app], cwd=app.parent)
    try:
        deadline = time.monotonic() + 30
        while not (handles := windows(studio.pid).get('tauri window')):
            if studio.poll() is not None or time.monotonic() > deadline:
                raise RuntimeError('Installed Studio did not open its main window')
            time.sleep(0.25)
        print('Installed Studio opened its native window')
        # Some hosted desktops do not expose WebView2 to UI Automation.
        # When available, verify the actual heading in addition to the handoff test.
        try:
            subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-File',
                            'tests/windows-login-heading.ps1', str(handles[0])], timeout=30, check=True)
        except subprocess.TimeoutExpired:
            print('::warning::Windows UI Automation did not respond for the installed window.')
    finally:
        try:
            close_studio(studio, timeout=10)
        except TimeoutError as error:
            print(f'::warning::{error}. Stopping the test process.')
            studio.kill()
            studio.wait()


def check_handoff(app, expected, native_ui_check):
    native_ui_check(app, f'installer-{expected}', lambda port, _started: [
        'node', 'tests/windows-installed-ui.mjs', str(port), expected,
    ])


def run(setup):
    root = Path(os.environ['LOCALAPPDATA'])
    data = root / 'org.openmanuscript.studio'
    location = root / 'Open Manuscript Studio'
    roaming = Path(os.environ['APPDATA']) / 'org.openmanuscript.studio'
    if os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted' or any(
            path.exists() for path in (data, location, roaming)):
        raise RuntimeError('This install test requires a fresh GitHub-hosted Windows runner.')
    # Load lazily: the shared native launcher imports this file's Win32 helpers.
    shared = runpy.run_path(str(Path(__file__).with_name('windows-upgrade.py')))
    if shared['installations']():
        raise RuntimeError('Refusing to overwrite an existing Studio installation.')
    native_ui_check = shared['native_ui_check']
    handoff = data / 'installer-ui-languages.txt'
    app = location / 'open-manuscript-studio.exe'
    uninstall = location / 'uninstall.exe'
    try:
        install(setup)
        initial = handoff.read_bytes()
        if json.loads(initial) != {'active': 'hu', 'locales': ['de', 'hu']}:
            raise RuntimeError('Windows setup saved the wrong default or language set')
        native_window(app)
        check_handoff(app, 'hu', native_ui_check)  # Switch the installed application to German.
        subprocess.run([setup, '/S', '/UPDATE', '/NS'], timeout=120, check=True)
        if handoff.read_bytes() != initial:
            raise RuntimeError('Unattended update replaced installer preferences')
        check_handoff(app, 'de', native_ui_check)  # Reopen the same real WebView2 profile.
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
