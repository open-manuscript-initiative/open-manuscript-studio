import { hash } from './archive.js';
import { signingDocument } from './qualified.js';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { inspectEditorialWorkflow, inspectOmpEditorialWorkflow } from '../services/editorialConnectorService.js';
import { canonicalJson, sealPublication } from './publicationSignatureCrypto.js';
import { evidenceFields, storedBase, type StoredProof } from './storedEvidence.js';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const https = z.string().url().max(1024).refine(value => {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search;
});
const label = z.string().trim().min(1).max(512).regex(/^[^\p{Cc}]+$/u);
const author = z.object({ name: label.max(200), orcid: z.string().regex(/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/).optional() }).strict();
export const targetSchema = z.object({
  reference: z.object({ signatureId: z.string().uuid(), manuscriptId: label, revisionId: label,
    revisionDigest: digest, signingReceiptDigest: digest }).strict(),
  operatorId: z.string().uuid(), connectionId: z.string().uuid(), provider: z.enum(['ojs', 'omp']),
  baseUrl: https.refine(value => value === new URL(value).href.replace(/\/+$/, '')), submissionId: z.number().int().positive(), publicationId: z.number().int().positive(),
  publicUrl: https, locale: z.string().regex(/^[\w-]{2,32}$/), authors: z.array(author).min(1).max(100),
  doi: z.string().regex(/^10\.\d{4,9}\/\S+$/).max(256).optional(),
  ark: z.string().regex(/^ark:\/?\d+\/\S+$/).max(256).optional(),
  artifacts: z.object({ pdf: digest.optional(), html: digest.optional() }).strict().refine(a => !!(a.pdf || a.html)),
}).strict().refine(t => new URL(t.publicUrl).origin === new URL(t.baseUrl).origin);
export type PublicationTarget = z.infer<typeof targetSchema>;
export const archiveAck = z.object({ service: label, accession: label, acceptedAt: z.string().datetime(),
  artifactDigest: digest }).strict();
type Row = StoredProof & { publication_target: PublicationTarget | null };
const origin = new URL(env.FRONTEND_ORIGIN).origin;

// Only the local publisher operator can bind a revision or attest an archival deposit.
// PKP workflow responses do not attest DOI, ARK, contributors or file hashes.
export async function registerTarget(input: unknown) {
  const target = targetSchema.parse(input);
  const ref = target.reference;
  const [row] = await prisma.$queryRaw<Row[]>`
    SELECT ${evidenceFields}, e.publication_target FROM publication_signature_evidence e
    WHERE id = ${ref.signatureId}::uuid AND manuscript_id = ${ref.manuscriptId} AND revision_id = ${ref.revisionId}
      AND state_digest = ${ref.revisionDigest}`;
  if (!row || hash(signingDocument(storedBase(row))) !== ref.signingReceiptDigest ||
      !target.authors.some(a => a.orcid === row.signed_payload.signer.orcid)) throw Error('Wrong publication reference.');
  if (row.publication_target && canonicalJson(row.publication_target) === canonicalJson(target)) return;
  const count = await prisma.$executeRaw`UPDATE publication_signature_evidence
    SET publication_target = ${JSON.stringify(target)}::jsonb, publication_check_at = CURRENT_TIMESTAMP
    WHERE id = ${row.id}::uuid AND publication_target IS NULL AND publication_receipt IS NULL`;
  if (!count) throw Error('Publication already bound.');
}

// A stale read in flight cannot finalize a removed or replaced target.
export async function unbindTarget(input: unknown) {
  const target = targetSchema.parse(input);
  const count = await prisma.$executeRaw`UPDATE publication_signature_evidence
    SET publication_target = NULL, publication_check_at = NULL
    WHERE id = ${target.reference.signatureId}::uuid AND publication_target = ${JSON.stringify(target)}::jsonb
      AND publication_receipt IS NULL AND credential_attestation->'issuerKey'->>'issuer' = ${origin}`;
  if (count !== 1) throw Error('Expected a pending publication.');
}

export async function inspectTarget(target: PublicationTarget) {
  const inspect = target.provider === 'ojs' ? inspectEditorialWorkflow : inspectOmpEditorialWorkflow;
  return (await inspect(target.operatorId, target.connectionId, target.submissionId, target.baseUrl)).snapshot;
}

export function publicationFacts(target: PublicationTarget, snapshot: Awaited<ReturnType<typeof inspectTarget>>) {
  if (snapshot.authority !== target.provider.toUpperCase() || snapshot.submissionId !== target.submissionId ||
      snapshot.publicationId !== target.publicationId) throw Error('Publication changed.');
  // PKPSubmission::STATUS_PUBLISHED. A scheduled issue or transferred proof is insufficient.
  if (snapshot.submissionStatus !== 3 || snapshot.publicationStatus !== 3) return;
  const value = snapshot.metadata.datePublished;
  // Some PKP 3.5 installations serialize a date field as SQL midnight.
  const date = value?.endsWith(' 00:00:00') ? value.slice(0, -9) : value;
  if (!date || !z.union([z.string().date(), z.string().datetime({ offset: true })]).safeParse(date).success ||
      Date.parse(date) > Date.now()) return;
  return { authority: snapshot.authority, publicationId: snapshot.publicationId, submissionId: snapshot.submissionId,
    title: label.parse(snapshot.metadata.title[target.locale]), publishedAt: date, workflowDigest: hash(snapshot.stateToken) };
}

// No network I/O inside the transaction. Recheck the binding and serialize against
// schedule changes, late TSA responses and a second observer of the same publication.
export async function confirmPublication(target: PublicationTarget, inspect = inspectTarget) {
  const facts = publicationFacts(target, await inspect(target));
  if (!facts) return false;
  const { reference, authors, doi, ark, publicUrl, artifacts } = target;
  const receipt = await sealPublication({ reference, publication: facts, publisher: {
    authors, publicUrl, artifacts, ...(doi && { doi }), ...(ark && { ark }),
  }, observedAt: new Date().toISOString() });
  const changed = await prisma.$executeRaw`UPDATE publication_signature_evidence SET
    publication_receipt = ${JSON.stringify(receipt)}::jsonb, publication_check_at = NULL,
    auto_renew = institutional_renewal,
    renew_next_at = CASE WHEN institutional_renewal THEN renew_next_at END,
    renew_issue = CASE WHEN institutional_renewal THEN renew_issue END,
    renew_failures = CASE WHEN institutional_renewal THEN renew_failures ELSE 0 END,
    renew_lease = CASE WHEN institutional_renewal THEN renew_lease END,
    renew_lease_until = CASE WHEN institutional_renewal THEN renew_lease_until END
    WHERE id = ${reference.signatureId}::uuid AND publication_target = ${JSON.stringify(target)}::jsonb
      AND publication_receipt IS NULL AND credential_attestation->'issuerKey'->>'issuer' = ${origin}`;
  return changed === 1;
}

export async function acknowledgeDeposit(id: string, input: unknown) {
  const ack = archiveAck.parse(input);
  const [row] = await prisma.$queryRaw<Array<{ publication_receipt: {
    payload: { publisher: { artifacts: Record<string, string> }; publication: { publishedAt: string }; archive?: unknown }
  } }>>`SELECT publication_receipt FROM publication_signature_evidence WHERE id = ${z.string().uuid().parse(id)}::uuid
    AND publication_receipt IS NOT NULL AND credential_attestation->'issuerKey'->>'issuer' = ${origin}`;
  const previous = row?.publication_receipt;
  if (!previous || !Object.values(previous.payload.publisher.artifacts).includes(ack.artifactDigest) ||
      Date.parse(ack.acceptedAt) < Date.parse(previous.payload.publication.publishedAt) ||
      Date.parse(ack.acceptedAt) > Date.now()) throw Error('Unmatched archive acknowledgment.');
  if (previous.payload.archive && canonicalJson(previous.payload.archive) === canonicalJson(ack)) return;
  if (previous.payload.archive) throw Error('Deposit already confirmed.');
  const receipt = await sealPublication({ ...previous.payload, archive: ack });
  const count = await prisma.$executeRaw`UPDATE publication_signature_evidence SET publication_receipt = ${JSON.stringify(receipt)}::jsonb
    WHERE id = ${id}::uuid AND publication_receipt = ${JSON.stringify(previous)}::jsonb`;
  if (!count) throw Error('Receipt changed.');
}

export async function checkPublications(inspect = inspectTarget, stopping = () => false) {
  let published = 0, failed = 0;
  for (let i = 0; i < 10 && !stopping(); i++) {
    const [row] = await prisma.$queryRaw<Row[]>`WITH candidate AS (
      SELECT id FROM publication_signature_evidence WHERE publication_check_at <= CURRENT_TIMESTAMP
        AND publication_receipt IS NULL AND credential_attestation->'issuerKey'->>'issuer' = ${origin}
      ORDER BY publication_check_at, id LIMIT 1 FOR UPDATE SKIP LOCKED)
      UPDATE publication_signature_evidence e SET publication_check_at = CURRENT_TIMESTAMP + INTERVAL '1 hour'
      FROM candidate WHERE e.id = candidate.id RETURNING e.publication_target`;
    if (!row) break;
    try {
      if (await confirmPublication(targetSchema.parse(row.publication_target), inspect)) published++;
    } catch { failed++; }
  }
  return { published, failed };
}

export function startPublicationChecks() {
  if (process.env.OMI_PUBLICATION_CHECKS !== 'true') return;
  let stopped = false;
  let running: Promise<void> | undefined;
  const tick = () => {
    if (stopped || running) return;
    running = checkPublications(inspectTarget, () => stopped).then(({ published, failed }) => {
      if (published || failed) console.info('Studio publication checks', { published, failed });
    }).catch(() => console.warn('Publication scan failed.')).finally(() => { running = undefined; });
  };
  const timer = setInterval(tick, 60000);
  timer.unref();
  tick();
  return async () => { stopped = true; clearInterval(timer); await running; };
}
