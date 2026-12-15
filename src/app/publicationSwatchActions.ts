import { isExplicitAcceptanceMutationBlocked } from '../editor/publicationEditorActivity';
import { ImageEditingError } from '../model/imageEditing';
import { readSwatches, sameSwatches, SWATCHES_KEY, validSwatches, type Swatches } from '../model/publicationSwatches';
import { stagePendingChanges } from '../model/workingState';
import type { OmiManuscript } from '../types/omi';
import { useStudioStore } from './useStudioStore';

export function swatchChange(manuscript: OmiManuscript, expected: Swatches | null, items: Swatches) {
  if (!expected || !sameSwatches(readSwatches(manuscript), expected) || !validSwatches(items)) {
    throw new ImageEditingError('stale-session', 'Publication swatches changed. Reopen the editor.');
  }
  const nextValue = { version: 1, items: items.map(({ name, rgb }) => ({ name, rgb: rgb.toLowerCase() })) };
  return {
    extensions: { ...manuscript.extensions, [SWATCHES_KEY]: nextValue },
    event: { operation: 'publication.template.set' as const, targetId: manuscript.id,
      path: '/extensions/' + SWATCHES_KEY, previousValue: manuscript.extensions?.[SWATCHES_KEY], nextValue },
  };
}

export function savePublicationSwatches(manuscriptId: string, expected: Swatches | null, items: Swatches) {
  if (sameSwatches(expected, items)) return;
  useStudioStore.setState(state => {
    const { manuscript } = state;
    if (!state.hasOpenDocument || manuscript.id !== manuscriptId || isExplicitAcceptanceMutationBlocked(manuscriptId)) {
      throw new ImageEditingError('stale-session', 'The document cannot be updated.');
    }
    const change = swatchChange(manuscript, expected, items);
    const timestamp = new Date().toISOString();
    return {
      manuscript: { ...manuscript, extensions: change.extensions, updatedAt: timestamp },
      pendingChangeSet: stagePendingChanges(state.pendingChangeSet, {
        baseRevisionId: manuscript.headRevisionId, summary: 'Changed publication swatches',
        events: [change.event], timestamp,
      }),
    };
  });
  useStudioStore.getState().checkpoint('manual');
}
