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


class WizardProgressGuards(unittest.TestCase):
    def setUp(self):
        mocks = patch.multiple(driver, windows=DEFAULT, enabled=DEFAULT, visible=DEFAULT,
                               item=DEFAULT, post=DEFAULT, time=DEFAULT, button_kind=DEFAULT,
                               button_text=DEFAULT, send=DEFAULT, parent=DEFAULT, control_id=DEFAULT)
        self.api = mocks.start()
        self.addCleanup(mocks.stop)
        self.controls = {
            'welcome': {'static': [50], 'button': [1, 2]},
            'blank': {'button': [1, 2]},
            'partial-maintenance': {'button': [1, 2, 10]},
            'maintenance': {'button': [1, 2, 10, 20]},
            'directory': {'edit': [60], 'button': [1, 2, 3]},
            'installation': {'msctls_progress32': [70], 'button': [1, 2]},
            'languages': {'listbox': [80], 'combobox': [81], 'edit': [60], 'button': [1, 2]},
            'empty-finish': {'button': [1, 2]},
            'partial-finish': {'button': [1, 2, 30]},
            'finish': {'static': [55], 'button': [1, 2, 30, 31]},
        }
        self.labels = {2: 'Cancel', 3: 'Browse...', 10: 'Uninstall before installing',
                       20: 'Do not uninstall', 30: 'Run Open Manuscript Studio',
                       31: 'Create desktop shortcut',
                       50: 'Welcome to Open Manuscript Studio Setup',
                       55: 'Completing Open Manuscript Studio Setup'}
        self.checked = {10: 1, 20: 0, 30: 1, 31: 1}
        self.frames = ['blank']
        self.frame = 'blank'
        self.index = -1
        self.now = 0
        self.advances = []
        self.maintenance_choices = []
        self.wizard = Mock(pid=42, returncode=None)
        self.wizard.poll.side_effect = lambda: self.wizard.returncode
        self.wizard.kill.side_effect = lambda: setattr(self.wizard, 'returncode', -1)
        self.api['windows'].side_effect = self.windows
        self.api['enabled'].return_value = True
        self.api['visible'].return_value = True
        self.api['item'].return_value = 1
        self.api['button_kind'].side_effect = lambda handle: {10: 9, 20: 9, 30: 3, 31: 3}.get(handle, 0)
        self.api['button_text'].side_effect = self.text
        self.api['parent'].return_value = 99
        self.api['control_id'].side_effect = lambda handle: handle
        self.api['send'].side_effect = self.send
        self.api['post'].side_effect = self.advance
        self.api['time'].monotonic.side_effect = lambda: self.now
        self.api['time'].sleep.side_effect = self.tick
        popen = patch.object(driver.subprocess, 'Popen', return_value=self.wizard)
        self.popen = popen.start()
        self.addCleanup(popen.stop)
        taskkill = patch.object(driver.subprocess, 'run', side_effect=self.stop_tree)
        self.taskkill = taskkill.start()
        self.addCleanup(taskkill.stop)

    def windows(self, pid, dialog=None):
        self.assertEqual(pid, 42)
        if dialog is None:
            return {'#32770': [99]}
        self.assertEqual(dialog, 99)
        return self.controls[self.frame]

    def text(self, handle):
        if handle == 1:
            return {'directory': 'Install', 'empty-finish': 'Finish',
                    'partial-finish': 'Finish', 'finish': 'Finish'}.get(self.frame, 'Next >')
        return self.labels[handle]

    def tick(self, seconds):
        self.now += seconds
        self.index = min(self.index + 1, len(self.frames) - 1)
        self.frame = self.frames[self.index]

    def send(self, handle, message, value, extra):
        if message == driver.BM_GETCHECK:
            return self.checked.get(handle, 0)
        if message == driver.BM_SETCHECK:
            self.checked[handle] = value
        elif message != driver.WM_COMMAND:
            self.fail(f'Unexpected message {message}')
        return 0

    def advance(self, dialog, message, command, forward):
        self.assertEqual((dialog, message, command, forward), (99, driver.WM_COMMAND, 1, 1))
        self.advances.append(self.frame)
        if self.frame == 'maintenance':
            self.maintenance_choices.append((self.checked[10], self.checked[20]))
        if self.frame == 'finish':
            self.wizard.returncode = 0
        return True

    def stop_tree(self, command, *, timeout, check):
        self.assertEqual(command, ['taskkill', '/PID', '42', '/T', '/F'])
        self.assertEqual((timeout, check), (15, False))
        self.wizard.returncode = -1
        return Mock(returncode=0)

    def test_slow_page_changes_queue_only_one_advance_per_page(self):
        # An accepted PostMessage does not mean NSIS has changed the page yet.
        self.frames = (['welcome'] * 4 + ['maintenance'] * 4 + ['directory'] * 3
                       + ['installation'] * 4 + ['finish'])
        driver.install(Path('candidate.exe'), upgrade=True)
        self.assertEqual(self.advances, ['welcome', 'maintenance', 'directory', 'installation', 'finish'])
        self.assertEqual(self.maintenance_choices, [(0, 1)])
        self.assertEqual((self.checked[30], self.checked[31]), (0, 0))
        self.taskkill.assert_not_called()

    def test_incomplete_maintenance_page_is_not_advanced(self):
        self.frames = ['welcome', 'blank', 'blank', 'partial-maintenance', 'partial-maintenance',
                       'maintenance', 'directory', 'installation', 'finish']
        driver.install(Path('candidate.exe'), upgrade=True)
        self.assertEqual(self.advances, ['welcome', 'maintenance', 'directory', 'installation', 'finish'])
        self.assertEqual(self.maintenance_choices, [(0, 1)])

    def test_finish_waits_for_both_run_and_shortcut_controls(self):
        self.frames = ['welcome', 'maintenance', 'directory', 'installation',
                       'empty-finish', 'empty-finish', 'partial-finish', 'partial-finish', 'finish']
        driver.install(Path('candidate.exe'), upgrade=True)
        self.assertEqual(self.advances, ['welcome', 'maintenance', 'directory', 'installation', 'finish'])
        self.assertEqual((self.checked[30], self.checked[31]), (0, 0))

    def test_upgrade_cannot_skip_the_maintenance_choice(self):
        self.frames = ['welcome', 'directory', 'finish']
        with self.assertRaisesRegex(RuntimeError, 'before choosing the maintenance operation'):
            driver.install(Path('candidate.exe'), upgrade=True)
        self.assertEqual(self.advances, ['welcome'])
        self.taskkill.assert_called_once()

    def test_unknown_page_times_out_without_clicking_and_stops_owned_tree(self):
        with self.assertRaisesRegex(TimeoutError, 'in-place upgrade seen=False'):
            driver.install(Path('candidate.exe'), upgrade=True)
        self.api['post'].assert_not_called()
        self.assertLess(self.now, 121)
        self.taskkill.assert_called_once()
        self.wizard.wait.assert_called_once_with(timeout=10)

    def test_rejected_advance_aborts_without_retry_and_stops_owned_tree(self):
        self.frames = ['welcome']
        self.api['post'].side_effect = None
        self.api['post'].return_value = False
        with self.assertRaises(RuntimeError):
            driver.install(Path('candidate.exe'), upgrade=True)
        self.api['post'].assert_called_once_with(99, driver.WM_COMMAND, 1, 1)
        self.taskkill.assert_called_once()

    def test_fresh_install_selects_languages_once_before_finishing(self):
        self.frames = (['welcome'] * 3 + ['directory', 'installation']
                       + ['languages'] * 3 + ['finish'])
        with patch.object(driver, 'choose') as choose:
            driver.install(Path('candidate.exe'))
        self.assertEqual(self.advances, ['welcome', 'directory', 'installation', 'languages', 'finish'])
        choose.assert_called_once_with(self.controls['languages'])
        self.assertEqual((self.checked[30], self.checked[31]), (0, 0))
        self.taskkill.assert_not_called()

    def test_uninstall_first_checks_retention_before_advancing_candidate(self):
        self.frames = ['welcome', 'maintenance', 'blank', 'directory', 'installation', 'finish']
        checkpoint = Mock(side_effect=lambda: self.assertEqual(self.advances, ['welcome', 'maintenance']))
        with patch.dict(os.environ, {'RUNNER_ENVIRONMENT': 'github-hosted'}), \
                patch.object(driver, 'uninstaller_child', side_effect=[43, None]), \
                patch.object(driver, 'advance_uninstaller', return_value=True) as uninstall:
            driver.install(Path('candidate.exe'), upgrade=True, uninstall_first=Path('uninstall.exe'),
                           after_uninstall=checkpoint)
        uninstall.assert_called_once_with(43, False)
        checkpoint.assert_called_once_with()
        self.assertEqual(self.maintenance_choices, [(1, 0)])
        self.assertEqual(self.advances, ['welcome', 'maintenance', 'directory', 'installation', 'finish'])
        self.taskkill.assert_not_called()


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

    def test_slow_baseline_exit_only_waits_on_the_original_process(self):
        def delayed_exit(timeout):
            if self.now < 15:
                return self.wait(timeout)
            self.assertEqual(timeout, 30)
            return 0
        self.studio.wait.side_effect = delayed_exit
        with patch('builtins.print') as report:
            self.assertEqual(driver.close_studio(self.studio, timeout=15, exit_grace=30), 0)
        self.api['post'].assert_called_once_with(11, driver.WM_CLOSE, 0, 0)
        self.assertIn('dialogs=1', report.call_args.args[0])

    def test_stalled_baseline_has_one_bounded_exit_grace(self):
        def stalled(timeout):
            self.now += timeout
            raise subprocess.TimeoutExpired('studio', timeout)
        self.studio.wait.side_effect = stalled
        with patch('builtins.print'), self.assertRaisesRegex(TimeoutError, 'within 45s'):
            driver.close_studio(self.studio, timeout=15, exit_grace=30)
        self.assertEqual(self.now, 45)
        self.api['post'].assert_called_once_with(11, driver.WM_CLOSE, 0, 0)

    def test_no_window_and_disabled_window_do_not_target_a_dialog(self):
        self.api['windows'].return_value = {'#32770': [99]}
        with self.assertRaisesRegex(TimeoutError, 'No visible Studio window'):
            driver.close_studio(self.studio, timeout=1, exit_grace=30)
        self.assertEqual(self.now, 1)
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


class WebViewStartupGuards(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('windows_upgrade', Path(__file__).with_name('windows-upgrade.py'))
        cls.upgrade = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.upgrade)

    def setUp(self):
        self.studio = Mock(pid=42, returncode=None)
        self.studio.poll.side_effect = lambda: self.studio.returncode
        self.clock = 0
        self.app = Path('Studio.exe')
        self.command = Mock(return_value=['node', 'check'])
        self.api = self.enterContext(patch.multiple(
            self.upgrade, free_port=DEFAULT, port_closed=DEFAULT, webview_policy=DEFAULT,
            windows=DEFAULT, close_studio=DEFAULT, time=DEFAULT, subprocess=DEFAULT, HTTPConnection=DEFAULT))
        self.api['time'].monotonic.side_effect = lambda: self.clock
        self.api['time'].sleep.side_effect = self.advance
        self.api['free_port'].side_effect = [50101, 50102]
        self.api['port_closed'].return_value = True
        self.api['windows'].return_value = {'tauri window': [12]}
        self.api['subprocess'].Popen.side_effect = self.launch
        self.api['close_studio'].side_effect = self.close
        self.connect = self.api['HTTPConnection']
        self.client = self.connect.return_value
        self.response = self.client.getresponse.return_value
        self.response.status = 200
        self.response.read.return_value = b'[{"type":"page","url":"http://tauri.localhost/"}]'
        self.enterContext(patch.dict(self.upgrade._smoke, process_entries=lambda: [(55, 42, 'msedgewebview2.exe')]))
        self.enterContext(patch('builtins.print'))

    def advance(self, seconds):
        self.clock += seconds

    def launch(self, *args, **kwargs):
        self.studio.returncode = None
        return self.studio

    def close(self, studio, timeout, *, exit_grace):
        studio.returncode = 0

    def test_only_checked_historical_phases_get_extra_shutdown_time(self):
        for phase in ('seed', 'old-restart', 'upgrade', 'new-restart', 'installer-hu'):
            with self.subTest(phase=phase):
                self.api['free_port'].side_effect = [50101]
                self.upgrade.native_ui_check(self.app, phase, self.command)
                self.api['close_studio'].assert_called_with(
                    self.studio, timeout=15, exit_grace=30 if phase in ('seed', 'old-restart') else 0)

    def test_stalled_seed_cannot_continue_to_migration_or_relaunch(self):
        self.api['close_studio'].side_effect = TimeoutError('WM_CLOSE queued')
        with self.assertRaisesRegex(RuntimeError, 'Storage flush is unverified'):
            self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.api['subprocess'].Popen.assert_called_once()
        self.command.assert_called_once()
        self.api['subprocess'].run.assert_called_with(
            ['taskkill', '/PID', '42', '/T', '/F'], timeout=15, check=False)
        self.studio.wait.assert_called_once_with(timeout=10)

    def test_slow_initial_listener_reuses_the_original_process(self):
        def delayed(host, port, timeout):
            self.assertEqual((host, port, timeout), ('127.0.0.1', 50101, 4))
            if self.clock < 55:
                raise ConnectionRefusedError()
            return DEFAULT
        self.connect.side_effect = delayed
        self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.assertEqual(self.clock, 55)
        self.assertEqual(self.command.call_args.args[0], 50101)
        self.api['subprocess'].Popen.assert_called_once()
        self.api['subprocess'].run.assert_called_once()

    def test_listener_can_precede_the_studio_page_by_more_than_twenty_seconds(self):
        def targets(limit):
            self.command.assert_not_called()
            if self.clock < 5:
                return b'[]'
            if self.clock < 30:
                return (b'[{"type":"page","url":"about:blank"},'
                        b'{"type":"worker","url":"http://tauri.localhost/worker.js"}]')
            return b'[{"type":"webview","url":"http://tauri.localhost/index.html"}]'
        self.response.read.side_effect = targets
        self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.assertEqual(self.clock, 30)
        self.client.request.assert_called_with('GET', '/json/list')
        self.assertEqual(self.client.close.call_count, self.connect.call_count)
        self.api['subprocess'].Popen.assert_called_once()
        self.api['subprocess'].run.assert_called_once()

    def test_slow_target_response_polls_same_listener_until_studio_is_ready(self):
        self.client.getresponse.side_effect = [self.response, TimeoutError(), self.response, self.response]
        self.response.read.side_effect = [b'[]', TimeoutError(), self.response.read.return_value]
        self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.assertEqual(self.connect.call_args_list, [call('127.0.0.1', 50101, timeout=4)] * 4)
        self.assertEqual(self.client.close.call_count, 4)
        self.api['subprocess'].Popen.assert_called_once()
        self.api['subprocess'].run.assert_called_once()
        self.assertEqual(self.command.call_args.args[0], 50101)

    def test_permanent_response_timeout_does_not_seed_or_relaunch(self):
        self.client.getresponse.side_effect = TimeoutError()
        with self.assertRaisesRegex(RuntimeError, 'did not expose the Studio page.*target list timed out'):
            self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.assertEqual(self.clock, 90)
        self.api['subprocess'].Popen.assert_called_once()
        self.command.assert_not_called()

    def test_refusal_after_a_response_timeout_is_a_disappearing_listener(self):
        self.client.getresponse.side_effect = TimeoutError()
        self.client.request.side_effect = [None, ConnectionRefusedError()]
        with self.assertRaisesRegex(RuntimeError, 'listener disappeared'):
            self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.api['subprocess'].Popen.assert_called_once()
        self.command.assert_not_called()

    def test_lookalike_origin_never_seeds_or_relaunches(self):
        self.response.read.return_value = b'[{"type":"page","url":"http://tauri.localhost.invalid/"}]'
        with self.assertRaisesRegex(RuntimeError, 'did not expose the Studio page.*other page'):
            self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.assertEqual(self.clock, 90)
        self.api['subprocess'].Popen.assert_called_once()
        self.command.assert_not_called()

    def test_disappearing_listener_does_not_permit_a_retry(self):
        self.response.read.return_value = b'[]'
        self.client.request.side_effect = [None, ConnectionRefusedError()]
        with self.assertRaisesRegex(RuntimeError, 'listener disappeared'):
            self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.api['subprocess'].Popen.assert_called_once()
        self.command.assert_not_called()

    def test_target_list_redirect_or_invalid_payload_fails_closed(self):
        for status, data in [(302, b'[]'), (200, b'{}'), (200, b'[{"type":"page"}]'),
                             (200, b'broken'), (200, b' ' * (1024 * 1024 + 1))]:
            with self.subTest(status=status, length=len(data)):
                self.response.status = status
                self.response.read.return_value = data
                with self.assertRaises((RuntimeError, ValueError)):
                    self.upgrade.seed_page_ready(self.studio, 50101)
                self.assertEqual(self.clock, 0)
                self.assertEqual(self.client.close.call_count, self.connect.call_count)

    def test_only_clean_pre_seed_refusal_can_retry_on_a_fresh_port(self):
        def refused(host, port, timeout):
            if port == 50101:
                raise ConnectionRefusedError()
            self.api['close_studio'].assert_called_once()
            self.api['webview_policy'].return_value.__exit__.assert_called_once()
            return DEFAULT
        self.connect.side_effect = refused
        self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.assertEqual(self.clock, 90)
        self.assertEqual(self.command.call_args.args[0], 50102)
        self.api['subprocess'].run.assert_called_once()
        self.assertEqual(self.api['subprocess'].Popen.call_count, 2)
        self.assertEqual(self.api['close_studio'].call_count, 2)

    def test_continuous_refusal_fails_after_two_launches_without_seeding(self):
        self.connect.side_effect = ConnectionRefusedError()
        with self.assertRaisesRegex(RuntimeError, 'after two clean launches'):
            self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.assertEqual(self.clock, 180)
        self.assertEqual(self.api['subprocess'].Popen.call_count, 2)
        self.command.assert_not_called()

    def test_refused_listener_does_not_hide_failed_shutdown(self):
        self.connect.side_effect = ConnectionRefusedError()
        self.api['close_studio'].side_effect = lambda studio, **kwargs: setattr(studio, 'returncode', 1)
        with self.assertRaisesRegex(RuntimeError, 'exited with 1'):
            self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.api['subprocess'].Popen.assert_called_once()
        self.command.assert_not_called()

    def test_other_socket_errors_fail_immediately(self):
        self.connect.side_effect = PermissionError()
        with self.assertRaises(PermissionError):
            self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.api['subprocess'].Popen.assert_called_once()
        self.command.assert_not_called()

    def test_exited_baseline_is_not_relaunched(self):
        def exited(host, port, timeout):
            self.studio.returncode = 9
            raise ConnectionRefusedError()
        self.connect.side_effect = exited
        with self.assertRaisesRegex(RuntimeError, 'Baseline exited before WebView2'):
            self.upgrade.native_ui_check(self.app, 'seed', self.command)
        self.api['subprocess'].Popen.assert_called_once()
        self.command.assert_not_called()

    def test_driver_failures_never_replay_any_phase(self):
        for phase in ('seed', 'old-restart', 'upgrade', 'new-restart', 'installer-hu'):
            with self.subTest(phase=phase):
                self.api['free_port'].side_effect = [50101]
                self.api['subprocess'].reset_mock()
                self.connect.reset_mock()
                self.api['subprocess'].run.side_effect = subprocess.CalledProcessError(1, ['node'])
                with self.assertRaises(subprocess.CalledProcessError):
                    self.upgrade.native_ui_check(self.app, phase, self.command)
                self.api['close_studio'].assert_called_with(self.studio, timeout=15, exit_grace=0)
                self.api['subprocess'].Popen.assert_called_once()
                self.api['subprocess'].run.assert_called_once()
                self.assertEqual(self.connect.call_count, int(phase == 'seed'))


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
