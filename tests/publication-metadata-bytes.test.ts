import assert from 'node:assert/strict';
import test from 'node:test';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { canonicalizeManuscriptState } from '../src/model/stateDigest.ts';
import { extractManuscriptState } from '../src/model/versioning.ts';
import { createPublicationBuildManifest, createPublicationBuildManifestAsync } from '../src/services/publicationBuildManifest.ts';
import { capturePublicationMetadataBytes } from '../src/services/publicationMetadataBytes.ts';
import {
  publicationProvenanceBudget, PublicationProvenanceBudget, PublicationProvenanceBudgetError,
} from '../src/services/publicationProvenanceBudget.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

const sample = '%PDF-1.7\nárvíztűrő 😀\n%%EOF';
const long = 'a'.repeat(8191) + '😀' + '\u0000\u001f"\\\b\f\n\r\t\ud800x\udfff漢Ő'.repeat(4000);
const bytes = (text: string) => new TextEncoder().encode(text);

function fixture() {
  const manuscript = createVersionedTestManuscript();
  const head = manuscript.revisionHistory.revisions[0]!;
  const input = {
    artifact: new Blob([sample]), manuscript, profile: structuredClone(resolvePublicationProfile(manuscript)),
    output: { format: 'pdf-print' as const, mediaType: 'application/pdf', fileName: 'issue.pdf' },
    generator: { applicationVersion: '1', renderer: 'test', rendererVersion: '1' },
    createdAt: '2026-12-12T10:00:00.000Z',
  };
  return { head, input };
}

test('chunked state and profile bytes match legacy JSON across every UTF-16 unit and split escapes', async t => {
  const { input, head } = fixture();
  const { manuscript, profile } = input;
  const units = Array.from({ length: 65536 }, (_, i) => String.fromCharCode(i)).join('');
  manuscript.sections[0]!.blocks[0]!.content = long + units;
  Object.assign(manuscript, { extras: { [long]: [null, true, false, -0, 1e-22, { ['__proto__']: 'test' }] } });
  Object.assign(profile, { [units]: long, extras: { visual: { kind: 'image', assetId: 'other', src: long } } });
  head.snapshot.state = extractManuscriptState(manuscript);
  const expected = createPublicationBuildManifest({ ...input, artifact: sample });
  const expectedState = bytes(canonicalizeManuscriptState(head.snapshot.state));
  const stringify = JSON.stringify;
  let largestString = 0;
  t.mock.method(JSON, 'stringify', (value: unknown) => {
    if (typeof value === 'string') largestString = Math.max(largestString, value.length);
    return stringify(value);
  });
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  const calls: Uint8Array[] = [];
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, source: BufferSource) => {
    calls.push(source as Uint8Array);
    return realDigest(algorithm, source);
  });
  const actual = await createPublicationBuildManifestAsync(input);
  assert.deepEqual(actual, expected);
  assert.equal(largestString, 8192, 'escape keys and values only in bounded pieces');
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[0], expectedState);
  assert.equal(calls[0]!.buffer, calls[1]!.buffer, 'two native jobs can use one identical JS buffer');
});

test('working projection preserves portable scalar conversion and only excludes real block previews', async () => {
  const { input, head } = fixture();
  const { manuscript, profile } = input;
  const preview = { kind: 'image' as const, assetId: 'asset-1', src: long, mediaType: 'image/png', fileName: 'a.png', alt: 'A' };
  const nested = { id: 'nested', type: 'image', content: '', visual: preview };
  manuscript.sections[0]!.blocks[0]!.children = [nested];
  Object.assign(manuscript, {
    authors: [{ name: 'legacy' }], tombstones: undefined,
    extras: { visual: { ...preview }, omitted: Symbol(), values: [undefined, Symbol(), NaN, Infinity, () => 1] },
  });
  head.snapshot.state = extractManuscriptState(manuscript);
  preview.src = 'blob:later-editor-preview';
  const reservation = publicationProvenanceBudget.acquire();
  try {
    const { committedBytes, workingBytes } = capturePublicationMetadataBytes(head.snapshot.state, manuscript, profile, reservation);
    assert.deepEqual(committedBytes, bytes(canonicalizeManuscriptState(extractManuscriptState(manuscript))));
    assert.equal(committedBytes, workingBytes);
    assert.equal(JSON.parse(new TextDecoder().decode(workingBytes)).extras.visual.src, long);
  } finally { reservation.release(); }
  assert.deepEqual(await createPublicationBuildManifestAsync(input),
    createPublicationBuildManifest({ ...input, artifact: sample }));
});

for (const position of ['start', 'middle', 'end'] as const) {
  test(`a same-length working edit at the ${position} of a multi-chunk block still requires a checkpoint`, async t => {
    const { input, head } = fixture();
    const block = input.manuscript.sections[0]!.blocks[0]!;
    block.content = 'a'.repeat(8192 * 5 + 2);
    head.snapshot.state = extractManuscriptState(input.manuscript);
    const index = position === 'start' ? 0 : position === 'end' ? block.content.length - 1 : 16385;
    block.content = block.content.slice(0, index) + 'b' + block.content.slice(index + 1);
    const digest = t.mock.method(crypto.subtle, 'digest');
    await assert.rejects(createPublicationBuildManifestAsync(input), /requires a checkpoint/);
    const calls = digest.mock.calls;
    assert.equal(calls.length, 4);
    assert.deepEqual(calls[0]!.arguments[1], bytes(canonicalizeManuscriptState(head.snapshot.state)));
    assert.deepEqual(calls[1]!.arguments[1], bytes(canonicalizeManuscriptState(extractManuscriptState(input.manuscript))));
    assert.equal(publicationProvenanceBudget.inputBytes, 0);
  });
}

for (const source of ['committed', 'working', 'profile'] as const) {
  test(`${source} overflow stops traversal before later fields, UTF-8 allocation, Blob reads and hashes`, async t => {
    const { input, head } = fixture();
    const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: 32 * 1024 });
    t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
    const container = source === 'committed' ? head.snapshot.state.sections[0]!.blocks[0]!
      : source === 'working' ? input.manuscript.sections[0]!.blocks[0]! : input.profile;
    let reads = 0;
    Object.assign(container, { large: long });
    Object.defineProperty(container, 'tail', { enumerable: true, get() { reads++; return 'unreachable'; } });
    const blob = t.mock.method(input.artifact, 'arrayBuffer');
    const digest = t.mock.method(crypto.subtle, 'digest');
    const encode = t.mock.method(TextEncoder.prototype, 'encode');
    const encodeInto = t.mock.method(TextEncoder.prototype, 'encodeInto');
    await assert.rejects(createPublicationBuildManifestAsync(input),
      error => error instanceof PublicationProvenanceBudgetError && error.reason === 'size');
    assert.equal(reads, 0);
    for (const method of [blob, digest, encode, encodeInto]) assert.equal(method.mock.callCount(), 0);
    assert.equal(budget.inputBytes, 0);
    assert.equal(budget.activeBuilds, 0);
    await createPublicationBuildManifestAsync(fixture().input);
  });
}

test('both matching states are charged, with a precise one-byte denial and release under contention', async t => {
  const { input, head } = fixture();
  input.manuscript.abstract = long;
  head.snapshot.state = extractManuscriptState(input.manuscript);
  const expected = createPublicationBuildManifest({ ...input, artifact: sample });
  const total = 2 * bytes(canonicalizeManuscriptState(head.snapshot.state)).length +
    bytes(JSON.stringify(input.profile)).length + input.artifact.size;
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 2, maxInputBytes: total });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const held = budget.acquire();
  held.reserve(1);
  const read = t.mock.method(input.artifact, 'arrayBuffer');
  const encode = t.mock.method(TextEncoder.prototype, 'encodeInto');
  try {
    await assert.rejects(createPublicationBuildManifestAsync(input),
      error => error instanceof PublicationProvenanceBudgetError && error.reason === 'busy');
    assert.equal(read.mock.callCount(), 0);
    assert.equal(encode.mock.callCount(), 0);
    assert.equal(budget.inputBytes, 1);
    assert.equal(budget.activeBuilds, 1);
  } finally { held.release(); }
  const pending = createPublicationBuildManifestAsync(input);
  assert.equal(budget.inputBytes, total);
  assert.deepEqual(await pending, expected);
  assert.equal(budget.inputBytes, 0);
  assert.equal(budget.activeBuilds, 0);
});

test('failed encoding or invalid structures release before any artifact read', async t => {
  const { input, head } = fixture();
  const read = t.mock.method(input.artifact, 'arrayBuffer');
  const encoding = t.mock.method(TextEncoder.prototype, 'encodeInto', () => ({ read: 0, written: 0 }));
  await assert.rejects(createPublicationBuildManifestAsync(input), /Incomplete publication metadata/);
  encoding.mock.restore();
  Reflect.deleteProperty(head.snapshot.state.sections[0]!, 'blocks');
  await assert.rejects(createPublicationBuildManifestAsync(input), /Missing manuscript/);
  head.snapshot.state = extractManuscriptState(input.manuscript);
  Object.assign(input.manuscript, { extra: BigInt(1) });
  await assert.rejects(createPublicationBuildManifestAsync(input), /BigInt/);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(publicationProvenanceBudget.activeBuilds, 0);
  assert.equal(publicationProvenanceBudget.inputBytes, 0);
});
