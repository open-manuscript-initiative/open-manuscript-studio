import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { createPublicationBuildManifest, createPublicationBuildManifestAsync } from '../src/services/publicationBuildManifest.ts';
import { preparePublicationArtifactWithBuildSidecar } from '../src/services/publicationBuildSidecar.ts';
import { buildIssuePdfSliceAsync } from '../src/services/issuePdfSliceBuild.ts';
import {
  PublicationProvenanceBudgetError,
  PublicationProvenanceBudget,
  publicationProvenanceBudget,
} from '../src/services/publicationProvenanceBudget.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

const MiB = 1024 * 1024;
const capacity = (reason: 'busy' | 'size') => (error: unknown) =>
  error instanceof PublicationProvenanceBudgetError && error.reason === reason;
const sample = '%PDF-1.7\nárvíztűrő 😀\n%%EOF\n';

function fixture() {
  const manuscript = createVersionedTestManuscript();
  const profile = resolvePublicationProfile(manuscript);
  const artifact = new Blob([sample]);
  const output = { format: 'pdf-print' as const, mediaType: 'application/pdf', fileName: 'issue.pdf' };
  const generator = { applicationVersion: '1', renderer: 'test', rendererVersion: '1' };
  const input = {
    manuscript, profile, artifact, output, generator,
    rendererInput: { value: '<p>Árvíz 😀</p>', mediaType: 'text/html' },
    createdAt: '2026-12-12T10:00:00.000Z',
  };
  const parentBuild = createPublicationBuildManifest({ ...input, artifact: sample });
  return {
    input, parentBuild,
    sidecar: { ...input, ...output, ...generator },
    slice: {
      source: manuscript, profile, parentBuild, bytes: artifact, layoutKey: 'b'.repeat(64),
      firstPage: 1, lastPage: 2, pageCount: 2, rootSectionId: manuscript.sections[0]!.id,
      fileName: 'article.pdf', applicationVersion: '1',
    },
  };
}

test('a pending sidecar Blob read excludes parent, slice and direct builds before any competing read or hash', async t => {
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: MiB });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const { sidecar } = fixture();
  const { input, parentBuild, slice } = fixture();
  const gate = Promise.withResolvers<ArrayBuffer>();
  const original = await sidecar.artifact.arrayBuffer();
  t.mock.method(sidecar.artifact, 'arrayBuffer', () => gate.promise);
  const read = t.mock.method(input.artifact, 'arrayBuffer');
  const hash = t.mock.method(crypto.subtle, 'digest');
  const pending = preparePublicationArtifactWithBuildSidecar(sidecar);
  try {
    assert.equal(budget.activeBuilds, 1);
    assert.ok(budget.inputBytes > sidecar.artifact.size);
    await assert.rejects(createPublicationBuildManifestAsync(input), capacity('busy'));
    await assert.rejects(createPublicationBuildManifestAsync({ ...input, artifact: sample }), capacity('busy'));
    await assert.rejects(buildIssuePdfSliceAsync(slice), capacity('busy'));
    assert.equal(read.mock.callCount(), 0);
    assert.equal(hash.mock.callCount(), 0);
  } finally { gate.resolve(original); }
  await pending;
  assert.deepEqual(await createPublicationBuildManifestAsync(input), parentBuild);
  assert.equal((await buildIssuePdfSliceAsync(slice)).derivation.parentBuildId, parentBuild.id);
});

test('oversized Blobs are refused before reading, even for sidecar and slice exports', async t => {
  const { input, sidecar, slice } = fixture();
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: input.artifact.size - 1 });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const read = t.mock.method(input.artifact, 'arrayBuffer');
  await assert.rejects(preparePublicationArtifactWithBuildSidecar(sidecar), capacity('size'));
  await assert.rejects(buildIssuePdfSliceAsync(slice), capacity('size'));
  assert.equal(read.mock.callCount(), 0);
});

test('all five native inputs count once, including exact byte views, and overflow starts no digest', async t => {
  const { input, parentBuild } = fixture();
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  let total = 0, count = 0;
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, bytes: BufferSource) => {
    total += bytes.byteLength;
    count++;
    return digest(algorithm, bytes);
  });
  assert.deepEqual(await createPublicationBuildManifestAsync(input), parentBuild);
  assert.equal(count, 5);
  const exact = total;
  let budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: exact - 1 });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const read = t.mock.method(input.artifact, 'arrayBuffer');
  await assert.rejects(createPublicationBuildManifestAsync(input), capacity('size'));
  assert.equal(read.mock.callCount(), 0, 'even metadata overflow must reject before a Blob read');
  assert.equal(count, 5);
  budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: exact });
  const bytes = new TextEncoder().encode('xx' + sample + 'xx').subarray(2, -2);
  for (const artifact of [input.artifact, bytes, sample]) {
    assert.deepEqual(await createPublicationBuildManifestAsync({ ...input, artifact }), parentBuild);
  }
  assert.equal(total, 4 * exact);
});

test('failed or inconsistent reads and invalid slices release capacity before retry without hashing', async t => {
  const { input, parentBuild, slice } = fixture();
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: MiB });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const hash = t.mock.method(crypto.subtle, 'digest');
  const read = t.mock.method(input.artifact, 'arrayBuffer', async () => { throw new Error('Read failed'); });
  await assert.rejects(createPublicationBuildManifestAsync(input), /Read failed/);
  read.mock.mockImplementation(async () => new ArrayBuffer(1));
  await assert.rejects(createPublicationBuildManifestAsync(input), /artifact length/);
  read.mock.restore();
  await assert.rejects(buildIssuePdfSliceAsync({ ...slice, bytes: new Blob(['%PDF-no EOF']) }), /Invalid study PDF/);
  assert.equal(hash.mock.callCount(), 0);
  assert.deepEqual(await createPublicationBuildManifestAsync(input), parentBuild);
});

test('a pending read cannot alter the accepted metadata, Blob or renderer view', async t => {
  const { input, parentBuild } = fixture();
  const renderer = new TextEncoder().encode('xx' + input.rendererInput.value + 'xx').subarray(2, -2);
  const bytes = await input.artifact.arrayBuffer();
  const gate = Promise.withResolvers<ArrayBuffer>();
  const read = t.mock.method(input.artifact, 'arrayBuffer', () => gate.promise);
  const pending = createPublicationBuildManifestAsync({
    ...input, rendererInput: { value: renderer, mediaType: input.rendererInput.mediaType },
  });
  assert.equal(read.mock.callCount(), 1);
  renderer.fill(42);
  input.manuscript.title = 'Edited during Blob read';
  input.profile.id = 'changed profile';
  input.output.fileName = 'changed.pdf';
  input.generator.renderer = 'changed renderer';
  gate.resolve(bytes);
  assert.deepEqual(await pending, parentBuild);
});

test('a stale Blob read releases the exact reservation before native submission', async t => {
  const { input, parentBuild } = fixture();
  const gate = Promise.withResolvers<ArrayBuffer>();
  const bytes = await input.artifact.arrayBuffer();
  const read = t.mock.method(input.artifact, 'arrayBuffer', () => gate.promise);
  const hash = t.mock.method(crypto.subtle, 'digest');
  let current = true;
  const pending = createPublicationBuildManifestAsync(input, () => {
    if (!current) throw new Error('Processor changed');
  });
  current = false;
  gate.resolve(bytes);
  await assert.rejects(pending, /Processor changed/);
  assert.equal(hash.mock.callCount(), 0);
  assert.equal(publicationProvenanceBudget.activeBuilds, 0);
  assert.equal(publicationProvenanceBudget.inputBytes, 0);
  read.mock.restore();
  assert.deepEqual(await createPublicationBuildManifestAsync(input), parentBuild);
});

test('byte contention with a free slot rejects before reading and preserves the other reservation', async t => {
  const { input, parentBuild } = fixture();
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 2, maxInputBytes: MiB });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const occupied = budget.acquire();
  occupied.reserve(MiB - input.artifact.size);
  const read = t.mock.method(input.artifact, 'arrayBuffer');
  try {
    await assert.rejects(createPublicationBuildManifestAsync(input), capacity('busy'));
    assert.equal(read.mock.callCount(), 0);
    assert.equal(budget.activeBuilds, 1);
    assert.equal(budget.inputBytes, MiB - input.artifact.size);
  } finally { occupied.release(); }
  assert.deepEqual(await createPublicationBuildManifestAsync(input), parentBuild);
});

test('a fully reserved byte budget blocks preflight without adding a waiting job', () => {
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 2, maxInputBytes: 64 });
  const held = budget.acquire();
  held.reserve(64);
  assert.throws(() => budget.assertAvailable(), capacity('busy'));
  assert.throws(() => budget.acquire(), capacity('busy'));
  assert.equal(budget.activeBuilds, 1);
  held.release();
  budget.assertAvailable();
  assert.equal(budget.activeBuilds, 0);
});
