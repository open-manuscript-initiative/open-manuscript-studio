import { isExplicitAcceptanceMutationBlocked } from '../editor/publicationEditorActivity';
import { synchronizeCrossReferenceLabels, synchronizeNoteReferences } from '../model/crossReferences';
import { reconcileContinuousSourceAttributions } from '../model/continuousSourceAttributions';
import { recordSectionTextChanges } from '../model/proofing';
import { reduceVolumeWorkingPublication, type prepareVolumeWorkingPublication } from '../editor/volumeWorkingFormatting';
import { stagePendingChanges } from '../model/workingState';
import type { OmiSection } from '../types/omi';
import {
  resolveCurrentActorAgentId,
  useStudioStore,
} from './useStudioStore';

const CONTINUOUS_DOCUMENT_CHECKPOINT_DELAY_MS = 2500;
let checkpointTimer: ReturnType<typeof setTimeout> | null = null;

/** Atomically persists the structured projection of the live editor tree. */
export function stageContinuousDocumentChange(
  nextSections: readonly OmiSection[],
): boolean {
  let changed = false;

  useStudioStore.setState((state) => {
    if (isExplicitAcceptanceMutationBlocked(state.manuscript.id)) return state;
    const crossReferences = state.manuscript.crossReferences ?? [];
    const synchronizedSections = crossReferences.length > 0
      ? synchronizeCrossReferenceLabels(
          nextSections,
          crossReferences,
          state.manuscript.crossReferenceNumbering,
          state.manuscript.locale,
        )
      : [...nextSections];

    const timestamp = new Date().toISOString();
    const sourceAttributions = reconcileContinuousSourceAttributions(state.manuscript, synchronizedSections, state.pendingChangeSet);
    const sourceAttributionsChanged = sourceAttributions !== state.manuscript.sourceAttributions;
    const proofing = recordSectionTextChanges(
      state.manuscript.sections,
      synchronizedSections,
      state.manuscript.proofing,
      resolveCurrentActorAgentId(state.manuscript),
      timestamp,
    );
    const proofingChanged = proofing !== state.manuscript.proofing
      && JSON.stringify(proofing) !== JSON.stringify(state.manuscript.proofing);
    const pendingChangeSet = stagePendingChanges(
      state.pendingChangeSet,
      {
        baseRevisionId: state.manuscript.headRevisionId,
        summary: 'Edited manuscript study',
        events: [
          {
            operation: 'section.replace' as never,
            targetId: state.manuscript.id,
            path: '/sections',
            previousValue: state.manuscript.sections,
            nextValue: synchronizedSections,
          },
          ...(sourceAttributionsChanged ? [{
            operation: 'manuscript.structure.set' as const,
            targetId: state.manuscript.id,
            path: '/sourceAttributions',
            previousValue: state.manuscript.sourceAttributions ?? [],
            nextValue: sourceAttributions ?? [],
          }] : []),
          ...(proofingChanged ? [{
            operation: 'proofing.change.record' as const,
            targetId: state.manuscript.id,
            path: '/proofing/changes',
            previousValue: state.manuscript.proofing?.changes ?? [],
            nextValue: proofing?.changes ?? [],
          }] : []),
        ],
        actorAgentId: resolveCurrentActorAgentId(state.manuscript),
        timestamp,
        // The projection is a newly-created immutable tree. Deep-cloning it
        // for every keystroke made large documents effectively uneditable;
        // the checkpoint path still clones the final event payload.
        cloneEventValues: false,
      },
    );
    const selectedSectionId = synchronizedSections.some(
      (section) => section.id === state.selectedSectionId,
    )
      ? state.selectedSectionId
      : synchronizedSections[0]?.id ?? null;

    changed = true;
    const { authors: _legacyAuthors, ...manuscriptWithoutLegacyAuthors } =
      state.manuscript;
    return {
      manuscript: {
        ...manuscriptWithoutLegacyAuthors,
        tombstones: state.manuscript.tombstones ?? [],
        sections: synchronizedSections,
        annotations: synchronizeNoteReferences(state.manuscript, synchronizedSections, crossReferences),
        ...(sourceAttributionsChanged ? { sourceAttributions } : {}),
        ...(proofing ? { proofing } : {}),
        updatedAt: timestamp,
      },
      pendingChangeSet,
      selectedSectionId,
    };
  });

  if (changed) scheduleCheckpoint(useStudioStore.getState().manuscript.id);
  return changed;
}

/** Canonical-only compare-and-swap boundary for a coordinated adapter.
 * Never call this as a substitute for grouped editor/history publication.
 * The caller must complete the native history confirmation before arming
 * the existing continuous-document checkpoint. */
export function publishConfirmedVolumeWorkingState(
  publication: NonNullable<ReturnType<typeof prepareVolumeWorkingPublication>>,
): boolean {
  const current = useStudioStore.getState();
  const patch = reduceVolumeWorkingPublication(current, publication);
  if (!patch || !publication.events.length) return false;
  let applied = false;
  useStudioStore.setState(state => {
    if (isExplicitAcceptanceMutationBlocked(state.manuscript.id)) return state;
    if (!reduceVolumeWorkingPublication(state, publication)) return state;
    applied = true;
    return patch;
  });
  const after = useStudioStore.getState();
  if (!applied || after.manuscript !== patch.manuscript || after.pendingChangeSet !== patch.pendingChangeSet) return false;
  scheduleCheckpoint(after.manuscript.id);
  return true;
}

function scheduleCheckpoint(manuscriptId: string): void {
  if (checkpointTimer !== null) clearTimeout(checkpointTimer);
  checkpointTimer = setTimeout(() => {
    checkpointTimer = null;
    const current = useStudioStore.getState();
    if (current.hasOpenDocument && current.manuscript.id === manuscriptId) current.checkpoint('idle');
  }, CONTINUOUS_DOCUMENT_CHECKPOINT_DELAY_MS);
}
