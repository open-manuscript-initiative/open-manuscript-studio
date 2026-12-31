import { evidenceRoutes } from './signatureEvidenceRoutes.js';
import { rateLimit } from 'express-rate-limit';
import { verifyPq, verifyRegistration } from '../signatures/hybrid.js';
import { issueTimestamp, timestampRequired, verifyTimestamp, TimestampUnavailableError } from '../signatures/timestamp.js';
import { readOmiSessionCookie as readSessionCookie } from '../middleware/sessionCookie.js';
import {
  createHash,
  createPublicKey,
  randomBytes,
  randomUUID,
  verify as verifySignature,
} from 'node:crypto';

import { Router } from 'express';
import { z } from 'zod';

import { env } from '../config/env.js';
import { identityPrisma } from '../lib/identityPrisma.js';
import { prisma } from '../lib/prisma.js';
import { getUserIdForSession } from '../services/authService.js';
import {
  assertSignerIsAuthor,
  calculatePortableStateDigest,
  canonicalJson,
  createCredentialAttestation,
  getSignatureIssuerDescriptor,
  signingTrustDirectory,
  PUBLICATION_SIGNATURE_MODEL,
  PUBLICATION_SIGNATURE_VERSION,
  STATE_CANONICALIZATION,
  type OmiCredentialAttestation,
  type VerifiedSigningIdentity,
} from '../signatures/publicationSignatureCrypto.js';

export const authorSignatureRouter = Router();

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const ORIGIN = new URL(env.FRONTEND_ORIGIN).origin;
const RP_ID = new URL(env.FRONTEND_ORIGIN).hostname;
authorSignatureRouter.use('/signatures/evidence', evidenceRoutes(authenticatedOrcidIdentity));

const registrationSchema = z.object({
  challenge: z.string().min(16).max(512),
  credentialId: z.string().min(16).max(1024),
  publicKeySpki: z.string().min(32).max(8192),
  clientDataJSON: z.string().min(16).max(8192),
  pqPublicKey: z.string().length(2603),
  pqProof: z.string().length(4412),
  attestationObject: z.string().min(16).max(32768),
  replaces: z.string().min(16).max(1024).optional(),
  label: z.string().max(200).optional(),
});

const revisionCommitSchema = z.object({
  manuscriptId: z.string().min(1).max(128),
  revisionId: z.string().min(1).max(128),
  snapshotCreatedAt: z.string().datetime(),
  snapshotState: z.unknown(),
  signerAgentId: z.string().min(1).max(128),
});

const signingStartSchema = z.object({
  manuscriptId: z.string().min(1).max(128),
  revisionId: z.string().min(1).max(128),
  signerAgentId: z.string().min(1).max(128),
  credentialId: z.string().min(16).max(1024),
});

const signingFinishSchema = z.object({
  challenge: z.string().min(16).max(512),
  credentialId: z.string().min(16).max(1024),
  clientDataJSON: z.string().min(16).max(8192),
  authenticatorData: z.string().min(16).max(8192),
  signature: z.string().min(16).max(8192),
  pqSignature: z.string().length(4412),
});

interface CredentialRow {
  id: string;
  user_id: string;
  credential_id: string;
  public_key_spki: string;
  algorithm: string;
  issuer_attestation: OmiCredentialAttestation | null;
  pq_public_key: string | null;
  retired_at: Date | null;
  revoked_at: Date | null;
}

interface ChallengeRow {
  id: string;
  user_id: string;
  payload_hash: string | null;
  payload_json: unknown;
  nonce: string | null;
  expires_at: Date;
}

interface RevisionCommitRow {
  manuscript_id: string;
  revision_id: string;
  state_digest: string;
  snapshot_state: unknown;
  snapshot_created_at: Date;
}

interface SigningPayload {
  model: typeof PUBLICATION_SIGNATURE_MODEL;
  version: typeof PUBLICATION_SIGNATURE_VERSION;
  manuscriptId: string;
  revisionId: string;
  stateDigest: {
    algorithm: 'sha256';
    value: string;
    canonicalization: typeof STATE_CANONICALIZATION;
    scope: 'revision.snapshot.state';
  };
  signer: {
    agentId: string;
    displayName: string;
    identityProvider: 'ORCID';
    issuer: string;
    subject: string;
    orcid: string;
  };
  credential: {
    credentialId: string;
    algorithm: 'ES256';
    issuerAttestationKeyId: string;
    issuerFingerprint: string;
    pqPublicKey: string;
  };
  signedAt: string;
  timestampRequired: boolean;
}

authorSignatureRouter.get('/signatures/issuer', async (_request, response) => {
  response.status(200).json(await getSignatureIssuerDescriptor());
});

authorSignatureRouter.get('/signatures/trust', async (_request, response) => {
  response.set('Cache-Control', 'no-store').json(await signingTrustDirectory());
});

authorSignatureRouter.post('/signatures/timestamp/verify',
  rateLimit({ windowMs: 60000, limit: 32, standardHeaders: 'draft-8', legacyHeaders: false }),
  async (request, response) => {
    if (!process.env.OMI_TSA_CA_FILE) { response.status(503).json({ available: false }); return; }
    try {
      const input = z.object({ digest: z.string().regex(/^[a-f0-9]{64}$/), response: z.string().max(65536) }).parse(request.body);
      const time = await verifyTimestamp(input.digest, input.response);
      response.json({ valid: true, time });
    } catch { response.status(400).json({ valid: false }); }
  });

authorSignatureRouter.post('/signatures/credentials/revoke', async (request, response) => {
  const identity = await authenticatedOrcidIdentity(request.headers.cookie, request.headers.authorization);
  if (!identity) { response.sendStatus(401); return; }
  const input = z.object({ credentialId: z.string().min(16).max(1024) }).safeParse(request.body);
  if (!input.success) { response.sendStatus(400); return; }
  const count = await prisma.$executeRaw`UPDATE author_signing_credentials SET revoked_at = CURRENT_TIMESTAMP
    WHERE user_id = ${identity.userId}::uuid AND credential_id = ${input.data.credentialId} AND revoked_at IS NULL`;
  response.status(count === 1 ? 200 : 404).json({ revoked: count === 1 });
});

authorSignatureRouter.get('/signatures/status', async (request, response) => {
  const identity = await authenticatedOrcidIdentity(request.headers.cookie, request.headers.authorization);
  if (!identity) {
    response.status(401).json({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Authentication with a linked ORCID iD is required.' } });
    return;
  }

  const credentials = await credentialRows(identity.userId);

  response.status(200).json({
    identity: {
      provider: 'ORCID',
      issuer: identity.issuer,
      subject: identity.subject,
      orcid: identity.subject,
      displayName: identity.displayName,
    },
    timestampRequired: timestampRequired(),
    credentials: credentials.map((credential) => ({
      retired: !!credential.retired_at, hybrid: !!credential.pq_public_key,
      credentialId: credential.credential_id,
      algorithm: credential.algorithm,
      issuerAttestation: credential.issuer_attestation,
    })),
  });
});

authorSignatureRouter.post('/signatures/credentials/challenge', async (request, response) => {
  const identity = await authenticatedOrcidIdentity(request.headers.cookie, request.headers.authorization);
  if (!identity) {
    response.status(401).json({ error: { code: 'ORCID_IDENTITY_REQUIRED', message: 'Link and authenticate an ORCID iD before registering a signing credential.' } });
    return;
  }

  const challenge = randomBytes(32).toString('base64url');
  await insertChallenge(identity.userId, challenge, 'REGISTER');
  response.status(200).json({ challenge, rpId: RP_ID, userId: identity.userId, userName: identity.displayName || identity.subject });
});

authorSignatureRouter.post('/signatures/credentials', async (request, response) => {
  try {
    const identity = await authenticatedOrcidIdentity(request.headers.cookie, request.headers.authorization);
    if (!identity) {
      response.status(401).json({ error: { code: 'ORCID_IDENTITY_REQUIRED', message: 'A linked ORCID identity is required.' } });
      return;
    }
    const input = registrationSchema.parse(request.body);
    const challenge = await consumeChallenge(identity.userId, input.challenge, 'REGISTER');
    if (!challenge) throw new Error('The signing credential challenge is invalid or expired.');
    verifyClientData(input.clientDataJSON, input.challenge, 'webauthn.create');

    await verifyRegistration(input, ORIGIN);
    const issuerAttestation = await createCredentialAttestation({ ...input, identity });
    await prisma.$transaction(async tx => {
      const active = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM signature_issuer_keys
        WHERE key_id = ${issuerAttestation.issuerKey.keyId} AND issuer = ${ORIGIN} AND active AND revoked_at IS NULL
        FOR SHARE`;
      if (!active.length) throw Error('Issuer changed during key registration.');
      if (input.replaces) {
        const count = await tx.$executeRaw`UPDATE author_signing_credentials SET retired_at = CURRENT_TIMESTAMP
          WHERE user_id = ${identity.userId}::uuid AND credential_id = ${input.replaces}
          AND revoked_at IS NULL AND retired_at IS NULL`;
        if (count !== 1) throw Error('Cannot replace this signing key.');
      }
      await tx.$executeRaw`
        INSERT INTO author_signing_credentials
          (id, user_id, credential_id, public_key_spki, algorithm, label, issuer_attestation, pq_public_key)
        VALUES
          (${randomUUID()}::uuid, ${identity.userId}::uuid, ${input.credentialId}, ${input.publicKeySpki}, 'ES256',
            ${input.label ?? null}, ${JSON.stringify(issuerAttestation)}::jsonb, ${input.pqPublicKey})
      `;
    });

    response.status(201).json({ credentialId: input.credentialId, algorithm: 'ES256', issuerAttestation });
  } catch {
    response.status(400).json({ error: { code: 'SIGNING_CREDENTIAL_REGISTRATION_FAILED', message: 'Signing credential registration failed.' } });
  }
});

authorSignatureRouter.post('/signatures/revisions/commit', async (request, response) => {
  try {
    const identity = await authenticatedOrcidIdentity(request.headers.cookie, request.headers.authorization);
    if (!identity) {
      response.status(401).json({ error: { code: 'ORCID_IDENTITY_REQUIRED', message: 'Authenticate with the ORCID iD linked to the author before committing a signable revision.' } });
      return;
    }
    const input = revisionCommitSchema.parse(request.body);
    const stateDigest = calculatePortableStateDigest(input.snapshotState);
    const signer = assertSignerIsAuthor(input.snapshotState, input.manuscriptId, input.signerAgentId, identity);
    const existing = await revisionCommit(input.manuscriptId, input.revisionId);

    if (existing && existing.state_digest.toLowerCase() !== stateDigest.toLowerCase()) {
      response.status(409).json({
        error: {
          code: 'REVISION_COMMIT_IMMUTABLE',
          message: 'This manuscript revision identifier is already committed to different content.',
        },
      });
      return;
    }

    if (!existing) {
      await prisma.$executeRaw`
        INSERT INTO publication_revision_commits
          (id, manuscript_id, revision_id, state_digest, snapshot_state, snapshot_created_at, committed_by_user_id)
        VALUES
          (${randomUUID()}::uuid, ${input.manuscriptId}, ${input.revisionId}, ${stateDigest}, ${JSON.stringify(input.snapshotState)}::jsonb, ${input.snapshotCreatedAt}::timestamptz, ${identity.userId}::uuid)
      `;
    }

    response.status(existing ? 200 : 201).json({
      manuscriptId: input.manuscriptId,
      revisionId: input.revisionId,
      stateDigest,
      signerName: signer.signerName,
      signerOrcid: signer.orcid,
      immutable: true,
    });
  } catch {
    response.status(400).json({ error: { code: 'REVISION_COMMIT_FAILED', message: 'Could not commit the revision for signing.' } });
  }
});

authorSignatureRouter.post('/signatures/sign/challenge', async (request, response) => {
  try {
    const identity = await authenticatedOrcidIdentity(request.headers.cookie, request.headers.authorization);
    if (!identity) {
      response.status(401).json({ error: { code: 'ORCID_IDENTITY_REQUIRED', message: 'Authenticate with the ORCID iD linked to the author before signing.' } });
      return;
    }
    const input = signingStartSchema.parse(request.body);
    const commit = await revisionCommit(input.manuscriptId, input.revisionId);
    if (!commit) {
      response.status(409).json({ error: { code: 'REVISION_COMMIT_REQUIRED', message: 'Commit the immutable manuscript revision before signing.' } });
      return;
    }

    const signer = assertSignerIsAuthor(commit.snapshot_state, input.manuscriptId, input.signerAgentId, identity);
    const credential = await credentialById(input.credentialId);
    if (!credential || credential.user_id !== identity.userId) {
      response.status(409).json({ error: { code: 'SIGNING_CREDENTIAL_REQUIRED', message: 'The selected signing credential is not registered to this account.' } });
      return;
    }
    const hydratedCredential = await ensureCredentialAttestation(credential, identity);
    const attestation = hydratedCredential.issuer_attestation as OmiCredentialAttestation;

    const payload: SigningPayload = {
      model: PUBLICATION_SIGNATURE_MODEL,
      version: PUBLICATION_SIGNATURE_VERSION,
      manuscriptId: input.manuscriptId,
      revisionId: input.revisionId,
      stateDigest: {
        algorithm: 'sha256',
        value: commit.state_digest.toLowerCase(),
        canonicalization: STATE_CANONICALIZATION,
        scope: 'revision.snapshot.state',
      },
      signer: {
        agentId: input.signerAgentId,
        displayName: signer.signerName,
        identityProvider: 'ORCID',
        issuer: identity.issuer,
        subject: identity.subject,
        orcid: signer.orcid,
      },
      credential: {
        credentialId: hydratedCredential.credential_id,
        algorithm: 'ES256',
        issuerAttestationKeyId: attestation.issuerKey.keyId,
        issuerFingerprint: attestation.issuerKey.fingerprint,
        pqPublicKey: hydratedCredential.pq_public_key,
      },
      timestampRequired: timestampRequired(),
      signedAt: new Date().toISOString(),
    };
    const nonce = randomBytes(24).toString('base64url');
    const payloadHash = sha256(canonicalJson(payload));
    const challenge = createSigningChallenge(payload, nonce);
    await insertChallenge(identity.userId, challenge, 'SIGN', payloadHash, payload, nonce);

    response.status(200).json({
      challenge,
      rpId: RP_ID,
      payload,
      nonce,
      credentialIds: [hydratedCredential.credential_id],
    });
  } catch {
    response.status(400).json({ error: { code: 'SIGNING_CHALLENGE_FAILED', message: 'Could not prepare the signature.' } });
  }
});

authorSignatureRouter.post('/signatures/sign', async (request, response) => {
  try {
    const identity = await authenticatedOrcidIdentity(request.headers.cookie, request.headers.authorization);
    if (!identity) {
      response.status(401).json({ error: { code: 'ORCID_IDENTITY_REQUIRED', message: 'A linked ORCID identity is required.' } });
      return;
    }
    const input = signingFinishSchema.parse(request.body);
    const challengeRow = await consumeChallenge(identity.userId, input.challenge, 'SIGN');
    if (!challengeRow || !challengeRow.payload_json || !challengeRow.nonce) {
      throw new Error('The manuscript signing challenge is invalid or expired.');
    }
    const payload = challengeRow.payload_json as SigningPayload;
    const expectedPayloadHash = sha256(canonicalJson(payload));
    if (challengeRow.payload_hash !== expectedPayloadHash || createSigningChallenge(payload, challengeRow.nonce) !== input.challenge) {
      throw new Error('The signable publication payload was altered.');
    }
    if (payload.credential.credentialId !== input.credentialId) {
      throw new Error('The WebAuthn assertion used a different credential than the signed payload.');
    }

    const commit = await revisionCommit(payload.manuscriptId, payload.revisionId);
    if (!commit || commit.state_digest.toLowerCase() !== payload.stateDigest.value.toLowerCase()) {
      throw new Error('The committed manuscript revision no longer matches the prepared signature payload.');
    }
    assertSignerIsAuthor(commit.snapshot_state, payload.manuscriptId, payload.signer.agentId, identity);

    const credential = await credentialById(input.credentialId);
    if (!credential || credential.user_id !== identity.userId) throw new Error('The signing credential is not registered to this account.');
    if (payload.signer.subject !== identity.subject || payload.signer.issuer !== identity.issuer) throw new Error('The signing identity no longer matches the prepared payload.');
    const hydratedCredential = await ensureCredentialAttestation(credential, identity);
    const issuerAttestation = hydratedCredential.issuer_attestation as OmiCredentialAttestation;
    if (payload.version !== PUBLICATION_SIGNATURE_VERSION || payload.timestampRequired !== timestampRequired() ||
        payload.credential.pqPublicKey !== hydratedCredential.pq_public_key ||
        payload.credential.issuerFingerprint !== issuerAttestation.issuerKey.fingerprint ||
        payload.credential.issuerAttestationKeyId !== issuerAttestation.issuerKey.keyId) {
      throw new Error('The issuer attestation no longer matches the prepared signing payload.');
    }

    const clientDataBytes = fromBase64Url(input.clientDataJSON);
    verifyClientData(input.clientDataJSON, input.challenge, 'webauthn.get');
    const authenticatorData = fromBase64Url(input.authenticatorData);
    verifyAuthenticatorData(authenticatorData);
    const signedBytes = Buffer.concat([authenticatorData, createHash('sha256').update(clientDataBytes).digest()]);
    const publicKey = createPublicKey({ key: fromBase64Url(hydratedCredential.public_key_spki), format: 'der', type: 'spki' });
    if (!verifySignature('sha256', signedBytes, publicKey, fromBase64Url(input.signature))) {
      throw new Error('The WebAuthn signature could not be verified.');
    }

    verifyPq(hydratedCredential.pq_public_key, input.pqSignature,
      'OMI-AUTHOR-1\n' + canonicalJson(payload) + '\n' + challengeRow.nonce);
    const evidenceId = randomUUID();
    const evidence = {
      format: 'webauthn-assertion', origin: ORIGIN, rpId: RP_ID,
      nonce: challengeRow.nonce, challenge: input.challenge, authenticatorData: input.authenticatorData,
      clientDataJSON: input.clientDataJSON, signature: input.signature, pqSignature: input.pqSignature,
    };
    const timestamp = await issueTimestamp(sha256(canonicalJson({ payload, evidence, issuerAttestation })));
    // Issuance can take seconds. Serialize with revocation and rotation before committing.
    await prisma.$transaction(async tx => {
      const keys = await tx.$queryRaw<Array<{id:string}>>`SELECT c.id FROM author_signing_credentials c
        JOIN signature_issuer_keys i ON i.key_id = ${issuerAttestation.issuerKey.keyId} AND i.issuer = ${ORIGIN}
        WHERE c.id = ${hydratedCredential.id}::uuid AND c.revoked_at IS NULL AND c.retired_at IS NULL
          AND i.active AND i.revoked_at IS NULL FOR UPDATE OF c, i`;
      if (!keys.length) throw Error('Signing key no longer active.');
      await tx.$executeRaw`
        INSERT INTO publication_signature_evidence
          (id, user_id, signing_credential_id, manuscript_id, revision_id, state_digest, signer_agent_id, signer_name, signer_orcid, identity_issuer, signed_payload, nonce, authenticator_data, client_data_json, signature, credential_attestation, pq_signature, timestamp_response)
        VALUES
          (${evidenceId}::uuid, ${identity.userId}::uuid, ${hydratedCredential.id}::uuid, ${payload.manuscriptId}, ${payload.revisionId}, ${payload.stateDigest.value}, ${payload.signer.agentId}, ${payload.signer.displayName}, ${payload.signer.orcid}, ${payload.signer.issuer}, ${JSON.stringify(payload)}::jsonb, ${challengeRow.nonce}, ${input.authenticatorData}, ${input.clientDataJSON}, ${input.signature}, ${JSON.stringify(issuerAttestation)}::jsonb, ${input.pqSignature}, ${timestamp?.response ?? null})
      `;
      await tx.$executeRaw`UPDATE author_signing_credentials SET last_used_at = CURRENT_TIMESTAMP WHERE id = ${hydratedCredential.id}::uuid`;
    });

    response.status(201).json({
      signature: {
        model: PUBLICATION_SIGNATURE_MODEL,
        version: PUBLICATION_SIGNATURE_VERSION,
        signatureId: evidenceId,
        payload,
        credential: {
          credentialId: hydratedCredential.credential_id,
          algorithm: 'ES256',
          publicKeySpki: hydratedCredential.public_key_spki,
          issuerAttestation,
        },
        evidence,
        ...(timestamp && { timestamp }),
        identityBinding: {
          provider: 'ORCID',
          issuer: identity.issuer,
          subject: identity.subject,
          verification: 'issuer-attested-orcid-session',
        },
      },
      verification: { cryptographic: 'verified', identity: 'verified', immutableRevision: 'verified' },
    });
  } catch (error) {
    if (error instanceof TimestampUnavailableError) {
      response.status(503).json({ error: { code: 'TIMESTAMP_UNAVAILABLE', message: error.message } });
      return;
    }
    response.status(400).json({ error: { code: 'PUBLICATION_SIGNING_FAILED', message: 'Publication signing failed.' } });
  }
});

async function authenticatedOrcidIdentity(
  cookieHeader: string | undefined,
  authorizationHeader: string | undefined,
): Promise<VerifiedSigningIdentity | null> {
  const token = readBearerToken(authorizationHeader) ?? readSessionCookie(cookieHeader);
  if (!token) return null;
  const userId = await getUserIdForSession(token);
  if (!userId) return null;
  const [identity, user] = await Promise.all([
    identityPrisma.userIdentity.findFirst({
      where: { userId, provider: 'ORCID' },
      orderBy: { lastUsedAt: 'desc' },
    }),
    identityPrisma.user.findUnique({ where: { id: userId }, select: { fullName: true } }),
  ]);
  if (!identity) return null;
  return {
    userId,
    issuer: identity.issuer,
    subject: identity.subject,
    displayName: identity.displayName ?? user?.fullName ?? identity.subject,
  };
}

function readBearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const value = header.trim();
  if (value.length < 8 || value.slice(0, 7).toLowerCase() !== 'bearer ') {
    return undefined;
  }
  const token = value.slice(7).trim();
  return token || undefined;
}


async function credentialRows(userId: string): Promise<CredentialRow[]> {
  return prisma.$queryRaw<CredentialRow[]>`
    SELECT id, user_id, credential_id, public_key_spki, algorithm, issuer_attestation, pq_public_key, retired_at, revoked_at
    FROM author_signing_credentials
    WHERE user_id = ${userId}::uuid AND revoked_at IS NULL
    ORDER BY created_at DESC
  `;
}

async function credentialById(credentialId: string): Promise<CredentialRow | undefined> {
  const rows = await prisma.$queryRaw<CredentialRow[]>`
    SELECT id, user_id, credential_id, public_key_spki, algorithm, issuer_attestation, pq_public_key, retired_at, revoked_at
    FROM author_signing_credentials
    WHERE credential_id = ${credentialId}
    LIMIT 1
  `;
  return rows[0];
}

async function ensureCredentialAttestation(
  credential: CredentialRow,
  identity: VerifiedSigningIdentity,
) {
  const pq = credential.pq_public_key;
  const previous = credential.issuer_attestation;
  if (!pq || !previous || credential.retired_at || credential.revoked_at) throw Error('Register an active hybrid signing key.');
  const binding = JSON.parse(Buffer.from(previous.payload, 'base64url').toString('utf8')).identity;
  if (binding.issuer !== identity.issuer || binding.subject !== identity.subject) throw Error('Signing identity changed.');
  const issuer = await getSignatureIssuerDescriptor();
  if (previous.issuerKey.keyId === issuer.keyId) return { ...credential, pq_public_key: pq, issuer_attestation: previous };
  const attestation = await createCredentialAttestation({
    credentialId: credential.credential_id, publicKeySpki: credential.public_key_spki, pqPublicKey: pq, identity,
  });
  await prisma.$transaction(async tx => {
    const issuers = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM signature_issuer_keys
      WHERE issuer = ${ORIGIN} AND revoked_at IS NULL AND
        (key_id = ${previous.issuerKey.keyId} OR (key_id = ${attestation.issuerKey.keyId} AND active))
      FOR SHARE`;
    if (issuers.length !== 2) throw Error('Signing issuer unavailable.');
    const updated = await tx.$executeRaw`UPDATE author_signing_credentials
      SET issuer_attestation = ${JSON.stringify(attestation)}::jsonb
      WHERE id = ${credential.id}::uuid AND retired_at IS NULL AND revoked_at IS NULL
        AND issuer_attestation = ${JSON.stringify(previous)}::jsonb`;
    if (!updated) throw Error('Signing credential changed.');
  });
  return { ...credential, pq_public_key: pq, issuer_attestation: attestation };
}

async function revisionCommit(manuscriptId: string, revisionId: string): Promise<RevisionCommitRow | undefined> {
  const rows = await prisma.$queryRaw<RevisionCommitRow[]>`
    SELECT manuscript_id, revision_id, state_digest, snapshot_state, snapshot_created_at
    FROM publication_revision_commits
    WHERE manuscript_id = ${manuscriptId}
      AND revision_id = ${revisionId}
    LIMIT 1
  `;
  return rows[0];
}

async function insertChallenge(
  userId: string,
  challenge: string,
  purpose: 'REGISTER' | 'SIGN',
  payloadHash: string | null = null,
  payload: unknown = null,
  nonce: string | null = null,
): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO author_signing_challenges
      (id, user_id, challenge_hash, purpose, payload_hash, payload_json, nonce, expires_at)
    VALUES
      (${randomUUID()}::uuid, ${userId}::uuid, ${sha256(challenge)}, ${purpose}, ${payloadHash}, ${payload === null ? null : JSON.stringify(payload)}::jsonb, ${nonce}, CURRENT_TIMESTAMP + ${CHALLENGE_TTL_MS} * INTERVAL '1 millisecond')
  `;
}

async function consumeChallenge(
  userId: string,
  challenge: string,
  purpose: 'REGISTER' | 'SIGN',
): Promise<ChallengeRow | undefined> {
  const rows = await prisma.$queryRaw<ChallengeRow[]>`
    DELETE FROM author_signing_challenges
    WHERE challenge_hash = ${sha256(challenge)}
      AND user_id = ${userId}::uuid
      AND purpose = ${purpose}
      AND expires_at > CURRENT_TIMESTAMP
    RETURNING id, user_id, payload_hash, payload_json, nonce, expires_at
  `;
  return rows[0];
}

function verifyClientData(
  clientDataBase64Url: string,
  expectedChallenge: string,
  expectedType: 'webauthn.create' | 'webauthn.get',
): void {
  const clientData = JSON.parse(fromBase64Url(clientDataBase64Url).toString('utf8')) as {
    type?: string;
    challenge?: string;
    origin?: string;
  };
  if (('crossOrigin' in clientData && clientData.crossOrigin !== false) || clientData.type !== expectedType || clientData.challenge !== expectedChallenge || clientData.origin !== ORIGIN) {
    throw new Error('The WebAuthn client data does not match this Studio installation or signing ceremony.');
  }
}

function verifyAuthenticatorData(authenticatorData: Buffer): void {
  if (authenticatorData.length < 37) throw new Error('Invalid WebAuthn authenticator data.');
  const expectedRpIdHash = createHash('sha256').update(RP_ID).digest();
  if (!authenticatorData.subarray(0, 32).equals(expectedRpIdHash)) throw new Error('The authenticator RP ID does not match this Studio installation.');
  const flags = authenticatorData[32] ?? 0;
  if ((flags & 0x01) === 0 || (flags & 0x04) === 0) throw new Error('User presence and user verification are required for publication signing.');
}

function createSigningChallenge(payload: SigningPayload, nonce: string): string {
  return createHash('sha256').update(`${canonicalJson(payload)}\n${nonce}`).digest('base64url');
}

function fromBase64Url(value: string): Buffer {
  return Buffer.from(value, 'base64url');
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}