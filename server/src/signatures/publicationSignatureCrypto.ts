import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { issuerFingerprint } from './hybrid.js';
import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign as signBytes,
} from 'node:crypto';

import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import {
  decryptSecret,
  encryptSecret,
  type EncryptedSecret,
} from '../integrations/secretCrypto.js';

export const PUBLICATION_SIGNATURE_MODEL = 'OMI-PUBLICATION-SIGNATURE' as const;
export const PUBLICATION_SIGNATURE_VERSION = '0.3.0' as const;
export const CREDENTIAL_ATTESTATION_MODEL = 'OMI-SIGNING-CREDENTIAL-ATTESTATION' as const;
export const CREDENTIAL_ATTESTATION_VERSION = '0.2.0' as const;
export const STATE_CANONICALIZATION = 'omi-manuscript-state-json-v1' as const;

interface IssuerKeyRow {
  id: string;
  issuer: string;
  key_id: string;
  public_key_spki: string;
  encrypted_private_key: string;
  encrypted_pq_seed: string;
  pq_public_key: string;
  algorithm: string;
}

export interface VerifiedSigningIdentity {
  userId: string;
  issuer: string;
  subject: string;
  displayName: string;
}

export interface OmiCredentialAttestation {
  model: typeof CREDENTIAL_ATTESTATION_MODEL;
  version: typeof CREDENTIAL_ATTESTATION_VERSION;
  protected: string;
  payload: string;
  signature: string;
  pqSignature: string;
  issuerKey: {
    issuer: string;
    keyId: string;
    algorithm: 'Ed25519';
    pqPublicKey: string;
    publicKeySpki: string;
    fingerprint: string;
  };
}

export interface CredentialAttestationPayload {
  model: typeof CREDENTIAL_ATTESTATION_MODEL;
  version: typeof CREDENTIAL_ATTESTATION_VERSION;
  issuer: string;
  issuedAt: string;
  credential: {
    credentialId: string;
    algorithm: 'ES256';
    pqPublicKey: string;
    publicKeySpki: string;
  };
  identity: {
    provider: 'ORCID';
    issuer: string;
    subject: string;
    displayName: string;
  };
}

export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;

  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) {
        throw new Error('Canonical JSON cannot contain non-finite numbers.');
      }
      return JSON.stringify(Object.is(value, -0) ? 0 : value);
    case 'undefined':
      return 'null';
    case 'object': {
      const object = value as Record<string, unknown>;
      return `{${Object.keys(object)
        .filter((key) => object[key] !== undefined)
        .sort(compareCodeUnits)
        .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
        .join(',')}}`;
    }
    default:
      throw new Error(`Canonical JSON contains unsupported ${typeof value} data.`);
  }
}

export function calculatePortableStateDigest(state: unknown): string {
  return sha256(canonicalJson(normalizeStateForDigest(state)));
}

export function assertSignerIsAuthor(
  state: unknown,
  manuscriptId: string,
  signerAgentId: string,
  identity: VerifiedSigningIdentity,
): { signerName: string; orcid: string } {
  const root = asRecord(state);
  if (!root || root.id !== manuscriptId) {
    throw new Error('The committed revision does not belong to the requested manuscript.');
  }

  const contributions = Array.isArray(root.contributions) ? root.contributions : [];
  const authorContribution = contributions
    .map(asRecord)
    .find((contribution) =>
      contribution?.agentId === signerAgentId &&
      contribution.targetId === manuscriptId &&
      Array.isArray(contribution.roles) &&
      contribution.roles.includes('author'),
    );
  if (!authorContribution) {
    throw new Error('The authenticated signer is not an author of this committed revision.');
  }

  const agents = Array.isArray(root.agents) ? root.agents : [];
  const agent = agents.map(asRecord).find((candidate) => candidate?.id === signerAgentId);
  if (!agent) {
    throw new Error('The signer agent is missing from the committed revision.');
  }

  const identityOrcid = normalizeOrcid(identity.subject);
  const identifiers = Array.isArray(agent.identifiers) ? agent.identifiers : [];
  const hasAuthenticatedOrcid = identifiers
    .map(asRecord)
    .some((identifier) => {
      if (String(identifier?.scheme ?? '').toLowerCase() !== 'orcid') return false;
      const value = String(identifier?.normalizedValue ?? identifier?.value ?? '');
      return normalizeOrcid(value) === identityOrcid;
    });

  if (!identityOrcid || !hasAuthenticatedOrcid) {
    throw new Error('The committed author identity does not match the authenticated ORCID iD.');
  }

  const names = Array.isArray(agent.names)
    ? agent.names.map(asRecord).filter((name): name is Record<string, unknown> => Boolean(name))
    : [];
  const preferred = names.find((name) => name.preferred === true) ?? names[0];
  const signerName = typeof preferred?.value === 'string' && preferred.value.trim()
    ? preferred.value.trim()
    : identity.displayName;

  return { signerName, orcid: identityOrcid };
}

export async function getSignatureIssuerDescriptor() {
  const issuerKey = await getOrCreateIssuerKey();
  return {
    model: 'OMI-SIGNATURE-ISSUER',
    version: '0.2.0',
    issuer: issuerKey.issuer,
    keyId: issuerKey.key_id,
    algorithm: 'Ed25519' as const,
    pqAlgorithm: 'ML-DSA-65' as const,
    publicKeySpki: issuerKey.public_key_spki,
    pqPublicKey: issuerKey.pq_public_key,
    fingerprint: issuerFingerprint(issuerKey.public_key_spki, issuerKey.pq_public_key),
  };
}

export async function createCredentialAttestation(input: {
  credentialId: string;
  publicKeySpki: string;
  pqPublicKey: string;
  identity: VerifiedSigningIdentity;
}): Promise<OmiCredentialAttestation> {
  const issuerKey = await getOrCreateIssuerKey();
  const payload: CredentialAttestationPayload = {
    model: CREDENTIAL_ATTESTATION_MODEL,
    version: CREDENTIAL_ATTESTATION_VERSION,
    issuer: issuerKey.issuer,
    issuedAt: new Date().toISOString(),
    credential: {
      credentialId: input.credentialId,
      algorithm: 'ES256',
      publicKeySpki: input.publicKeySpki,
      pqPublicKey: input.pqPublicKey,
    },
    identity: {
      provider: 'ORCID',
      issuer: input.identity.issuer,
      subject: input.identity.subject,
      displayName: input.identity.displayName,
    },
  };
  const protectedHeader = {
    alg: 'EdDSA',
    pqAlg: 'ML-DSA-65',
    typ: 'omi-signing-credential-attestation+jws',
    kid: issuerKey.key_id,
  };
  const protectedEncoded = base64Url(canonicalJson(protectedHeader));
  const payloadEncoded = base64Url(canonicalJson(payload));
  const signingInput = Buffer.from(`${protectedEncoded}.${payloadEncoded}`, 'ascii');
  const { signature, pqSignature } = signIssuerMessage(issuerKey, signingInput);
  return {
    pqSignature,
    model: CREDENTIAL_ATTESTATION_MODEL,
    version: CREDENTIAL_ATTESTATION_VERSION,
    protected: protectedEncoded,
    payload: payloadEncoded,
    signature,
    issuerKey: {
      issuer: issuerKey.issuer,
      keyId: issuerKey.key_id,
      algorithm: 'Ed25519',
      publicKeySpki: issuerKey.public_key_spki,
      pqPublicKey: issuerKey.pq_public_key,
      fingerprint: issuerFingerprint(issuerKey.public_key_spki, issuerKey.pq_public_key),
    },
  };
}

const origin = new URL(env.FRONTEND_ORIGIN).origin;

async function getOrCreateIssuerKey(): Promise<IssuerKeyRow> {
  const [active] = await prisma.$queryRaw<IssuerKeyRow[]>`
    SELECT * FROM signature_issuer_keys WHERE issuer = ${origin} AND active AND revoked_at IS NULL
      AND pq_public_key IS NOT NULL AND encrypted_pq_seed IS NOT NULL`;
  return active ?? manageIssuer();
}

// Operator-only entry point. The expected key ID prevents two concurrent
// rotations from silently retiring the newly generated pair.
export async function manageIssuer(change?: { action: 'rotate' | 'revoke'; keyId: string }) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`LOCK TABLE signature_issuer_keys IN SHARE ROW EXCLUSIVE MODE`;
    if (change) {
      const revoked = change.action === 'revoke';
      const count = await tx.$executeRaw`UPDATE signature_issuer_keys SET active = FALSE,
        retired_at = COALESCE(retired_at, CURRENT_TIMESTAMP),
        revoked_at = CASE WHEN ${revoked} THEN CURRENT_TIMESTAMP ELSE revoked_at END
        WHERE issuer = ${origin} AND key_id = ${change.keyId} AND revoked_at IS NULL AND (active OR ${revoked})`;
      if (count !== 1) throw Error('Unknown or already replaced issuer key.');
    }
    // A previous API instance can provision a classical key after migration
    // but before restart, or during a code-only rollback. Keep its public key.
    await tx.$executeRaw`UPDATE signature_issuer_keys SET active = FALSE, retired_at = COALESCE(retired_at, CURRENT_TIMESTAMP)
      WHERE issuer = ${origin} AND active AND algorithm = 'Ed25519'
        AND pq_public_key IS NULL AND encrypted_pq_seed IS NULL`;
    const [existing] = await tx.$queryRaw<IssuerKeyRow[]>`
      SELECT * FROM signature_issuer_keys WHERE issuer = ${origin} AND active AND revoked_at IS NULL`;
    if (existing) return existing;
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
    const encrypted = JSON.stringify(encryptSecret(privateKey.export({format: 'der', type: 'pkcs8'}).toString('base64url')));
    const seed = randomBytes(32);
    const keys = ml_dsa65.keygen(seed);
    keys.secretKey.fill(0);
    const pq = Buffer.from(keys.publicKey).toString('base64url');
    const encryptedPq = JSON.stringify(encryptSecret(seed.toString('base64url')));
    seed.fill(0);
    const kid = 'omi-hybrid-' + issuerFingerprint(spki, pq).slice(0, 32);
    const [created] = await tx.$queryRaw<IssuerKeyRow[]>`INSERT INTO signature_issuer_keys
      (id, issuer, key_id, public_key_spki, encrypted_private_key, algorithm, active, pq_public_key, encrypted_pq_seed)
      VALUES (${randomUUID()}::uuid, ${origin}, ${kid}, ${spki}, ${encrypted}, 'Ed25519+ML-DSA-65', TRUE, ${pq}, ${encryptedPq})
      RETURNING *`;
    if (!created) throw Error('Signing issuer initialization failed.');
    return created;
  });
}

export async function signingTrustDirectory() {
  const issuers = await prisma.$queryRaw<Array<{ key_id: string; public_key_spki: string; pq_public_key: string | null;
    active: boolean; revoked_at: Date | null }>>`
    SELECT key_id, public_key_spki, pq_public_key, active, revoked_at FROM signature_issuer_keys WHERE issuer = ${origin}`;
  const revoked = await prisma.$queryRaw<Array<{credential_id: string}>>`
    SELECT credential_id FROM author_signing_credentials WHERE revoked_at IS NOT NULL`;
  return { issuer: origin, keys: issuers.map(row => ({
    keyId: row.key_id, fingerprint: issuerFingerprint(row.public_key_spki, row.pq_public_key),
    state: row.revoked_at ? 'revoked' : row.active ? 'active' : 'retired',
  })), revokedCredentials: revoked.map(row => sha256(row.credential_id)) };
}

function decryptPrivateKey(serialized: string): string {
  const parsed = JSON.parse(serialized) as Partial<EncryptedSecret>;
  if (!parsed.ciphertext || !parsed.iv || !parsed.authTag) {
    throw new Error('Stored signature issuer private key is invalid.');
  }
  return decryptSecret(parsed as EncryptedSecret);
}

function normalizeStateForDigest(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeStateForDigest);
  if (!value || typeof value !== 'object') return value;

  const object = value as Record<string, unknown>;
  const normalized: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(object)) {
    normalized[key] = normalizeStateForDigest(child);
  }

  const visual = asRecord(normalized.visual);
  if (visual?.kind === 'image' && typeof visual.assetId === 'string' && visual.assetId) {
    normalized.visual = { ...visual, src: '' };
  }
  return normalized;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function normalizeOrcid(value: string): string {
  const normalized = value
    .trim()
    .replace(/^https?:\/\/orcid\.org\//i, '')
    .toUpperCase();
  return /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(normalized) ? normalized : '';
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function base64Url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function signIssuerMessage(issuerKey: IssuerKeyRow, signingInput: Buffer) {
  const privateKey = createPrivateKey({
    key: Buffer.from(decryptPrivateKey(issuerKey.encrypted_private_key), 'base64url'),
    format: 'der',
    type: 'pkcs8',
  });
  const signature = signBytes(null, signingInput, privateKey).toString('base64url');

  const seed = Buffer.from(decryptPrivateKey(issuerKey.encrypted_pq_seed), 'base64url');
  const keys = ml_dsa65.keygen(seed);
  let pqSignature: string;
  try {
    pqSignature = Buffer.from(ml_dsa65.sign(signingInput, keys.secretKey)).toString('base64url');
  } finally { keys.secretKey.fill(0); seed.fill(0); }
  return { signature, pqSignature };
}

// Distinct protocol domain. Never sign arbitrary bytes submitted by a client.
export async function sealPublication(payload: object) {
  const key = await getOrCreateIssuerKey();
  const body = { model: 'OMI-PUBLICATION-RECEIPT', version: '1.0', issuer: key.issuer,
    keyId: key.key_id, publicKeySpki: key.public_key_spki, pqPublicKey: key.pq_public_key, payload };
  const input = Buffer.from('OMI-PUBLICATION-RECEIPT-1\n' + canonicalJson(body));
  return { ...body, ...signIssuerMessage(key, input) };
}
