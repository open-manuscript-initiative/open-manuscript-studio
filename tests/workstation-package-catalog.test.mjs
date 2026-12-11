import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { prepareCatalog, sealCatalog, validateCatalog } from '../scripts/workstation-package-catalog.mjs';

const now = 1796990400;
const receipt = { format: 'omi-workstation-archive/1', target: 'linux-x64',
  sourceSha: 'a'.repeat(40), moduleSha256: 'b'.repeat(64), releaseSequence: 2,
  manifestSha256: 'c'.repeat(64), archiveSha256: 'd'.repeat(64), bytes: 4096 };

test('signed catalog envelope preserves exact signed bytes and binds archive identity', () => {
  const keys = generateKeyPairSync('ed25519');
  const pem = keys.publicKey.export({ type: 'spki', format: 'pem' });
  const json = prepareCatalog([receipt, { ...receipt, target: 'windows-x64' }], now, now + 86400, now);
  const sig = sign(null, json, keys.privateKey);
  const envelope = sealCatalog(json, sig, pem, now);
  assert.equal(envelope.subarray(0, 8).toString('ascii'), 'OMIWSC01');
  assert.equal(envelope.readUInt32BE(8), json.length);
  assert.deepEqual(envelope.subarray(12, -64), json);
  assert.deepEqual(envelope.subarray(-64), sig);
  assert.equal(JSON.parse(json).entries[0].archiveSha256, receipt.archiveSha256);
  const wrong = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => sealCatalog(json, sig, wrong, now), /signature/);
  const changed = Buffer.from(json); changed[20] ^= 1;
  assert.throws(() => sealCatalog(changed, sig, pem, now), /signature/);
  assert.throws(() => sealCatalog(json, sig, pem, now + 86400), /expired/);
});

test('rejects arbitrary URLs, duplicate generation, unsafe size and excessive lifetime', () => {
  for (const bad of [{ url: 'https://other.invalid/file' }, { bytes: 9e12 },
    { target: 'unknown' }, { releaseSequence: 0 }, { archiveSha256: 'bad' }]) {
    assert.throws(() => prepareCatalog([{ ...receipt, ...bad }], now, now + 60, now), /receipt|entry/);
  }
  assert.throws(() => prepareCatalog([receipt, { ...receipt, archiveSha256: 'f'.repeat(64) }],
    now, now + 60, now), /Duplicate/);
  assert.throws(() => prepareCatalog([receipt], now + 301, now + 3600, now), /expired/);
  assert.throws(() => prepareCatalog([receipt], now, now + 8 * 86400, now), /expired/);
  const catalog = JSON.parse(prepareCatalog([], now, now + 60, now));
  assert.deepEqual(validateCatalog(catalog, now).entries, []);
});
