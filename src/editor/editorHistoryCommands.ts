export type EditorHistoryKind = 'undo' | 'redo';

/** The current editor owns its local or collaborative history implementation. */
export interface EditorHistoryTarget {
  readonly isDestroyed: boolean;
  readonly isEditable: boolean;
  readonly view: { readonly dom: { readonly isConnected: boolean; closest(selector: string): Element | null } };
  can(): { undo?: () => boolean; redo?: () => boolean };
  readonly commands: {
    undo?: () => boolean;
    redo?: () => boolean;
    focus(position?: undefined, options?: { scrollIntoView?: boolean }): boolean;
  };
}
export interface EditorHistoryAction {
  label: string;
  enabled: boolean;
  execute(): boolean;
}
export type EditorHistoryActions = Record<EditorHistoryKind, EditorHistoryAction>;

function usable(editor: EditorHistoryTarget | null, current: EditorHistoryTarget | null): editor is EditorHistoryTarget {
  if (!editor || editor !== current || editor.isDestroyed || !editor.isEditable) return false;
  try {
    return editor.view.dom.isConnected && !editor.view.dom.closest('[hidden], [inert]');
  } catch { return false; } // A retained editor can temporarily have no mounted view.
}

export function editorHistoryAvailable(editor: EditorHistoryTarget | null, current: EditorHistoryTarget | null, kind: EditorHistoryKind): boolean {
  if (!usable(editor, current)) return false;
  try { return editor.can()[kind]?.() === true; } catch { return false; }
}

/** Recheck the live target at execution: a menu's enabled snapshot cannot
 * authorize a stale, hidden, detached or read-only editor. No history is copied. */
export function runEditorHistoryCommand(editor: EditorHistoryTarget | null,
  readCurrent: () => EditorHistoryTarget | null, kind: EditorHistoryKind): boolean {
  if (!editor || !editorHistoryAvailable(editor, readCurrent(), kind)) return false;
  const changed = editor.commands[kind]?.() === true;
  if (changed && usable(editor, readCurrent())) editor.commands.focus(undefined, { scrollIntoView: false });
  return changed;
}
