import { createHash } from 'node:crypto';
import * as Y from 'yjs';
import { collaborationDecision, type CollaborationPolicyEvidence } from '../services/collaborationPolicy.js';

const schema = 'omi:collaborative-publication:1';
const manifestRoot = 'omi:publication-metadata:v1';
const overlays = ['omi:publication-style-properties:v1', 'omi:publication-table-cells:v1',
  'omi:publication-page-properties:v1', 'omi:publication-frame-properties:v1'] as const;
const maxBytes = 8 * 1024 * 1024;

export interface PublicationServerBaseline {
  readonly documentId: string;
  readonly revisionId: string;
  readonly studyRoots: readonly string[];
  /** Immutable bytes supplied by the authoritative persistence layer. */
  readonly bytes: Uint8Array;
}

export function publicationRevisionAuthority(
  baseline: PublicationServerBaseline,
  evidence: CollaborationPolicyEvidence | null,
  principalId: string,
  now = Date.now(),
) {
  if (!Number.isFinite(now) || !evidence || evidence.expiresAt === undefined
    || !Number.isFinite(evidence.expiresAt) || evidence.expiresAt <= now
    || !['OWNER', 'EDITOR'].includes(evidence.role)
    || !collaborationDecision(evidence, { principalId, documentId: baseline.documentId, action: 'edit-content' }, now).allowed
    || !collaborationDecision(evidence, { principalId, documentId: baseline.documentId, action: 'edit-metadata' }, now).allowed
    || !baseline.revisionId.trim() || baseline.revisionId !== baseline.revisionId.trim()
    || baseline.revisionId.length > 256 || !baseline.bytes.length || baseline.bytes.length > maxBytes
    || !baseline.studyRoots.length || new Set(baseline.studyRoots).size !== baseline.studyRoots.length
    || baseline.studyRoots.some(root => !root.trim() || root === manifestRoot || overlays.some(name => name === root))) return null;
  return { manuscriptId: baseline.documentId, accountId: principalId, schema,
    revisionId: baseline.revisionId, baselineDigest: createHash('sha256').update(baseline.bytes).digest('hex'),
    studyRoots: [...baseline.studyRoots], expiresAt: evidence.expiresAt };
}

type Decision = 'allowed' | 'forbidden' | 'oversized' | 'invalid-update' | 'invalid-roots'
  | 'manifest-changed' | 'invalid-projection' | 'stale-state';
/** Incomplete causal updates can hide mutations from projection checks.
 * Publication writes require a fully integrated update and delete set. */
export function hasPendingPublicationOperations(document: Y.Doc): boolean {
  return document.store.pendingStructs !== null || document.store.pendingDs !== null;
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/** Detached preflight only. Never apply a candidate to a live document here.
 * Caller must provide a complete trusted semantic validator and serialize
 * validation + commit with other writes. No transport hooks are enabled. */
export function preparePublicationUpdate(
  current: Y.Doc,
  update: Uint8Array,
  baseline: PublicationServerBaseline,
  evidence: CollaborationPolicyEvidence | null,
  principalId: string,
  validateProjection: (candidate: Y.Doc, baseline: PublicationServerBaseline) => boolean,
  now = Date.now(),
): { decision: Decision; isCurrent?: () => boolean } {
  const authority = publicationRevisionAuthority(baseline, evidence, principalId, now);
  if (!authority) return { decision: 'forbidden' };
  if (!update.length || update.length > maxBytes) return { decision: 'oversized' };
  const detached = new Y.Doc();
  try {
    if (hasPendingPublicationOperations(current)) return { decision: 'invalid-update' };
    const before = Y.encodeStateAsUpdate(current);
    if (before.length > maxBytes) return { decision: 'oversized' };
    Y.applyUpdate(detached, before);
    if (hasPendingPublicationOperations(detached)) return { decision: 'invalid-update' };
    const allowedRoots = new Set([...authority.studyRoots, manifestRoot, ...overlays]);
    const inspect = (): boolean => {
      if ([...detached.share.keys()].some(root => !allowedRoots.has(root))
        || authority.studyRoots.some(root => !detached.share.has(root))
        || !detached.share.has(manifestRoot)) return false;
      for (const root of authority.studyRoots) detached.getXmlFragment(root);
      for (const root of overlays) if (detached.share.has(root)) detached.getMap(root);
      return true;
    };
    if (!inspect()) return { decision: 'invalid-roots' };
    const manifest = detached.getMap<unknown>(manifestRoot);
    const matches = () => manifest.size === 2 && manifest.get('schema') === schema
      && manifest.get('baselineRevisionId') === authority.revisionId;
    if (!matches()) return { decision: 'manifest-changed' };
    let manifestTouched = false;
    manifest.observe(() => { manifestTouched = true; });
    Y.applyUpdate(detached, update);
    if (hasPendingPublicationOperations(detached)) return { decision: 'invalid-update' };
    if (manifestTouched || !matches()) return { decision: 'manifest-changed' };
    if (!inspect()) return { decision: 'invalid-roots' };
    if (Y.encodeStateAsUpdate(detached).length > maxBytes) return { decision: 'oversized' };
    const candidateBytes = Y.encodeStateAsUpdate(detached);
    if (!validateProjection(detached, baseline) || hasPendingPublicationOperations(detached) || !equal(candidateBytes, Y.encodeStateAsUpdate(detached))) return { decision: 'invalid-projection' };
    const isCurrent = () => equal(before, Y.encodeStateAsUpdate(current));
    return isCurrent() ? { decision: 'allowed', isCurrent } : { decision: 'stale-state' };
  } catch { return { decision: 'invalid-update' }; }
  finally { detached.destroy(); }
}
