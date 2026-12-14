import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
import { serializeOmiJson } from '../src/services/exportOmi.ts';
const a = createVersionedTestManuscript();
const b = createVersionedTestManuscript(); b.id = 'synthetic-native-b';
let selected = 'synthetic-a.omi.json';
let pickerOptions: unknown;
const saved: Array<{ path: string; raw: string }> = [];
const written = new Map<string, string>();
let corruptNextRead = false;
let savePickerError: string | null = null;
let savePickerOptions: unknown;
let atomicError: Error | null = null;
let directWrites = 0;
const atomicRequests: Array<{ path: string; expectedDigest: string | null }> = [];
mock.module('@tauri-apps/plugin-dialog', { namedExports: { open: async (options: unknown) => { pickerOptions = options; return selected; }, save: async (options: unknown) => { savePickerOptions = options; if (savePickerError) throw savePickerError; return selected; } } });
mock.module('@tauri-apps/api/core', { namedExports: { invoke: async (command: string, args: { path: string; serialized: string; expectedDigest: string | null }) => {
  assert.equal(command, 'save_manuscript_atomically');
  atomicRequests.push({ path: args.path, expectedDigest: args.expectedDigest });
  if (atomicError) throw atomicError;
  saved.push({ path: args.path, raw: args.serialized }); written.set(args.path, args.serialized);
  return { directorySynced: true, locationCurrent: true };
} } });
mock.module('@tauri-apps/plugin-fs', { namedExports: {
  exists: async (path: string) => written.has(path),
  readFile: async (path: string) => {
    if (corruptNextRead) { corruptNextRead = false; return Uint8Array.of(0xff); }
    return new TextEncoder().encode(written.get(path) ?? serializeOmiJson(path === 'synthetic-a.omi.json' ? a : b));
  },
  writeTextFile: async (path: string, raw: string) => { directWrites++; saved.push({ path, raw }); written.set(path, raw); },
} });
const { openLocalManuscript, saveLocalManuscript, saveLocalManuscriptAs, savePortableManuscriptCopy, clearCurrentManuscriptFilePath, getCurrentManuscriptFilePath, isDesktopAtomicCopyAvailable, isMobileVerifiedCopyAvailable, saveMobileVerifiedManuscriptCopy } = await import('../src/services/nativeManuscriptFile.ts');
test('actual native IO saves the selected manuscript to its own path after another file opens', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
  try {
    clearCurrentManuscriptFilePath();
    await openLocalManuscript(); selected = 'synthetic-b.omi.json'; await openLocalManuscript();
    await saveLocalManuscript(a);
    await saveLocalManuscript(b);
    assert.deepEqual(saved.map(item => item.path), ['synthetic-a.omi.json', 'synthetic-b.omi.json']);
    assert.equal(JSON.parse(saved[0]!.raw).id, a.id);
    assert.equal(JSON.parse(saved[1]!.raw).id, b.id);
    assert.equal(getCurrentManuscriptFilePath('unopened'), null);
    clearCurrentManuscriptFilePath();
    assert.equal(getCurrentManuscriptFilePath(a.id), null);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('native working-file copies preserve legacy image references when their binary payload is unavailable', async () => {
  const { createReferenceManuscript } = await import('./referenceManuscriptFixture.ts');
  const { clearMemoryAssetCache } = await import('../src/services/assetRepository.ts');
  const manuscript = createReferenceManuscript();
  const before = serializeOmiJson(manuscript);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
  try {
    clearMemoryAssetCache();
    clearCurrentManuscriptFilePath();
    selected = 'synthetic-reference-without-image-bytes.omi.json';
    assert.equal(await savePortableManuscriptCopy(manuscript), selected);
    assert.equal(saved.at(-1)!.raw, before);
    assert.equal(serializeOmiJson(manuscript), before);
    assert.equal(getCurrentManuscriptFilePath(manuscript.id), null);
  } finally {
    clearCurrentManuscriptFilePath();
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('Android native opener permits BIN-classified OMI documents through the document picker', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Android' }, configurable: true });
  try {
    selected = 'content://downloads/opaque-id';
    const result = await openLocalManuscript();
    assert.equal(result?.manuscript.id, b.id);
    assert.deepEqual(pickerOptions, {
      multiple: false, directory: false,
      filters: [{ name: 'Open Manuscript', extensions: ['*/*'] }], pickerMode: 'document',
    });
  } finally {
    clearCurrentManuscriptFilePath();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

test('a failed native Save As verification does not install a new working path; a later save can succeed', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
  try {
    clearCurrentManuscriptFilePath();
    selected = 'synthetic-a.omi.json';
    await openLocalManuscript();
    selected = 'synthetic-failed-copy.omi.json';
    corruptNextRead = true;
    await assert.rejects(saveLocalManuscriptAs(a), /failed verification/);
    assert.equal(getCurrentManuscriptFilePath(a.id), 'synthetic-a.omi.json');
    await saveLocalManuscriptAs(a);
    assert.equal(getCurrentManuscriptFilePath(a.id), selected);
    selected = 'synthetic-portable-copy.omi.json';
    corruptNextRead = true;
    await assert.rejects(savePortableManuscriptCopy(a), /failed verification/);
    assert.equal(getCurrentManuscriptFilePath(a.id), 'synthetic-failed-copy.omi.json');
  } finally {
    clearCurrentManuscriptFilePath();
    corruptNextRead = false;
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

const { persistVerifiedNativeManuscript } = await import('../src/services/nativeManuscriptWrite.ts');

test('same-path writes wait for verification, while different paths proceed', async () => {
  let releaseRead!: () => void;
  let enteredRead!: () => void;
  const blocked = new Promise<void>(resolve => { releaseRead = resolve; });
  const entered = new Promise<void>(resolve => { enteredRead = resolve; });
  const data = new Map<string, string>();
  const writes: string[] = [];
  let first = true;
  const io = {
    async writeTextFile(path: string, value: string) { writes.push(path + ':' + value); data.set(path, value); },
    async readFile(path: string) {
      if (path === 'a' && first) { first = false; enteredRead(); await blocked; }
      return new TextEncoder().encode(data.get(path)!);
    },
  };
  const initial = persistVerifiedNativeManuscript('a', 'first', io);
  await entered;
  const next = persistVerifiedNativeManuscript('a', 'second', io);
  try {
    await persistVerifiedNativeManuscript('b', 'independent', io);
    assert.deepEqual(writes, ['a:first', 'b:independent']);
  } finally {
    releaseRead();
    await Promise.all([initial, next]);
  }
  assert.deepEqual(writes, ['a:first', 'b:independent', 'a:second']);
  assert.equal(data.get('a'), 'second');
});

test('native verification rejects a BOM, malformed bytes and unreadable content without poisoning later saves', async () => {
  const bytes = new TextEncoder().encode('valid');
  const variants = [Uint8Array.of(0xef, 0xbb, 0xbf, ...bytes), Uint8Array.of(0xff)];
  for (const actual of variants) {
    await assert.rejects(persistVerifiedNativeManuscript('verify', 'valid', {
      async writeTextFile() {}, async readFile() { return actual; },
    }), /failed verification/);
  }
  await assert.rejects(persistVerifiedNativeManuscript('verify', 'valid', {
    async writeTextFile() {}, async readFile() { throw new Error('provider read denied'); },
  }), /could not be verified/);
  await assert.rejects(persistVerifiedNativeManuscript('verify', 'valid', {
    async writeTextFile() { throw new Error('write denied'); }, async readFile() { throw new Error('unexpected read'); },
  }), /write denied/);
  await persistVerifiedNativeManuscript('verify', 'valid', {
    async writeTextFile() {}, async readFile() { return bytes; },
  });
});

test('ordinary native Save refuses an externally changed file and preserves the working association', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
  const path = 'synthetic-external.omi.json';
  try {
    clearCurrentManuscriptFilePath();
    selected = path;
    written.set(path, serializeOmiJson(a));
    await openLocalManuscript();
    // Two ordinary saves advance their observed baseline within the queue.
    await Promise.all([saveLocalManuscript(a), saveLocalManuscript(a)]);
    const before = saved.length;
    written.set(path, 'changed by another application');
    await assert.rejects(saveLocalManuscript(a), /changed outside/);
    assert.equal(saved.length, before, 'conflict must precede any write');
    assert.equal(written.get(path), 'changed by another application');
    assert.equal(getCurrentManuscriptFilePath(a.id), path);
    selected = 'synthetic-recovered-copy.omi.json';
    await saveLocalManuscriptAs(a);
    await saveLocalManuscript(a);
    assert.equal(getCurrentManuscriptFilePath(a.id), selected);
    assert.equal(written.get(path), 'changed by another application');
  } finally {
    clearCurrentManuscriptFilePath();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('native Save refuses an invalidated working association before writing', async () => {
  const { sha256Hex } = await import('../src/model/assets.ts');
  const bytes = new TextEncoder().encode('prior');
  const binding = { path: 'revoked', digest: await sha256Hex(bytes) };
  let current = true;
  let writes = 0;
  await assert.rejects(persistVerifiedNativeManuscript('revoked', 'next', {
    async readFile() { current = false; return bytes; },
    async writeTextFile() { writes++; },
  }, { binding, isCurrent: () => current }), /changed outside/);
  assert.equal(writes, 0);
});

test('explicitly opened staging files are validated but never become a working overwrite path', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
  const stage = '/synthetic/.omi-stage-234-5.tmp';
  try {
    clearCurrentManuscriptFilePath();
    selected = 'synthetic-a.omi.json';
    await openLocalManuscript();
    written.set(stage, serializeOmiJson(a));
    selected = stage;
    const opened = await openLocalManuscript();
    assert.equal(opened?.manuscript.id, a.id);
    assert.equal(getCurrentManuscriptFilePath(a.id), null);
    assert.ok((pickerOptions as { filters: Array<{ extensions: string[] }> }).filters.some(filter => filter.extensions.includes('tmp')));
    selected = 'synthetic-stage-recovery.omi.json';
    await saveLocalManuscript(a);
    assert.equal(getCurrentManuscriptFilePath(a.id), selected);
    assert.equal(written.get(stage), serializeOmiJson(a));
    selected = '/synthetic/.omi-stage-234-6.tmp';
    written.set(selected, '{broken JSON');
    await assert.rejects(openLocalManuscript());
    assert.equal(getCurrentManuscriptFilePath(a.id), 'synthetic-stage-recovery.omi.json');
    selected = '/synthetic/other.tmp';
    written.set(selected, serializeOmiJson(a));
    await assert.rejects(openLocalManuscript(), /not a recognized OMI staging filename/);
    assert.equal(getCurrentManuscriptFilePath(a.id), 'synthetic-stage-recovery.omi.json');
  } finally {
    clearCurrentManuscriptFilePath();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('atomic new copy is offered only for installed supported desktops, not mobile or web', () => {
  const w = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const n = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
    for (const [ua, expected] of [['Linux x86_64', true], ['Linux Android', false], ['Windows NT', true], ['Macintosh', true], ['iPhone Mac OS X', false], ['iPad Mac OS X', false]] as const) {
      Object.defineProperty(globalThis, 'navigator', { value: { userAgent: ua }, configurable: true });
      assert.equal(isDesktopAtomicCopyAvailable(), expected);
    }
    Object.defineProperty(globalThis, 'window', { value: {}, configurable: true });
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Linux x86_64' }, configurable: true });
    assert.equal(isDesktopAtomicCopyAvailable(), false);
  } finally {
    if (w) Object.defineProperty(globalThis, 'window', w); else Reflect.deleteProperty(globalThis, 'window');
    if (n) Object.defineProperty(globalThis, 'navigator', n); else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

test('mobile new-copy path is checked before writes, verified and never becomes the working path', async () => {
  const w = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const n = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Android' }, configurable: true });
    clearCurrentManuscriptFilePath();
    selected = 'content://synthetic/working';
    written.set(selected, serializeOmiJson(a));
    await openLocalManuscript();
    let before = saved.length;
    await assert.rejects(saveMobileVerifiedManuscriptCopy(a), /different destination/);
    assert.equal(saved.length, before);
    selected = 'content://synthetic/existing';
    written.set(selected, 'existing content');
    await assert.rejects(saveMobileVerifiedManuscriptCopy(a), /not empty/);
    assert.equal(saved.length, before);
    selected = 'content://synthetic/new';
    written.set(selected, '');
    assert.equal(await saveMobileVerifiedManuscriptCopy(a), true);
    assert.equal(written.get(selected), serializeOmiJson(a));
    assert.equal(getCurrentManuscriptFilePath(a.id), 'content://synthetic/working');
    const first = (savePickerOptions as { defaultPath: string }).defaultPath;
    selected = 'content://synthetic/new-second';
    written.set(selected, '');
    assert.equal(await saveMobileVerifiedManuscriptCopy(a), true);
    assert.notEqual((savePickerOptions as { defaultPath: string }).defaultPath, first);
    before = saved.length;
    savePickerError = 'File picker cancelled';
    assert.equal(await saveMobileVerifiedManuscriptCopy(a), false);
    assert.equal(saved.length, before);
    savePickerError = null;
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Macintosh', maxTouchPoints: 5 }, configurable: true });
    assert.equal(isMobileVerifiedCopyAvailable(), true);
    assert.equal(isDesktopAtomicCopyAvailable(), false);
    selected = 'file:///synthetic/ios-copy.omi.json';
    written.set(selected, '');
    assert.equal(await saveMobileVerifiedManuscriptCopy(a), true);
    assert.equal(getCurrentManuscriptFilePath(a.id), 'content://synthetic/working');
  } finally {
    clearCurrentManuscriptFilePath();
    savePickerError = null;
    if (w) Object.defineProperty(globalThis, 'window', w); else Reflect.deleteProperty(globalThis, 'window');
    if (n) Object.defineProperty(globalThis, 'navigator', n); else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

test('new-copy guard refuses unreadable or populated provider targets before write', async () => {
  let writes = 0;
  const writeTextFile = async () => { writes++; };
  const guard = { isUnbound: () => true };
  await assert.rejects(persistVerifiedNativeManuscript('new-unreadable', 'candidate', {
    writeTextFile, async readFile() { throw new Error('provider read denied'); },
  }, undefined, guard), /No write was attempted/);
  await assert.rejects(persistVerifiedNativeManuscript('new-populated', 'candidate', {
    writeTextFile, async readFile() { return new TextEncoder().encode('prior'); },
  }, undefined, guard), /not empty/);
  assert.equal(writes, 0);
});

test('queued new-copy writes to the same provider path cannot overwrite the first verified copy', async () => {
  let current = '';
  let writes = 0;
  const io = {
    async writeTextFile(_path: string, value: string) { writes++; current = value; },
    async readFile() { return new TextEncoder().encode(current); },
  };
  const guard = { isUnbound: () => true };
  const first = persistVerifiedNativeManuscript('same-provider-new', 'first', io, undefined, guard);
  const second = persistVerifiedNativeManuscript('same-provider-new', 'second', io, undefined, guard);
  const results = await Promise.allSettled([first, second]);
  assert.equal(results[0]!.status, 'fulfilled');
  assert.equal(results[1]!.status, 'rejected');
  assert.equal(writes, 1);
  assert.equal(current, 'first');
});

test('normal working-file Save awaits recovery checkpoint and does not write after its rejection', async () => {
  const w = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
  try {
    clearCurrentManuscriptFilePath();
    selected = 'synthetic-recovery-checkpoint.omi.json';
    written.set(selected, serializeOmiJson(a));
    await openLocalManuscript();
    const before = saved.length;
    await assert.rejects(saveLocalManuscript(a, async () => {
      throw new Error('checkpoint rejected');
    }), /checkpoint rejected/);
    assert.equal(saved.length, before);
    assert.equal(getCurrentManuscriptFilePath(a.id), selected);
    let release!: () => void;
    let entered!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const operation = saveLocalManuscript(a, async () => { entered(); await wait; });
    await ready;
    try {
      assert.equal(saved.length, before);
    } finally { release(); await operation; }
    assert.equal(saved.length, before + 1);
  } finally {
    clearCurrentManuscriptFilePath();
    if (w) Object.defineProperty(globalThis, 'window', w); else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('working-file external change during checkpoint is detected before overwrite', async () => {
  const { sha256Hex } = await import('../src/model/assets.ts');
  let data = 'prior';
  let writes = 0;
  const bytes = () => new TextEncoder().encode(data);
  const binding = { path: 'checkpoint-external', digest: await sha256Hex(bytes()) };
  await assert.rejects(persistVerifiedNativeManuscript(binding.path, 'next', {
    async readFile() { return bytes(); },
    async writeTextFile(_path, value) { writes++; data = value; },
  }, { binding, isCurrent: () => true, async beforeOverwrite() { data = 'external edit'; } }), /changed outside/);
  assert.equal(writes, 0);
  assert.equal(data, 'external edit');
});

test('native read-back compares exact UTF-8 across chunk boundaries without a full decoded copy', async () => {
  const { matchesSerializedUtf8, fitsSerializedUtf8Limit } = await import('../src/services/nativeSaveUtf8.ts');
  const encoder = new TextEncoder();
  const value = 'a'.repeat(65535) + '😀' + 'ő'.repeat(70000) + 'end';
  const bytes = encoder.encode(value);
  assert.equal(matchesSerializedUtf8(bytes, value), true);
  assert.equal(matchesSerializedUtf8(bytes.subarray(0, bytes.length - 1), value), false);
  assert.equal(matchesSerializedUtf8(bytes, value + 'x'), false);
  assert.equal(matchesSerializedUtf8(bytes, value.replace('end', 'bad')), false);
  const malformed = bytes.slice();
  malformed[65536] = 0xff;
  assert.equal(matchesSerializedUtf8(malformed, value), false);
  assert.equal(matchesSerializedUtf8(encoder.encode('\uFEFF' + value), value), false);
  assert.equal(matchesSerializedUtf8(encoder.encode('\uFEFF' + value), '\uFEFF' + value), true);
  assert.equal(matchesSerializedUtf8(new Uint8Array(), ''), true);
  for (const sample of ['', 'ASCII', 'árvíztűrő', '漢字', '😀', '\ud800', '\udc00', value]) {
    const length = encoder.encode(sample).length;
    assert.equal(fitsSerializedUtf8Limit(sample, length), true);
    if (length) assert.equal(fitsSerializedUtf8Limit(sample, length - 1), false);
  }
});

test('SHA-256 respects view offsets and supports shared backing buffers', async () => {
  const { sha256Hex } = await import('../src/model/assets.ts');
  const { createHash } = await import('node:crypto');
  const bytes = new TextEncoder().encode('prefix:manuscript:suffix');
  const view = bytes.subarray(7, 17);
  const reference = createHash('sha256').update(view).digest('hex');
  assert.equal(await sha256Hex(view), reference);
  const shared = new Uint8Array(new SharedArrayBuffer(bytes.length));
  shared.set(bytes);
  assert.equal(await sha256Hex(shared.subarray(7, 17)), reference);
});


test('desktop working Save uses atomic IPC with the expected digest and never falls back to direct writes', async () => {
  const w = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const n = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Linux x86_64' }, configurable: true });
  const { sha256Hex } = await import('../src/model/assets.ts');
  const path = 'synthetic-atomic-existing.omi.json';
  try {
    clearCurrentManuscriptFilePath(); selected = path;
    const prior = serializeOmiJson(a); written.set(path, prior); await openLocalManuscript();
    const before = directWrites;
    atomicError = new Error('Atomic command unavailable');
    await assert.rejects(saveLocalManuscript(a), /Atomic command unavailable/);
    assert.equal(written.get(path), prior);
    assert.equal(directWrites, before);
    assert.equal(getCurrentManuscriptFilePath(a.id), path);
    atomicError = null;
    await saveLocalManuscript(a);
    assert.equal(atomicRequests.at(-1)!.expectedDigest, await sha256Hex(new TextEncoder().encode(prior)));
    assert.equal(directWrites, before);
    selected = 'synthetic-atomic-save-as-existing.omi.json';
    written.set(selected, serializeOmiJson(b));
    await saveLocalManuscriptAs(a);
    assert.equal(atomicRequests.at(-1)!.expectedDigest, await sha256Hex(new TextEncoder().encode(serializeOmiJson(b))));
    assert.equal(directWrites, before);
  } finally {
    atomicError = null; clearCurrentManuscriptFilePath();
    if (w) Object.defineProperty(globalThis, 'window', w); else Reflect.deleteProperty(globalThis, 'window');
    if (n) Object.defineProperty(globalThis, 'navigator', n); else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

test('bound working writes reject an IO adapter without atomic replacement before any direct write', async () => {
  const { sha256Hex } = await import('../src/model/assets.ts');
  const prior = new TextEncoder().encode('prior'); let writes = 0;
  await assert.rejects(persistVerifiedNativeManuscript('missing-atomic', 'next', {
    readFile: async () => prior, writeTextFile: async () => { writes++; },
  }, { binding: { path: 'missing-atomic', digest: await sha256Hex(prior) }, isCurrent: () => true }), /Atomic working-file Save is unavailable/);
  assert.equal(writes, 0);
});

test('mobile Save retains the working provider document and installs only a verified new copy', async () => {
  const w = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const n = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Android' }, configurable: true });
  try {
    clearCurrentManuscriptFilePath();
    const source = 'content://synthetic-provider/source';
    selected = source; const prior = serializeOmiJson(a); written.set(source, prior); await openLocalManuscript();
    const before = saved.length;
    await assert.rejects(saveLocalManuscript(a), /not empty|working file/);
    assert.equal(saved.length, before);
    assert.equal(written.get(source), prior);
    assert.equal(getCurrentManuscriptFilePath(a.id), source);
    let checkpointed = false;
    selected = 'content://synthetic-provider/new-copy'; written.set(selected, '');
    await saveLocalManuscript(a, async () => { checkpointed = true; });
    assert.equal(checkpointed, true);
    assert.equal(saved.length, before + 1);
    assert.equal(saved.at(-1)!.path, selected);
    assert.equal(written.get(source), prior);
    assert.equal(getCurrentManuscriptFilePath(a.id), selected);
    assert.match((savePickerOptions as { defaultPath: string }).defaultPath, /^manuscript-copy-[0-9a-f-]+\.omi\.json$/);
  } finally {
    clearCurrentManuscriptFilePath();
    if (w) Object.defineProperty(globalThis, 'window', w); else Reflect.deleteProperty(globalThis, 'window');
    if (n) Object.defineProperty(globalThis, 'navigator', n); else Reflect.deleteProperty(globalThis, 'navigator');
  }
});

test('native process-death fixtures reopen through the production OMI parser with history, notes and images', async () => {
  const { readFile } = await import('node:fs/promises');
  const { parseOmiJson } = await import('../src/services/omiPortableFormat.ts');
  for (const title of ['old', 'next', 'external']) {
    const raw = await readFile(new URL(`./native-safe-save/${title}.omi.json`, import.meta.url), 'utf8');
    const manuscript = parseOmiJson(raw);
    assert.equal(manuscript.title, title);
    assert.equal(manuscript.annotations[0]!.body, 'Footnote sentinel');
    assert.equal(manuscript.sections[0]!.blocks[1]!.visual?.kind, 'image');
    assert.ok(manuscript.headRevisionId);
    assert.ok(manuscript.revisionHistory.revisions.length > 0);
  }
});
