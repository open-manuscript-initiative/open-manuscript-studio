import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm, cp, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createPackageTrust, desktopTarget, initializeStore, installPackage, inspectStore, rollbackPackage, packSignedPackage,
} from '../scripts/workstation-package-store.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const module = Buffer.from('// synthetic module; never executed');
const runtime = desktopTarget() === 'windows-x64' ? 'node.exe' : 'node';
const format = 'omi-workstation-runtime-package/1';
const encode = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'omi-package-store-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const trust = createPackageTrust(pem, sha(module));
  const store = join(root, 'store');
  let serial = 0;
  async function make(sequence, patch = {}, key = privateKey) {
    const source = join(root, 'candidate-' + (++serial));
    await mkdir(join(source, 'payload'), { recursive: true });
    const data = {
      [runtime]: Buffer.from('synthetic runtime ' + sequence),
      'workstation.mjs': module,
      'LICENSES.txt': Buffer.from('Synthetic license fixture; not a redistribution approval.'),
      'sbom.cdx.json': Buffer.from('{"bomFormat":"CycloneDX","components":[]}'),
      'node_modules/@omi/sample/index.mjs': Buffer.from('export const synthetic = true;'),
      'node_modules/@omi/sample/empty': Buffer.alloc(0),
    };
    for (const [path, bytes] of Object.entries(data)) {
      const destination = join(source, 'payload', ...path.split('/'));
      await mkdir(dirname(destination), { recursive: true });
      await writeFile(destination, bytes);
    }
    const manifest = { format, approval: 'approved-for-distribution', sourceSha: 'a'.repeat(40),
      target: desktopTarget(), releaseSequence: sequence, moduleSha256: sha(module),
      files: Object.entries(data).map(([path, bytes]) =>
        ({ path, bytes: bytes.length, sha256: sha(bytes), executable: path === runtime })),
      ...patch };
    const bytes = encode(manifest);
    await writeFile(join(source, 'manifest.json'), bytes);
    await writeFile(join(source, 'manifest.sig'), sign(null, bytes, key));
    return { source, manifest, id: sha(bytes) };
  }
  return { root, store, trust, make };
}

test('install, update, one-generation rollback and monotonic high-water mark', async t => {
  const { store, trust, make } = await fixture(t);
  await initializeStore(store, trust);
  assert.equal((await inspectStore(store, trust)).active, null);
  const first = await make(1), second = await make(2), third = await make(3);
  const one = await installPackage(store, first.source, trust);
  assert.equal(one.current.id, first.id);
  assert.equal(one.previous, null);
  const active = (await inspectStore(store, trust)).active;
  assert.equal(active.node, runtime);
  assert.equal(active.nodeSha256, sha(Buffer.from('synthetic runtime 1')));
  const two = await installPackage(store, second.source, trust);
  assert.equal(two.current.id, second.id);
  assert.equal(two.previous.id, first.id);
  const back = await rollbackPackage(store, trust);
  assert.equal(back.current.id, first.id);
  assert.equal(back.highWater, 2);
  assert.equal(back.previous, null);
  await assert.rejects(rollbackPackage(store, trust), /No previous/);
  await assert.rejects(installPackage(store, second.source, trust), /high-water/);
  assert.equal((await installPackage(store, third.source, trust)).current.id, third.id);
  await assert.rejects(initializeStore(store, trust), /EEXIST/);
});

test('rejects unknown signature, pending review, wrong module and wrong platform', async t => {
  const { store, trust, make } = await fixture(t);
  await initializeStore(store, trust);
  const otherKey = generateKeyPairSync('ed25519').privateKey;
  for (const [candidate, pattern] of [
    [await make(1, {}, otherKey), /signature/],
    [await make(1, { approval: 'pending' }), /approval/],
    [await make(1, { moduleSha256: 'b'.repeat(64) }), /build mismatch/],
    [await make(1, { target: 'unsupported' }), /target/],
    [await make(1, { releaseSequence: 0 }), /approval/],
  ]) {
    await assert.rejects(installPackage(store, candidate.source, trust), pattern);
  }
  assert.equal((await inspectStore(store, trust)).current, null);
});

test('failed update leaves the prior state unchanged; reject extras, tampering and missing files', async t => {
  const { store, trust, make } = await fixture(t);
  await initializeStore(store, trust);
  const first = await make(1);
  await installPackage(store, first.source, trust);
  const original = await readFile(join(store, 'state.json'));
  const extra = await make(2);
  await writeFile(join(extra.source, 'payload', 'extra.exe'), 'unexpected');
  await assert.rejects(installPackage(store, extra.source, trust), /Unexpected/);
  const tampered = await make(2);
  await writeFile(join(tampered.source, 'payload', runtime), 'tampered runtime 2');
  await assert.rejects(installPackage(store, tampered.source, trust), /mismatch/);
  const missing = await make(2);
  await rm(join(missing.source, 'payload', 'LICENSES.txt'));
  await assert.rejects(installPackage(store, missing.source, trust), /incomplete/);
  assert.deepEqual(await readFile(join(store, 'state.json')), original);
  assert.equal((await inspectStore(store, trust)).current.id, first.id);
});

test('rejects nonportable paths, collisions and linked payload directories', async t => {
  const { root, store, trust, make } = await fixture(t);
  await initializeStore(store, trust);
  const valid = await make(1);
  const entries = valid.manifest.files;
  const entry = entries[0];
  for (const path of ['../outside', '/absolute', 'x/../../outside', 'x\\outside', 'AUX.txt',
                      'x/..', 'x/other.', 'node_modules/@OMI/new', runtime + '/nested']) {
    const candidate = await make(1, { files: [...entries, { ...entry, path }] });
    await assert.rejects(installPackage(store, candidate.source, trust),
      /entry|colliding|directory/);
  }
  const linked = await make(1);
  const outside = join(root, 'outside');
  await mkdir(outside);
  await rm(join(linked.source, 'payload', 'node_modules'), { recursive: true });
  await symlink(outside, join(linked.source, 'payload', 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(installPackage(store, linked.source, trust), /linked|directory/);
});

test('cooperative lock, safe orphan reuse and tampered rollback refusal', async t => {
  const { root, store, trust, make } = await fixture(t);
  await initializeStore(store, trust);
  const first = await make(1), second = await make(2), third = await make(3);
  await writeFile(join(store, '.transaction.lock'), 'interrupted');
  await assert.rejects(installPackage(store, first.source, trust), /EEXIST/);
  await rm(join(store, '.transaction.lock'));
  await installPackage(store, first.source, trust);
  // Simulate an interrupted transaction with a fully verified orphan slot:
  // stage an identical generation using another private test store.
  const staging = join(root, 'staging-store');
  await initializeStore(staging, trust);
  await installPackage(staging, second.source, trust);
  const orphan = join(store, 'packages', second.id);
  await cp(join(staging, 'packages', second.id), orphan, { recursive: true });
  assert.equal((await installPackage(store, second.source, trust)).current.id, second.id);
  await installPackage(staging, third.source, trust);
  const corrupt = join(store, 'packages', third.id);
  await cp(join(staging, 'packages', third.id), corrupt, { recursive: true });
  await writeFile(join(corrupt, 'payload', 'workstation.mjs'), 'changed');
  const before = await readFile(join(store, 'state.json'));
  await assert.rejects(installPackage(store, third.source, trust), /mismatch/);
  assert.deepEqual(await readFile(join(store, 'state.json')), before);
  const slot = join(store, 'packages', first.id);
  await writeFile(join(slot, 'payload', 'workstation.mjs'), 'tampered prior module');
  await assert.rejects(rollbackPackage(store, trust), /mismatch/);
  assert.deepEqual(await readFile(join(store, 'state.json')), before);
});

test('store trust cannot silently change and a missing state cannot reset the counter', async t => {
  const { store, trust, make } = await fixture(t);
  await initializeStore(store, trust);
  const candidate = await make(1);
  await installPackage(store, candidate.source, trust);
  const other = createPackageTrust(generateKeyPairSync('ed25519').publicKey.export({
    type: 'spki', format: 'pem',
  }), sha(module));
  await assert.rejects(inspectStore(store, other), /trust binding/);
  await rm(join(store, 'state.json'));
  await assert.rejects(installPackage(store, (await make(2)).source, trust), /ENOENT/);
  await assert.rejects(initializeStore(store, trust), /EEXIST/);
});


test('single-file transport preserves exact signed manifest, signature and ordered payload', async t => {
  const { root, trust, make } = await fixture(t);
  const candidate = await make(2);
  const output = join(root, 'runtime.omi-workstation');
  const result = await packSignedPackage(candidate.source, output, trust);
  const bytes = await readFile(output);
  const manifest = await readFile(join(candidate.source, 'manifest.json'));
  const signature = await readFile(join(candidate.source, 'manifest.sig'));
  assert.equal(bytes.subarray(0, 8).toString('ascii'), 'OMIWS001');
  assert.equal(bytes.readUInt32BE(8), manifest.length);
  assert.deepEqual(bytes.subarray(12, 12 + manifest.length), manifest);
  assert.deepEqual(bytes.subarray(12 + manifest.length, 12 + manifest.length + 64), signature);
  const files = await Promise.all(candidate.manifest.files.map(entry =>
    readFile(join(candidate.source, 'payload', ...entry.path.split('/')))));
  assert.deepEqual(bytes.subarray(12 + manifest.length + 64), Buffer.concat(files));
  assert.equal(result.manifestSha256, sha(manifest));
  assert.equal(result.archiveSha256, sha(bytes));
  assert.equal(result.bytes, bytes.length);
  assert.equal(result.releaseSequence, 2);
  await assert.rejects(packSignedPackage(candidate.source, output, trust), /EEXIST/);
  assert.deepEqual(await readFile(output), bytes);
  await assert.rejects(packSignedPackage(candidate.source, join(candidate.source, 'bad.omi-workstation'), trust), /outside/);
});

test('transport publisher refuses untrusted signatures, extra files and changed payload without leaving an archive', async t => {
  const { root, trust, make } = await fixture(t);
  const out = join(root, 'rejected.omi-workstation');
  const pending = await make(2, { approval: 'pending' });
  await assert.rejects(packSignedPackage(pending.source, out, trust), /approval/);
  const wrong = await make(2, {}, generateKeyPairSync('ed25519').privateKey);
  await assert.rejects(packSignedPackage(wrong.source, out, trust), /signature/);
  const extra = await make(2);
  await writeFile(join(extra.source, 'payload', 'extra'), 'extra');
  await assert.rejects(packSignedPackage(extra.source, out, trust), /Unexpected/);
  const changed = await make(2);
  await writeFile(join(changed.source, 'payload', runtime), 'tampered runtime 2');
  await assert.rejects(packSignedPackage(changed.source, out, trust), /mismatch/);
  await assert.rejects(readFile(out), /ENOENT/);
});
