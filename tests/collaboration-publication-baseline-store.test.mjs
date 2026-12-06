import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mock, test } from 'node:test';

let stored = null;
let membership = null;
let revokeOnLoad = false;
let loads = 0;
mock.module(new URL('../server/dist/lib/prisma.js', import.meta.url).href, {
  namedExports: { prisma: { collaborationMember: {
    async findUnique({ where }) {
      return where.documentId_userId.documentId === 'document-a' && where.documentId_userId.userId === 'user-a' ? structuredClone(membership) : null;
    },
  }, collaborativePublicationBaseline: {
    async createMany({ data, skipDuplicates }) {
      assert.equal(skipDuplicates, true);
      if (stored) return { count: 0 };
      stored = structuredClone(data[0]);
      return { count: 1 };
    },
    async findUnique({ where }) {
      loads++;
      if (revokeOnLoad) membership.revokedAt = new Date();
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
const { readPublicationAuthority } = await import('../server/dist/services/publicationAuthorityService.js');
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

test('publication authority uses current membership before and after the baseline read', async () => {
  stored = null;
  revokeOnLoad = false;
  await store.initialize(baseline, Uint8Array.of(1));
  for (const role of ['OWNER', 'EDITOR']) {
    membership = { role, revokedAt: null, user: { status: 'ACTIVE' } };
    const before = Date.now();
    const result = await readPublicationAuthority('user-a', 'document-a');
    assert.equal(result.authority.accountId, 'user-a');
    assert.equal(result.authority.manuscriptId, 'document-a');
    assert.equal(result.authority.revisionId, baseline.revisionId);
    assert.equal(result.authority.baselineDigest, createHash('sha256').update(baseline.bytes).digest('hex'));
    assert.ok(result.authority.expiresAt >= before + 60000 && result.authority.expiresAt <= Date.now() + 60000);
    assert.deepEqual(Buffer.from(result.baselineBase64, 'base64'), baseline.bytes);
  }
  for (const denied of [
    null,
    { role: 'AUTHOR', revokedAt: null, user: { status: 'ACTIVE' } },
    { role: 'VIEWER', revokedAt: null, user: { status: 'ACTIVE' } },
    { role: 'OWNER', revokedAt: new Date(), user: { status: 'ACTIVE' } },
    { role: 'OWNER', revokedAt: null, user: { status: 'DISABLED' } },
  ]) {
    membership = denied;
    const before = loads;
    await assert.rejects(readPublicationAuthority('user-a', 'document-a'), { code: 'FORBIDDEN' });
    assert.equal(loads, before);
  }
  membership = { role: 'EDITOR', revokedAt: null, user: { status: 'ACTIVE' } };
  await assert.rejects(readPublicationAuthority('user-b', 'document-a'), { code: 'FORBIDDEN' });
  await assert.rejects(readPublicationAuthority('user-a', 'document-b'), { code: 'FORBIDDEN' });
  revokeOnLoad = true;
  await assert.rejects(readPublicationAuthority('user-a', 'document-a'), { code: 'FORBIDDEN' });
  revokeOnLoad = false;
  membership = { role: 'OWNER', revokedAt: null, user: { status: 'ACTIVE' } };
  stored = null;
  await assert.rejects(readPublicationAuthority('user-a', 'document-a'), { code: 'NOT_FOUND' });
});
