import assert from 'node:assert/strict';
import { setImmediate as nextTask } from 'node:timers/promises';
import test from 'node:test';

import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { ensureManuscriptRevisionStateDigests, getRevisionStateDigest } from '../src/model/revisionIntegrity.ts';
import { canonicalizeManuscriptState } from '../src/model/stateDigest.ts';
import { extractManuscriptState } from '../src/model/versioning.ts';
import {
  createPublicationBuildManifest,
  createPublicationBuildManifestAsync,
  type CreatePublicationBuildManifestInput,
} from '../src/services/publicationBuildManifest.ts';
import {
  PublicationProvenanceBudget,
  PublicationProvenanceBudgetError,
  publicationProvenanceBudget,
} from '../src/services/publicationProvenanceBudget.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

const encode = (value: string) => new TextEncoder().encode(value);
const byteLength = (value: string | Uint8Array) => typeof value === 'string' ? encode(value).byteLength : value.byteLength;
const budgetError = (reason: 'busy' | 'size') => (error: unknown) =>
  error instanceof PublicationProvenanceBudgetError && error.reason === reason;

function fixture(): CreatePublicationBuildManifestInput {
  const manuscript = ensureManuscriptRevisionStateDigests(createVersionedTestManuscript());
  const head = manuscript.revisionHistory.revisions[0]!;
  head.id = 'revision-async-fixture';
  manuscript.headRevisionId = head.id;
  manuscript.revisionHistory.headRevisionId = head.id;
  manuscript.revisionHistory.rootRevisionId = head.id;
  return {
    manuscript, profile: structuredClone(resolvePublicationProfile(manuscript)),
    artifact: encode('%PDF-1.7\nárvíztűrő 😀\n%%EOF\n'),
    rendererInput: { value: '<html><body>árvíztűrő 😀</body></html>', mediaType: 'text/html;charset=utf-8' },
    output: { format: 'pdf-print', mediaType: 'application/pdf', fileName: 'article.pdf' },
    generator: { applicationVersion: '1.0.0-rc.12', applicationBuild: '42', applicationCommit: 'abcdef123',
      renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' },
    createdAt: '2026-12-12T10:00:00.000Z',
  };
}

function nativeInputBytes(input: CreatePublicationBuildManifestInput): number {
  // Sorting JSON object keys does not change this fixture's encoded length.
  return byteLength(canonicalizeManuscriptState(input.manuscript.revisionHistory.revisions[0]!.snapshot.state)) +
    byteLength(canonicalizeManuscriptState(extractManuscriptState(input.manuscript))) +
    byteLength(JSON.stringify(input.profile)) + byteLength(input.artifact) +
    (input.rendererInput ? byteLength(input.rendererInput.value) : 0);
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test('admitted native jobs reserve exact bytes and retain the legacy call-time snapshot', async t => {
  const input = fixture();
  const bytes = input.artifact as Uint8Array;
  const padded = new Uint8Array(bytes.byteLength + 5);
  padded.set(bytes, 2);
  input.artifact = padded.subarray(2, padded.byteLength - 3);
  const expected = createPublicationBuildManifest(input);
  const total = nativeInputBytes(input);
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: total });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  const gate = deferred();
  const submitted: Uint8Array[] = [];
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, source: BufferSource) => {
    const digest = realDigest(algorithm, source);
    submitted.push(source as Uint8Array);
    return Promise.all([digest, gate.promise]).then(([result]) => result);
  });
  const pending = createPublicationBuildManifestAsync(input);
  try {
    assert.equal(submitted.length, 5, 'admission must not add an await before call-time native snapshots');
    assert.equal(budget.activeBuilds, 1);
    assert.equal(budget.inputBytes, total);
    assert.equal(submitted.reduce((sum, view) => sum + view.byteLength, 0), total);
    assert.equal(submitted[3]!.buffer, padded.buffer);
    assert.equal(submitted[3]!.byteOffset, 2);
    assert.equal(submitted[3]!.byteLength, bytes.byteLength);
    padded.fill(9);
    input.manuscript.title = 'Later working source';
    input.manuscript.revisionHistory.revisions[0]!.snapshot.state.title = 'Later committed source';
    input.profile.description += ' Later profile.';
  } finally { gate.resolve(); }
  const result = await pending;
  assert.deepEqual(result, expected);
  assert.equal(result.id, 'urn:omi:publication-build:sha256:2885505aa1578bfbc6bdbf15e206ac7fa7a4d85f2f344b19ba07c32b79ce6d60');
  assert.equal(budget.activeBuilds, 0);
  assert.equal(budget.inputBytes, 0);
});

test('slot contention rejects before accessing or canonicalizing the new manuscript', async t => {
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: 100_000 });
  const existing = budget.acquire();
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const input = fixture();
  let reads = 0;
  Object.defineProperty(input, 'manuscript', { get() { reads++; throw new Error('Unexpected manuscript traversal'); } });
  const digest = t.mock.method(crypto.subtle, 'digest', () => Promise.reject(new Error('Unexpected native job')));
  try {
    await assert.rejects(createPublicationBuildManifestAsync(input), budgetError('busy'));
    assert.equal(reads, 0);
    assert.equal(digest.mock.callCount(), 0);
    assert.equal(budget.activeBuilds, 1);
    assert.equal(budget.inputBytes, 0);
  } finally { existing.release(); }
});

test('raw byte preflight rejects before canonical traversal or any encoded allocation', async t => {
  const input = fixture();
  const rawBytes = byteLength(input.artifact) + byteLength(input.rendererInput!.value);
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: rawBytes - 1 });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const head = input.manuscript.revisionHistory.revisions[0]!;
  let traversals = 0;
  Object.defineProperty(head.snapshot.state, 'sections', {
    enumerable: true, get() { traversals++; throw new Error('Unexpected canonical traversal'); },
  });
  const encoding = t.mock.method(TextEncoder.prototype, 'encode', () => { throw new Error('Unexpected encoded allocation'); });
  const digest = t.mock.method(crypto.subtle, 'digest', () => Promise.reject(new Error('Unexpected native job')));
  await assert.rejects(createPublicationBuildManifestAsync(input), budgetError('size'));
  assert.equal(traversals, 0);
  assert.equal(encoding.mock.callCount(), 0);
  assert.equal(digest.mock.callCount(), 0);
  assert.equal(budget.activeBuilds, 0);
  assert.equal(budget.inputBytes, 0);
});

test('canonical metadata is reserved before its UTF-8 allocation', async t => {
  const input = fixture();
  const headText = canonicalizeManuscriptState(input.manuscript.revisionHistory.revisions[0]!.snapshot.state);
  const rawBytes = byteLength(input.artifact) + byteLength(input.rendererInput!.value);
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: rawBytes + byteLength(headText) - 1 });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const encoded: string[] = [];
  const originalEncode = TextEncoder.prototype.encode;
  t.mock.method(TextEncoder.prototype, 'encode', function(this: TextEncoder, value = '') {
    encoded.push(value);
    return originalEncode.call(this, value);
  });
  const digest = t.mock.method(crypto.subtle, 'digest', () => Promise.reject(new Error('Unexpected native job')));
  await assert.rejects(createPublicationBuildManifestAsync(input), budgetError('size'));
  assert.equal(encoded.includes(headText), false);
  assert.equal(digest.mock.callCount(), 0);
  assert.equal(budget.activeBuilds, 0);
  assert.equal(budget.inputBytes, 0);
});

test('overlapping native input reservations reject excess bytes without leaking the second slot', async t => {
  const input = fixture();
  const total = nativeInputBytes(input);
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 2, maxInputBytes: 2 * total - 1 });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const gate = deferred();
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  let jobs = 0;
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, source: BufferSource) => {
    const digest = realDigest(algorithm, source);
    jobs++;
    return Promise.all([digest, gate.promise]).then(([result]) => result);
  });
  const first = createPublicationBuildManifestAsync(input);
  try {
    await assert.rejects(createPublicationBuildManifestAsync(fixture()), budgetError('busy'));
    assert.equal(jobs, 5);
    assert.equal(budget.activeBuilds, 1);
    assert.equal(budget.inputBytes, total);
  } finally { gate.resolve(); }
  await first;
  assert.equal(budget.activeBuilds, 0);
  assert.equal(budget.inputBytes, 0);
  await createPublicationBuildManifestAsync(fixture());
  assert.equal(jobs, 10);
  assert.equal(budget.inputBytes, 0);
});

test('native failure reports promptly but holds all reserved bytes until every sibling settles', async t => {
  const input = fixture();
  const total = nativeInputBytes(input);
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: total });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const failure = new Error('Native metadata hash failed');
  const gates = Array.from({ length: 4 }, deferred);
  const held: Promise<ArrayBuffer>[] = [];
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  let jobs = 0;
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, source: BufferSource) => {
    const index = jobs++;
    if (index === 0) return Promise.reject(failure);
    const digest = realDigest(algorithm, source);
    if (index >= 5) return digest;
    const pending = Promise.all([digest, gates[index - 1]!.promise]).then(([result]) => result);
    held.push(pending);
    return pending;
  });
  try {
    await assert.rejects(createPublicationBuildManifestAsync(input), error => error === failure);
    assert.equal(jobs, 5);
    assert.equal(budget.activeBuilds, 1);
    assert.equal(budget.inputBytes, total);
    await assert.rejects(createPublicationBuildManifestAsync(fixture()), budgetError('busy'));
    assert.equal(jobs, 5);
    for (const gate of gates.slice(0, 3)) gate.resolve();
    await Promise.all(held.slice(0, 3));
    assert.equal(budget.activeBuilds, 1, 'one native snapshot is still held');
    assert.equal(budget.inputBytes, total);
  } finally { for (const gate of gates) gate.resolve(); }
  await Promise.all(held);
  await nextTask();
  assert.equal(budget.activeBuilds, 0);
  assert.equal(budget.inputBytes, 0);
  await createPublicationBuildManifestAsync(fixture());
  assert.equal(jobs, 10);
  assert.equal(budget.activeBuilds, 0);
});

test('two failed builds drain independently and released capacity permits an explicit new build', async t => {
  const total = nativeInputBytes(fixture());
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 2, maxInputBytes: total * 2 });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const gates = [deferred(), deferred()];
  const held: Promise<ArrayBuffer>[][] = [[], []];
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  const failures = [new Error('First native failure'), new Error('Second native failure')];
  let jobs = 0;
  t.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, source: BufferSource) => {
    const index = jobs++;
    const group = Math.floor(index / 5);
    if (index === 0 || index === 5) return Promise.reject(failures[group]);
    const digest = realDigest(algorithm, source);
    if (group > 1) return digest;
    const pending = Promise.all([digest, gates[group]!.promise]).then(([result]) => result);
    held[group]!.push(pending);
    return pending;
  });
  try {
    await assert.rejects(createPublicationBuildManifestAsync(fixture()), error => error === failures[0]);
    await assert.rejects(createPublicationBuildManifestAsync(fixture()), error => error === failures[1]);
    assert.equal(budget.activeBuilds, 2);
    assert.equal(budget.inputBytes, total * 2);
    await assert.rejects(createPublicationBuildManifestAsync(fixture()), budgetError('busy'));
    assert.equal(jobs, 10);
    gates[0]!.resolve();
    await Promise.all(held[0]!);
    await nextTask();
    assert.equal(budget.activeBuilds, 1);
    assert.equal(budget.inputBytes, total);
    await createPublicationBuildManifestAsync(fixture());
    assert.equal(jobs, 15);
    assert.equal(budget.activeBuilds, 1);
    assert.equal(budget.inputBytes, total);
  } finally { for (const gate of gates) gate.resolve(); }
  await Promise.all(held.flat());
  await nextTask();
  assert.equal(budget.activeBuilds, 0);
  assert.equal(budget.inputBytes, 0);
});

test('preparation failures release both slots and partial byte reservations without native work', async t => {
  const cases: Array<[string, RegExp, (input: CreatePublicationBuildManifestInput) => void]> = [
    ['missing head', /requires committed head/, input => { input.manuscript.headRevisionId = 'missing'; }],
    ['unsupported declaration', /state digest is unsupported/, input => {
      Object.assign(getRevisionStateDigest(input.manuscript.revisionHistory.revisions[0]!)!, { algorithm: 'sha1' });
    }],
    ['invalid metadata', /fileName must not be empty/, input => { input.output.fileName = ''; }],
    ['invalid late profile', /non-finite/, input => { Reflect.set(input.profile, 'invalidNumber', NaN); }],
  ];
  for (const [name, message, change] of cases) {
    await t.test(name, async child => {
      const input = fixture();
      change(input);
      const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: 100_000 });
      child.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
      const digest = child.mock.method(crypto.subtle, 'digest', () => Promise.reject(new Error('Unexpected native job')));
      await assert.rejects(createPublicationBuildManifestAsync(input), message);
      assert.equal(digest.mock.callCount(), 0);
      assert.equal(budget.activeBuilds, 0);
      assert.equal(budget.inputBytes, 0);
    });
  }
});

test('an already stale caller is rejected before acquiring admission', async t => {
  const input = fixture();
  const reason = new Error('Export document changed');
  const acquire = t.mock.method(publicationProvenanceBudget, 'acquire', () => { throw new Error('Unexpected admission'); });
  await assert.rejects(createPublicationBuildManifestAsync(input, () => { throw reason; }), error => error === reason);
  assert.equal(acquire.mock.callCount(), 0);
});

test('a present renderer input with missing bytes is rejected instead of silently omitting its evidence', async t => {
  const input = fixture();
  Reflect.set(input.rendererInput!, 'value', undefined);
  const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: 100_000 });
  t.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
  const digest = t.mock.method(crypto.subtle, 'digest', () => Promise.reject(new Error('Unexpected native job')));
  assert.throws(() => createPublicationBuildManifest(input), TypeError);
  await assert.rejects(createPublicationBuildManifestAsync(input), TypeError);
  assert.equal(digest.mock.callCount(), 0);
  assert.equal(budget.activeBuilds, 0);
  assert.equal(budget.inputBytes, 0);
});

test('growing length-tracking raw inputs preserves their captured ranges and byte reservations', async t => {
  const cases = [
    ['artifact', 'canonicalization'], ['artifact', 'native submission'],
    ['renderer', 'canonicalization'], ['renderer', 'native submission'],
  ] as const;
  for (const [target, phase] of cases) {
    await t.test(`${target} during ${phase}`, async child => {
      const input = fixture();
      const original = target === 'artifact' ? input.artifact as Uint8Array : encode(input.rendererInput!.value as string);
      const buffer = new ArrayBuffer(original.byteLength + 2, { maxByteLength: original.byteLength + 66 });
      const tracked = new Uint8Array(buffer, 2);
      tracked.set(original);
      if (target === 'artifact') input.artifact = tracked;
      else input.rendererInput!.value = tracked;
      const expected = createPublicationBuildManifest(input);
      const total = nativeInputBytes(input);
      const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: total });
      child.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
      const grow = () => { buffer.resize(buffer.maxByteLength); };
      if (phase === 'canonicalization') {
        const state = input.manuscript.revisionHistory.revisions[0]!.snapshot.state;
        const title = state.title;
        Object.defineProperty(state, 'title', { enumerable: true, get() { grow(); return title; } });
      }
      const realDigest = crypto.subtle.digest.bind(crypto.subtle);
      const submitted: Uint8Array[] = [];
      child.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, source: BufferSource) => {
        const digest = realDigest(algorithm, source);
        submitted.push(source as Uint8Array);
        if (phase === 'native submission' && submitted.length === 1) grow();
        return digest;
      });
      const actual = await createPublicationBuildManifestAsync(input);
      const submittedView = submitted[target === 'artifact' ? 3 : 4]!;
      assert.ok(tracked.byteLength > original.byteLength);
      assert.equal(submittedView.buffer, buffer);
      assert.equal(submittedView.byteOffset, 2);
      assert.equal(submittedView.byteLength, original.byteLength);
      assert.deepEqual(actual, expected);
      assert.equal(budget.inputBytes, 0);
      assert.equal(budget.activeBuilds, 0);
    });
  }
});

test('shrinking captured raw views fails before their native submission and drains metadata snapshots', async t => {
  for (const target of ['artifact', 'renderer'] as const) {
    await t.test(target, async child => {
      const input = fixture();
      const original = target === 'artifact' ? input.artifact as Uint8Array : encode(input.rendererInput!.value as string);
      const buffer = new ArrayBuffer(original.byteLength + 2, { maxByteLength: original.byteLength + 66 });
      const tracked = new Uint8Array(buffer, 2);
      tracked.set(original);
      if (target === 'artifact') input.artifact = tracked;
      else input.rendererInput!.value = tracked;
      const total = nativeInputBytes(input);
      const budget = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: total });
      child.mock.method(publicationProvenanceBudget, 'acquire', () => budget.acquire());
      const gate = deferred();
      const realDigest = crypto.subtle.digest.bind(crypto.subtle);
      const held: Promise<ArrayBuffer>[] = [];
      child.mock.method(crypto.subtle, 'digest', (algorithm: AlgorithmIdentifier, source: BufferSource) => {
        const digest = realDigest(algorithm, source);
        const pending = Promise.all([digest, gate.promise]).then(([result]) => result);
        held.push(pending);
        if (held.length === 1) buffer.resize(0);
        return pending;
      });
      try {
        await assert.rejects(createPublicationBuildManifestAsync(input), /input changed size before hashing/);
        assert.equal(held.length, 4, 'the shrunken raw view must not reach WebCrypto');
        assert.equal(budget.activeBuilds, 1);
        assert.equal(budget.inputBytes, total);
        await assert.rejects(createPublicationBuildManifestAsync(fixture()), budgetError('busy'));
        assert.equal(held.length, 4);
      } finally { gate.resolve(); }
      await Promise.all(held);
      await nextTask();
      assert.equal(budget.activeBuilds, 0);
      assert.equal(budget.inputBytes, 0);
      await createPublicationBuildManifestAsync(fixture());
      assert.equal(budget.activeBuilds, 0);
    });
  }
});
