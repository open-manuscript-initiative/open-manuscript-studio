import { identityPrisma } from '../lib/identityPrisma.js';
import { prisma } from '../lib/prisma.js';
import { automaticRenewalAvailable, changeEvidence, claimDue, EvidenceConflict, type StoredProof } from './storedEvidence.js';
import { TimestampUnavailableError } from './timestamp.js';

async function confirmAccount(row: StoredProof) {
  const { issuer, subject } = row.signed_payload.signer;
  const linked = await identityPrisma.userIdentity.findFirst({
    where: { userId: row.user_id, provider: 'ORCID', issuer, subject, user: { status: 'ACTIVE' } },
    select: { id: true },
  });
  if (!linked) throw new EvidenceConflict();
}

async function recordFailure(row: StoredProof, error: unknown) {
  // Only transient TSA failures are retried. Never hammer a short-lived
  // signer, an untrusted chain or a deactivated account.
  const retryHours = error instanceof TimestampUnavailableError ? [1, 6, 24][row.renew_failures] : undefined;
  const issue = retryHours ? 'retry' : error instanceof EvidenceConflict ? 'authorization' : 'failed';
  return prisma.$executeRaw`UPDATE publication_signature_evidence SET
      renew_issue = ${issue}, renew_failures = renew_failures + 1,
      renew_next_at = CURRENT_TIMESTAMP + ${retryHours ?? null}::integer * INTERVAL '1 hour',
      renew_lease = NULL, renew_lease_until = NULL
    WHERE id = ${row.id}::uuid AND auto_renew AND renew_lease = ${row.renew_lease}::uuid`;
}

export async function renewDueArchives(stopping: () => boolean = () => false) {
  const totals = { renewed: 0, attention: 0 };
  for (let i = 0; i < 10 && !stopping(); i++) {
    const row = await claimDue();
    if (!row) break;
    try {
      const updated = await changeEvidence(row, 'automatic', undefined, () => confirmAccount(row));
      totals.renewed++;
      if (updated.renew_issue) totals.attention++;
    } catch (error) {
      if (await recordFailure(row, error)) totals.attention++;
    }
  }
  return totals;
}

export function startArchiveRenewals() {
  if (!automaticRenewalAvailable()) return;
  let stopped = false;
  let running: Promise<void> | undefined;
  let timer: NodeJS.Timeout;
  function schedule(delay: number) {
    timer = setTimeout(() => {
      running = renewDueArchives(() => stopped).then(({ renewed, attention }) => {
        if (renewed || attention) console.info('Studio archive renewal', { renewed, attention });
      }).catch(() => {
        console.warn('Studio archive renewal scan failed.');
      }).finally(() => {
        if (!stopped) schedule(5 * 60_000);
      });
    }, delay);
    timer.unref();
  }
  schedule(15_000);
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
