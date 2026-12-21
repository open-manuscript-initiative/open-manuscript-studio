import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { verifyPublicationBuildArtifact } from '../src/services/publicationBuildManifest.ts';
import type { PublicationArtifactSidecarInput } from '../src/services/publicationBuildSidecar.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

interface SaveOptions { defaultPath: string }
const pickers: SaveOptions[] = [];
const writes: Array<{ path: string; bytes: Uint8Array }> = [];
const files = new Map<string, Uint8Array>();
let selectPath: (options: SaveOptions) => Promise<string | null>;
let beforeWrite: (path: string) => Promise<void>;

mock.module('@tauri-apps/plugin-dialog', { namedExports: {
  save: async (options: SaveOptions) => { pickers.push(options); return selectPath(options); },
} });
mock.module('@tauri-apps/plugin-fs', { namedExports: {
  writeFile: async (path: string, value: Uint8Array) => {
    const bytes = value.slice();
    writes.push({ path, bytes });
    await beforeWrite(path);
    files.set(path, bytes);
  },
  readFile: async (path: string) => {
    const bytes = files.get(path);
    assert.ok(bytes, `No mock file at ${path}`);
    return bytes.slice();
  },
} });

const { saveExportBlob, saveExportBlobWithSidecar } = await import('../src/services/exportFileDelivery.ts');
const { preparePublicationArtifactWithBuildSidecar, savePublicationArtifactWithBuildSidecar } =
  await import('../src/services/publicationBuildSidecar.ts');

let previousWindow: PropertyDescriptor | undefined;
let previousNavigator: PropertyDescriptor | undefined;
beforeEach(() => {
  previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: {} }, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Linux desktop' }, configurable: true });
  pickers.length = 0;
  writes.length = 0;
  files.clear();
  selectPath = async ({ defaultPath }) => `/exports/${defaultPath}`;
  beforeWrite = async () => {};
});
afterEach(() => {
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function lease() {
  let current = true;
  return {
    invalidate() { current = false; },
    assertCurrent() { if (!current) throw new Error('Export source changed'); },
  };
}

function fixture(): PublicationArtifactSidecarInput {
  const manuscript = createVersionedTestManuscript();
  return {
    manuscript,
    profile: resolvePublicationProfile(manuscript),
    artifact: new Blob(['%PDF-1.7\nReviewed publication\n%%EOF\n'], { type: 'application/pdf' }),
    fileName: 'article.pdf',
    format: 'pdf-print',
    mediaType: 'application/pdf',
    renderer: 'vivliostyle-cli',
    rendererVersion: '11.0.4',
    rendererInput: { value: '<p>Reviewed publication</p>', mediaType: 'text/html;charset=utf-8' },
  };
}

test('a native destination guard can protect the linked project before writing a separate decision file', async () => {
  const project = '/projects/family.json';
  selectPath = async () => project;
  const guard = (destination?: string) => {
    if (destination === project) throw new Error('Already connected');
  };
  await assert.rejects(saveExportBlob(new Blob(['{}']), 'OMI-dontesek.json', guard), /Already connected/);
  assert.deepEqual(writes, []);
  selectPath = async () => '/projects/OMI-dontesek.json';
  await saveExportBlob(new Blob(['{}']), 'OMI-dontesek.json', guard);
  assert.deepEqual(writes.map(item => item.path), ['/projects/OMI-dontesek.json']);
});

test('an already obsolete publication is rejected before reading its artifact or opening a picker', async t => {
  const input = fixture();
  const current = lease();
  const read = t.mock.method(input.artifact, 'arrayBuffer');
  current.invalidate();
  await assert.rejects(preparePublicationArtifactWithBuildSidecar(input, current.assertCurrent), /Export source changed/);
  await assert.rejects(savePublicationArtifactWithBuildSidecar(input, current.assertCurrent), /Export source changed/);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(pickers.length, 0);
  assert.deepEqual(writes, []);
});

test('invalidation during sidecar preparation stops native delivery before the save picker', async t => {
  const input = fixture();
  const current = lease();
  const entered = deferred<void>();
  const release = deferred<void>();
  const originalRead = input.artifact.arrayBuffer.bind(input.artifact);
  t.mock.method(input.artifact, 'arrayBuffer', async () => {
    entered.resolve();
    await release.promise;
    return originalRead();
  });
  const saved = savePublicationArtifactWithBuildSidecar(input, current.assertCurrent);
  const rejected = assert.rejects(saved, /Export source changed/);
  await entered.promise;
  current.invalidate();
  release.resolve();
  await rejected;
  assert.equal(pickers.length, 0);
  assert.deepEqual(writes, []);
});

test('invalidation during native hashing rejects sidecar delivery before opening a picker', async t => {
  const input = fixture();
  const current = lease();
  const entered = deferred<void>();
  const release = deferred<void>();
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  t.mock.method(crypto.subtle, 'digest', async (...args: Parameters<typeof digest>) => {
    const result = digest(...args);
    entered.resolve();
    const [bytes] = await Promise.all([result, release.promise]);
    return bytes;
  });
  const saved = savePublicationArtifactWithBuildSidecar(input, current.assertCurrent);
  const rejected = assert.rejects(saved, /Export source changed/);
  try {
    await entered.promise;
    assert.equal(pickers.length, 0);
    current.invalidate();
  } finally {
    release.resolve();
  }
  await rejected;
  assert.equal(pickers.length, 0);
  assert.deepEqual(writes, []);
});

test('native hashing failure prevents delivery and a fresh export can recover', async t => {
  const input = fixture();
  const current = lease();
  const failure = new Error('Native SHA-256 unavailable');
  const digest = t.mock.method(crypto.subtle, 'digest', async () => { throw failure; });
  await assert.rejects(savePublicationArtifactWithBuildSidecar(input, current.assertCurrent), error => error === failure);
  assert.equal(pickers.length, 0);
  assert.deepEqual(writes, []);
  digest.mock.restore();
  const result = await savePublicationArtifactWithBuildSidecar(input, current.assertCurrent);
  assert.equal(result.delivery.saved, true);
  assert.equal(result.delivery.sidecarSaved, true);
  const manifest = JSON.parse(new TextDecoder().decode(files.get('/exports/article.pdf.omi-build.json')));
  assert.equal(verifyPublicationBuildArtifact(manifest, files.get('/exports/article.pdf')!), true);
});

test('native delivery retains the accepted Blob and filename during asynchronous hashing', async t => {
  const input = fixture();
  const acceptedBytes = new Uint8Array(await input.artifact.arrayBuffer());
  const entered = deferred<void>();
  const release = deferred<void>();
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  t.mock.method(crypto.subtle, 'digest', async (...args: Parameters<typeof digest>) => {
    const result = digest(...args);
    entered.resolve();
    const [bytes] = await Promise.all([result, release.promise]);
    return bytes;
  });
  const saved = savePublicationArtifactWithBuildSidecar(input);
  try {
    await entered.promise;
    input.artifact = new Blob(['%PDF-1.7\nReplacement\n%%EOF\n']);
    input.fileName = 'replacement.pdf';
  } finally {
    release.resolve();
  }
  const result = await saved;
  assert.equal(result.delivery.saved, true);
  assert.deepEqual(writes.map(item => item.path), ['/exports/article.pdf', '/exports/article.pdf.omi-build.json']);
  assert.deepEqual(files.get('/exports/article.pdf'), acceptedBytes);
  const manifest = JSON.parse(result.sidecarText);
  assert.equal(manifest.output.fileName, 'article.pdf');
  assert.equal(verifyPublicationBuildArtifact(manifest, files.get('/exports/article.pdf')!), true);
});

test('invalidation while native modules load prevents opening a stale save dialog', async () => {
  const current = lease();
  const input = fixture();
  const saved = saveExportBlobWithSidecar(input.artifact, input.fileName, '{}', 'article.pdf.omi-build.json', current.assertCurrent);
  current.invalidate();
  await assert.rejects(saved, /Export source changed/);
  assert.equal(pickers.length, 0);
  assert.deepEqual(writes, []);
});

test('a document change while choosing a path prevents artifact reads and writes', async t => {
  const current = lease();
  const input = fixture();
  const entered = deferred<void>();
  const selected = deferred<string | null>();
  const read = t.mock.method(input.artifact, 'arrayBuffer');
  selectPath = async () => { entered.resolve(); return selected.promise; };
  const saved = saveExportBlobWithSidecar(input.artifact, input.fileName, '{}', 'article.pdf.omi-build.json', current.assertCurrent);
  const rejected = assert.rejects(saved, /Export source changed/);
  await entered.promise;
  current.invalidate();
  selected.resolve('/exports/obsolete.pdf');
  await rejected;
  assert.equal(read.mock.callCount(), 0);
  assert.deepEqual(writes, []);
});

test('a source change during the final artifact read prevents the first native write', async t => {
  const current = lease();
  const input = fixture();
  const entered = deferred<void>();
  const release = deferred<void>();
  const originalRead = input.artifact.arrayBuffer.bind(input.artifact);
  t.mock.method(input.artifact, 'arrayBuffer', async () => {
    entered.resolve();
    await release.promise;
    return originalRead();
  });
  const saved = saveExportBlobWithSidecar(input.artifact, input.fileName, '{}', 'article.pdf.omi-build.json', current.assertCurrent);
  const rejected = assert.rejects(saved, /Export source changed/);
  await entered.promise;
  assert.equal(pickers.length, 1);
  current.invalidate();
  release.resolve();
  await rejected;
  assert.deepEqual(writes, []);
});

for (const platform of ['desktop', 'android'] as const) {
  test(`${platform} completes the accepted PDF and matching sidecar after the first write begins`, async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { userAgent: platform === 'android' ? 'Android' : 'Linux desktop' }, configurable: true,
    });
    const current = lease();
    const input = fixture();
    const artifactPath = platform === 'android' ? 'content://documents/selected-pdf' : '/exports/selected.pdf';
    const sidecarPath = platform === 'android' ? 'content://documents/selected-sidecar' : `${artifactPath}.omi-build.json`;
    selectPath = async ({ defaultPath }) => defaultPath === input.fileName ? artifactPath : sidecarPath;
    const entered = deferred<void>();
    const release = deferred<void>();
    beforeWrite = async path => {
      if (path === artifactPath) { entered.resolve(); await release.promise; }
    };
    const saved = savePublicationArtifactWithBuildSidecar(input, current.assertCurrent);
    await entered.promise;
    current.invalidate();
    release.resolve();
    const result = await saved;
    assert.deepEqual(writes.map(item => item.path), [artifactPath, sidecarPath]);
    assert.equal(pickers.length, platform === 'android' ? 2 : 1);
    assert.equal(result.delivery.saved, true);
    assert.equal(result.delivery.sidecarSaved, true);
    const manifest = JSON.parse(new TextDecoder().decode(files.get(sidecarPath)));
    assert.equal(manifest.id, result.buildId);
    assert.equal(manifest.manuscript.id, input.manuscript.id);
    assert.equal(manifest.manuscript.revisionId, input.manuscript.headRevisionId);
    assert.equal(verifyPublicationBuildArtifact(manifest, files.get(artifactPath)!), true);
    assert.equal(new TextDecoder().decode(files.get(sidecarPath)), result.sidecarText);
  });
}

test('cancelling the picker remains a cancellation even if the source changed while it was open', async t => {
  const current = lease();
  const input = fixture();
  const entered = deferred<void>();
  const selected = deferred<string | null>();
  const read = t.mock.method(input.artifact, 'arrayBuffer');
  selectPath = async () => { entered.resolve(); return selected.promise; };
  const saved = saveExportBlobWithSidecar(input.artifact, input.fileName, '{}', 'article.pdf.omi-build.json', current.assertCurrent);
  await entered.promise;
  current.invalidate();
  selected.resolve(null);
  assert.deepEqual(await saved, { saved: false, sidecarSaved: false });
  assert.equal(read.mock.callCount(), 0);
  assert.deepEqual(writes, []);
});

test('native review JSON cannot be written if approval expires while choosing a path', async () => {
  const current = lease();
  selectPath = async () => {
    current.invalidate();
    return '/exports/personal-pdf-input.json';
  };
  await assert.rejects(saveExportBlob(new Blob(['{}']), 'personal-pdf-input.json', current.assertCurrent), /Export source changed/);
  assert.equal(pickers.length, 1);
  assert.deepEqual(writes, []);
});
