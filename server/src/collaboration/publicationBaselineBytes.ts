import { createHash } from 'node:crypto';
import type { PublicationServerBaseline } from './publicationUpdatePolicy.js';

const maxBytes = 8 * 1024 * 1024;
const format = 'omi:publication-baseline-bytes:1';
const validId = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= limit && value.trim() === value;

/** Structural and cryptographic check only. The caller must additionally
 * validate the portable OMI schema, resolve the authoritative revision and
 * compare the state with that revision before initializing persistence. */
export function inspectPublicationBaselineBytes(baseline: PublicationServerBaseline, expectedDigest?: string): string | null {
  try {
    if (!validId(baseline.documentId, 128) || !validId(baseline.revisionId, 256)
      || !baseline.bytes.length || baseline.bytes.length > maxBytes
      || !baseline.studyRoots.length || new Set(baseline.studyRoots).size !== baseline.studyRoots.length
      || baseline.studyRoots.some(root => !validId(root, 256) || root.startsWith('omi:publication-'))) return null;
    const bytes = Buffer.from(baseline.bytes);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (expectedDigest !== undefined && expectedDigest !== digest) return null;
    const envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!envelope || Object.keys(envelope).length !== 5 || envelope.format !== format
      || envelope.manuscriptId !== baseline.documentId || envelope.revisionId !== baseline.revisionId
      || !Array.isArray(envelope.studyRoots) || envelope.studyRoots.length !== baseline.studyRoots.length
      || baseline.studyRoots.some((root, index) => root !== envelope.studyRoots[index])
      || !envelope.state || envelope.state.id !== baseline.documentId
      || !Array.isArray(envelope.state.sections)) return null;
    return digest;
  } catch { return null; }
}
