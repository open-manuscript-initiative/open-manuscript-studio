import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectLock, collectLicenses, prepareEvidence, verifySignedEvidence } from '../scripts/workstation-dependency-evidence.mjs';

const recipe = {
  name: 'omi-workstation-local-tools', version: '1.0.0', private: true,
  dependencies: { '@vivliostyle/cli': '11.0.4', '@jats4r/dtds': '0.0.10', 'libxml2-wasm': '0.7.2' },
};
const entry = version => ({ version, resolved: 'https://registry.npmjs.org/example/-/example.tgz', integrity: 'sha512-' + Buffer.alloc(64).toString('base64') });
const lock = {
  lockfileVersion: 3, packages: {
    '': { name: recipe.name, version: recipe.version, dependencies: recipe.dependencies },
    ...Object.fromEntries(Object.entries(recipe.dependencies).map(([name, version]) => ['node_modules/' + name, entry(version)])),
    'node_modules/optional-tool': { ...entry('1.0.0'), optional: true },
  },
};
const sha = 'a'.repeat(40);
const stringify = value => JSON.stringify(value);
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'omi-workstation-evidence-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = join(directory, 'input');
  await mkdir(input);
  await writeFile(join(input, 'package.json'), stringify(recipe));
  await writeFile(join(input, 'package-lock.json'), stringify(lock));
  await writeFile(join(input, 'sbom.cdx.json'), stringify({ bomFormat: 'CycloneDX', components: [{ name: 'libxml2-wasm', version: '0.7.2' }] }));
  for (const [name, version] of Object.entries(recipe.dependencies)) {
    const path = join(input, 'node_modules', name);
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'package.json'), stringify({ name, version, license: 'MIT', scripts: { postinstall: 'never run in evidence build' } }));
    await writeFile(join(path, 'LICENSE'), 'Synthetic notice only.');
  }
  return { input, output: join(directory, 'evidence') };
}

test('candidate rejects changed direct pins, non-registry sources, links and unsafe paths', () => {
  assert.equal(inspectLock(recipe, lock).length, 4);
  const changed = structuredClone(lock);
  changed.packages['node_modules/libxml2-wasm'].version = '0.7.3';
  assert.throws(() => inspectLock(recipe, changed), /pins changed/);
  for (const update of [{ resolved: 'https://example.test/x.tgz' }, { integrity: 'sha1-unreviewed' }, { link: true }]) {
    const next = structuredClone(lock);
    Object.assign(next.packages['node_modules/optional-tool'], update);
    assert.throws(() => inspectLock(recipe, next));
  }
  const escaped = structuredClone(lock);
  escaped.packages['node_modules/../outside'] = entry('1.0.0');
  assert.throws(() => inspectLock(recipe, escaped), /installation path/);
});

test('inventory records absent optional dependencies, notice bytes and pending review', async t => {
  const {input} = await fixture(t);
  const result = await collectLicenses(input, lock, inspectLock(recipe, lock));
  assert.equal(result.review, 'pending');
  assert.equal(result.packages.filter(item => item.installed).length, 3);
  assert.equal(result.packages.find(item => item.path === 'node_modules/optional-tool').installed, false);
  assert.ok(result.packages.filter(item => item.installed).every(item =>
    item.review === 'pending' && item.declaredLicense === 'MIT' && item.notices[0].sha256.length === 64 &&
    item.installScripts.includes('postinstall')));
  await rm(join(input, 'node_modules/libxml2-wasm'), { recursive: true });
  await assert.rejects(collectLicenses(input, lock, inspectLock(recipe, lock)), /Required locked dependency/);
});

test('signed evidence verifies exact bytes, source and target; no redistribution approval', async t => {
  const {input, output} = await fixture(t);
  const expected = { sourceSha: sha, platform: process.platform, architecture: process.arch };
  const manifest = await prepareEvidence(input, output, sha, '11.0.0');
  assert.equal(manifest.approval, 'pending');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const bytes = await readFile(join(output, 'manifest.json'));
  await writeFile(join(output, 'manifest.sig'), sign(null, bytes, privateKey));
  assert.equal((await verifySignedEvidence(output, pem, expected)).kind, 'review-evidence-only');
  const wrongKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  await assert.rejects(verifySignedEvidence(output, wrongKey, expected), /signature/);
  await assert.rejects(verifySignedEvidence(output, pem, {...expected, sourceSha:'b'.repeat(40)}), /target/);
  await writeFile(join(output, 'extra.txt'), 'unexpected');
  await assert.rejects(verifySignedEvidence(output, pem, expected), /Unexpected/);
  await rm(join(output, 'extra.txt'));
  await writeFile(join(output, 'package.json'), 'tampered');
  await assert.rejects(verifySignedEvidence(output, pem, expected), /payload/);
  await assert.rejects(prepareEvidence(input, output, sha, '11.0.0'), /EEXIST/);
});
