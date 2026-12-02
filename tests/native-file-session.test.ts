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
mock.module('@tauri-apps/plugin-dialog', { namedExports: { open: async (options: unknown) => { pickerOptions = options; return selected; }, save: async () => selected } });
mock.module('@tauri-apps/plugin-fs', { namedExports: {
  readFile: async (path: string) => {
    if (corruptNextRead) { corruptNextRead = false; return Uint8Array.of(0xff); }
    return new TextEncoder().encode(written.get(path) ?? serializeOmiJson(path === 'synthetic-a.omi.json' ? a : b));
  },
  writeTextFile: async (path: string, raw: string) => { saved.push({ path, raw }); written.set(path, raw); },
} });
const { openLocalManuscript, saveLocalManuscript, saveLocalManuscriptAs, savePortableManuscriptCopy, clearCurrentManuscriptFilePath, getCurrentManuscriptFilePath, isDesktopAtomicCopyAvailable } = await import('../src/services/nativeManuscriptFile.ts');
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
