import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPrivacyNotice, privacyNoticeSchema } from '../server/dist/config/privacyNotice.js';

export const fixture = {
  version: '2026-11-07', language: 'en', operatorReviewed: true,
  controller: { name: 'Synthetic Controller', postalAddress: 'Synthetic address', email: 'privacy@example.test' },
  noticeUrl: 'https://example.test/privacy', authority: { name: 'Synthetic Authority', url: 'https://example.test/authority' },
  processing: [{ purpose: 'Account', categories: 'Profile', legalBasis: 'Synthetic legal basis', retention: 'Synthetic period', recipients: 'Synthetic provider', internationalTransfers: 'Synthetic safeguards' }],
  rights: 'Synthetic rights', dataSources: 'Synthetic sources', requiredData: 'Synthetic required data', automatedDecisions: 'None', cookies: 'Synthetic storage', backups: 'Synthetic backup period', deletion: 'Synthetic deletion',
};

test('notice is explicitly absent until an operator supplies it', () => {
  assert.deepEqual(loadPrivacyNotice(undefined), { configured: false });
});
test('a reviewed notice requires controller, purpose, retention, rights and safe URLs', () => {
  assert.ok(privacyNoticeSchema.safeParse(fixture).success);
  for (const changed of [
    { ...fixture, operatorReviewed: false }, { ...fixture, controller: { ...fixture.controller, email: '' } },
    { ...fixture, rights: '' }, { ...fixture, processing: [] },
    { ...fixture, noticeUrl: 'javascript:alert(1)' }, { ...fixture, noticeUrl: 'https://user:secret@example.test' },
    { ...fixture, privateKey: 'must-not-be-published' },
    { ...fixture, controller: { ...fixture.controller, token: 'must-not-be-published' } },
  ]) assert.equal(privacyNoticeSchema.safeParse(changed).success, false);
});
test('invalid or oversized config errors never expose input or local paths', () => {
  const directory = mkdtempSync(join(tmpdir(), 'omi-privacy-'));
  try {
    const path = join(directory, 'notice.json');
    writeFileSync(path, JSON.stringify(fixture));
    assert.equal(loadPrivacyNotice(path).configured, true);
    for (const input of ['{"secret":"private-credential"', 'x'.repeat(128 * 1024 + 1)]) {
      writeFileSync(path, input);
      assert.throws(() => loadPrivacyNotice(path), (error) => {
        assert.doesNotMatch(error.message, /private-credential|omi-privacy-/); return true;
      });
    }
    assert.throws(() => loadPrivacyNotice('relative/path.json'));
  } finally { rmSync(directory, { recursive: true }); }
});

test('preflight rejects draft notes without echoing values or breaking existing servers', () => {
  const directory = mkdtempSync(join(tmpdir(), 'omi-review-'));
  const path = join(directory, 'private-operator.json');
  const cli = fileURLToPath(new URL('../server/dist/cli/checkPrivacyNotice.js', import.meta.url));
  function run(notice) {
    writeFileSync(path, JSON.stringify(notice).replaceAll('[ELL', '\\u005bELL'));
    return spawnSync(process.execPath, [cli], {
      cwd: directory, encoding: 'utf8', env: { ...process.env, OMI_PRIVACY_CONFIG_PATH: path },
    });
  }
  try {
    for (const note of ['[ELLENŐRIZENDŐ]', '[ DÖNTÉS SZÜKSÉGES ]', '[Egyeztetendő: details]',
      '[JÓVÁHAGYANDÓ: …]'.normalize('NFD'), '[ÉLESÍTÉS ELŐTT: …]', '[TODO]']) {
      const result = run({ ...fixture, processing: [...fixture.processing, {
        ...fixture.processing[0], retention: 'Private detail ' + note,
      }] });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /editorial marker/);
      assert.doesNotMatch(result.stdout + result.stderr, /Private detail|omi-review-|privacy@example|private-operator/);
      assert.equal(loadPrivacyNotice(path).configured, true);
    }
    assert.equal(run({ ...fixture, rights: '[Decision required]' }).status, 1);
    assert.equal(run({ ...fixture, operatorReviewed: false }).status, 1);
    const valid = run({ ...fixture, rights: 'See [Article 15] for more information.' });
    assert.equal(valid.status, 0);
    assert.deepEqual(JSON.parse(valid.stdout), { configured: true, legalCertification: false });
  } finally { rmSync(directory, { recursive: true }); }
});
