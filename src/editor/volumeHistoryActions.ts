import type { EditorHistoryKind } from './editorHistoryCommands';
import type { VolumeHistoryCommandResult } from './volumeHistorySession';

export interface VolumeHistoryCommandPort {
  canExecute(kind: EditorHistoryKind): boolean;
  executeDetailed(kind: EditorHistoryKind): VolumeHistoryCommandResult;
}

/** Explicit volume commands must never silently turn into local commands.
 * Check the current document/session and eligibility again at invocation. */
export function createVolumeHistoryActions(session: VolumeHistoryCommandPort,
  readCurrent: () => VolumeHistoryCommandPort | null, eligible: () => boolean) {
  function available(kind: EditorHistoryKind): boolean {
    return readCurrent() === session && eligible() && session.canExecute(kind);
  }
  return {
    available,
    execute(kind: EditorHistoryKind): VolumeHistoryCommandResult {
      return available(kind) ? session.executeDetailed(kind) : 'blocked';
    },
    handleShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'repeat' | 'preventDefault'>): boolean {
      // Separate explicit shortcuts, not the existing local Ctrl/Cmd+Z.
      // Host must invoke only inside an eligible volume editor.
      if (event.isComposing || event.repeat || !event.altKey || !(event.ctrlKey || event.metaKey)
        || event.ctrlKey && event.metaKey || event.key.toLowerCase() !== 'z'
        || readCurrent() !== session || !eligible()) return false;
      event.preventDefault();
      if (available(event.shiftKey ? 'redo' : 'undo')) session.executeDetailed(event.shiftKey ? 'redo' : 'undo');
      // Consume a recognized volume command even if blocked or uncertain.
      return true;
    },
  };
}

export function isExperimentalVolumeHistoryEnabled(): boolean {
  try { return window.sessionStorage.getItem('omi.experimental.volumeHistory') === 'true'; }
  catch { return false; }
}
