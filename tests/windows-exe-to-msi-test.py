"""Unit coverage of the MSI registration boundary, portable across platforms."""
import runpy
from pathlib import Path
import unittest

helpers = runpy.run_path(str(Path(__file__).with_name('windows-exe-to-msi.py')))
select = helpers['protected_msi_location']
cleanup_select = helpers['msi_location']
LOCAL = r'C:\Users\runner\AppData\Local\Open Manuscript Studio'
MACHINE = r'C:\Program Files\Open Manuscript Studio'
VERSION = '1.0.11.0'


class MsiRegistration(unittest.TestCase):
    def test_machine_path(self):
        self.assertEqual(select({('machine', VERSION, MACHINE)}, VERSION, MACHINE), MACHINE)

    def test_machine_path_and_three_field_version(self):
        self.assertEqual(select({('machine', '1.0.11', MACHINE.lower() + '\\')},
                                VERSION, MACHINE), MACHINE)

    def test_inherited_nsis_path_is_rejected_except_for_cleanup(self):
        registrations = {('machine', VERSION, LOCAL)}
        with self.assertRaises(RuntimeError):
            select(registrations, VERSION, MACHINE)
        self.assertEqual(cleanup_select(registrations, VERSION, (LOCAL, MACHINE)), LOCAL)

    def test_no_registration(self):
        with self.assertRaises(RuntimeError):
            select(set(), VERSION, MACHINE)

    def test_parallel_installation(self):
        with self.assertRaises(RuntimeError):
            select({('machine', VERSION, MACHINE), ('user', '0.3.0-beta.13', LOCAL)},
                   VERSION, MACHINE)

    def test_wrong_version_scope_or_location(self):
        for entry in [('machine', '1.0.10.0', MACHINE), ('user', VERSION, LOCAL),
                      ('machine', VERSION, r'C:\Unexpected')]:
            with self.subTest(entry=entry), self.assertRaises(RuntimeError):
                select({entry}, VERSION, MACHINE)


if __name__ == '__main__':
    unittest.main()
