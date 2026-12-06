import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertNoInvalidRevisionStateDigests,
  ensureManuscriptRevisionStateDigests,
  getRevisionStateDigest,
  inspectRevisionHistoryIntegrity,
} from '../src/model/revisionIntegrity.ts';
import {
  calculateManuscriptStateDigestValue,
  canonicalizeManuscriptState,
  sha256HexSync,
} from '../src/model/stateDigest.ts';
import {
  commitManuscriptRevision,
  extractManuscriptState,
} from '../src/model/versioning.ts';
import type { OmiManuscript, OmiManuscriptState } from '../src/types/omi.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

test('synchronous SHA-256 matches the standard abc test vector', () => {
  assert.equal(
    sha256HexSync(new TextEncoder().encode('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('canonical manuscript JSON is independent from object insertion order', () => {
  const state = extractManuscriptState(createVersionedTestManuscript());
  const reversed = Object.fromEntries(
    Object.entries(state).reverse(),
  ) as unknown as OmiManuscriptState;

  assert.equal(
    canonicalizeManuscriptState(state),
    canonicalizeManuscriptState(reversed),
  );
  assert.equal(
    calculateManuscriptStateDigestValue(state),
    calculateManuscriptStateDigestValue(reversed),
  );
});

test('semantic collection order and content changes alter the state digest', () => {
  const state = extractManuscriptState(createVersionedTestManuscript());
  const reordered: OmiManuscriptState = {
    ...state,
    keywords: [...state.keywords].reverse(),
  };
  const retitled: OmiManuscriptState = {
    ...state,
    title: `${state.title} revised`,
  };

  const original = calculateManuscriptStateDigestValue(state);
  assert.notEqual(calculateManuscriptStateDigestValue(reordered), original);
  assert.notEqual(calculateManuscriptStateDigestValue(retitled), original);
});

test('asset-backed authoring preview data is excluded from canonical state', () => {
  const state = extractManuscriptState(createVersionedTestManuscript());
  const baseImage = {
    id: 'figure-block',
    type: 'image',
    content: '',
    visual: {
      kind: 'image' as const,
      assetId: 'asset-1',
      src: '',
      mediaType: 'image/png',
      fileName: 'figure.png',
      alt: 'A figure',
    },
  };
  const withoutPreview: OmiManuscriptState = {
    ...state,
    sections: state.sections.map((section, index) =>
      index === 0
        ? { ...section, blocks: [...section.blocks, baseImage] }
        : section,
    ),
  };
  const withLegacyPreview: OmiManuscriptState = {
    ...withoutPreview,
    sections: withoutPreview.sections.map((section, index) =>
      index === 0
        ? {
            ...section,
            blocks: section.blocks.map((block) =>
              block.id === 'figure-block' && block.visual?.kind === 'image'
                ? {
                    ...block,
                    visual: {
                      ...block.visual,
                      src: 'data:image/png;base64,ZmFrZS1wcmV2aWV3',
                    },
                  }
                : block,
            ),
          }
        : section,
    ),
  };

  assert.equal(
    calculateManuscriptStateDigestValue(withoutPreview),
    calculateManuscriptStateDigestValue(withLegacyPreview),
  );
});

test('missing digest evidence is backfilled for every committed revision', () => {
  const initial = createVersionedTestManuscript();
  const enrichedInitial = ensureManuscriptRevisionStateDigests(initial);
  const firstDigest = getRevisionStateDigest(
    enrichedInitial.revisionHistory.revisions[0]!,
  );
  assert.ok(firstDigest);

  const nextState: OmiManuscriptState = {
    ...extractManuscriptState(enrichedInitial),
    title: 'Digest-aware manuscript',
  };
  const committed = commitManuscriptRevision(enrichedInitial, nextState, {
    summary: 'Changed title',
    timestamp: '2026-08-07T12:10:00.000Z',
    events: [
      {
        operation: 'manuscript.title.set',
        targetId: initial.id,
        path: '/title',
        previousValue: initial.title,
        nextValue: nextState.title,
      },
    ],
  });

  assert.equal(
    getRevisionStateDigest(committed.revisionHistory.revisions.at(-1)!),
    undefined,
  );

  const enriched = ensureManuscriptRevisionStateDigests(committed);
  const integrity = inspectRevisionHistoryIntegrity(enriched.revisionHistory);
  assert.equal(integrity.summary.total, 2);
  assert.equal(integrity.summary.verified, 2);
  assert.equal(integrity.summary.missing, 0);
  assert.equal(
    getRevisionStateDigest(enriched.revisionHistory.revisions[0]!)?.value,
    firstDigest.value,
  );
});

test('declared digest mismatches are reported and never overwritten', () => {
  const enriched = ensureManuscriptRevisionStateDigests(
    createVersionedTestManuscript(),
  );
  const revision = enriched.revisionHistory.revisions[0]!;
  const digest = getRevisionStateDigest(revision)!;
  const tampered: OmiManuscript = {
    ...enriched,
    revisionHistory: {
      ...enriched.revisionHistory,
      revisions: [
        {
          ...revision,
          stateDigest: {
            ...digest,
            value: '0'.repeat(64),
          },
        } as typeof revision,
      ],
    },
  };

  const unchanged = ensureManuscriptRevisionStateDigests(tampered);
  assert.equal(unchanged, tampered);
  const integrity = inspectRevisionHistoryIntegrity(tampered.revisionHistory);
  assert.equal(integrity.summary.mismatch, 1);
  assert.throws(
    () => assertNoInvalidRevisionStateDigests(tampered),
    /integrity verification failed/i,
  );
});

test('publication baseline bytes bind canonical state to document and revision', async () => {
  const { encodePublicationBaseline, verifyPublicationBaselineBytes } = await import('../src/workspace/collaborativePublicationBaselineBytes.ts');
  const { createHash } = await import('node:crypto');
  const manuscript = createVersionedTestManuscript();
  const state = extractManuscriptState(manuscript);
  const bytes = encodePublicationBaseline(state, manuscript.headRevisionId);
  const expected = {
    manuscriptId: state.id, revisionId: manuscript.headRevisionId,
    schema: 'omi:collaborative-publication:1', studyRoots: ['section-one'],
    baselineDigest: createHash('sha256').update(bytes).digest('hex'),
  };
  assert.equal(sha256HexSync(bytes), expected.baselineDigest);
  const loaded = verifyPublicationBaselineBytes(bytes, expected);
  assert.ok(loaded);
  assert.equal(loaded.readState().title, state.title);
  const copy = loaded.readState();
  copy.title = 'Tampered';
  assert.equal(loaded.readState().title, state.title);
  const reversed = Object.fromEntries(Object.entries(state).reverse()) as unknown as OmiManuscriptState;
  assert.deepEqual(encodePublicationBaseline(reversed, manuscript.headRevisionId), bytes);
  assert.equal(verifyPublicationBaselineBytes(bytes, { ...expected, revisionId: 'other' }), null);
  assert.equal(verifyPublicationBaselineBytes(bytes, { ...expected, manuscriptId: 'other' }), null);
  assert.equal(verifyPublicationBaselineBytes(bytes, { ...expected, studyRoots: ['other'] }), null);
  assert.equal(verifyPublicationBaselineBytes(bytes, { ...expected, schema: 'unsupported' }), null);
  const modified = encodePublicationBaseline({ ...state, title: 'Changed title' }, manuscript.headRevisionId);
  assert.equal(verifyPublicationBaselineBytes(modified, expected), null);
  const noncanonical = new TextEncoder().encode(new TextDecoder().decode(bytes) + ' ');
  assert.equal(verifyPublicationBaselineBytes(noncanonical, {
    ...expected, baselineDigest: createHash('sha256').update(noncanonical).digest('hex'),
  }), null);
  bytes.fill(0);
  assert.equal(loaded.readState().title, state.title);
});

test('publication authority response rejects mismatched identity, expiry and malformed bytes', async () => {
  const { encodePublicationBaseline } = await import('../src/workspace/collaborativePublicationBaselineBytes.ts');
  const { decodePublicationAuthority } = await import('../src/services/publicationAuthorityApi.ts');
  const manuscript = createVersionedTestManuscript();
  const bytes = encodePublicationBaseline(extractManuscriptState(manuscript), manuscript.headRevisionId);
  const now = 100000;
  const authority = {
    manuscriptId: manuscript.id, accountId: 'account-a',
    schema: 'omi:collaborative-publication:1', revisionId: manuscript.headRevisionId,
    baselineDigest: sha256HexSync(bytes), studyRoots: ['section-one'], expiresAt: now + 60000,
  };
  const payload = { authority, baselineBase64: Buffer.from(bytes).toString('base64') };
  const decode = (value: unknown) => decodePublicationAuthority(value, manuscript.id, 'account-a', now);
  const loaded = decode(payload);
  assert.ok(loaded);
  assert.deepEqual(loaded.readAuthority(), authority);
  assert.deepEqual(loaded.readBytes(), bytes);
  loaded.readBytes().fill(0);
  assert.deepEqual(loaded.readBytes(), bytes);
  for (const change of [
    { accountId: 'other' }, { manuscriptId: 'other' }, { revisionId: 'other' },
    { expiresAt: now }, { expiresAt: Infinity }, { expiresAt: '160000' },
    { schema: 'unknown' }, { baselineDigest: 'a'.repeat(64) },
    { studyRoots: ['other'] }, { studyRoots: ['section-one', 'section-one'] },
    { studyRoots: [null] },
  ]) assert.equal(decode({ ...payload, authority: { ...authority, ...change } }), null);
  for (const baselineBase64 of ['', '!!!', payload.baselineBase64 + '\n', 'A'.repeat(11184813)]) {
    assert.equal(decode({ ...payload, baselineBase64 }), null);
  }
  assert.equal(decode(null), null);
  assert.equal(decode({ authority: null }), null);
  assert.equal(decodePublicationAuthority(payload, manuscript.id, 'account-a', NaN), null);
});
