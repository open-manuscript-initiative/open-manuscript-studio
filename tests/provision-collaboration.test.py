"""Exercise the Plesk migration in a fake filesystem. No service or root access required."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import call, patch

spec = importlib.util.spec_from_file_location('proxy', Path(__file__).resolve().parents[1]
                                              / 'scripts/provision-collaboration.py')
proxy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(proxy)

BEGIN = '# BEGIN OMI Studio collaboration demo managed block\n'
END = '# END OMI Studio collaboration demo managed block\n'
OLD = """location ^~ /collaboration-demo/api/ {
    proxy_pass http://127.0.0.1:3020/api/;
}
location ^~ /collaboration-demo/ws {
    proxy_pass http://127.0.0.1:3021;
}
"""
REST = """location ^~ /integrations/ {
    proxy_pass http://127.0.0.1:3001/integrations/;
}
location = /api/publication/render/press {
    proxy_read_timeout 650s;
    proxy_pass http://127.0.0.1:3001;
}
location ^~ /api/ {
    proxy_pass http://127.0.0.1:3001;
}
"""
MANUAL = '# Production\n' + proxy.PROXY.replace('    ', '\t')


class Locations(unittest.TestCase):
    def test_manual_production_rule_outside_the_legacy_block_is_preserved(self):
        before = REST + BEGIN + OLD + END + MANUAL
        self.assertEqual(proxy.migrate(before), REST + MANUAL)

    def test_live_rule_inside_old_block_survives_indented_crlf_markers(self):
        before = (REST + '  ' + BEGIN + OLD + MANUAL + '\t' + END).replace('\n', '\r\n')
        self.assertEqual(proxy.migrate(before), (REST + MANUAL).replace('\n', '\r\n'))

    def test_fresh_old_and_repeated_installations(self):
        for old in ['', BEGIN + OLD + END, OLD, (BEGIN + OLD + END) * 2]:
            result = proxy.migrate(REST + old)
            self.assertEqual(result, REST + proxy.PROXY)
            self.assertEqual(proxy.migrate(result), result)
            self.assertIn('proxy_set_header Upgrade $http_upgrade;', result)
            self.assertIn('proxy_set_header Connection "upgrade";', result)
            self.assertIn('proxy_pass http://127.0.0.1:3022;', result)

    def test_ambiguous_or_malformed_configuration_is_rejected(self):
        for bad in [BEGIN, END, BEGIN + BEGIN + END, MANUAL + MANUAL,
                    OLD.replace('3021', '3022'), MANUAL.replace('3022', '3020'),
                    OLD.rstrip()[:-1], OLD.replace('proxy_pass', 'if ($foo) { return 403; }\nproxy_pass'),
                    'location /collaboration/ws { return 404; }']:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                proxy.migrate(bad)


class Retirement(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.multiple(
            proxy, STUDIO=self.root / 'studio', BACKUPS=self.root / 'backups',
            VHOST=self.root / 'conf', SUDOERS=self.root / 'sudoers.d',
            OLD_DATA=self.root / 'data', OLD_ENV=self.root / 'demo.env',
            UNIT_FILE=self.root / proxy.UNIT))
        self.enterContext(patch.object(proxy.os, 'geteuid', return_value=0))
        self.run = self.enterContext(patch.object(proxy, 'run'))
        self.check = self.enterContext(patch.object(proxy, 'handshake'))
        self.enterContext(patch('builtins.print'))
        self.before = REST + BEGIN + OLD + END + MANUAL
        proxy.VHOST.write_text(self.before)
        proxy.UNIT_FILE.write_text(f'EnvironmentFile={proxy.OLD_ENV}\nExecStart=node server.mjs\n')
        proxy.OLD_ENV.write_text('synthetic')
        proxy.OLD_DATA.mkdir()
        (proxy.OLD_DATA / 'fixture.yjs').write_bytes(b'old room')
        proxy.SUDOERS.mkdir()
        self.grants = proxy.SUDOERS / 'deploy'
        self.live = 'deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart omi-studio-api.service\n'
        self.old = 'deploy ALL=(root) NOPASSWD: /usr/bin/systemctl restart ' + proxy.UNIT + '\n'
        self.grants.write_text(self.live + self.old)
        self.static = proxy.STUDIO / 'httpdocs/collaboration-demo'
        self.static.mkdir(parents=True)
        self.app = proxy.STUDIO / 'repository/demos/collaboration'
        (self.app / 'node_modules').mkdir(parents=True)

    def test_preview_has_no_side_effects_and_old_checkout_blocks_apply(self):
        proxy.main(False)
        (self.app / 'server.mjs').touch()
        with self.assertRaises(ValueError):
            proxy.main(True)
        self.run.assert_not_called()
        self.check.assert_not_called()
        self.assertFalse(proxy.BACKUPS.exists())
        self.assertEqual(proxy.VHOST.read_text(), self.before)

    def test_only_retired_service_and_grant_are_removed_then_rerun_is_safe(self):
        proxy.main(True)
        self.assertEqual(proxy.VHOST.read_text(), REST + MANUAL)
        self.assertEqual(self.grants.read_text(), self.live)
        self.assertEqual(self.check.call_args_list, [call(False), call(True), call(False), call(True)])
        self.assertIn(call('systemctl', 'disable', '--now', proxy.UNIT), self.run.call_args_list)
        self.assertFalse(any('omi-studio-api' in str(item) for item in self.run.call_args_list))
        backup, = proxy.BACKUPS.iterdir()
        self.assertEqual(backup.stat().st_mode & 0o777, 0o700)
        for path in [proxy.OLD_DATA, proxy.OLD_ENV, proxy.UNIT_FILE, self.static, self.app]:
            self.assertFalse(path.exists())
            self.assertTrue((backup / path.name).exists())
        self.assertEqual((backup / 'data/fixture.yjs').read_bytes(), b'old room')
        self.run.reset_mock()
        proxy.main(True)
        self.run.assert_called_once_with('nginx', '-t')
        self.assertEqual(list(proxy.BACKUPS.iterdir()), [backup])

    def test_custom_privileges_or_symlinks_block_migration_before_changes(self):
        self.grants.write_text(self.old.rstrip() + ', /usr/bin/other\n')
        with self.assertRaises(ValueError):
            proxy.main(True)
        self.grants.write_text(self.live)
        proxy.OLD_ENV.unlink()
        proxy.OLD_ENV.symlink_to(self.grants)
        with self.assertRaises(ValueError):
            proxy.main(True)
        self.run.assert_not_called()

    def test_unrelated_service_is_never_stopped(self):
        proxy.UNIT_FILE.write_text('ExecStart=node studio-api.js\n')
        with self.assertRaises(ValueError):
            proxy.main(True)
        self.run.assert_not_called()
        self.assertEqual(proxy.VHOST.read_text(), self.before)

    def test_validation_or_reload_failure_restores_config_before_service_changes(self):
        for stage in range(3):
            with self.subTest(stage=stage):
                self.run.side_effect = [None] * stage + [OSError('failure')] + [None] * 3
                with self.assertRaises(OSError):
                    proxy.main(True)
                self.assertEqual(proxy.VHOST.read_text(), self.before)
                self.assertEqual(self.grants.read_text(), self.live + self.old)
                self.assertTrue(proxy.UNIT_FILE.exists())
                self.assertEqual(self.run.call_args_list[-1], call('systemctl', 'reload', 'nginx'))

    def test_failed_public_handshake_rolls_back_and_keeps_service(self):
        self.check.side_effect = [None] + [ValueError('bad handshake')] * 5
        with patch.object(proxy.time, 'sleep'), self.assertRaises(ValueError):
            proxy.main(True)
        self.assertEqual(proxy.VHOST.read_text(), self.before)
        self.assertTrue(proxy.OLD_ENV.exists())
        self.assertNotIn(call('systemctl', 'disable', '--now', proxy.UNIT), self.run.call_args_list)

    def test_bad_sudoers_edit_restores_existing_grants(self):
        self.run.side_effect = [None, OSError('failed validation')]
        with self.assertRaises(OSError):
            proxy.revoke(proxy.retired_permissions())
        self.assertEqual(self.grants.read_text(), self.live + self.old)


if __name__ == '__main__':
    unittest.main()
