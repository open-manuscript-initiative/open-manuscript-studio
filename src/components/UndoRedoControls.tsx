import { Redo2, Undo2 } from 'lucide-react';
import { useEditorHistoryActions } from '../editor/useEditorHistoryActions';

import { useTranslation } from '../i18n';

/**
 * Header-level history controls for the currently active Tiptap editor.
 * The editor owns its local or collaborative history; the header delegates to
 * that owner without replacing the editor or creating a separate history.
 */
export function UndoRedoControls() {
  const { locale } = useTranslation();
  const history = useEditorHistoryActions(locale);
  const copy = { undo: history.undo.label, redo: history.redo.label };

  return (
    <div className="focus-history-controls" role="group" aria-label={`${copy.undo} / ${copy.redo}`}>
      <button
        type="button"
        className="focus-history-button"
        aria-label={`${copy.undo} (Ctrl+Z)`}
        title={`${copy.undo} (Ctrl+Z)`}
        disabled={!history.undo.enabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => history.undo.execute()}
      >
        <Undo2 size={21} strokeWidth={2.5} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="focus-history-button"
        aria-label={`${copy.redo} (Ctrl+Y / Ctrl+Shift+Z)`}
        title={`${copy.redo} (Ctrl+Y / Ctrl+Shift+Z)`}
        disabled={!history.redo.enabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => history.redo.execute()}
      >
        <Redo2 size={21} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
  );
}
