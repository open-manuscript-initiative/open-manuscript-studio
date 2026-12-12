"""Fail-closed tests of the real installer driver's UI selection helpers."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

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


if __name__ == '__main__':
    unittest.main()
