#!/usr/bin/env node
/** Operator-only, offline transaction core. No downloads, shell commands,
 * package hooks, signing secrets, or production Tauri launch integration.
 */
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, mkdir, mkdtemp, readdir, realpath, rename, rm, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const FORMAT = 'omi-workstation-runtime-package/1';
const STATE_FORMAT = 'omi-workstation-package-store/1';
const MAX_MANIFEST = 16 * 1024 * 1024;
const MAX_FILES = 60_000;
const MAX_FILE = 512 * 1024 * 1024;
const MAX_TOTAL = 4 * 1024 * 1024 * 1024;
const MAX_MODULE = 64 * 1024 * 1024;
const TARGETS = ['linux-x64', 'windows-x64', 'macos-x64', 'macos-arm64'];
const sha = data => createHash('sha256').update(data).digest('hex');
const isSha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isCommit = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sequence = value => Number.isSafeInteger(value) && value >= 1;
const exactKeys = (value, keys) => object(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}
function decode(bytes) { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
function encode(value) { return Buffer.from(JSON.stringify(value, null, 2) + '\n'); }
function inside(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}

export function desktopTarget() {
  const os = { linux: 'linux', win32: 'windows', darwin: 'macos' }[process.platform];
  const target = os + '-' + process.arch;
  requireCondition(TARGETS.includes(target), 'Unsupported desktop package target.');
  return target;
}

export function createPackageTrust(publicKey, moduleSha256, target = desktopTarget()) {
  const key = createPublicKey(publicKey);
  requireCondition(key.asymmetricKeyType === 'ed25519' && isSha(moduleSha256) &&
    TARGETS.includes(target), 'Expected independent Ed25519 trust key and exact Studio module digest.');
  return Object.freeze({ key, moduleSha256, target,
    keySha256: sha(key.export({ type: 'spki', format: 'der' })) });
}

async function directory(path) {
  const info = await lstat(path);
  requireCondition(info.isDirectory() && !info.isSymbolicLink(), 'Expected ordinary directory.');
}
async function regular(path) {
  const before = await lstat(path);
  requireCondition(before.isFile() && !before.isSymbolicLink() && before.nlink === 1,
    'Package file must be regular and unlinked.');
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    requireCondition(info.isFile() && info.nlink === 1 && info.dev === before.dev && info.ino === before.ino,
      'Package file changed during open.');
    return { handle, info };
  } catch (error) {
    await handle.close();
    throw error;
  }
}
async function boundedRead(path, max) {
  const { handle, info } = await regular(path);
  try {
    requireCondition(info.size > 0 && info.size <= max, 'Package metadata size limit exceeded.');
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    requireCondition(offset === info.size, 'Package metadata changed while reading.');
    return bytes.subarray(0, offset);
  } finally { await handle.close(); }
}

function portablePath(path) {
  if (typeof path !== 'string' || path.length < 1 || path.length > 512) return false;
  return path.split('/').every(part =>
    /^[A-Za-z0-9_@.+ -]{1,128}$/.test(part) &&
    !part.startsWith(' ') && !part.endsWith(' ') && !part.endsWith('.') &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

function parseManifest(bytes, signature, trust) {
  requireCondition(signature.length === 64 && verify(null, bytes, trust.key, signature),
    'Workstation package signature verification failed.');
  const manifest = decode(bytes);
  requireCondition(exactKeys(manifest, ['format','approval','sourceSha','target','releaseSequence','moduleSha256','files']) &&
    manifest.format === FORMAT && manifest.approval === 'approved-for-distribution' &&
    isCommit(manifest.sourceSha) && sequence(manifest.releaseSequence) &&
    manifest.target === trust.target && manifest.moduleSha256 === trust.moduleSha256 &&
    Array.isArray(manifest.files) && manifest.files.length >= 4 &&
    manifest.files.length <= MAX_FILES, 'Package approval, target or Studio build mismatch.');
  const files = new Map(), directories = new Set(), casing = new Map();
  let total = 0;
  function remember(path) {
    const folded = path.toLowerCase();
    requireCondition(!casing.has(folded) || casing.get(folded) === path,
      'Case-colliding package paths.');
    casing.set(folded, path);
  }
  for (const entry of manifest.files) {
    requireCondition(exactKeys(entry, ['path','bytes','sha256','executable']) &&
      portablePath(entry.path) && Number.isSafeInteger(entry.bytes) &&
      entry.bytes >= 0 && entry.bytes <= MAX_FILE && isSha(entry.sha256) &&
      typeof entry.executable === 'boolean' && !files.has(entry.path),
      'Invalid or duplicate signed payload entry.');
    total += entry.bytes;
    requireCondition(total <= MAX_TOTAL, 'Signed payload exceeds total byte budget.');
    remember(entry.path);
    files.set(entry.path, entry);
    const parts = entry.path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/');
      remember(parent);
      directories.add(parent);
    }
  }
  for (const path of directories) {
    requireCondition(!files.has(path), 'Conflicting package file and directory.');
  }
  const runtime = trust.target === 'windows-x64' ? 'node.exe' : 'node';
  const module = files.get('workstation.mjs');
  const node = files.get(runtime);
  requireCondition(node?.executable === true && node.bytes > 0 && node.bytes <= 256 * 1024 * 1024 &&
    module?.executable === false && module.bytes > 0 && module.bytes <= MAX_MODULE &&
    module.sha256 === trust.moduleSha256 &&
    files.get('LICENSES.txt')?.bytes > 0 && files.get('LICENSES.txt')?.executable === false &&
    files.get('sbom.cdx.json')?.bytes > 0 && files.get('sbom.cdx.json')?.executable === false,
    'Signed runtime, exact module and distribution license/SBOM files are required.');
  requireCondition(!files.has(runtime === 'node' ? 'node.exe' : 'node'), 'Ambiguous package runtime.');
  return { manifest, files, directories, runtime, id: sha(bytes) };
}

async function readManifest(root, trust) {
  await directory(root);
  const names = (await readdir(root)).sort();
  requireCondition(JSON.stringify(names) === JSON.stringify(['manifest.json','manifest.sig','payload']),
    'Unexpected signed package file set.');
  const bytes = await boundedRead(join(root, 'manifest.json'), MAX_MANIFEST);
  const signature = await boundedRead(join(root, 'manifest.sig'), 64);
  return { ...parseManifest(bytes, signature, trust), bytes, signature };
}

async function scanPayload(root, index) {
  const seenFiles = new Set(), seenDirs = new Set();
  await directory(root);
  async function walk(base, prefix = '') {
    for (const name of await readdir(base)) {
      const path = prefix ? prefix + '/' + name : name;
      const item = join(base, name);
      const info = await lstat(item);
      if (info.isDirectory() && !info.isSymbolicLink()) {
        requireCondition(index.directories.has(path), 'Unexpected payload directory.');
        seenDirs.add(path);
        await walk(item, path);
      } else {
        requireCondition(info.isFile() && !info.isSymbolicLink() && info.nlink === 1 &&
          index.files.has(path), 'Unexpected or linked payload file.');
        seenFiles.add(path);
      }
    }
  }
  await walk(root);
  requireCondition(seenFiles.size === index.files.size && seenDirs.size === index.directories.size,
    'Signed payload is incomplete.');
}

async function writeExclusive(path, bytes) {
  const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
}

async function transfer(source, entry, destination, installed = false, archive = null) {
  const { handle, info } = await regular(source);
  let output;
  try {
    requireCondition(info.size === entry.bytes, 'Signed payload size mismatch.');
    if (installed && process.platform !== 'win32') {
      requireCondition(Boolean(info.mode & 0o111) === entry.executable, 'Installed executable mode mismatch.');
    }
    if (destination) {
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
      output = await open(destination, 'wx', 0o600);
    }
    const hash = createHash('sha256'), buffer = Buffer.alloc(256 * 1024);
    let count = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      count += bytesRead;
      requireCondition(count <= entry.bytes, 'Signed payload grew while reading.');
      const chunk = buffer.subarray(0, bytesRead);
      hash.update(chunk);
      if (output) await output.writeFile(chunk);
      if (archive) await archive.writeFile(chunk);
    }
    requireCondition(count === entry.bytes && hash.digest('hex') === entry.sha256,
      'Signed payload digest mismatch.');
    if (output) {
      if (process.platform !== 'win32') await output.chmod(entry.executable ? 0o700 : 0o600);
      await output.sync();
    }
  } finally {
    try { if (output) await output.close(); }
    finally { await handle.close(); }
  }
}

async function verifyPackage(root, trust, installed = false) {
  const index = await readManifest(root, trust);
  const payload = join(root, 'payload');
  await scanPayload(payload, index);
  for (const entry of index.files.values()) {
    await transfer(join(payload, ...entry.path.split('/')), entry, undefined, installed);
  }
  return index;
}

/** Build a single-file transport of an already approved signed directory.
 * The signature binds manifest order, lengths, file hashes and modes.
 * No signing, approval, compression, package execution or upload occurs.
 */
export async function packSignedPackage(source, destination, trust) {
  await directory(source);
  const input = await realpath(source);
  const output = join(await realpath(dirname(resolve(destination))), resolve(destination).split(sep).at(-1));
  requireCondition(!inside(input, output), 'Archive output must be outside the signed package.');
  const index = await readManifest(input, trust);
  await scanPayload(join(input, 'payload'), index);
  const header = Buffer.alloc(12);
  header.write('OMIWS001', 0, 'ascii');
  header.writeUInt32BE(index.bytes.length, 8);
  const handle = await open(output, 'wx', 0o600);
  const hash = createHash('sha256');
  const writer = { async writeFile(bytes) { await handle.writeFile(bytes); hash.update(bytes); } };
  try {
    await writer.writeFile(header);
    await writer.writeFile(index.bytes);
    await writer.writeFile(index.signature);
    for (const entry of index.files.values()) {
      await transfer(join(input, 'payload', ...entry.path.split('/')), entry, undefined, false, writer);
    }
    await handle.sync();
    const length = (await handle.stat()).size;
    const expected = 12 + index.bytes.length + 64 +
      [...index.files.values()].reduce((total, entry) => total + entry.bytes, 0);
    requireCondition(length === expected, 'Unexpected archive length.');
    await handle.close();
    return { format: 'omi-workstation-archive/1', target: index.manifest.target,
      sourceSha: index.manifest.sourceSha, moduleSha256: index.manifest.moduleSha256,
      releaseSequence: index.manifest.releaseSequence, manifestSha256: index.id, archiveSha256: hash.digest('hex'), bytes: length };
  } catch (error) {
    await handle.close().catch(() => {});
    await rm(output, { force: true });
    throw error;
  }
}

function initialState(trust) {
  return { format: STATE_FORMAT, target: trust.target, moduleSha256: trust.moduleSha256,
    keySha256: trust.keySha256, highWater: 0, current: null, previous: null };
}
function validRef(ref) {
  return exactKeys(ref, ['id','sequence']) && isSha(ref.id) && sequence(ref.sequence);
}
async function readState(root, trust) {
  await directory(join(root, 'packages'));
  const state = decode(await boundedRead(join(root, 'state.json'), 64 * 1024));
  requireCondition(exactKeys(state, ['format','target','moduleSha256','keySha256','highWater','current','previous']) &&
    state.format === STATE_FORMAT && state.target === trust.target &&
    state.moduleSha256 === trust.moduleSha256 && state.keySha256 === trust.keySha256 &&
    Number.isSafeInteger(state.highWater) && state.highWater >= 0 &&
    (state.current === null ? state.highWater === 0 && state.previous === null :
      validRef(state.current) && state.current.sequence <= state.highWater &&
      (state.previous === null || (validRef(state.previous) &&
        state.previous.sequence < state.current.sequence && state.previous.id !== state.current.id))),
    'Package store state or trust binding is invalid.');
  return state;
}

async function checkedRef(root, ref, trust) {
  if (ref === null) return null;
  const slot = join(root, 'packages', ref.id);
  const index = await verifyPackage(slot, trust, true);
  requireCondition(index.id === ref.id && index.manifest.releaseSequence === ref.sequence,
    'Installed package does not match the selected generation.');
  return index;
}

/** Separate explicit init; never silently rebuild lost anti-replay state. */
export async function initializeStore(root, trust) {
  await mkdir(root, { mode: 0o700 });
  await mkdir(join(root, 'packages'), { mode: 0o700 });
  const state = initialState(trust);
  await writeExclusive(join(root, 'state.json'), encode(state));
  return state;
}

async function locked(root, action) {
  await directory(root);
  const lockPath = join(root, '.transaction.lock');
  const handle = await open(lockPath, 'wx', 0o600);
  try {
    // All operations are cooperative and offline. A crash leaves a lock
    // requiring explicit operator recovery; never guess that a lock is stale.
    await handle.writeFile('omi-workstation-package-store\n');
    await handle.sync();
    return await action();
  } finally {
    await handle.close();
    await unlink(lockPath);
  }
}

async function publishState(root, state) {
  const temp = join(root, '.state-' + randomUUID() + '.tmp');
  try {
    await writeExclusive(temp, encode(state));
    // Same-directory replacement is the sole commit point. Never delete
    // the old state first. Full power-loss durability is platform-dependent.
    await rename(temp, join(root, 'state.json'));
  } finally { await rm(temp, { force: true }); }
}

/** Copy an already signed directory package into a new content-addressed slot.
 * No archive extraction, npm hooks or executable invocation happens here.
 */
export async function installPackage(root, source, trust) {
  const store = await realpath(root), input = await realpath(source);
  await directory(root); await directory(source);
  requireCondition(!inside(store, input) && !inside(input, store),
    'Package source and store must be independent directories.');
  return locked(store, async () => {
    const state = await readState(store, trust);
    await checkedRef(store, state.current, trust);
    await checkedRef(store, state.previous, trust);
    const index = await readManifest(input, trust);
    requireCondition(index.manifest.releaseSequence > state.highWater,
      'Package release sequence is not newer than the local high-water mark.');
    await scanPayload(join(input, 'payload'), index);
    const packages = join(store, 'packages');
    const slot = join(packages, index.id);
    // An interrupted earlier transaction may have left an unselected slot.
    // Reuse only after a full exact-byte verification, never overwrite it.
    let existing;
    try { existing = await lstat(slot); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (existing) {
      const stored = await verifyPackage(slot, trust, true);
      requireCondition(stored.id === index.id, 'Existing content-addressed slot is invalid.');
    } else {
      const stage = await mkdtemp(join(packages, '.stage-'));
      try {
        await writeExclusive(join(stage, 'manifest.json'), index.bytes);
        await writeExclusive(join(stage, 'manifest.sig'), index.signature);
        await mkdir(join(stage, 'payload'), { mode: 0o700 });
        for (const entry of index.files.values()) {
          const parts = entry.path.split('/');
          await transfer(join(input, 'payload', ...parts), entry, join(stage, 'payload', ...parts));
        }
        const checked = await verifyPackage(stage, trust, true);
        requireCondition(checked.id === index.id, 'Staged package identity changed.');
        await rename(stage, slot);
      } finally { await rm(stage, { recursive: true, force: true }); }
    }
    const next = { ...state, highWater: index.manifest.releaseSequence,
      current: { id: index.id, sequence: index.manifest.releaseSequence }, previous: state.current };
    await publishState(store, next);
    return next;
  });
}

/** Explicit one-generation rollback; highWater never decreases. */
export async function rollbackPackage(root, trust) {
  return locked(root, async () => {
    const state = await readState(root, trust);
    requireCondition(state.previous !== null, 'No previous package to roll back to.');
    await checkedRef(root, state.current, trust);
    await checkedRef(root, state.previous, trust);
    const next = { ...state, current: state.previous, previous: null };
    await publishState(root, next);
    return next;
  });
}

export async function inspectStore(root, trust) {
  return locked(root, async () => {
    const state = await readState(root, trust);
    const active = await checkedRef(root, state.current, trust);
    await checkedRef(root, state.previous, trust);
    return { ...state, active: active ? {
      // Operator information only. The existing native bridge does not yet
      // launch from the store or reverify its full manifest at startup.
      home: resolve(root, 'packages', active.id, 'payload'),
      node: active.runtime, nodeSha256: active.files.get(active.runtime).sha256,
      sourceSha: active.manifest.sourceSha,
    } : null };
  });
}

async function main(args) {
  if (args[0] === 'pack') {
    requireCondition(args.length === 6,
      'Usage: workstation-package-store.mjs pack <signed-directory> <trusted-key.pem> <trusted-workstation.mjs> <target> <new-archive>');
    const [, sourceArg, keyArg, moduleArg, target, destination] = args;
    const source = await realpath(sourceArg), keyPath = await realpath(keyArg), modulePath = await realpath(moduleArg);
    requireCondition(!inside(source, keyPath) && !inside(source, modulePath),
      'Trusted key and expected module must be external to the package.');
    const trust = createPackageTrust(await boundedRead(keyPath, 16 * 1024),
      sha(await boundedRead(modulePath, MAX_MODULE)), target);
    console.log(JSON.stringify(await packSignedPackage(source, destination, trust), null, 2));
    return;
  }
  const [command, rootArg, keyArg, moduleArg, packageArg] = args;
  requireCondition(['init','install','inspect','rollback'].includes(command) &&
    args.length === (command === 'install' ? 5 : 4),
    'Usage: workstation-package-store.mjs init|install|inspect|rollback <store> <trusted-key.pem> <trusted-workstation.mjs> [signed-package-directory]');
  const root = resolve(rootArg);
  const source = packageArg ? await realpath(packageArg) : null;
  const keyPath = await realpath(keyArg), modulePath = await realpath(moduleArg);
  // Trust inputs must be obtained independently, outside the package/store.
  requireCondition(!inside(root, keyPath) && !inside(root, modulePath) &&
    (!source || (!inside(source, keyPath) && !inside(source, modulePath))),
    'Trusted key and expected module must be external to the package and store.');
  const trust = createPackageTrust(await boundedRead(keyPath, 16 * 1024),
    sha(await boundedRead(modulePath, MAX_MODULE)));
  let result;
  if (command === 'init') result = await initializeStore(root, trust);
  else if (command === 'install') result = await installPackage(root, source, trust);
  else if (command === 'inspect') result = await inspectStore(root, trust);
  else result = await rollbackPackage(root, trust);
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
