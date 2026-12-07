import { inspectPublicationBaselineBytes } from './publicationBaselineBytes.js';
import { prisma } from '../lib/prisma.js';
import type { PublicationServerBaseline } from './publicationUpdatePolicy.js';

const schemaVersion = 'omi:collaborative-publication:1';
const maxBytes = 8 * 1024 * 1024;
const bounded = (bytes: Uint8Array) => bytes.length > 0 && bytes.length <= maxBytes;
const validVersion = (value: number) => Number.isInteger(value) && value >= 0 && value <= 2147483647;
const validRevision = (value: string) => value.length > 0 && value.length <= 256 && value === value.trim();
const validRoots = (roots: readonly string[]) => roots.length > 0 && new Set(roots).size === roots.length
  && roots.every(root => root.trim() && !root.startsWith('omi:publication-'));

export interface StoredPublicationBaseline extends PublicationServerBaseline {
  readonly baselineDigest: string;
  readonly state: Uint8Array;
  readonly stateVersion: number;
}

/** Detached persistence adapter. Callers must validate the initial baseline,
 * state and all proposed updates and enforce access before invoking it.
 * This module is deliberately not used by the legacy collaboration transport. */
export const publicationBaselineStore = {
  async initialize(baseline: PublicationServerBaseline, initialState: Uint8Array): Promise<boolean> {
    if (!baseline.documentId.trim() || baseline.documentId.length > 128 || !validRevision(baseline.revisionId)
      || !validRoots(baseline.studyRoots) || !bounded(baseline.bytes) || !bounded(initialState)) return false;
    const bytes = Buffer.from(baseline.bytes);
    const digest = inspectPublicationBaselineBytes({ ...baseline, bytes });
    if (!digest) return false;
    const result = await prisma.collaborativePublicationBaseline.createMany({
      data: [{ documentId: baseline.documentId, schemaVersion, revisionId: baseline.revisionId,
        baselineBytes: bytes, baselineDigest: digest, studyRoots: [...baseline.studyRoots],
        state: Buffer.from(initialState), stateVersion: 0 }],
      skipDuplicates: true,
    });
    return result.count === 1;
  },

  async load(documentId: string): Promise<StoredPublicationBaseline | null> {
    const row = await prisma.collaborativePublicationBaseline.findUnique({ where: { documentId }, omit: { sourcePackage: true } });
    if (!row) return null;
    if (row.schemaVersion !== schemaVersion || !validRevision(row.revisionId) || !validRoots(row.studyRoots)
      || !bounded(row.baselineBytes) || !bounded(row.state) || !validVersion(row.stateVersion)
      || !inspectPublicationBaselineBytes({ documentId: row.documentId, revisionId: row.revisionId,
        studyRoots: row.studyRoots, bytes: row.baselineBytes }, row.baselineDigest)) throw new Error('Invalid stored publication baseline.');
    return { documentId: row.documentId, revisionId: row.revisionId, studyRoots: [...row.studyRoots],
      bytes: new Uint8Array(row.baselineBytes), baselineDigest: row.baselineDigest,
      state: new Uint8Array(row.state), stateVersion: row.stateVersion };
  },

  /** Atomic compare-and-swap. No automatic retry: callers must reload and
   * revalidate the candidate after a concurrent state change. */
  async saveState(expected: Pick<StoredPublicationBaseline, 'documentId' | 'revisionId' | 'baselineDigest' | 'stateVersion'>,
    state: Uint8Array): Promise<boolean> {
    if (!validVersion(expected.stateVersion) || expected.stateVersion === 2147483647 || !bounded(state)
      || !validRevision(expected.revisionId) || !/^[0-9a-f]{64}$/.test(expected.baselineDigest)) return false;
    const result = await prisma.collaborativePublicationBaseline.updateMany({
      where: { documentId: expected.documentId, schemaVersion, revisionId: expected.revisionId,
        baselineDigest: expected.baselineDigest, stateVersion: expected.stateVersion },
      data: { state: Buffer.from(state), stateVersion: { increment: 1 } },
    });
    return result.count === 1;
  },
};
