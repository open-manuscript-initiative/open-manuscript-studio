"""Fail-closed tests of the installer driver's UI and native process guards."""
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import DEFAULT, Mock, call, patch

spec = importlib.util.spec_from_file_location('windows_installer', Path(__file__).with_name('windows-installer.py'))
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)


class WizardGuards(unittest.TestCase):
    def setUp(self):
        self.labels = {10: 'Uninstall before installing', 20: 'Do not uninstall',
                       30: 'Delete the application data'}
        self.kinds = {10: 9, 20: 9, 30: 3}
        self.checked = {10: 1, 20: 0, 30: 0}
        self.disabled = set()
        self.ignore_writes = set()
        self.commands = []

        def send(handle, message, value, extra):
            if message == driver.BM_GETCHECK:
                return self.checked[handle]
            if message == driver.BM_SETCHECK:
                if handle not in self.ignore_writes:
                    self.checked[handle] = value
            elif message == driver.WM_COMMAND:
                self.commands.append(extra)
            else:
                self.fail(f'Unexpected message {message}')
            return 0

        mocks = patch.multiple(driver, button_kind=self.kinds.__getitem__,
                               button_text=self.labels.__getitem__, enabled=lambda h: h not in self.disabled,
                               send=send, parent=lambda h: 99, control_id=lambda h: h)
        mocks.start()
        self.addCleanup(mocks.stop)

    def test_select_in_place_explicitly(self):
        self.assertTrue(driver.select_upgrade([10, 20]))
        self.assertEqual((self.checked[10], self.checked[20]), (0, 1))
        self.assertEqual(self.commands, [20])

    def test_select_uninstall_first_explicitly(self):
        self.checked.update({10: 0, 20: 1})
        self.assertTrue(driver.select_upgrade([20, 10], uninstall_first=True))
        self.assertEqual((self.checked[10], self.checked[20]), (1, 0))
        self.assertEqual(self.commands, [10])

    def test_unknown_or_disabled_choice_fails(self):
        self.labels[20] = 'Unexpected option'
        with self.assertRaises(RuntimeError):
            driver.select_upgrade([10, 20], uninstall_first=True)
        self.labels[20] = 'Do not uninstall'
        self.disabled.add(10)
        with self.assertRaises(RuntimeError):
            driver.select_upgrade([10, 20], uninstall_first=True)
        self.assertEqual(self.commands, [])

    def test_no_radios_is_not_maintenance(self):
        self.assertFalse(driver.select_upgrade([30], uninstall_first=True))

    def test_data_retention_unchecks_and_verifies(self):
        self.checked[30] = 1
        driver.keep_application_data([30])
        self.assertEqual(self.checked[30], 0)

    def test_missing_duplicate_or_stuck_data_checkbox_fails(self):
        for buttons in ([], [30, 30]):
            with self.subTest(buttons=buttons), self.assertRaises(RuntimeError):
                driver.keep_application_data(buttons)
        self.checked[30] = 1
        self.ignore_writes.add(30)
        with self.assertRaises(RuntimeError):
            driver.keep_application_data([30])
        self.disabled.add(30)
        with self.assertRaises(RuntimeError):
            driver.keep_application_data([30])


class StudioCloseGuards(unittest.TestCase):
    def setUp(self):
        mocks = patch.multiple(driver, windows=DEFAULT, enabled=DEFAULT, post=DEFAULT, time=DEFAULT)
        self.api = mocks.start()
        self.addCleanup(mocks.stop)
        self.api['windows'].return_value = {'tauri window': [11], '#32770': [99]}
        self.api['enabled'].return_value = True
        self.api['post'].return_value = True
        self.now = 0
        self.api['time'].monotonic.side_effect = lambda: self.now
        self.studio = Mock(pid=42, returncode=None)
        self.studio.poll.side_effect = lambda: self.studio.returncode
        self.studio.wait.side_effect = self.wait
        self.exit_at = None

    def wait(self, timeout):
        self.assertGreater(timeout, 0)
        self.assertLessEqual(timeout, 0.25)
        self.now += timeout
        if self.exit_at is not None and self.now >= self.exit_at:
            self.studio.returncode = 0
            return 0
        raise subprocess.TimeoutExpired('studio', timeout)

    def test_waits_for_owned_window_and_retries_only_rejected_posts(self):
        self.api['windows'].side_effect = [{'#32770': [99]}] + [{'tauri window': [11]}] * 4
        self.api['enabled'].side_effect = [False, True, True]
        self.api['post'].side_effect = [False, True]
        self.exit_at = 1.25
        with patch.object(driver.win, 'get_last_error', return_value=1400):
            self.assertEqual(driver.close_studio(self.studio, timeout=2), 0)
        self.assertEqual(self.api['windows'].call_args_list, [call(42)] * 5)
        self.assertEqual(self.api['post'].call_args_list, [call(11, driver.WM_CLOSE, 0, 0)] * 2)

    def test_replacement_window_can_close_without_repeating_an_accepted_post(self):
        self.api['windows'].side_effect = [{'tauri window': [11]}, {}, {'tauri window': [12]}]
        self.exit_at = 0.75
        self.assertEqual(driver.close_studio(self.studio, timeout=1), 0)
        self.assertEqual(self.api['post'].call_args_list,
                         [call(11, driver.WM_CLOSE, 0, 0), call(12, driver.WM_CLOSE, 0, 0)])

    def test_queued_close_without_exit_fails_at_the_original_deadline(self):
        with self.assertRaisesRegex(TimeoutError, 'WM_CLOSE queued'):
            driver.close_studio(self.studio, timeout=15)
        self.assertEqual(self.now, 15)
        self.api['post'].assert_called_once_with(11, driver.WM_CLOSE, 0, 0)

    def test_no_window_and_disabled_window_do_not_target_a_dialog(self):
        self.api['windows'].return_value = {'#32770': [99]}
        with self.assertRaisesRegex(TimeoutError, 'No visible Studio window'):
            driver.close_studio(self.studio, timeout=1)
        self.api['windows'].return_value = {'tauri window': [11], '#32770': [99]}
        self.api['enabled'].return_value = False
        with self.assertRaisesRegex(TimeoutError, 'disabled'):
            driver.close_studio(self.studio, timeout=1)
        self.api['post'].assert_not_called()

    def test_rejected_close_reports_the_native_error_and_stays_bounded(self):
        self.api['post'].return_value = False
        with patch.object(driver.win, 'get_last_error', return_value=5):
            with self.assertRaisesRegex(TimeoutError, 'WM_CLOSE rejected .*Win32 error 5'):
                driver.close_studio(self.studio, timeout=1)
        self.assertEqual(self.now, 1)

    def test_already_exited_process_keeps_its_exit_status(self):
        self.studio.returncode = 3
        self.assertEqual(driver.close_studio(self.studio, timeout=1), 3)
        self.api['windows'].assert_not_called()
        self.api['post'].assert_not_called()


class ChildProcessGuards(unittest.TestCase):
    def setUp(self):
        self.expected = Path.cwd() / 'Kéziratok' / 'uninstall.exe'
        mocks = patch.multiple(driver, process_entries=DEFAULT, process_image=DEFAULT)
        self.api = mocks.start()
        self.addCleanup(mocks.stop)
        self.api['process_entries'].return_value = [(42, 12, 'UNINSTALL.EXE')]
        self.api['process_image'].return_value = str(self.expected)

    def test_only_exact_parent_name_and_path_match(self):
        self.api['process_entries'].return_value += [(43, 13, 'uninstall.exe'), (44, 12, 'setup.exe')]
        self.assertEqual(driver.uninstaller_child(12, self.expected), 42)
        self.api['process_image'].assert_called_once_with(42)

    def test_missing_or_exited_child_returns_none(self):
        self.assertIsNone(driver.uninstaller_child(99, self.expected))
        self.api['process_image'].assert_not_called()
        self.api['process_image'].return_value = None
        self.assertIsNone(driver.uninstaller_child(12, self.expected))

    def test_ambiguous_children_fail_before_path_lookup(self):
        self.api['process_entries'].return_value.append((43, 12, 'uninstall.exe'))
        with self.assertRaises(RuntimeError):
            driver.uninstaller_child(12, self.expected)
        self.api['process_image'].assert_not_called()

    def test_same_name_in_another_directory_fails(self):
        self.api['process_image'].return_value = str(self.expected.parent / 'other' / 'uninstall.exe')
        with self.assertRaises(RuntimeError):
            driver.uninstaller_child(12, self.expected)

    def test_uninstaller_wrapper_rejects_another_executable(self):
        with self.assertRaises(RuntimeError):
            driver.uninstaller_child(12, self.expected.with_name('setup.exe'))
        self.api['process_entries'].assert_not_called()


class ProcessSnapshotGuards(unittest.TestCase):
    def setUp(self):
        mocks = patch.multiple(driver, create_snapshot=DEFAULT, first_process=DEFAULT,
                               next_process=DEFAULT, close_handle=DEFAULT)
        self.api = mocks.start()
        self.addCleanup(mocks.stop)
        self.api['create_snapshot'].return_value = 90
        errors = patch.object(driver.win, 'get_last_error', return_value=driver.ERROR_NO_MORE_FILES)
        self.error = errors.start()
        self.addCleanup(errors.stop)

    def entries(self, entries):
        remaining = iter(entries)

        def advance(snapshot, pointer):
            self.assertEqual(snapshot, 90)
            entry = pointer._obj
            self.assertEqual(entry.dwSize, driver.win.sizeof(driver.PROCESSENTRY32W))
            row = next(remaining, None)
            if row is None:
                return False
            entry.th32ProcessID, entry.th32ParentProcessID, entry.szExeFile = row
            return True

        self.api['first_process'].side_effect = advance
        self.api['next_process'].side_effect = advance

    def test_complete_and_empty_snapshots_close_the_handle(self):
        for rows in ([(42, 12, 'uninstall.exe'), (43, 99, 'Kézirat.exe')], []):
            with self.subTest(rows=rows):
                self.entries(rows)
                self.assertEqual(driver.process_entries(), rows)
        self.api['create_snapshot'].assert_called_with(driver.TH32CS_SNAPPROCESS, 0)
        self.assertEqual(self.api['close_handle'].call_count, 2)
        self.api['close_handle'].assert_called_with(90)

    def test_failed_snapshot_does_not_close_an_invalid_handle(self):
        self.api['create_snapshot'].return_value = driver.INVALID_HANDLE_VALUE
        self.error.return_value = 5
        with self.assertRaises(OSError):
            driver.process_entries()
        self.api['first_process'].assert_not_called()
        self.api['close_handle'].assert_not_called()

    def test_initial_and_partial_enumeration_failures_close_and_raise(self):
        self.error.return_value = 5
        for rows in ([], [(42, 12, 'uninstall.exe')]):
            with self.subTest(rows=rows):
                self.entries(rows)
                with self.assertRaises(OSError):
                    driver.process_entries()
        self.assertEqual(self.api['close_handle'].call_count, 2)


class ProcessImageGuards(unittest.TestCase):
    def setUp(self):
        self.expected = str(Path.cwd() / 'Kéziratok' / 'uninstall.exe')
        mocks = patch.multiple(driver, open_process=DEFAULT, wait_process=DEFAULT,
                               query_process_image=DEFAULT, close_handle=DEFAULT)
        self.api = mocks.start()
        self.addCleanup(mocks.stop)
        self.api['open_process'].return_value = 70
        self.api['wait_process'].return_value = driver.WAIT_TIMEOUT
        errors = patch.object(driver.win, 'get_last_error', return_value=5)
        self.error = errors.start()
        self.addCleanup(errors.stop)

        def query(process, flags, buffer, length):
            self.assertEqual((process, flags), (70, 0))
            self.assertGreater(length._obj.value, len(self.expected))
            buffer.value = self.expected
            length._obj.value = len(self.expected)
            return True

        self.api['query_process_image'].side_effect = query

    def test_live_unicode_image_uses_limited_rights_and_closes(self):
        self.assertEqual(driver.process_image(42), self.expected)
        self.api['open_process'].assert_called_once_with(
            driver.PROCESS_QUERY_LIMITED_INFORMATION | driver.SYNCHRONIZE, False, 42)
        self.api['wait_process'].assert_called_once_with(70, 0)
        self.api['close_handle'].assert_called_once_with(70)

    def test_vanished_process_is_tolerated_but_access_denied_fails(self):
        self.api['open_process'].return_value = None
        self.error.return_value = driver.ERROR_INVALID_PARAMETER
        self.assertIsNone(driver.process_image(42))
        self.error.return_value = 5
        with self.assertRaises(OSError):
            driver.process_image(42)
        self.api['query_process_image'].assert_not_called()
        self.api['close_handle'].assert_not_called()

    def test_confirmed_exit_before_or_during_image_query_is_tolerated(self):
        self.api['wait_process'].return_value = driver.WAIT_OBJECT_0
        self.assertIsNone(driver.process_image(42))
        self.api['query_process_image'].assert_not_called()
        self.api['wait_process'].side_effect = [driver.WAIT_TIMEOUT, driver.WAIT_OBJECT_0]
        self.api['query_process_image'].side_effect = None
        self.api['query_process_image'].return_value = False
        self.assertIsNone(driver.process_image(42))
        self.assertEqual(self.api['close_handle'].call_count, 2)

    def test_live_query_failure_and_wait_failure_close_and_raise(self):
        self.api['query_process_image'].side_effect = None
        self.api['query_process_image'].return_value = False
        with self.assertRaises(OSError):
            driver.process_image(42)
        self.api['wait_process'].return_value = 0xFFFFFFFF
        with self.assertRaises(OSError):
            driver.process_image(42)
        self.assertEqual(self.api['close_handle'].call_count, 2)

    def test_empty_successful_image_fails_and_closes(self):
        self.expected = ''
        with self.assertRaises(RuntimeError):
            driver.process_image(42)
        self.api['close_handle'].assert_called_once_with(70)


@unittest.skipUnless(sys.platform == 'win32', 'Requires real Windows process APIs')
class NativeProcessLookup(unittest.TestCase):
    def test_finds_owned_child_without_powershell_or_cim(self):
        with subprocess.Popen([sys.executable, '-c', 'import sys; sys.stdin.buffer.read(1)'],
                              stdin=subprocess.PIPE) as child:
            try:
                with patch.object(driver.subprocess, 'check_output',
                                  side_effect=AssertionError('Native lookup must not launch a subprocess')):
                    self.assertIsNone(child.poll())
                    self.assertEqual(driver.exact_child_process(os.getpid(), Path(sys.executable)), child.pid)
                    self.assertIsNone(driver.exact_child_process(child.pid, Path(sys.executable)))
            finally:
                child.stdin.close()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=10)
                    raise


if __name__ == '__main__':
    unittest.main()
