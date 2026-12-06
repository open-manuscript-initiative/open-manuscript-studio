import type * as Y from 'yjs';
import type { OmiManuscript } from '../types/omi';
import type { OmiPendingChangeSet } from '../model/workingState';
import { commitManuscriptRevision, extractManuscriptState } from '../model/versioning';
import { prepareCollaborationProjection } from './collaborationDocument';
import { prepareVolumeWorkingFormatting } from './volumeWorkingFormatting';

export interface CollaborationAcceptanceContext {
  readonly accountId: string;
  readonly tabId: string;
  readonly manuscript: OmiManuscript;
  readonly pendingChangeSet: OmiPendingChangeSet | null;
  readonly document: Y.Doc;
  readonly synchronized: boolean;
  readonly mayAccept: boolean;
}

/** Detached acceptance adapter. The caller must supply current verified
 * membership and synchronization from the session owner, not user input.
 * Only content/style changes within existing section/block identities are
 * supported. Structural and reference changes need separate reconciliation. */
export function prepareCollaborationAcceptance(context: CollaborationAcceptanceContext, documentWide = false) {
  const { manuscript, document } = context;
  const accountId = context.accountId, tabId = context.tabId;
  if (!accountId || !tabId || !context.synchronized || !context.mayAccept
    || context.pendingChangeSet || manuscript.proofing?.trackChanges) return null;
  const projection = prepareCollaborationProjection(document, manuscript.sections, documentWide);
  if (!projection) return null;
  const prepared = prepareVolumeWorkingFormatting(manuscript, null, {
    manuscriptId: manuscript.id, baseRevisionId: manuscript.headRevisionId,
    beforeSections: manuscript.sections, sections: projection.sections,
  });
  if (!prepared) return null;
  // References and visual payloads are not yet a shared semantic transaction.
  // Limit initial acceptance to ordinary text-only paragraphs without inline
  // atom nodes or marks; do not silently orphan or introduce reference IDs.
  const plain = (content: string) => {
    try {
      const doc = JSON.parse(content);
      return doc.type === 'doc' && Array.isArray(doc.content)
        && doc.content.length === 1 && doc.content[0].type === 'paragraph'
        && (doc.content[0].content ?? []).every((node: { type: string; marks?: unknown[] }) =>
          node.type === 'text' && !node.marks?.length);
    } catch { return false; }
  };
  if (prepared.events.some(event => event.operation !== 'block.content.set'
    || typeof event.previousValue !== 'string' || typeof event.nextValue !== 'string'
    || !plain(event.previousValue) || !plain(event.nextValue))) return null;
  // Plain text can still carry external positional annotations. Until a
  // shared position-mapping protocol exists, reject edits to those blocks.
  const protectedBlocks = new Set([
    ...manuscript.annotations.map(item => item.targetBlockId),
    ...(manuscript.proofing?.changes ?? []).map(item => item.targetBlockId),
    ...(manuscript.publicationCorrections ?? []).map(item => item.targetBlockId),
    ...manuscript.citations.map(item => item.targetBlockId),
    ...(manuscript.citationClusters ?? []).map(item => item.targetBlockId),
    ...(manuscript.crossReferences ?? []).flatMap(item => [item.sourceBlockId, item.targetId]),
    ...(manuscript.namedAnchors ?? []).map(item => item.targetId),
    ...(manuscript.sourceAttributions ?? []).map(item => item.sourceObjectId),
  ]);
  if (prepared.events.some(event => protectedBlocks.has(event.targetId))) return null;
  let consumed = false;
  return {
    changedRoots: projection.changedRoots,
    accept(current: CollaborationAcceptanceContext, confirmed: boolean, timestamp?: string): OmiManuscript | null {
      if (!confirmed || consumed || !current.synchronized || !current.mayAccept
        || current.accountId !== accountId || current.tabId !== tabId
        || current.manuscript !== manuscript || current.pendingChangeSet !== null
        || !projection.isCurrent(current.document, current.manuscript.sections)) return null;
      if (!prepared.events.length) { consumed = true; return manuscript; }
      try {
        const accepted = commitManuscriptRevision(manuscript, extractManuscriptState(prepared.manuscript), {
          summary: 'Accepted synchronized collaborative content',
          events: prepared.events,
          // A CRDT update does not establish a scholarly actor identity.
          // Acceptance is not authorship; leave attribution absent.
          timestamp,
        });
        consumed = true;
        return accepted;
      } catch { return null; }
    },
  };
}
