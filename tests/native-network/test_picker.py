"""Replay Android window transitions without starting an emulator."""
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
DONE = window('org.openmanuscript.studio', {'text': picker.passed})


class AndroidPickerTest(unittest.TestCase):
    def replay(self, frames, log=''):
        self.taps = []
        self.launched_at = None
        self.dumps = 0
        self.now = 0

        def adb(*args):
            if args[1:3] == ('shell', 'cat'):
                self.dumps += 1
                return frames[min(self.dumps - 1, len(frames) - 1)]
            if args[1:3] == ('shell', 'monkey'):
                self.launched_at = self.dumps
            if args[1:4] == ('shell', 'input', 'tap'):
                self.taps.append(args[-2:])
            if args[1] == 'logcat':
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

    def test_permanent_launcher_failure_times_out_before_opening_studio(self):
        with self.assertRaisesRegex(RuntimeError, 'Pixel Launcher'):
            self.replay([PIXEL])
        self.assertIsNone(self.launched_at)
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

    def test_success_log_cannot_hide_a_file_provider_failure(self):
        with self.assertRaisesRegex(RuntimeError, 'Files'):
            self.replay([HOME, HOME, STUDIO, FILES, FILES, anr("Files isn't responding")],
                        log='[network-picker] ' + picker.passed)
        self.assertEqual(self.taps, [('193', '970'), ('50', '250')])

    def test_missing_import_confirmation_is_a_failure(self):
        with self.assertRaisesRegex(RuntimeError, picker.passed):
            self.replay([HOME, HOME, STUDIO, FILES, FILES, HOME])
