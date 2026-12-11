import { createHash, createPublicKey, verify } from 'node:crypto';
import { lstat, readFile, readdir, realpath, mkdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_FILE = 32 * 1024 * 1024;
const MAX_NOTICE = 256 * 1024;
const MAX_PACKAGES = 4000;
const PAYLOAD = ['package.json', 'package-lock.json', 'licenses.json', 'sbom.cdx.json'];
const FORMAT = 'omi-workstation-dependency-evidence/1';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const isSha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isCommit = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const version = value => typeof value === 'string' && /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const platform = value => ['linux', 'win32', 'darwin'].includes(value);
const architecture = value => ['x64', 'arm64'].includes(value);
const json = bytes => JSON.parse(bytes.toString('utf8'));
const encode = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');

async function boundedFile(path, max = MAX_FILE) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size < 1 || stat.size > max) throw new Error('Invalid evidence file size or type.');
  const bytes = await readFile(path);
  if (bytes.length !== stat.size) throw new Error('Evidence file changed during review.');
  return bytes;
}

function packagePath(path) {
  // Permit only ordinary registry package installation slots, not file links,
  // dot segments, alternate separators or arbitrary paths from the lock.
  return /^(?:node_modules\/(?:@[a-zA-Z0-9_.-]+\/)?[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(?:\/|$))+$/.test(path)
    && !path.endsWith('/') && !path.split('/').some(part => part === '.' || part === '..' || part === 'node_modules.' || part.endsWith('.'));
}

function lockedRegistryEntry(entry) {
  if (!object(entry) || entry.link || entry.inBundle || !version(entry.version)
      || typeof entry.resolved !== 'string' || typeof entry.integrity !== 'string'
      || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity)) {
    throw new Error('Unreviewed non-registry, bundled or unpinned package in candidate lock.');
  }
  const url = new URL(entry.resolved);
  if (url.protocol !== 'https:' || url.host !== 'registry.npmjs.org' || url.username || url.password ||
      url.search || url.hash || !url.pathname.endsWith('.tgz')) {
    throw new Error('Candidate lock must use integrity-pinned public npm tarballs.');
  }
}

export function inspectLock(recipe, lock) {
  if (!object(recipe) || recipe.name !== 'omi-workstation-local-tools' || recipe.private !== true
      || recipe.scripts || recipe.workspaces || recipe.devDependencies || recipe.optionalDependencies
      || !object(recipe.dependencies) || Object.keys(recipe.dependencies).length !== 3 ||
      !['@vivliostyle/cli', '@jats4r/dtds', 'libxml2-wasm'].every(name => version(recipe.dependencies[name]))) {
    throw new Error('Unexpected workstation recipe.');
  }
  if (!object(lock) || lock.lockfileVersion !== 3 || !object(lock.packages) ||
      !object(lock.packages['']) || lock.packages[''].name !== recipe.name ||
      lock.packages[''].version !== recipe.version) throw new Error('Expected npm v3 candidate lock.');
  const rootDeps = lock.packages[''].dependencies;
  if (!object(rootDeps) || Object.keys(rootDeps).length !== 3 ||
      Object.entries(recipe.dependencies).some(([name, pin]) => rootDeps[name] !== pin ||
        lock.packages['node_modules/' + name]?.version !== pin)) throw new Error('Direct dependency pins changed.');
  const paths = Object.keys(lock.packages).filter(path => path !== '').sort();
  if (paths.length > MAX_PACKAGES) throw new Error('Candidate lock exceeds dependency budget.');
  for (const path of paths) {
    if (!packagePath(path)) throw new Error('Invalid package installation path in candidate lock.');
    lockedRegistryEntry(lock.packages[path]);
  }
  return paths;
}

async function safePackageDirectory(root, path) {
  // The installed tree is created in an isolated CI directory. Reject symlink
  // redirection rather than following it into the runner filesystem.
  let current = root;
  for (const part of path.split('/')) {
    current = join(current, part);
    let info;
    try { info = await lstat(current); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unexpected linked package directory.');
  }
  const actual = await realpath(current);
  const rel = relative(root, actual);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error('Package directory leaves candidate root.');
  }
  return current;
}

function declaredLicense(pkg) {
  if (typeof pkg.license === 'string' && pkg.license.length <= 2048) return pkg.license;
  if (object(pkg.license) && typeof pkg.license.type === 'string' && pkg.license.type.length <= 2048) return pkg.license.type;
  return null;
}

export async function collectLicenses(input, lock, paths) {
  const root = await realpath(input);
  const packages = [];
  let noticeBytes = 0;
  for (const path of paths) {
    const entry = lock.packages[path];
    const directory = await safePackageDirectory(root, path);
    if (!directory) {
      // npm may omit a platform-specific optional package. Record rather
      // than infer installation. Missing mandatory packages are a blocker.
      if (!entry.optional) throw new Error('Required locked dependency is absent.');
      packages.push({ path, version: entry.version, installed: false, optional: true, integrity: entry.integrity });
      continue;
    }
    const pkg = json(await boundedFile(join(directory, 'package.json'), 1024 * 1024));
    if (!object(pkg) || typeof pkg.name !== 'string' || pkg.name.length > 512 || pkg.version !== entry.version ||
        (entry.name && pkg.name !== entry.name)) throw new Error('Installed package identity differs from lock.');
    const notices = [];
    for (const item of (await readdir(directory, { withFileTypes: true })).sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      if (!/^(?:licen[cs]e|copying|notice|copyright)(?:[._-].*)?$/i.test(item.name)) continue;
      if (!item.isFile() || item.isSymbolicLink()) { notices.push({ name: item.name, status: 'unreadable' }); continue; }
      const file = join(directory, item.name);
      const info = await lstat(file);
      if (!info.isFile() || info.size < 1 || info.size > MAX_NOTICE || noticeBytes + info.size > MAX_FILE / 2) {
        notices.push({ name: item.name, status: 'not-captured' }); continue;
      }
      const bytes = await boundedFile(file, MAX_NOTICE);
      noticeBytes += bytes.length;
      // Preserve exact notice identity; display text is only review evidence.
      notices.push({ name: item.name, status: 'captured', sha256: digest(bytes), text: bytes.toString('utf8') });
    }
    const installScripts = object(pkg.scripts) ? ['preinstall','install','postinstall','prepare'].filter(key => typeof pkg.scripts[key] === 'string') : [];
    packages.push({ path, name: pkg.name, version: pkg.version, installed: true, optional: entry.optional === true,
      integrity: entry.integrity, declaredLicense: declaredLicense(pkg), notices, installScripts,
      review: 'pending' });
  }
  return { format: 'omi-workstation-license-inventory/1', scope: 'npm-only', review: 'pending', packages };
}

export async function prepareEvidence(input, output, sourceSha, npmVersion) {
  if (!isCommit(sourceSha) || !version(npmVersion) || !platform(process.platform) || !architecture(process.arch) ||
      !/^v24\./.test(process.version)) throw new Error('Unsupported candidate provenance or runtime.');
  const recipe = await boundedFile(join(input, 'package.json'));
  const lockBytes = await boundedFile(join(input, 'package-lock.json'));
  const lock = json(lockBytes);
  const paths = inspectLock(json(recipe), lock);
  const bom = await boundedFile(join(input, 'sbom.cdx.json'));
  const parsed = json(bom);
  if (!object(parsed) || parsed.bomFormat !== 'CycloneDX' || !Array.isArray(parsed.components) ||
      parsed.components.length < 1 || parsed.components.length > MAX_PACKAGES) throw new Error('Expected npm CycloneDX SBOM.');
  const licenses = encode(await collectLicenses(input, lock, paths));
  if (licenses.length > MAX_FILE) throw new Error('License inventory exceeds evidence budget.');
  const data = { 'package.json': recipe, 'package-lock.json': lockBytes, 'licenses.json': licenses, 'sbom.cdx.json': bom };
  const manifest = {
    format: FORMAT, kind: 'review-evidence-only', approval: 'pending', sourceSha,
    platform: process.platform, architecture: process.arch, node: process.version, npm: npmVersion,
    files: Object.fromEntries(PAYLOAD.map(name => [name, { sha256: digest(data[name]), bytes: data[name].length }])),
  };
  await mkdir(output); // Do not overwrite any previously reviewed bytes.
  for (const name of PAYLOAD) await writeFile(join(output, name), data[name], { flag: 'wx' });
  await writeFile(join(output, 'manifest.json'), encode(manifest), { flag: 'wx' });
  return manifest;
}

function checkManifest(manifest, expected) {
  if (!object(manifest) || manifest.format !== FORMAT || manifest.kind !== 'review-evidence-only' ||
      manifest.approval !== 'pending' || !isCommit(expected.sourceSha) || !platform(expected.platform) ||
      !architecture(expected.architecture) || manifest.sourceSha !== expected.sourceSha ||
      manifest.platform !== expected.platform || manifest.architecture !== expected.architecture ||
      typeof manifest.node !== 'string' || !/^v24\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?$/.test(manifest.node) ||
      !version(manifest.npm) || !object(manifest.files) ||
      Object.keys(manifest.files).length !== PAYLOAD.length) throw new Error('Evidence target or manifest mismatch.');
  for (const name of PAYLOAD) {
    const entry = manifest.files[name];
    if (!object(entry) || !isSha(entry.sha256) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > MAX_FILE) {
      throw new Error('Invalid payload digest manifest.');
    }
  }
}

/** Offline verification of externally signed review evidence only.
 * A trusted key is supplied outside the candidate. A valid signature is NOT
 * redistribution approval, a native binary signature or an update mechanism.
 */
export async function verifySignedEvidence(directory, publicKey, expected) {
  const names = (await readdir(directory)).sort();
  if (JSON.stringify(names) !== JSON.stringify([...PAYLOAD, 'manifest.json', 'manifest.sig'].sort())) {
    throw new Error('Unexpected or missing evidence files.');
  }
  const bytes = await boundedFile(join(directory, 'manifest.json'), 64 * 1024);
  const signature = await boundedFile(join(directory, 'manifest.sig'), 64);
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519' || signature.length !== 64 || !verify(null, bytes, key, signature)) {
    throw new Error('Evidence signature verification failed.');
  }
  const manifest = json(bytes);
  checkManifest(manifest, expected);
  for (const name of PAYLOAD) {
    const payload = await boundedFile(join(directory, name));
    if (payload.length !== manifest.files[name].bytes || digest(payload) !== manifest.files[name].sha256) {
      throw new Error('Evidence payload does not match signed manifest.');
    }
  }
  return manifest;
}

async function main(args) {
  if (args[0] === 'check-lock' && args.length === 2) {
    const root = resolve(args[1]);
    const recipe = json(await boundedFile(join(root, 'package.json')));
    const lock = json(await boundedFile(join(root, 'package-lock.json')));
    console.log('Candidate registry dependency slots: ' + inspectLock(recipe, lock).length);
  } else if (args[0] === 'prepare' && args.length === 5) {
    await prepareEvidence(resolve(args[1]), resolve(args[2]), args[3], args[4]);
    console.log('Unsigned npm review evidence generated. Approval remains pending.');
  } else if (args[0] === 'verify' && args.length === 6) {
    const directory = resolve(args[1]);
    const keyPath = resolve(args[2]);
    const rel = relative(await realpath(directory), await realpath(keyPath));
    if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) throw new Error('Trusted key must be outside candidate directory.');
    const key = await boundedFile(keyPath, 16 * 1024);
    await verifySignedEvidence(directory, key, { sourceSha: args[3], platform: args[4], architecture: args[5] });
    console.log('Signed evidence bytes verified. Redistribution and release approval remain pending.');
  } else throw new Error('Usage: workstation-dependency-evidence.mjs check-lock <input> | prepare <input> <new-output> <source-sha> <npm-version> | verify <evidence> <trusted-key.pem> <source-sha> <platform> <architecture>');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
