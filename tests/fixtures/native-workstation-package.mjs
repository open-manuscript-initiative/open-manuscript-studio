// Native Rust interop test fixture. Never signs a production package.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, writeFile, copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createPackageTrust, desktopTarget, initializeStore, installPackage, packSignedPackage } from '../../scripts/workstation-package-store.mjs';
import { prepareCatalog, sealCatalog } from '../../scripts/workstation-package-catalog.mjs';

const root = resolve(process.argv[2]);
const realNode = process.argv[3] === 'real-node';
const target = desktopTarget();
const runtime = target === 'windows-x64' ? 'node.exe' : 'node';
const digest = value => createHash('sha256').update(value).digest('hex');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pem = publicKey.export({ type: 'spki', format: 'pem' });
const der = publicKey.export({ type: 'spki', format: 'der' });
const module = Buffer.from("console.log('Session pairing code: ' + '12'.repeat(32)); setInterval(()=>{},1000);\n");
const trust = createPackageTrust(pem, digest(module), target);
const store = join(root, 'store'), source = join(root, 'package');
await writeFile(join(root, 'trusted-key.pem'), pem, { flag: 'wx' });
await writeFile(join(root, 'trusted-workstation.mjs'), module, { flag: 'wx' });
await mkdir(join(source, 'payload'), { recursive: true });
const entries = [];
for (const [path, content] of Object.entries({
  [runtime]: Buffer.from('synthetic runtime'),
  'workstation.mjs': module,
  'LICENSES.txt': Buffer.from('Synthetic test-only license fixture.'),
  'sbom.cdx.json': Buffer.from('{"bomFormat":"CycloneDX","components":[]}'),
  'node_modules/@omi/sample/index.mjs': Buffer.from('export const synthetic = true;'),
  'node_modules/@omi/sample/empty': Buffer.alloc(0),
})) {
  const dest = join(source, 'payload', ...path.split('/'));
  await mkdir(dirname(dest), { recursive: true });
  if (realNode && path === runtime) await copyFile(process.execPath, dest);
  else await writeFile(dest, content, { flag: 'wx' });
  const bytes = await readFile(dest);
  entries.push({ path, bytes: bytes.length, sha256: digest(bytes), executable: path === runtime });
}
const manifest = Buffer.from(JSON.stringify({
  format: 'omi-workstation-runtime-package/1', approval: 'approved-for-distribution',
  sourceSha: 'a'.repeat(40), target, releaseSequence: 1, moduleSha256: digest(module), files: entries,
}));
await writeFile(join(source, 'manifest.json'), manifest, { flag: 'wx' });
await writeFile(join(source, 'manifest.sig'), sign(null, manifest, privateKey), { flag: 'wx' });
await initializeStore(store, trust);
await installPackage(store, source, trust);
if (!realNode) {
  // Native transaction tests reuse the same ephemeral signer for two more
  // sequences; no secret is written to disk.
  const receipts = [];
  for (const sequence of [2, 3]) {
    const next = join(root, 'package-' + sequence);
    for (const entry of entries) {
      const dest = join(next, 'payload', ...entry.path.split('/'));
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(join(source, 'payload', ...entry.path.split('/')), dest);
    }
    const value = JSON.parse(manifest.toString('utf8'));
    value.releaseSequence = sequence;
    const bytes = Buffer.from(JSON.stringify(value));
    await writeFile(join(next, 'manifest.json'), bytes, { flag: 'wx' });
    await writeFile(join(next, 'manifest.sig'), sign(null, bytes, privateKey), { flag: 'wx' });
    receipts.push(await packSignedPackage(next, join(root, 'package-' + sequence + '.omi-workstation'), trust));
  }
  const now = Math.floor(Date.now() / 1000);
  const catalog = prepareCatalog(receipts, now - 60, now + 3600, now);
  await writeFile(join(root, 'catalog.omi-catalog'), sealCatalog(catalog, sign(null, catalog, privateKey), pem, now), { flag: 'wx' });
}
console.log(der.subarray(-32).toString('hex'));
