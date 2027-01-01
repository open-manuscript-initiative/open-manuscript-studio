import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { checkExternalReply, externalQuery } from './timestamp.js';
import { renewalDigest, archiveSchema, baseSchema, hash, inspectArchive, renewArchive, type ArchiveChain } from './archive.js';
import { canonicalJson, type OmiCredentialAttestation } from './publicationSignatureCrypto.js';
import { evidenceOptions, validateQualified } from './qualified.js';
import { planRenewal, type RenewalPlan } from './renewalPolicy.js';

const origin = new URL(env.FRONTEND_ORIGIN).origin;

// The pg adapter interprets wall-clock values as UTC. Project actual UTC
// wall times for the API, independent of the database session's time zone.
// Due comparisons and lease expiry remain native timestamptz operations.
export const evidenceFields = Prisma.sql`
  e.publication_receipt, e.publication_target IS NOT NULL AS bound, e.institutional_renewal, e.external_query,
  e.id, e.user_id, e.auto_renew, e.renew_issue, e.renew_failures, e.renew_lease,
  e.renew_next_at AT TIME ZONE 'UTC' AS renew_next_at,
  e.renew_expires_at AT TIME ZONE 'UTC' AS renew_expires_at,
  e.renewed_auto_at AT TIME ZONE 'UTC' AS renewed_auto_at,
  e.signed_payload, e.credential_attestation, e.nonce, e.authenticator_data, e.client_data_json,
  e.state_digest, e.signature, e.pq_signature, e.timestamp_response, e.archive_chain, e.qualified_cades,
  e.signing_credential_id`;

export interface StoredProof {
  publication_receipt: { payload: { archive?: unknown } } | null; bound: boolean;
  institutional_renewal: boolean; external_query: string | null;
  id: string; user_id: string;
  auto_renew: boolean; renew_next_at: Date | null; renew_expires_at: Date | null;
  renewed_auto_at: Date | null; renew_issue: string | null; renew_failures: number;
  renew_lease: string | null;
  signed_payload: { version: string; signer: { issuer: string; subject: string; orcid: string }; timestampRequired: boolean };
  credential_attestation: OmiCredentialAttestation;
  nonce: string; authenticator_data: string; client_data_json: string;
  state_digest: string; signature: string; pq_signature: string;
  timestamp_response: string | null; archive_chain: ArchiveChain; qualified_cades: string | null;
  signing_credential_id: string;
}

// Reconstruct the same canonical imprint for signatures already issued before
// preservation was enabled. Never use a caller-supplied imprint for issuance.
export function storedBase(row: StoredProof) {
  const payload = row.signed_payload;
  const issuerAttestation = row.credential_attestation;
  if (payload.version !== '0.3.0' || issuerAttestation.issuerKey.issuer !== origin ||
      payload.timestampRequired !== !!row.timestamp_response) throw Error('Unsupported signing record.');
  const challenge = createHash('sha256').update(canonicalJson(payload) + '\n' + row.nonce).digest('base64url');
  const evidence = {
    format: 'webauthn-assertion', origin, rpId: new URL(origin).hostname, nonce: row.nonce, challenge,
    authenticatorData: row.authenticator_data, clientDataJSON: row.client_data_json,
    signature: row.signature, pqSignature: row.pq_signature,
  };
  return baseSchema.parse({
    digest: hash(canonicalJson({ payload, evidence, issuerAttestation })),
    revisionDigest: row.state_digest,
    ...(row.timestamp_response && { original: row.timestamp_response }),
  });
}

export function head(chain: ArchiveChain, cades: string | null) {
  return hash(canonicalJson({ chain, cades }));
}

export function automaticRenewalAvailable() {
  return process.env.OMI_ARCHIVE_AUTO_RENEW === 'true' && evidenceOptions().renewal;
}

export function institutionalAvailable() {
  return env.DEPLOYMENT_MODE === 'institutional' && process.env.OMI_INSTITUTIONAL_RENEWAL === 'true'
    && automaticRenewalAvailable();
}

export function scheduleStatus(row: StoredProof, expected: string) {
  return {
    enabled: row.auto_renew,
    phase: row.publication_receipt?.payload.archive ? 'archived' : row.publication_receipt ? 'published' : row.bound ? 'pending' : 'signed',
    institutional: row.institutional_renewal,
    allowInstitutional: institutionalAvailable(),
    available: row.institutional_renewal ? institutionalAvailable() : !row.publication_receipt && automaticRenewalAvailable(),
    nextAt: row.renew_next_at,
    expiresAt: row.renew_expires_at,
    lastRenewedAt: row.renewed_auto_at,
    issue: row.renew_issue,
    newer: head(row.archive_chain, row.qualified_cades) !== expected,
  };
}

export class EvidenceConflict extends Error {}

// A short transaction claims one signature. Expired claims can be recovered
// after process termination. No database connection is held across TSA I/O.
export async function claimDue() {
  if (!automaticRenewalAvailable()) return;
  const [row] = await prisma.$queryRaw<StoredProof[]>`
    WITH candidate AS (
      SELECT id FROM publication_signature_evidence
      WHERE auto_renew AND (NOT institutional_renewal OR ${institutionalAvailable()})
        AND (publication_receipt IS NULL OR institutional_renewal) AND renew_next_at <= CURRENT_TIMESTAMP
        AND (renew_lease_until IS NULL OR renew_lease_until <= CURRENT_TIMESTAMP)
        AND credential_attestation->'issuerKey'->>'issuer' = ${origin}
      ORDER BY renew_next_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE publication_signature_evidence e SET renew_lease = ${randomUUID()}::uuid,
      renew_lease_until = CURRENT_TIMESTAMP + INTERVAL '15 minutes'
    FROM candidate WHERE e.id = candidate.id RETURNING ${evidenceFields}`;
  return row;
}

export async function claimManual(row: StoredProof) {
  const [claimed] = await prisma.$queryRaw<StoredProof[]>`
    UPDATE publication_signature_evidence e SET renew_lease = ${randomUUID()}::uuid,
      renew_lease_until = CURRENT_TIMESTAMP + INTERVAL '15 minutes'
    WHERE id = ${row.id}::uuid AND user_id = ${row.user_id}::uuid
      AND (renew_lease_until IS NULL OR renew_lease_until <= CURRENT_TIMESTAMP)
      AND auto_renew = ${row.auto_renew}
      AND archive_chain = ${JSON.stringify(row.archive_chain)}::jsonb
      AND qualified_cades IS NOT DISTINCT FROM ${row.qualified_cades}::text
    RETURNING ${evidenceFields}`;
  if (!claimed) throw new EvidenceConflict();
  return claimed;
}

export async function releaseClaim(row: StoredProof) {
  await prisma.$executeRaw`UPDATE publication_signature_evidence
    SET renew_lease = NULL, renew_lease_until = NULL
    WHERE id = ${row.id}::uuid AND renew_lease = ${row.renew_lease}::uuid`;
}

export async function disableSchedule(row: StoredProof) {
  // Cancelling is also allowed with an older file, after revocation or if
  // the operator disabled the service. Invalidate outstanding writers.
  const [updated] = await prisma.$queryRaw<StoredProof[]>`UPDATE publication_signature_evidence e SET
    institutional_renewal = FALSE, auto_renew = FALSE, renew_next_at = NULL, renew_issue = NULL, renew_failures = 0,
    renew_lease = NULL, renew_lease_until = NULL
    WHERE id = ${row.id}::uuid AND user_id = ${row.user_id}::uuid RETURNING ${evidenceFields}`;
  if (!updated) throw new EvidenceConflict();
  return updated;
}

export async function assertClaim(row: StoredProof, automatic: boolean) {
  const keys = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT e.id FROM publication_signature_evidence e
      JOIN author_signing_credentials c ON c.id = e.signing_credential_id AND c.user_id = e.user_id
      JOIN signature_issuer_keys i ON i.issuer = ${origin} AND i.key_id = ${row.credential_attestation.issuerKey.keyId}
    WHERE e.id = ${row.id}::uuid AND e.renew_lease = ${row.renew_lease}::uuid
      AND e.renew_lease_until > CURRENT_TIMESTAMP AND c.revoked_at IS NULL AND i.revoked_at IS NULL
      AND (NOT ${automatic} OR e.auto_renew)`;
  if (!keys.length || (automatic && (!automaticRenewalAvailable() || (row.institutional_renewal && !institutionalAvailable())))) throw new EvidenceConflict();
}

// Shared by scheduled work and interactive requests. A late response cannot
// overwrite a newer chain, survive cancellation, or bypass key revocation.
async function commit(row: StoredProof, chain: ArchiveChain, qualified: string | null,
  plan: RenewalPlan | null, automatic: boolean, institutional: boolean) {
  return prisma.$transaction(async tx => {
    const keys = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT c.id FROM author_signing_credentials c JOIN signature_issuer_keys i
        ON i.issuer = ${origin} AND i.key_id = ${row.credential_attestation.issuerKey.keyId}
      WHERE c.id = ${row.signing_credential_id}::uuid AND c.user_id = ${row.user_id}::uuid
        AND c.revoked_at IS NULL AND i.revoked_at IS NULL FOR SHARE OF c, i`;
    if (!keys.length || (automatic && (!automaticRenewalAvailable() || (row.institutional_renewal && !institutionalAvailable())))) throw new EvidenceConflict();
    const [saved] = await tx.$queryRaw<StoredProof[]>`UPDATE publication_signature_evidence e SET
      archive_chain = ${JSON.stringify(chain)}::jsonb, qualified_cades = ${qualified},
      external_query = NULL, institutional_renewal = ${institutional},
      auto_renew = ${plan !== null}, renew_next_at = ${plan?.next ?? null}::timestamptz,
      renew_expires_at = ${plan?.expiry ?? null}::timestamptz,
      renewed_auto_at = CASE WHEN ${automatic} THEN CURRENT_TIMESTAMP ELSE renewed_auto_at END,
      renew_issue = ${plan?.issue ?? null}, renew_failures = 0, renew_lease = NULL, renew_lease_until = NULL
      WHERE id = ${row.id}::uuid AND user_id = ${row.user_id}::uuid
        AND renew_lease = ${row.renew_lease}::uuid AND renew_lease_until > CURRENT_TIMESTAMP
        AND auto_renew = ${row.auto_renew}
        AND archive_chain = ${JSON.stringify(row.archive_chain)}::jsonb
        AND qualified_cades IS NOT DISTINCT FROM ${row.qualified_cades}::text RETURNING ${evidenceFields}`;
    if (!saved) throw new EvidenceConflict();
    return saved;
  });
}

export async function prepareExternal(row: StoredProof) {
  if (!evidenceOptions().personal || row.archive_chain.length >= 24) throw new EvidenceConflict();
  await assertClaim(row, false);
  const seal = row.qualified_cades ? hash(Buffer.from(row.qualified_cades, 'base64url')) : undefined;
  const query = await externalQuery(renewalDigest(storedBase(row), row.archive_chain, row.archive_chain.length, seal));
  const saved = await prisma.$executeRaw`UPDATE publication_signature_evidence SET external_query = ${query},
    renew_lease = NULL, renew_lease_until = NULL WHERE id = ${row.id}::uuid
    AND renew_lease = ${row.renew_lease}::uuid AND renew_lease_until > CURRENT_TIMESTAMP`;
  if (!saved) throw new EvidenceConflict();
  return query;
}

export async function changeEvidence(row: StoredProof, action: 'renew' | 'attach' | 'enable' | 'automatic' | 'institutional' | 'external',
  cades?: string, confirmIdentity?: () => Promise<void>) {
  const automatic = action === 'automatic';
  const base = storedBase(row);
  let chain = archiveSchema.parse(row.archive_chain);
  let qualified = row.qualified_cades;
  await assertClaim(row, automatic);
  const seal = qualified ? hash(Buffer.from(qualified, 'base64url')) : undefined;
  let plan: RenewalPlan | null = null;
  if (action === 'enable' || action === 'institutional') {
    if (action === 'institutional' ? !institutionalAvailable() : !!row.publication_receipt) throw new EvidenceConflict();
    if (!automaticRenewalAvailable() || row.auto_renew || chain.length >= 24) throw new EvidenceConflict();
    plan = planRenewal(await inspectArchive(base, chain, seal), !!qualified, false);
  } else if (action === 'external') {
    if (!cades || !row.external_query || !evidenceOptions().personal) throw new EvidenceConflict();
    await checkExternalReply(renewalDigest(base, chain, chain.length, seal), row.external_query, cades);
    chain = archiveSchema.parse([...chain, { response: cades, ...(seal && { cadesDigest: seal }) }]);
    const report = await inspectArchive(base, chain, seal);
    if (row.auto_renew) plan = planRenewal(report, !!qualified, true);
  } else if (action === 'attach') {
    if (!cades || qualified || !evidenceOptions().validation) throw new EvidenceConflict();
    await validateQualified(base, cades);
    qualified = cades;
    // The existing archive cannot cover the newly attached proof.
    if (row.auto_renew) plan = {
      next: chain.length >= 24 ? null : new Date().toISOString(),
      expiry: row.renew_expires_at?.toISOString() ?? null,
      issue: chain.length >= 24 ? 'capacity' : null,
    };
  } else {
    if ((row.publication_receipt && !(row.institutional_renewal && institutionalAvailable())) || !evidenceOptions().renewal || (automatic && !confirmIdentity)) throw new EvidenceConflict();
    const result = await renewArchive(base, chain, seal, async () => {
      await confirmIdentity?.();
      await assertClaim(row, automatic);
    });
    chain = result.chain;
    if (row.auto_renew) plan = planRenewal(result.report, !!qualified, true);
    await confirmIdentity?.();
  }
  return commit(row, chain, qualified, plan, automatic, row.institutional_renewal || action === 'institutional');
}
