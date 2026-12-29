"""Replay Android window transitions without starting an emulator."""
import subprocess
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

import picker


def window(package, *nodes):
    tree = ET.Element('hierarchy')
    for attrs in nodes:
        ET.SubElement(tree, 'node', {'package': package, 'enabled': 'true', **attrs})
    return ET.tostring(tree, encoding='unicode')


def anr(title):
    return window('android', {'resource-id': 'android:id/alertTitle', 'text': title},
                  {'resource-id': 'android:id/aerr_close', 'bounds': '[71,1076][1009,1208]'},
                  {'resource-id': 'android:id/aerr_wait', 'bounds': '[71,1208][1009,1340]'})


HOME = window('com.google.android.apps.nexuslauncher', {'class': 'android.widget.FrameLayout'})
PIXEL = anr("Pixel Launcher isn't responding")
STUDIO = window('org.openmanuscript.studio', {'text': picker.ready},
                {'text': 'Import GEDCOM / JSON', 'clickable': 'true', 'class': 'android.widget.Button',
                 'bounds': '[0,913][968,1372]'})
FILES = window('com.google.android.documentsui', {'text': picker.fixture.name, 'bounds': '[0,200][100,300]'})
DEVICE_ROOT = window('com.google.android.documentsui',
                     {'text': 'sdk_gphone64_x86_64'},
                     {'text': 'Download', 'bounds': '[681,988][854,1041]'})
CONFIRM = window('com.google.android.documentsui',
                 {'text': 'OPEN', 'clickable': 'true', 'bounds': '[800,100][1000,200]'})
DONE = window('org.openmanuscript.studio', {'text': picker.passed})


class AndroidPickerTest(unittest.TestCase):
    def replay(self, frames, log='', emulator=True, serial='', emulator_serial=''):
        self.taps = []
        self.restarts = []
        self.launched_at = None
        self.log_reads = 0
        self.dumps = 0
        self.now = 0

        def adb(*args):
            if args == ('adb', 'get-serialno'):
                return serial
            if args == ('adb', '-e', 'get-serialno'):
                return emulator_serial
            if args[1:3] == ('shell', 'getprop'):
                return '1' if emulator else ''
            if args[1:5] == ('shell', 'am', 'start', '-S'):
                self.restarts.append((self.dumps, args[-1]))
            if args[1:3] == ('shell', 'cat'):
                self.dumps += 1
                return frames[min(self.dumps - 1, len(frames) - 1)]
            if args[1:3] == ('shell', 'monkey'):
                self.launched_at = self.dumps
            if args[1:4] == ('shell', 'input', 'tap'):
                self.taps.append(args[-2:])
            if args[1] == 'logcat':
                self.log_reads += 1
                if isinstance(log, Exception):
                    raise log
                return log
            return ''

        def advance(seconds):
            self.now += seconds

        with patch.object(picker, 'run', adb), \
                patch.object(picker.subprocess, 'check_output', return_value=picker.fixture.read_bytes()), \
                patch.object(picker.time, 'monotonic', lambda: self.now), \
                patch.object(picker.time, 'sleep', advance):
            picker.android_picker()

    def test_require_two_fresh_windows_after_cold_boot(self):
        self.replay([HOME, '<hierarchy/>', window('com.android.systemui', {}), HOME, HOME,
                     STUDIO, FILES, FILES, DONE])
        self.assertEqual(self.launched_at, 5)
        self.assertEqual(self.taps, [('193', '970'), ('50', '250')])

    def test_three_launcher_interruptions_still_require_the_real_picker_and_result(self):
        self.replay([HOME, HOME, PIXEL, STUDIO, PIXEL, PIXEL, FILES, FILES, DONE])
        wait = ('540', '1274')
        self.assertEqual(self.taps, [wait, ('193', '970'), wait, wait, ('50', '250')])

    def test_repeated_launcher_anr_recovers_before_two_fresh_home_frames(self):
        self.replay([PIXEL, PIXEL, PIXEL, HOME, HOME, STUDIO, FILES, FILES, DONE])
        self.assertEqual(self.restarts, [(3, 'com.google.android.apps.nexuslauncher')])
        self.assertEqual(self.launched_at, 5)
        self.assertEqual(self.taps, [('540', '1274')] * 2 + [('193', '970'), ('50', '250')])

    def test_cold_boot_without_qemu_properties_keeps_waits_across_transient_frames(self):
        serial = 'emulator-5554'
        self.replay([PIXEL, window('com.android.systemui', {}), PIXEL, '<hierarchy/>', PIXEL,
                     HOME, HOME, STUDIO, FILES, FILES, DONE],
                    emulator=False, serial=serial, emulator_serial=serial)
        self.assertEqual(self.restarts, [(5, 'com.google.android.apps.nexuslauncher')])
        self.assertEqual(self.launched_at, 7)
        self.assertEqual(self.taps, [('540', '1274')] * 2 + [('193', '970'), ('50', '250')])

    def test_emulator_transport_must_match_the_selected_device(self):
        for serial in ('physical', 'emulator-5556', ''):
            with self.subTest(serial=serial):
                self.replay([PIXEL] * 3 + [HOME, HOME, STUDIO, FILES, FILES, DONE],
                            emulator=False, serial=serial, emulator_serial='emulator-5554')
                self.assertEqual(self.restarts, [])

    def test_no_restart_on_physical_device_or_after_studio_launch(self):
        self.replay([PIXEL] * 3 + [HOME, HOME, STUDIO, FILES, FILES, DONE], emulator=False)
        self.assertEqual(self.restarts, [])
        self.replay([HOME, HOME] + [PIXEL] * 3 + [STUDIO, FILES, FILES, DONE])
        self.assertEqual(self.restarts, [])

    def test_launcher_recovery_never_handles_studio_or_files_anr(self):
        for app in ('Open Manuscript Studio', 'Files'):
            with self.subTest(app=app), self.assertRaisesRegex(RuntimeError, app):
                self.replay([PIXEL, PIXEL, anr(app + " isn't responding")])
            self.assertEqual(self.restarts, [])
            self.assertEqual(self.taps, [('540', '1274')] * 2)

    def test_permanent_launcher_failure_times_out_before_opening_studio(self):
        with self.assertRaisesRegex(RuntimeError, 'Pixel Launcher'):
            self.replay([PIXEL])
        self.assertIsNone(self.launched_at)
        self.assertEqual(self.restarts, [(3, 'com.google.android.apps.nexuslauncher')])
        self.assertLessEqual(self.now, 60)
        self.assertNotIn(('540', '1142'), self.taps)

    def test_other_anrs_fail_without_tapping_any_dialog_button(self):
        for title in ("Open Manuscript Studio isn't responding", "Files isn't responding", ''):
            with self.subTest(title=title), self.assertRaisesRegex(RuntimeError, 'not responding'):
                self.replay([HOME, HOME, anr(title)])
            self.assertEqual(self.taps, [])

    def test_no_wait_button_never_falls_back_to_close(self):
        dialog = window('android', {'resource-id': 'android:id/alertTitle', 'text': "Pixel Launcher isn't responding"},
                        {'resource-id': 'android:id/aerr_close', 'bounds': '[71,1076][1009,1208]'})
        with self.assertRaisesRegex(RuntimeError, 'Pixel Launcher'):
            self.replay([dialog])
        self.assertEqual(self.taps, [])

    def test_visible_import_result_does_not_depend_on_logcat(self):
        for key in ('text', 'content-desc'):
            done = window('org.openmanuscript.studio', {key: picker.passed})
            with self.subTest(key=key):
                self.replay([HOME, HOME, STUDIO, FILES, FILES, done],
                            log=subprocess.CalledProcessError(255, ['adb', 'logcat']))
                self.assertEqual(self.log_reads, 0)
                self.assertEqual(self.taps[-1], ('50', '250'))

    def test_offline_logcat_allows_a_later_fresh_studio_confirmation(self):
        for error in (subprocess.CalledProcessError(255, ['adb', 'logcat']),
                      subprocess.TimeoutExpired(['adb', 'logcat'], 20)):
            with self.subTest(error=error):
                self.replay([HOME, HOME, STUDIO, FILES, FILES, STUDIO, DONE], log=error)
                self.assertEqual(self.log_reads, 1)
                self.assertEqual(self.dumps, 7)

    def test_offline_logcat_without_import_confirmation_times_out(self):
        with self.assertRaisesRegex(RuntimeError, 'Timed out waiting for ' + picker.passed):
            self.replay([HOME, HOME, STUDIO, FILES, FILES, STUDIO],
                        log=subprocess.CalledProcessError(255, ['adb', 'logcat']))
        self.assertGreater(self.log_reads, 1)
        self.assertEqual(self.taps, [('193', '970'), ('50', '250')])

    def test_visible_import_error_takes_precedence_over_a_success_log(self):
        error = window('org.openmanuscript.studio', {'text': 'Network picker error: invalid graph'})
        with self.assertRaisesRegex(RuntimeError, 'invalid graph'):
            self.replay([HOME, HOME, STUDIO, FILES, FILES, error],
                        log='[network-picker] ' + picker.passed)
        self.assertEqual(self.log_reads, 0)

    def test_logcat_can_still_confirm_after_selection_and_return_to_studio(self):
        self.replay([HOME, HOME, STUDIO, FILES, FILES, STUDIO],
                    log='[network-picker] ' + picker.passed)
        self.assertEqual(self.log_reads, 1)

    def test_failed_diagnostics_do_not_replace_the_original_error(self):
        failures = [subprocess.TimeoutExpired('cat', 20), subprocess.CalledProcessError(255, 'logcat')]
        with patch.object(picker, 'run', side_effect=failures) as adb:
            picker.android_diagnostics()
        self.assertEqual(adb.call_count, 2)

    def test_success_log_cannot_hide_a_file_provider_failure(self):
        with self.assertRaisesRegex(RuntimeError, 'Files'):
            self.replay([HOME, HOME, STUDIO, FILES, FILES, anr("Files isn't responding")],
                        log='[network-picker] ' + picker.passed)
        self.assertEqual(self.taps, [('193', '970'), ('50', '250')])

    def test_missing_import_confirmation_is_a_failure(self):
        with self.assertRaisesRegex(RuntimeError, picker.passed):
            self.replay([HOME, HOME, STUDIO, FILES, FILES, HOME])

    def test_return_to_device_root_after_file_tap_recovers_via_download(self):
        self.replay([HOME, HOME, STUDIO, FILES, FILES, DEVICE_ROOT, FILES, DONE])
        self.assertEqual(self.taps, [('193', '970'), ('50', '250'), ('767', '1014'), ('50', '250')])

    def test_physical_download_folder_from_initial_device_root(self):
        self.replay([HOME, HOME, STUDIO, DEVICE_ROOT, DEVICE_ROOT, FILES, CONFIRM, DONE])
        self.assertEqual(self.taps, [('193', '970'), ('767', '1014'), ('50', '250'), ('900', '150')])

    def test_success_log_cannot_hide_a_picker_still_in_foreground(self):
        with self.assertRaisesRegex(RuntimeError, picker.passed):
            self.replay([HOME, HOME, STUDIO, FILES, FILES, DEVICE_ROOT],
                        log='[network-picker] ' + picker.passed)
        self.assertEqual(self.taps.count(('767', '1014')), 4)

    def test_stalled_file_taps_are_bounded_and_do_not_pass(self):
        with self.assertRaisesRegex(RuntimeError, picker.passed):
            self.replay([HOME, HOME, STUDIO, FILES, FILES])
        self.assertEqual(self.taps.count(('50', '250')), 4)

    def test_unrelated_file_never_selected(self):
        wrong = window('com.google.android.documentsui',
                       {'text': 'unrelated.graphml', 'bounds': '[0,200][100,300]'})
        with self.assertRaisesRegex(RuntimeError, picker.passed):
            self.replay([HOME, HOME, STUDIO, wrong, wrong])
        self.assertEqual(self.taps, [('193', '970')])

    def test_stalled_confirmation_is_bounded_and_does_not_pass(self):
        with self.assertRaisesRegex(RuntimeError, picker.passed):
            self.replay([HOME, HOME, STUDIO, FILES, FILES, CONFIRM])
        self.assertEqual(self.taps.count(('900', '150')), 4)

    def test_drawer_overlay_does_not_trigger_obscured_file(self):
        closed = window('com.google.android.documentsui',
                        {'content-desc': 'Show roots', 'bounds': '[0,66][154,198]'})
        drawer = ET.fromstring(window('com.google.android.documentsui',
                                      {'text': picker.fixture.name, 'bounds': '[198,863][699,922]'},
                                      {'content-desc': 'Hide roots', 'bounds': '[0,66][154,198]'}))
        roots = ET.SubElement(drawer, 'node', {'package': 'com.google.android.documentsui',
                                              'resource-id': 'com.google.android.documentsui:id/roots_list',
                                              'bounds': '[0,200][800,1800]'})
        root_row = ET.SubElement(roots, 'node', {'package': 'com.google.android.documentsui',
                                                'clickable': 'true', 'bounds': '[0,400][800,520]'})
        ET.SubElement(root_row, 'node', {'package': 'com.google.android.documentsui',
                                        'text': 'Downloads', 'bounds': '[100,420][330,490]'})
        drawer = ET.tostring(drawer, encoding='unicode')
        self.replay([HOME, HOME, STUDIO, closed, closed, drawer, FILES, DONE])
        self.assertEqual(self.taps, [('193', '970'), ('77', '132'), ('400', '460'), ('50', '250')])

    def test_multiple_file_selection_waits_for_title_case_open(self):
        selected = window('com.google.android.documentsui',
                          {'text': picker.fixture.name, 'selected': 'true', 'bounds': '[0,200][100,300]'},
                          {'text': '1 selected', 'bounds': '[0,0][300,100]'})
        opened = window('com.google.android.documentsui',
                        {'text': picker.fixture.name, 'selected': 'true', 'bounds': '[0,200][100,300]'},
                        {'text': 'Open', 'clickable': 'true', 'bounds': '[800,100][1000,200]'})
        self.replay([HOME, HOME, STUDIO, FILES, FILES, selected, selected, opened, DONE])
        self.assertEqual(self.taps, [('193', '970'), ('50', '250'), ('900', '150')])

    def test_multiple_file_selection_uses_accessible_action_id(self):
        opened = window('com.google.android.documentsui',
                        {'resource-id': 'com.google.android.documentsui:id/action_menu_select',
                         'content-desc': 'Open selected files', 'clickable': 'true', 'bounds': '[800,100][1000,200]'})
        self.replay([HOME, HOME, STUDIO, FILES, FILES, opened, DONE])
        self.assertEqual(self.taps, [('193', '970'), ('50', '250'), ('900', '150')])

    def test_selected_file_without_confirmation_is_not_toggled_or_accepted(self):
        selected = window('com.google.android.documentsui',
                          {'text': picker.fixture.name, 'selected': 'true', 'bounds': '[0,200][100,300]'})
        with self.assertRaisesRegex(RuntimeError, picker.passed):
            self.replay([HOME, HOME, STUDIO, FILES, FILES, selected])
        self.assertEqual(self.taps, [('193', '970'), ('50', '250')])

    def test_file_text_uses_clickable_document_row(self):
        tree = ET.Element('hierarchy')
        row = ET.SubElement(tree, 'node', {'package': 'com.google.android.documentsui',
                                          'clickable': 'true', 'bounds': '[0,200][800,400]'})
        ET.SubElement(row, 'node', {'package': 'com.google.android.documentsui',
                                    'text': picker.fixture.name, 'bounds': '[10,210][100,230]'})
        document = ET.tostring(tree, encoding='unicode')
        self.replay([HOME, HOME, STUDIO, document, document, DONE])
        self.assertEqual(self.taps, [('193', '970'), ('400', '300')])

    def test_drawer_without_downloads_enters_known_internal_storage_root(self):
        closed = window('com.google.android.documentsui',
                        {'content-desc': 'Show roots', 'bounds': '[0,66][154,198]'})
        drawer = window('com.google.android.documentsui',
                        {'text': picker.fixture.name, 'bounds': '[198,863][699,922]'},
                        {'text': 'sdk_gphone64_x86_64', 'bounds': '[0,400][800,520]', 'clickable': 'true'})
        self.replay([HOME, HOME, STUDIO, closed, closed, drawer, DEVICE_ROOT, FILES, DONE])
        self.assertEqual(self.taps, [('193', '970'), ('77', '132'), ('400', '460'), ('767', '1014'), ('50', '250')])

    def test_pending_drawer_never_taps_background_fixture(self):
        closed = window('com.google.android.documentsui',
                        {'content-desc': 'Show roots', 'bounds': '[0,66][154,198]'})
        with self.assertRaisesRegex(RuntimeError, picker.passed):
            self.replay([HOME, HOME, STUDIO, closed, closed, FILES])
        self.assertEqual(self.taps, [('193', '970'), ('77', '132')])
