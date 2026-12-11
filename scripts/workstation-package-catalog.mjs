#!/usr/bin/env node
/** Offline catalog preparation and envelope packing. Never signs or uploads. */
import { createPublicKey, verify } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const TARGETS = ['linux-x64', 'windows-x64', 'macos-x64', 'macos-arm64'];
const MAX_CATALOG = 256 * 1024;
const MAX_ARCHIVE = 4 * 1024 ** 3 + 16 * 1024 ** 2 + 76;
const MAX_TTL = 7 * 86400;
const FORMAT = 'omi-workstation-catalog/1';
const ENTRY_KEYS = ['target','sourceSha','moduleSha256','releaseSequence','manifestSha256','archiveSha256','bytes'];
const isHex = (value, length) => typeof value === 'string' && value.length === length && /^[a-f0-9]+$/.test(value);
const integer = value => Number.isSafeInteger(value) && value >= 1;
const exactKeys = (object, keys) => object !== null && typeof object === 'object' &&
  !Array.isArray(object) && Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
function requireCondition(condition, message) { if (!condition) throw new Error(message); }

export function validateCatalog(catalog, now) {
  requireCondition(exactKeys(catalog, ['format','issuedAt','expiresAt','entries']) &&
    catalog.format === FORMAT && integer(now) && integer(catalog.issuedAt) && integer(catalog.expiresAt) &&
    catalog.issuedAt <= now + 300 && catalog.expiresAt > now &&
    catalog.expiresAt > catalog.issuedAt && catalog.expiresAt - catalog.issuedAt <= MAX_TTL &&
    Array.isArray(catalog.entries) && catalog.entries.length <= 64,
    'Invalid or expired catalog.');
  const seen = new Set();
  for (const entry of catalog.entries) {
    requireCondition(exactKeys(entry, ENTRY_KEYS) && TARGETS.includes(entry.target) &&
      isHex(entry.sourceSha, 40) && isHex(entry.moduleSha256, 64) &&
      integer(entry.releaseSequence) && isHex(entry.manifestSha256, 64) &&
      isHex(entry.archiveSha256, 64) && integer(entry.bytes) &&
      entry.bytes >= 77 && entry.bytes <= MAX_ARCHIVE, 'Invalid catalog entry.');
    const id = [entry.target, entry.moduleSha256, entry.releaseSequence].join(':');
    requireCondition(!seen.has(id), 'Duplicate catalog generation.');
    seen.add(id);
  }
  return catalog;
}

export function prepareCatalog(receipts, issuedAt, expiresAt, now) {
  requireCondition(Array.isArray(receipts) && receipts.length <= 64, 'Too many package receipts.');
  const entries = receipts.map(receipt => {
    requireCondition(exactKeys(receipt, ['format', ...ENTRY_KEYS]) &&
      receipt.format === 'omi-workstation-archive/1', 'Expected signed package packing receipt.');
    return Object.fromEntries(ENTRY_KEYS.map(key => [key, receipt[key]]));
  });
  entries.sort((a, b) => a.target.localeCompare(b.target) ||
    a.moduleSha256.localeCompare(b.moduleSha256) || a.releaseSequence - b.releaseSequence);
  const catalog = validateCatalog({ format: FORMAT, issuedAt, expiresAt, entries }, now);
  const bytes = Buffer.from(JSON.stringify(catalog, null, 2) + '\n');
  requireCondition(bytes.length <= MAX_CATALOG, 'Catalog exceeds size budget.');
  return bytes;
}

export function sealCatalog(bytes, signature, publicKey, now) {
  requireCondition(bytes.length > 0 && bytes.length <= MAX_CATALOG && signature.length === 64,
    'Invalid signed catalog framing.');
  const key = createPublicKey(publicKey);
  requireCondition(key.asymmetricKeyType === 'ed25519' && verify(null, bytes, key, signature),
    'Catalog signature verification failed.');
  validateCatalog(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), now);
  const header = Buffer.alloc(12);
  header.write('OMIWSC01', 0, 'ascii');
  header.writeUInt32BE(bytes.length, 8);
  return Buffer.concat([header, bytes, signature]);
}

async function bounded(path, limit) {
  const stat = await lstat(path);
  requireCondition(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 &&
    stat.size > 0 && stat.size <= limit, 'Invalid catalog input file.');
  const file = await open(path, 'r');
  try {
    const data = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    requireCondition(offset === stat.size, 'Catalog input changed during read.');
    return data.subarray(0, offset);
  } finally { await file.close(); }
}

async function writeNew(path, bytes) {
  const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
}

async function main(args) {
  const now = Math.floor(Date.now() / 1000);
  if (args[0] === 'prepare' && args.length >= 4 && args.length <= 68) {
    const [, output, issuedAt, expiresAt, ...receipts] = args;
    const values = [];
    for (const path of receipts) values.push(JSON.parse(await bounded(path, 16 * 1024)));
    await writeNew(output, prepareCatalog(values, Number(issuedAt), Number(expiresAt), now));
    console.log('Unsigned catalog prepared; external release review and signature required.');
  } else if (args[0] === 'seal' && args.length === 5) {
    const [, catalog, signature, key, output] = args;
    await writeNew(output, sealCatalog(await bounded(catalog, MAX_CATALOG),
      await bounded(signature, 64), await bounded(key, 16 * 1024), now));
    console.log('Signed catalog transport prepared; no upload or release performed.');
  } else {
    throw new Error('Usage: workstation-package-catalog.mjs prepare <new-json> <issued-unix-seconds> <expires-unix-seconds> [packing-receipts...] | seal <catalog-json> <raw-signature> <trusted-key.pem> <new-catalog.omi-catalog>');
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
