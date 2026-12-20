import { useId, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Command, EditorView } from '@codemirror/view';
import { addCursorAbove, addCursorBelow, copyLineDown, copyLineUp, deleteTrailingWhitespace, moveLineDown,
  moveLineUp, redo, redoDepth, selectParentSyntax, simplifySelection, toggleComment, undo, undoDepth } from '@codemirror/commands';
import { foldAll, unfoldAll } from '@codemirror/language';
import { gotoLine, openSearchPanel, selectNextOccurrence, selectSelectionMatches } from '@codemirror/search';
import { codeEditorCopy } from '../../i18n/codeEditor';
import { editorCommands } from '../../i18n/editorCommands';
import { navigationCopy } from '../../i18n/codeNavigation';
import { searchCopy } from '../../i18n/sourceSearch';
import { filterCommands, selectionEdit, type SelectionEdit } from './selectionEdits';

export type PaletteItem = { label: string; key?: string; run: () => void };
export type Palette = { editor: EditorView; name: string; commands: PaletteItem[] };

// Build the list on demand for the pane that had focus before the dialog opened.
export function editingCommands(editor: EditorView, lang: string, notice: (message: string) => void) {
  const copy = editorCommands(lang);
  const local = codeEditorCopy(lang);
  const items: PaletteItem[] = [];
  function add(label: string, command: Command, key?: string) {
    items.push({ label, key, run() { if (!command(editor)) notice(copy.unavailable); } });
  }
  const { state } = editor;
  const { main, ranges } = state.selection;
  add(local.search, openSearchPanel, 'Ctrl+F');
  add(copy.line, gotoLine, 'Ctrl+Alt+G');
  if (undoDepth(state)) add(local.undo, undo, 'Ctrl+Z');
  if (redoDepth(state)) add(local.redo, redo, 'Ctrl+Shift+Z');
  add(copy.next, selectNextOccurrence, 'Ctrl+D');
  if (!main.empty && ranges.length === 1) add(copy.all, selectSelectionMatches, 'Ctrl+Shift+L');
  add(copy.above, addCursorAbove, 'Ctrl+Alt+↑');
  add(copy.below, addCursorBelow, 'Ctrl+Alt+↓');
  if (ranges.length > 1) add(copy.single, simplifySelection, 'Esc');
  add(copy.parent, selectParentSyntax, 'Ctrl+I');
  if (state.languageDataAt('commentTokens', main.head).length) add(copy.comment, toggleComment, 'Ctrl+/');
  add(copy.up, moveLineUp, 'Alt+↑');
  add(copy.down, moveLineDown, 'Alt+↓');
  add(copy.copyUp, copyLineUp, 'Alt+Shift+↑');
  add(copy.copyDown, copyLineDown, 'Alt+Shift+↓');
  add(copy.trim, deleteTrailingWhitespace);
  add(copy.fold, foldAll);
  add(copy.unfold, unfoldAll);
  function transform(edit: SelectionEdit) {
    items.push({ label: copy[edit], run() {
      const result = selectionEdit(editor.state, edit, lang);
      if (!result || result === 'limit') return notice(result ? copy.limit : copy.unavailable);
      editor.dispatch(result);
    } });
  }
  if (ranges.every(r => !r.empty)) {
    transform('upper');
    transform('lower');
    if (ranges.length === 1 && state.doc.lineAt(main.from).number < state.doc.lineAt(main.to - 1).number) {
      transform('sort');
      transform('reverse');
      transform('unique');
    }
  }
  return items;
}

export function CommandPalette({ palette, lang, close }: {
  palette: Palette; lang: string; close: (command?: PaletteItem) => void;
}) {
  const copy = editorCommands(lang);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLLIElement>(null);
  const list = useId();
  const [query, filter] = useState('');
  const [index, highlight] = useState(0);
  const rows = filterCommands(palette.commands, query);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    input.current?.focus();
    return () => modal.close();
  }, []);
  useLayoutEffect(() => { selected.current?.scrollIntoView({ block: 'nearest' }); }, [index, query]);
  function finish(command?: PaletteItem) {
    dialog.current?.close();
    close(command);
  }
  return <dialog className="code-quick code-palette" ref={dialog} aria-label={copy.title}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); finish(); }}
    onKeyDown={event => event.stopPropagation()}>
    <header>
      <strong>{copy.title}</strong>
      <span dir="auto">{palette.name}</span>
      <button type="button" aria-label={codeEditorCopy(lang).close} onClick={() => finish()}><X /></button>
    </header>
    <input ref={input} role="combobox" aria-controls={list} aria-expanded={true} aria-autocomplete="list"
      aria-activedescendant={rows[index] ? list + index : undefined} aria-label={copy.filter}
      placeholder={copy.filter} autoComplete="off" spellCheck={false} value={query} maxLength={128}
      onChange={event => { filter(event.target.value); highlight(0); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || !rows.length) return;
        if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) finish(rows[index]); }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          highlight((index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
        }
      }} />
    <div role="status">{rows.length ? searchCopy(lang).matches + ' · ' + rows.length : navigationCopy(lang).empty}</div>
    <ul role="listbox" aria-label={copy.title} id={list}>
      {rows.map(({ label, key }, i) => <li key={label} id={list + i} role="option" aria-selected={index === i}
        ref={index === i ? selected : undefined} onClick={() => finish(rows[i])}>
        <strong>{label}</strong>{key && <kbd>{key}</kbd>}
      </li>)}
    </ul>
  </dialog>;
}
