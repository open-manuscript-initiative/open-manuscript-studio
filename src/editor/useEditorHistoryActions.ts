import { isExplicitAcceptanceMutationBlocked, useExplicitAcceptanceMutationBlocked } from './publicationEditorActivity';
import { useEffect, useState } from 'react';
import { useFormattingStore } from './useFormattingEditor';
import { editorHistoryAvailable, runEditorHistoryCommand, type EditorHistoryActions, type EditorHistoryKind } from './editorHistoryCommands';
import { createVolumeHistoryActions, isExperimentalVolumeHistoryEnabled } from './volumeHistoryActions';
import { useStudioStore } from '../app/useStudioStore';
import { getVolumeHistoryCopy, getEditorHistoryCopy } from '../i18n/editorHistory';

/** Shared presentation adapter for the header and publication Edit menu. */
export function useEditorHistoryActions(locale: string, enabled = true): EditorHistoryActions {
  const blocked = useExplicitAcceptanceMutationBlocked(useStudioStore(state => state.manuscript.id));
  const editor = useFormattingStore(state => state.target?.editor ?? null);
  const [, update] = useState(0);
  const copy = getEditorHistoryCopy(locale);
  useEffect(() => {
    if (!editor) return;
    const changed = () => update(value => value + 1);
    editor.on('transaction', changed);
    editor.on('destroy', changed);
    return () => { editor.off('transaction', changed); editor.off('destroy', changed); };
  }, [editor]);
  const readCurrent = () => useFormattingStore.getState().target?.editor ?? null;
  const action = (kind: EditorHistoryKind) => ({
    label: copy[kind],
    enabled: enabled && !blocked && editorHistoryAvailable(editor, readCurrent(), kind),
    execute: () => enabled && !isExplicitAcceptanceMutationBlocked(useStudioStore.getState().manuscript.id) && runEditorHistoryCommand(editor, readCurrent, kind),
  });
  return { undo: action('undo'), redo: action('redo') };
}

/** Experimental commands are distinct from the existing local history actions. */
export function useVolumeHistoryActions(locale: string, enabled = true): EditorHistoryActions | null {
  const blocked = useExplicitAcceptanceMutationBlocked(useStudioStore(state => state.manuscript.id));
  const target = useFormattingStore(state => state.target);
  const surface = target?.volumeSurface?.() ?? null;
  const [, refresh] = useState(0);
  const experimental = isExperimentalVolumeHistoryEnabled();
  useEffect(() => {
    if (!surface || !experimental) return;
    const changed = () => refresh(value => value + 1);
    let editors = [...surface.store.getState().owners.values()].map(owner => owner.editor);
    const detach = () => { for (const editor of editors) { editor.off('transaction', changed); editor.off('destroy', changed); } };
    const attach = () => { for (const editor of editors) { editor.on('transaction', changed); editor.on('destroy', changed); } };
    attach();
    const unsubscribe = surface.store.subscribe(() => {
      detach();
      editors = [...surface.store.getState().owners.values()].map(owner => owner.editor);
      attach();
      changed();
    });
    return () => { unsubscribe(); detach(); };
  }, [surface, experimental]);
  if (!experimental || !target || !surface) return null;
  const current = () => useFormattingStore.getState().target;
  const actions = createVolumeHistoryActions(surface.historyObservation,
    () => current() === target && current()?.volumeSurface?.() === surface ? surface.historyObservation : null,
    () => {
      const manuscript = useStudioStore.getState().manuscript;
      return enabled && !isExplicitAcceptanceMutationBlocked(manuscript.id) && isExperimentalVolumeHistoryEnabled() && surface.matchesManuscript(manuscript.id)
        && surface.canUseVolumeHistory(manuscript, target.editor);
    });
  const copy = getVolumeHistoryCopy(locale);
  const action = (kind: EditorHistoryKind) => ({
    label: copy[kind], enabled: !blocked && actions.available(kind),
    execute: () => { const result = actions.execute(kind); refresh(value => value + 1); return result === 'applied'; },
  });
  return { undo: action('undo'), redo: action('redo') };
}
