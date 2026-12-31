import { bookmarkGutter } from './BookmarkPanel';
import type { BookmarkSession } from './bookmarks';
import { development } from '../../i18n/development';
import { editorCommands } from '../../i18n/editorCommands';
import { projectTools } from '../../i18n/projectTools';
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowLeftRight, Save, X } from 'lucide-react';
import { Compartment, EditorState, type Text, type ChangeDesc } from '@codemirror/state';
import { crosshairCursor, rectangularSelection, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyField, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { search, searchKeymap } from '@codemirror/search';
import { editorTools } from '../../i18n/editorTools';
import { codeEditorCopy, searchPhrases } from '../../i18n/codeEditor';
import type { SourceUnit } from '../../editor/codeDocument';
import type { BufferState } from './CodeEditor';
import { completions } from './checks/complete';
import { debugGutter } from './checks/debugGutter';
import type { DebugSession } from './checks/breakpoints';
import { syntax } from './codeLanguages';
import { debugModes } from '../../../scripts/code-tools/debug-modes.mjs';

interface Props {
  lang: string; tab: BufferState; files: SourceUnit[]; busy: boolean; automatic: boolean;
  save: () => void; debug: DebugSession; bookmarks: BookmarkSession; side: RefObject<EditorView | null>;
  change: (id: string, doc: Text, changes: ChangeDesc) => void; open: (id?: string) => void; promote: () => void;
}

// The view lives for one secondary file. Keep its history in CodeMirror while
// typing. The parent takes a tab snapshot before either pane changes identity.
export function SplitEditor({ lang, tab, files, busy, automatic, debug, save, side, change, open, promote, bookmarks }: Props) {
  const copy = editorTools(lang);
  const host = useRef<HTMLDivElement>(null);
  const [settings] = useState(() => new Compartment());
  const [seed] = useState(tab);
  const [count, setCount] = useState(1);
  const { id, name, language } = seed.unit;
  // Editing this pane also refreshes the parent's project snapshot. Keep the
  // language extension stable and read sibling drafts when a lookup starts.
  const currentFiles = useRef(files);
  useLayoutEffect(() => { currentFiles.current = files; }, [files]);
  const suggests = useMemo(() => completions(language, () => currentFiles.current.filter(f => f.id !== id), name, automatic, undefined, undefined, lang),
    [id, name, language, automatic, lang]);
  useLayoutEffect(() => {
    const extensions = [
      EditorState.allowMultipleSelections.of(true), rectangularSelection(), crosshairCursor(),
      lineNumbers(), highlightActiveLineGutter(), drawSelection(), highlightActiveLine(), history(), foldGutter(),
      indentOnInput(), bracketMatching(), closeBrackets(), syntaxHighlighting(defaultHighlightStyle),
      search({ top: true }), settings.of([]),
      keymap.of([...closeBracketsKeymap, indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap]),
      EditorView.updateListener.of(({ docChanged, selectionSet, state, changes }) => {
        if (docChanged) change(id, state.doc, changes);
        if (selectionSet || docChanged) setCount(state.selection.ranges.length);
      }),
    ];
    const state = EditorState.fromJSON(seed.snapshot, { extensions }, { history: historyField });
    const editor = new EditorView({ parent: host.current!, state });
    side.current = editor;
    setCount(state.selection.ranges.length);
    editor.scrollDOM.scrollTop = seed.scroll;
    editor.scrollDOM.scrollLeft = seed.left;
    return () => { side.current = null; editor.destroy(); };
  }, [seed, side, id, settings, change]);
  useLayoutEffect(() => {
    side.current?.dispatch({ effects: settings.reconfigure([
      EditorState.readOnly.of(busy), EditorView.editable.of(!busy),
      EditorState.phrases.of(lang === 'hu' || lang === 'de' ? searchPhrases[lang] : {}),
      EditorView.contentAttributes.of({ 'aria-label': copy.secondPane, spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
      syntax(language), suggests, indentUnit.of(seed.indent), EditorState.tabSize.of(seed.indent === '\t' ? 4 : seed.indent.length),
      bookmarkGutter(id, bookmarks, development(lang).bookmarks),
      debugModes.includes(language) ? debugGutter(id, debug, projectTools(lang).toggleStop) : [],
      seed.wrap ? EditorView.lineWrapping : [],
    ]) });
  }, [settings, side, lang, language, seed, id, debug, bookmarks, busy, copy, suggests]);
  return <section className="code-pane" aria-label={copy.secondPane}>
    <div className="code-pane-title">
      {count > 1 && <span>{editorCommands(lang).cursors} {count}</span>}
      <select aria-label={copy.second} value={id} disabled={busy} onChange={event => open(event.target.value)}>
        {files.slice(1).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <button type="button" disabled={busy} aria-label={codeEditorCopy(lang).save + ' · ' + name}
        title={codeEditorCopy(lang).save} onClick={save}><Save /></button>
      <button type="button" disabled={busy} aria-label={copy.primary} title={copy.primary} onClick={promote}><ArrowLeftRight /></button>
      <button type="button" disabled={busy} aria-label={copy.unsplit} title={copy.unsplit} onClick={() => open()}><X /></button>
    </div>
    <div className="code-surface" ref={host} />
  </section>;
}
