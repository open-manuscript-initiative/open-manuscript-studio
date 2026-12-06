import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { publicationRevisionAuthority, preparePublicationUpdate } from '../server/dist/collaboration/publicationUpdatePolicy.js';
const requireServer = createRequire(new URL('../server/package.json', import.meta.url));
const Y = await import(new URL('file://' + requireServer.resolve('yjs').replace(/yjs\.cjs$/, 'yjs.mjs')).href);
const manifestRoot = 'omi:publication-metadata:v1';
const stylesRoot = 'omi:publication-style-properties:v1';
const baseline = { documentId: 'document-a', revisionId: 'revision-a', studyRoots: ['study-a'], bytes: Buffer.from('accepted baseline') };
const evidence = { principalId: 'editor-a', documentId: baseline.documentId, role: 'EDITOR', revoked: false, expiresAt: 2000 };
const now = 1000;

test('publication authority derives digest from server bytes and denies unauthorized principals', () => {
  const authority = publicationRevisionAuthority(baseline, evidence, 'editor-a', now);
  assert.ok(authority);
  assert.equal(authority.baselineDigest, createHash('sha256').update(baseline.bytes).digest('hex'));
  assert.equal(authority.accountId, 'editor-a');
  for (const denied of [
    null, { ...evidence, role: 'VIEWER' }, { ...evidence, role: 'AUTHOR' },
    { ...evidence, revoked: true }, { ...evidence, expiresAt: now },
    { ...evidence, documentId: 'other' }, { ...evidence, deniedActions: ['edit-metadata'] },
  ]) assert.equal(publicationRevisionAuthority(baseline, denied, 'editor-a', now), null);
  assert.equal(publicationRevisionAuthority(baseline, evidence, 'other', now), null);
});

test('server publication preflight isolates candidates, rejects manifest changes and stale state', () => {
  const current = new Y.Doc(), replica = new Y.Doc();
  const validate = doc => {
    const styles = doc.share.has(stylesRoot) ? doc.getMap(stylesRoot) : null;
    return !styles || [...styles].every(([key, value]) => key === 'fontSize' && typeof value === 'number' && value > 0);
  };
  const proposal = (mutate) => {
    const fork = new Y.Doc();
    try {
      Y.applyUpdate(fork, Y.encodeStateAsUpdate(current));
      const vector = Y.encodeStateVector(fork);
      mutate(fork);
      return Y.encodeStateAsUpdate(fork, vector);
    } finally { fork.destroy(); }
  };
  const check = (update, access = evidence, validator = validate) =>
    preparePublicationUpdate(current, update, baseline, access, 'editor-a', validator, now);
  try {
    current.getXmlFragment('study-a').insert(0, [new Y.XmlElement('paragraph')]);
    current.getMap(manifestRoot).set('schema', 'omi:collaborative-publication:1');
    current.getMap(manifestRoot).set('baselineRevisionId', baseline.revisionId);
    const before = Y.encodeStateAsUpdate(current);
    const update = proposal(doc => doc.getMap(stylesRoot).set('fontSize', 12));
    const accepted = check(update);
    assert.equal(accepted.decision, 'allowed');
    assert.equal(accepted.isCurrent(), true);
    assert.equal(check(update, { ...evidence, role: 'VIEWER' }).decision, 'forbidden');
    assert.equal(check(proposal(doc => doc.getMap(manifestRoot).set('baselineRevisionId', 'forged'))).decision, 'manifest-changed');
    assert.equal(check(proposal(doc => doc.getMap('unknown-root').set('key', true))).decision, 'invalid-roots');
    assert.equal(check(proposal(doc => doc.getMap(stylesRoot).set('fontSize', -1))).decision, 'invalid-projection');
    assert.equal(check(Uint8Array.from([255])).decision, 'invalid-update');
    assert.equal(check(new Uint8Array(8 * 1024 * 1024 + 1)).decision, 'oversized');
    assert.deepEqual(Y.encodeStateAsUpdate(current), before);
    Y.applyUpdate(replica, before);
    Y.applyUpdate(replica, update);
    assert.equal(replica.getMap(stylesRoot).get('fontSize'), 12);
    Y.applyUpdate(current, update);
    assert.equal(accepted.isCurrent(), false);
  } finally { current.destroy(); replica.destroy(); }
});
