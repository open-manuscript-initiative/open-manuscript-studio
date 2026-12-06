import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mock, test } from 'node:test';

let stored = null;
mock.module(new URL('../server/dist/lib/prisma.js', import.meta.url).href, {
  namedExports: { prisma: { collaborativePublicationBaseline: {
    async createMany({ data, skipDuplicates }) {
      assert.equal(skipDuplicates, true);
      if (stored) return { count: 0 };
      stored = structuredClone(data[0]);
      return { count: 1 };
    },
    async findUnique({ where }) {
      return stored?.documentId === where.documentId ? structuredClone(stored) : null;
    },
    async updateMany({ where, data }) {
      if (!stored || Object.entries(where).some(([key, value]) => stored[key] !== value)) return { count: 0 };
      stored.state = new Uint8Array(data.state);
      stored.stateVersion += data.stateVersion.increment;
      return { count: 1 };
    },
  } } },
});
const { publicationBaselineStore: store } = await import('../server/dist/collaboration/publicationBaselineStore.js');
const baseline = { documentId: 'document-a', revisionId: 'revision-a', studyRoots: ['study-a'],
  bytes: Buffer.from(JSON.stringify({ format: 'omi:publication-baseline-bytes:1', manuscriptId: 'document-a', revisionId: 'revision-a', studyRoots: ['study-a'], state: { id: 'document-a', sections: [{ id: 'study-a' }] } })) };

test('publication persistence initializes once and compare-and-swap prevents stale overwrites', async () => {
  stored = null;
  assert.equal(await store.load(baseline.documentId), null);
  assert.equal(await store.initialize({ ...baseline, studyRoots: ['study-a', 'study-a'] }, Uint8Array.of(1)), false);
  assert.equal(await store.initialize(baseline, new Uint8Array()), false);
  assert.equal(await store.initialize({ ...baseline, bytes: Buffer.from('not JSON') }, Uint8Array.of(1)), false);
  assert.equal(await store.initialize({ ...baseline, documentId: 'other' }, Uint8Array.of(1)), false);
  assert.equal(await store.initialize({ ...baseline, revisionId: 'other' }, Uint8Array.of(1)), false);
  assert.equal(await store.initialize({ ...baseline, studyRoots: ['other'] }, Uint8Array.of(1)), false);
  assert.equal(await store.initialize(baseline, Uint8Array.of(1)), true);
  assert.equal(await store.initialize({ ...baseline, revisionId: 'replacement' }, Uint8Array.of(2)), false);
  const a = await store.load(baseline.documentId);
  const b = await store.load(baseline.documentId);
  assert.ok(a && b);
  assert.equal(a.revisionId, baseline.revisionId);
  assert.equal(a.baselineDigest, createHash('sha256').update(baseline.bytes).digest('hex'));
  assert.equal(a.stateVersion, 0);
  assert.deepEqual(a.state, Uint8Array.of(1));
  assert.equal(await store.saveState({ ...a, revisionId: 'wrong' }, Uint8Array.of(9)), false);
  assert.equal(await store.saveState({ ...a, baselineDigest: 'a'.repeat(64) }, Uint8Array.of(9)), false);
  assert.equal(await store.saveState(a, Uint8Array.of(3)), true);
  assert.equal(await store.saveState(b, Uint8Array.of(4)), false);
  const restored = await store.load(baseline.documentId);
  assert.equal(restored.stateVersion, 1);
  assert.deepEqual(restored.state, Uint8Array.of(3));
  assert.deepEqual(restored.bytes, new Uint8Array(baseline.bytes));
  restored.bytes[0] = 0;
  assert.deepEqual((await store.load(baseline.documentId)).bytes, new Uint8Array(baseline.bytes));
  stored.stateVersion = 2147483646;
  const last = await store.load(baseline.documentId);
  assert.equal(await store.saveState(last, Uint8Array.of(5)), true);
  const exhausted = await store.load(baseline.documentId);
  assert.equal(exhausted.stateVersion, 2147483647);
  assert.equal(await store.saveState(exhausted, Uint8Array.of(6)), false);
  stored.baselineDigest = 'b'.repeat(64);
  await assert.rejects(store.load(baseline.documentId), /Invalid stored publication baseline/);
});
