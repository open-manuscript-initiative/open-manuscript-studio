import type { CollaborativePublicationBinding } from './collaborativePublicationContract';
import { inspectPublicationRoots, PUBLICATION_METADATA_SCHEMA } from './collaborativePublicationSchema';

/** Must come from authenticated server evidence, not from shared Yjs fields. */
export interface PublicationRevisionAuthority {
  readonly manuscriptId: string;
  readonly accountId: string;
  readonly schema: string;
  readonly revisionId: string;
  readonly baselineDigest: string;
  readonly studyRoots: readonly string[];
  readonly expiresAt: number;
}
export interface PublicationLoadedBaseline {
  readonly manuscriptId: string;
  readonly schema: string;
  readonly revisionId: string;
  readonly baselineDigest: string;
  readonly studyRoots: readonly string[];
}

const digestValid = (value: string): boolean => /^[0-9a-f]{64}$/.test(value);
const sameRoots = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && new Set(a).size === a.length && new Set(b).size === b.length
  && a.every(root => b.includes(root));

export type PublicationRevisionStatus =
  | 'ready' | 'stale-session' | 'missing-authority' | 'expired-authority'
  | 'wrong-identity' | 'unsupported-schema' | 'baseline-mismatch'
  | 'invalid-document' | 'manifest-mismatch';

/** Client-side agreement check. The caller must independently verify the
 * authority response and compute the digest over the loaded baseline bytes.
 * This module does not authenticate a server response or grant server access. */
export function checkPublicationRevision(
  binding: CollaborativePublicationBinding,
  isCurrent: (binding: CollaborativePublicationBinding) => boolean,
  authority: PublicationRevisionAuthority | null,
  baseline: PublicationLoadedBaseline,
  now = Date.now(),
): PublicationRevisionStatus {
  if (!isCurrent(binding)) return 'stale-session';
  if (!authority) return 'missing-authority';
  if (!Number.isFinite(now) || !Number.isFinite(authority.expiresAt) || authority.expiresAt <= now) return 'expired-authority';
  if (authority.accountId !== binding.identity.accountId
    || authority.manuscriptId !== binding.identity.manuscriptId
    || baseline.manuscriptId !== binding.identity.manuscriptId) return 'wrong-identity';
  if (authority.schema !== PUBLICATION_METADATA_SCHEMA || baseline.schema !== PUBLICATION_METADATA_SCHEMA) return 'unsupported-schema';
  if (!digestValid(authority.baselineDigest) || authority.baselineDigest !== baseline.baselineDigest
    || authority.revisionId !== baseline.revisionId || !sameRoots(authority.studyRoots, baseline.studyRoots)) return 'baseline-mismatch';
  const inspected = inspectPublicationRoots(binding.document, authority.studyRoots);
  if (inspected.kind !== 'publication') return 'invalid-document';
  if (inspected.manifest.baselineRevisionId !== authority.revisionId) return 'manifest-mismatch';
  return 'ready';
}

/** A single binding-scoped agreement. Once invalidation is observed, this
 * guard never becomes usable again, even if the old values later reappear.
 * Reconnection must obtain a fresh agreement through the session lifecycle. */
export function createPublicationRevisionGuard(
  binding: CollaborativePublicationBinding,
  isCurrent: (binding: CollaborativePublicationBinding) => boolean,
  readAuthority: () => PublicationRevisionAuthority | null,
  readBaseline: () => PublicationLoadedBaseline,
  now: () => number = Date.now,
) {
  const initial = structuredClone(readBaseline());
  const check = () => checkPublicationRevision(binding, isCurrent, readAuthority(), initial, now());
  if (check() !== 'ready') return null;
  let invalidated = false;
  return {
    isCurrent(candidate: CollaborativePublicationBinding): boolean {
      if (candidate !== binding || invalidated) return false;
      const loaded = readBaseline();
      if (loaded.manuscriptId !== initial.manuscriptId || loaded.schema !== initial.schema
        || loaded.revisionId !== initial.revisionId || loaded.baselineDigest !== initial.baselineDigest
        || !sameRoots(loaded.studyRoots, initial.studyRoots) || check() !== 'ready') {
        invalidated = true;
        return false;
      }
      return true;
    },
    invalidate(): void { invalidated = true; },
  };
}
