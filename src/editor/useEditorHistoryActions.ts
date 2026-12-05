import { useEffect, useState } from 'react';
import { useFormattingStore } from './useFormattingEditor';
import { editorHistoryAvailable, runEditorHistoryCommand, type EditorHistoryActions, type EditorHistoryKind } from './editorHistoryCommands';
import { getEditorHistoryCopy } from '../i18n/editorHistory';

/** Shared presentation adapter for the header and publication Edit menu. */
export function useEditorHistoryActions(locale: string, enabled = true): EditorHistoryActions {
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
    enabled: enabled && editorHistoryAvailable(editor, readCurrent(), kind),
    execute: () => enabled && runEditorHistoryCommand(editor, readCurrent, kind),
  });
  return { undo: action('undo'), redo: action('redo') };
}
