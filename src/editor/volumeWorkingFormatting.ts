import type { OmiManuscript, OmiSection } from '../types/omi';
import type { CreateChangeEventInput } from '../model/versioning';
import { getParentSectionId } from '../model/sectionStructure';
import { stagePendingChanges, type OmiPendingChangeSet } from '../model/workingState';

export interface VolumeWorkingFormattingInput {
  readonly manuscriptId: string;
  readonly baseRevisionId: string;
  readonly beforeSections: readonly OmiSection[];
  readonly sections: readonly OmiSection[];
}
const summary = 'Formatted selected studies';

/** Formatting-only event preparation. Existing OMI operations are reused;
 * no structural restoration, deletion or new wire operation is introduced.
 * The caller must supply a verified canonical formatting projection. */
export function prepareVolumeWorkingFormatting(manuscript: OmiManuscript,
  pending: OmiPendingChangeSet | null, input: VolumeWorkingFormattingInput,
  actorAgentId?: string, timestamp = new Date().toISOString()) {
  if (manuscript.id !== input.manuscriptId || manuscript.headRevisionId !== input.baseRevisionId
    || manuscript.revisionHistory.headRevisionId !== input.baseRevisionId
    || manuscript.sections !== input.beforeSections || manuscript.proofing?.trackChanges
    || input.sections.length !== manuscript.sections.length) return null;
  const events: CreateChangeEventInput[] = [];
  const blockIds = new Set<string>();
  const sectionIds = new Set<string>();
  try {
    for (let i = 0; i < manuscript.sections.length; i++) {
      const before = manuscript.sections[i]!, after = input.sections[i]!;
      if (sectionIds.has(before.id) || before.id !== after.id || before.title !== after.title
        || getParentSectionId(before) !== getParentSectionId(after) || before.blocks.length !== after.blocks.length) return null;
      sectionIds.add(before.id);
      // This boundary permits only block content and paragraph style changes.
      const { blocks: _beforeBlocks, ...beforeMetadata } = before;
      const { blocks: _afterBlocks, ...afterMetadata } = after;
      if (JSON.stringify(beforeMetadata) !== JSON.stringify(afterMetadata)) return null;
      for (let j = 0; j < before.blocks.length; j++) {
        const a = before.blocks[j]!, b = after.blocks[j]!;
        if (blockIds.has(a.id) || a.id !== b.id || a.type !== b.type) return null;
        blockIds.add(a.id);
        const { content: _aContent, paragraphStyleId: _aStyle, ...aMetadata } = a;
        const { content: _bContent, paragraphStyleId: _bStyle, ...bMetadata } = b;
        if (JSON.stringify(aMetadata) !== JSON.stringify(bMetadata)) return null;
        if (a.content !== b.content) events.push({ operation: 'block.content.set', targetId: a.id,
          path: '/blocks/' + a.id + '/content', previousValue: a.content, nextValue: b.content });
        if (a.paragraphStyleId !== b.paragraphStyleId) events.push({ operation: 'block.paragraph-style.set', targetId: a.id,
          path: '/blocks/' + a.id + '/paragraphStyleId', previousValue: a.paragraphStyleId, nextValue: b.paragraphStyleId });
      }
    }
    if (!events.length) return { manuscript, pendingChangeSet: pending, events };
    const pendingChangeSet = stagePendingChanges(pending, { baseRevisionId: input.baseRevisionId, summary, events, actorAgentId, timestamp });
    return { manuscript: { ...manuscript, sections: [...input.sections], updatedAt: timestamp }, pendingChangeSet, events };
  } catch { return null; }
}

/** Prepared working-state publication, bound to the exact store snapshot.
 * This is not permission to dispatch independent live editors. */
export function prepareVolumeWorkingPublication(manuscript: OmiManuscript,
  pending: OmiPendingChangeSet | null, input: VolumeWorkingFormattingInput,
  actorAgentId?: string, timestamp?: string) {
  const prepared = prepareVolumeWorkingFormatting(manuscript, pending, input, actorAgentId, timestamp);
  if (!prepared) return null;
  return {
    ...prepared,
    isCurrent(current: OmiManuscript, currentPending: OmiPendingChangeSet | null): boolean {
      return current === manuscript && currentPending === pending;
    },
  };
}

export interface VolumeWorkingStoreSnapshot {
  readonly hasOpenDocument: boolean;
  readonly manuscript: OmiManuscript;
  readonly pendingChangeSet: OmiPendingChangeSet | null;
}

/** Pure reducer for the canonical half of a future exclusive live commit.
 * The surrounding adapter must first guarantee editor/history coordination.
 * No global store setter or timer is called here. */
export function reduceVolumeWorkingPublication(current: VolumeWorkingStoreSnapshot,
  publication: NonNullable<ReturnType<typeof prepareVolumeWorkingPublication>>) {
  if (!current.hasOpenDocument || !publication.isCurrent(current.manuscript, current.pendingChangeSet)) return null;
  return { manuscript: publication.manuscript, pendingChangeSet: publication.pendingChangeSet };
}
