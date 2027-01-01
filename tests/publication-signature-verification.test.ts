import assert from 'node:assert/strict';
import {
  createHash,
  generateKeyPairSync,
  sign,
} from 'node:crypto';
import test from 'node:test';

import { calculateManuscriptStateDigestValue } from '../src/model/stateDigest.ts';
import type { OmiManuscript } from '../src/types/omi.ts';
import type { OmiPublicationSignature } from '../src/services/authorSignatureApi.ts';
import { createTestManuscript } from './testManuscriptFixture.ts';
import { extractManuscriptState, createInitialVersioningEnvelope } from '../src/model/versioning.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { inspectOmiContainer } from '../src/services/omiContainerImport.ts';
import { parseOmiJson } from '../src/services/omiPortableFormat.ts';
import { serializeOmiJson } from '../src/services/exportOmi.ts';
import { readSignatures, recoverLegacySignatures } from '../src/services/signatureStorage.ts';
import {
  ArchiveCadesMismatch, ArchiveFileError, exportArchiveUpdate, previewArchiveUpdate, updateEvidence,
} from '../src/services/signaturePreservation.ts';
import { registerPqKey, signWithPqKey } from '../src/services/authorPqKey.ts';
import { inspectPublicationSignature, verifyPortablePublicationSignature } from '../src/services/publicationSignatureVerification.ts';

const ORCID = '0000-0002-1825-0097';
const ISSUER = 'https://studio.example.org';
const RP_ID = 'studio.example.org';

function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  switch (typeof value) {
    case 'string': return JSON.stringify(value);
    case 'boolean': return value ? 'true' : 'false';
    case 'number': return JSON.stringify(Object.is(value, -0) ? 0 : value);
    case 'undefined': return 'null';
    case 'object': {
      const object = value as Record<string, unknown>;
      return `{${Object.keys(object).filter((key) => object[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(',')}}`;
    }
    default: throw new Error('Unsupported value.');
  }
}

function b64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

function manuscriptFixture(): OmiManuscript {
  const createdAt = '2026-08-22T12:00:00.000Z';
  const state = {
    schema: 'https://openmanuscript.org/schemas/omi-manuscript-0.3.schema.json',
    id: 'manuscript-1',
    version: '0.1.0',
    identityModelVersion: 'OMI-SPEC-150@0.1.0',
    locale: 'en',
    title: 'Signed manuscript',
    keywords: [],
    agents: [{
      id: 'agent-1',
      type: 'person',
      names: [{ id: 'name-1', value: 'Ada Example', preferred: true, visibility: 'public' }],
      identifiers: [{
        id: 'orcid-1',
        scheme: 'orcid',
        value: ORCID,
        normalizedValue: ORCID,
        verificationStatus: 'self-asserted',
        visibility: 'public',
      }],
      affiliations: [],
      createdAt,
      updatedAt: createdAt,
    }],
    contributions: [{
      id: 'contribution-1',
      agentId: 'agent-1',
      targetId: 'manuscript-1',
      roles: ['author'],
      visibility: 'public',
      createdAt,
      updatedAt: createdAt,
    }],
    tombstones: [],
    sections: [{ id: 'section-1', title: '', blocks: [{ id: 'block-1', type: 'paragraph', content: 'Portable proof.' }] }],
    annotations: [],
    bibliographicRecords: [],
    citations: [],
    citationClusters: [],
    crossReferences: [],
  } as OmiManuscript['revisionHistory']['revisions'][number]['snapshot']['state'];

  return {
    ...state,
    headRevisionId: 'revision-1',
    revisionHistory: {
      revisions: [{
        id: 'revision-1',
        parentRevisionId: null,
        createdAt,
        snapshot: { state },
      }],
    },
  } as OmiManuscript;
}

function createPortableSignature(manuscript: OmiManuscript) {
  const revision = manuscript.revisionHistory.revisions[0]!;
  const stateDigest = calculateManuscriptStateDigestValue(revision.snapshot.state);
  const { publicKey: issuerPublic, privateKey: issuerPrivate } = generateKeyPairSync('ed25519');
  const { publicKey: credentialPublic, privateKey: credentialPrivate } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const issuerSpki = issuerPublic.export({ format: 'der', type: 'spki' });
  const credentialSpki = credentialPublic.export({ format: 'der', type: 'spki' });
  const fingerprint = createHash('sha256').update(issuerSpki).digest('hex');
  const keyId = `omi-ed25519-${fingerprint.slice(0, 32)}`;
  const credentialId = b64url(Buffer.from('portable-test-credential-id'));

  const attestationPayload = {
    model: 'OMI-SIGNING-CREDENTIAL-ATTESTATION',
    version: '0.1.0',
    issuer: ISSUER,
    issuedAt: '2026-08-22T12:01:00.000Z',
    credential: {
      credentialId,
      algorithm: 'ES256',
      publicKeySpki: credentialSpki.toString('base64url'),
    },
    identity: {
      provider: 'ORCID',
      issuer: 'https://orcid.org',
      subject: ORCID,
      displayName: 'Ada Example',
    },
  };
  const protectedValue = b64url(canonicalJson({ alg: 'EdDSA', typ: 'omi-signing-credential-attestation+jws', kid: keyId }));
  const payloadValue = b64url(canonicalJson(attestationPayload));
  const attestationSignature = sign(null, Buffer.from(`${protectedValue}.${payloadValue}`), issuerPrivate).toString('base64url');

  const nonce = b64url(Buffer.from('portable-nonce'));
  const payload = {
    model: 'OMI-PUBLICATION-SIGNATURE',
    version: '0.2.0',
    manuscriptId: manuscript.id,
    revisionId: revision.id,
    stateDigest: {
      algorithm: 'sha256',
      value: stateDigest,
      canonicalization: 'omi-manuscript-state-json-v1',
      scope: 'revision.snapshot.state',
    },
    signer: {
      agentId: 'agent-1',
      displayName: 'Ada Example',
      identityProvider: 'ORCID',
      issuer: 'https://orcid.org',
      subject: ORCID,
      orcid: ORCID,
    },
    credential: {
      credentialId,
      algorithm: 'ES256',
      issuerAttestationKeyId: keyId,
    },
    signedAt: '2026-08-22T12:02:00.000Z',
  } as const;
  const challenge = createHash('sha256').update(`${canonicalJson(payload)}\n${nonce}`).digest('base64url');
  const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin: ISSUER }));
  const rpIdHash = createHash('sha256').update(RP_ID).digest();
  const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([0x05, 0, 0, 0, 0])]);
  const signedData = Buffer.concat([authenticatorData, createHash('sha256').update(clientData).digest()]);
  const assertionSignature = sign('sha256', signedData, { key: credentialPrivate, dsaEncoding: 'der' });

  const signature: OmiPublicationSignature = {
    model: 'OMI-PUBLICATION-SIGNATURE',
    version: '0.2.0',
    signatureId: 'signature-1',
    payload,
    credential: {
      credentialId,
      algorithm: 'ES256',
      publicKeySpki: credentialSpki.toString('base64url'),
      issuerAttestation: {
        model: 'OMI-SIGNING-CREDENTIAL-ATTESTATION',
        version: '0.1.0',
        protected: protectedValue,
        payload: payloadValue,
        signature: attestationSignature,
        issuerKey: {
          issuer: ISSUER,
          keyId,
          algorithm: 'Ed25519',
          publicKeySpki: issuerSpki.toString('base64url'),
          fingerprint,
        },
      },
    },
    evidence: {
      format: 'webauthn-assertion',
      origin: ISSUER,
      rpId: RP_ID,
      nonce,
      challenge,
      authenticatorData: authenticatorData.toString('base64url'),
      clientDataJSON: clientData.toString('base64url'),
      signature: assertionSignature.toString('base64url'),
    },
    identityBinding: {
      provider: 'ORCID',
      issuer: 'https://orcid.org',
      subject: ORCID,
      verification: 'issuer-attested-orcid-session',
    },
  };

  return { signature, fingerprint };
}

test('verifies a portable author signature offline with a pinned issuer fingerprint', async () => {
  const manuscript = manuscriptFixture();
  const { signature, fingerprint } = createPortableSignature(manuscript);
  const result = await verifyPortablePublicationSignature(manuscript, signature, {
    [ISSUER]: [fingerprint],
  });
  assert.equal(result.valid, true);
  assert.equal(result.cryptographic, 'verified');
  assert.equal(result.identity, 'verified');
  assert.equal(result.revision, 'current');
  assert.equal(result.issuerTrust, 'trusted');
});

test('detects tampering with the signed revision without contacting the issuer', async () => {
  const manuscript = manuscriptFixture();
  const { signature, fingerprint } = createPortableSignature(manuscript);
  manuscript.revisionHistory.revisions[0]!.snapshot.state.title = 'Altered manuscript';
  const result = await verifyPortablePublicationSignature(manuscript, signature, {
    [ISSUER]: [fingerprint],
  });
  assert.equal(result.valid, false);
  assert.equal(result.revision, 'mismatch');
});

function mockStorage(t: test.TestContext) {
  const values = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  return values;
}

test('legacy evidence survives both portable formats and a second save on another device', async t => {
  const values = mockStorage(t);
  const draft = createTestManuscript();
  draft.agents = manuscriptFixture().agents;
  draft.contributions[0]!.agentId = draft.agents[0]!.id;
  const state = extractManuscriptState(draft);
  const manuscript = { ...state, ...createInitialVersioningEnvelope(state, {
    summary: 'Test manuscript', timestamp: draft.createdAt, completeness: 'complete',
  }) };
  const { signature, fingerprint } = createPortableSignature(manuscript);
  values.set('omi.publication-signatures.v1:' + manuscript.id, JSON.stringify([signature]));
  // A legacy cache is never silently attached to a reopened file.
  assert.deepEqual(parseOmiJson(serializeOmiJson(manuscript)).publicationSignatures, []);
  const unsignedPack = await inspectOmiContainer((await buildOmiContainer(manuscript)).bytes);
  assert.equal(unsignedPack.manuscript!.publicationSignatures, undefined);
  const identity = { provider: 'ORCID' as const, ...signature.payload.signer };
  const directory = { issuer: ISSUER, keys: [{ keyId: signature.credential.issuerAttestation!.issuerKey.keyId,
    fingerprint, state: 'active' as const }], revokedCredentials: [] };
  assert.deepEqual(await recoverLegacySignatures(manuscript, { ...identity, subject: 'another-account' }, directory), []);
  assert.deepEqual(await recoverLegacySignatures(manuscript, identity, { ...directory, keys: [] }), []);
  const altered = structuredClone(manuscript);
  altered.revisionHistory.revisions[0]!.snapshot.state.title = 'Altered';
  assert.deepEqual(await recoverLegacySignatures(altered, identity, directory), []);
  const recovered = await recoverLegacySignatures(manuscript, identity, directory);
  assert.deepEqual(recovered, [signature]);
  assert.equal(values.size, 1);
  const restored = { ...manuscript, publicationSignatures: recovered };
  const json = serializeOmiJson(restored);
  const pack = await buildOmiContainer(restored);
  values.clear();
  const result = await inspectOmiContainer(pack.bytes);
  assert.equal(result.validForImport, true, JSON.stringify(result.diagnostics));
  for (const copy of [parseOmiJson(json), result.manuscript!]) {
    assert.deepEqual(copy.publicationSignatures, [signature]);
    assert.deepEqual(parseOmiJson(serializeOmiJson(copy)).publicationSignatures, [signature]);
    assert.ok(!('publicationSignatures' in extractManuscriptState(copy)));
    assert.equal((await verifyPortablePublicationSignature(copy, signature, { [ISSUER]: [fingerprint] })).valid, true);
  }
  assert.equal(values.size, 0);
  assert.throws(() => readSignatures([signature, signature], manuscript.id));
  assert.throws(() => readSignatures([signature], 'another-document'));
  assert.throws(() => readSignatures([{ ...signature, other: 'x'.repeat(131072) }], manuscript.id));
});

test('trust is independent of the file and retired keys remain verifiable unless revoked', async () => {
  const manuscript = manuscriptFixture();
  const { signature, fingerprint } = createPortableSignature(manuscript);
  const keyId = signature.credential.issuerAttestation!.issuerKey.keyId;
  const directory = { issuer: ISSUER, keys: [{ keyId, fingerprint, state: 'retired' as const }], revokedCredentials: [] };
  assert.equal(await inspectPublicationSignature(manuscript, signature), 'unknown');
  assert.equal(await inspectPublicationSignature(manuscript, signature, directory), 'trusted');
  assert.equal(await inspectPublicationSignature(manuscript, signature, { ...directory, issuer: 'https://other.example' }), 'unknown');
  assert.equal(await inspectPublicationSignature(manuscript, signature, {
    ...directory, keys: [{ keyId, fingerprint, state: 'revoked' }],
  }), 'revoked');
  assert.equal(await inspectPublicationSignature(manuscript, signature, {
    ...directory, revokedCredentials: [createHash('sha256').update(signature.credential.credentialId).digest('hex')],
  }), 'revoked');
  signature.payload.signer.displayName = 'Changed name';
  assert.equal(await inspectPublicationSignature(manuscript, signature, directory), 'invalid');
});

test('local ML-DSA-65 key needs the correct password and matching public key', async t => {
  const values = mockStorage(t);
  const secret = 'fixture signing passphrase';
  const proof = await registerPqKey('id', secret, 'challenge', 'spki');
  assert.deepEqual(Object.keys(proof).sort(), ['pqProof', 'pqPublicKey']);
  assert.ok(![...values.values()].join('').includes(secret));
  await assert.rejects(signWithPqKey('id', secret + '!', proof.pqPublicKey, 'message'));
  await assert.rejects(signWithPqKey('id', secret, 'different-key', 'message'));
  assert.ok(await signWithPqKey('id', secret, proof.pqPublicKey, 'message'));
});

// Exercise only the file/transport boundary here. The browser integration uses
// the actual hybrid signature, OpenSSL verifier and two isolated user contexts.
function archiveFixture() {
  const { signature } = createPortableSignature(manuscriptFixture());
  const chain = [{ response: 'AQ' }, { response: 'Ag' }];
  const current: OmiPublicationSignature = {
    ...signature, version: '0.3.0', payload: { ...signature.payload, version: '0.3.0', timestampRequired: false },
    archive: chain.slice(0, 1),
  };
  const report = { times: ['2026-10-01T10:00:00.000Z', '2026-11-02T10:00:00.000Z'], coversCades: false };
  return { current, latest: { ...current, archive: chain }, report };
}

test('archive file binds the original proof and only extends the local prefix', async t => {
  const { current, latest, report } = archiveFixture();
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    requests.push(path);
    return Response.json(report);
  });
  const { blob } = await exportArchiveUpdate(latest);
  const input = JSON.parse(await blob.text());
  const file = (changes: object) => new Blob([canonicalJson({ ...input, ...changes })]);
  const attempt = (signature: OmiPublicationSignature, update = blob) =>
    assert.rejects(previewArchiveUpdate(signature, update), ArchiveFileError);
  await attempt(latest);
  await attempt(latest, file({ chain: current.archive }));
  await attempt({ ...current, archive: [{ response: 'BA' }] });
  await attempt({ ...current, version: '0.2.0' });
  await attempt({ ...current, timestamp: { format: 'RFC3161', response: 'AQ' } });
  await attempt({ ...current, evidence: { ...current.evidence, signature: 'BA' } });
  await attempt(current, file({ version: '2.0' }));
  await attempt(current, file({ verified: true }));
  await attempt(current, file({ chain: Array(25).fill(input.chain[0]) }));
  await attempt(current, file({ chain: [...input.chain, { response: 'Ag', url: 'https://example.invalid' }] }));
  await attempt(current, new Blob([new Uint8Array(524545)]));
  await attempt(current, new Blob([new Uint8Array([0xff, 0xfe])]));
  await attempt(current, new Blob(['{"target":"duplicate",' + (await blob.text()).slice(1)]));
  assert.equal(requests.length, 1);
  const preview = await previewArchiveUpdate(current, blob);
  assert.deepEqual(preview.next, latest);
  assert.equal(preview.previous, current);
  assert.equal(current.archive?.length, 1);
  assert.deepEqual(requests, Array(2).fill('/api/v1/signatures/evidence/archive/verify'));
});

test('a timestamp update cannot import or replace a detached signature', async t => {
  const { current, latest, report } = archiveFixture();
  const cades = Buffer.from('synthetic detached signature');
  const cadesDigest = createHash('sha256').update(cades).digest('hex');
  const signed = { ...latest, qualifiedCades: cades.toString('base64url'),
    archive: [latest.archive[0], { ...latest.archive[1], cadesDigest }] };
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({ ...report, coversCades: true });
  });
  const { blob } = await exportArchiveUpdate(signed);
  assert.ok(!(await blob.text()).includes(signed.qualifiedCades));
  await assert.rejects(previewArchiveUpdate(current, blob), ArchiveCadesMismatch);
  await assert.rejects(previewArchiveUpdate({ ...current, qualifiedCades: 'B'.repeat(16) }, blob), ArchiveCadesMismatch);
  assert.equal(requests, 1);
  assert.deepEqual((await previewArchiveUpdate({ ...current, qualifiedCades: signed.qualifiedCades }, blob)).next, signed);
});

test('a missing or inconsistent verification report blocks both local import and server refresh', async t => {
  const { current, latest, report } = archiveFixture();
  let reply: unknown = report;
  t.mock.method(globalThis, 'fetch', async (path: string) => {
    if (path.endsWith('/update')) return Response.json({ chain: latest.archive, cades: null });
    return reply ? Response.json(reply) : Response.json({ available: false }, { status: 503 });
  });
  const { blob } = await exportArchiveUpdate(latest);
  for (reply of [null, {}, { ...report, times: report.times.slice(1) },
    { ...report, times: report.times.toReversed() }, { ...report, coversCades: true },
    { ...report, signerExpiresAt: 'invalid' }, { ...report, originalTime: report.times[0] }]) {
    await assert.rejects(previewArchiveUpdate(current, blob));
    await assert.rejects(exportArchiveUpdate(latest));
    await assert.rejects(updateEvidence(current, 'load'));
  }
  assert.equal(current.archive?.length, 1);
});
