import { createHash } from 'node:crypto';
import { z } from 'zod';
import { issueTimestamp, inspectTimestamp } from './timestamp.js';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const token = z.string().min(1).max(65536).regex(/^[A-Za-z0-9_-]+$/);
const recordSchema = z.object({ response: token, cadesDigest: digest.optional() }).strict();
export const archiveSchema = z.array(recordSchema).max(24).refine(
  entries => JSON.stringify(entries).length <= 524288, 'Archive size limit reached.',
);
export const baseSchema = z.object({ digest, revisionDigest: digest, original: token.optional() }).strict();
export type ArchiveBase = z.infer<typeof baseSchema>;
export type ArchiveChain = z.infer<typeof archiveSchema>;

export const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

// A portable Studio renewal chain, not an ASN.1 EvidenceRecord. No server
// clock or issuer-supplied "verified" flag participates in validation.
export function renewalDigest(base: ArchiveBase, chain: ArchiveChain, index: number, cadesDigest?: string) {
  return hash(['OMI-ARCHIVE-1', base.revisionDigest, base.digest, base.original ?? '',
    String(index), index ? hash(chain[index - 1]!.response) : '', cadesDigest ?? ''].join('\n'));
}

export async function inspectArchive(base: ArchiveBase, chain: ArchiveChain, cadesDigest?: string) {
  archiveSchema.parse(chain);
  baseSchema.parse(base);
  let covered = false;
  for (const entry of chain) {
    if (entry.cadesDigest) {
      if (entry.cadesDigest !== cadesDigest) throw Error('Detached signature mismatch.');
      covered = true;
    } else if (covered) throw Error('Detached signature coverage removed.');
  }
  // Start with a current trust anchor. Validate each older certificate chain
  // at the time its token was witnessed, never at an untrusted claimed date.
  let witnessedAt: number | undefined;
  let signerExpiresAt: string | undefined;
  const times = new Array<string>(chain.length);
  for (let i = chain.length - 1; i >= 0; i--) {
    const entry = chain[i]!;
    const imprint = renewalDigest(base, chain, i, entry.cadesDigest);
    const latest = witnessedAt === undefined;
    const { time, expiresAt } = await inspectTimestamp(imprint, entry.response, witnessedAt, latest);
    if (latest) signerExpiresAt = expiresAt;
    witnessedAt = Date.parse(time);
    times[i] = time;
  }
  const original = base.original ? await inspectTimestamp(base.digest, base.original, witnessedAt, !chain.length) : undefined;
  return { times, originalTime: original?.time, coversCades: covered, signerExpiresAt: signerExpiresAt ?? original?.expiresAt };
}

export async function renewArchive(base: ArchiveBase, chain: ArchiveChain, cadesDigest?: string,
  beforeIssue?: () => Promise<void>) {
  if (chain.length >= 24) throw Error('Archive limit reached.');
  await inspectArchive(base, chain, cadesDigest);
  const imprint = renewalDigest(base, chain, chain.length, cadesDigest);
  await beforeIssue?.();
  const stamp = await issueTimestamp(imprint, true);
  if (!stamp) throw Error('Archive renewal requires a TSA.');
  const next = archiveSchema.parse([...chain, { response: stamp.response, ...(cadesDigest && { cadesDigest }) }]);
  const report = await inspectArchive(base, next, cadesDigest);
  return { chain: next, report };
}
