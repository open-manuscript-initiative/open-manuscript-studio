import { useLayoutEffect, useRef, useState } from 'react';
import { Redo2, RotateCcw, Undo2 } from 'lucide-react';
import { EditorState, Text } from '@codemirror/state';
import { EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { searchKeymap } from '@codemirror/search';
import { bracketMatching, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { editLatexText, type LatexInput } from '../../../editor/latexDraft';
import { latexCopy } from '../../../i18n/latex';
import { completions } from '../checks/complete';
import { syntax } from '../codeLanguages';

type Props = {
  input: LatexInput; initial: LatexInput; name: string; jump?: { line: number }; visible: boolean; height: number;
  lang: string; edit: (name: string, value: string) => void; save: () => void; saving: boolean;
};
type Buffer = { state: EditorState; top: number };

// Only the selected file owns DOM. Retain the immutable editor states, not
// separate views, so history, selection and scroll stay local to each file.
export function LatexFileEditor(props: Props) {
  const { name, jump, visible, lang, input, initial } = props;
  const copy = latexCopy(lang);
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const buffers = useRef(new Map<string, Buffer>());
  const latest = useRef(props);
  const [historySize, count] = useState({ undo: 0, redo: 0 });
  const original = initial.files.find(f => f.name === name)!.source;
  const changed = input.files.find(f => f.name === name)!.source !== original;
  useLayoutEffect(() => { latest.current = props; });
  useLayoutEffect(() => {
    const saved = buffers.current;
    const previous = saved.get(name);
    function depths(state: EditorState) { count({ undo: undoDepth(state), redo: redoDepth(state) }); }
    function createState() {
      const first = Text.of(original.split(/\r\n?|\n/));
      let raw = original;
      const siblings = () => latest.current.input.files.filter(file => file.name !== name)
        .map(file => ({ ...file, language: 'latex' as const }));
      return EditorState.create({ doc: first, extensions: [
        history(), lineNumbers(), highlightActiveLine(), bracketMatching(), closeBrackets(),
        syntax('latex'), syntaxHighlighting(defaultHighlightStyle), EditorView.lineWrapping,
        completions('latex', siblings, name, true),
        EditorView.contentAttributes.of({ 'aria-label': name, spellcheck: 'false' }),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        EditorView.updateListener.of(update => {
          if (!update.docChanged) return;
          raw = update.state.doc.eq(first) ? original : editLatexText(raw, update.changes);
          depths(update.state);
          latest.current.edit(name, raw);
        }),
      ] });
    }
    const cm = new EditorView({ parent: host.current!, state: previous?.state ?? createState() });
    editor.current = cm;
    depths(cm.state);
    if (previous) cm.scrollDOM.scrollTop = previous.top;
    if (latest.current.visible) cm.focus();
    return () => {
      saved.set(name, { state: cm.state, top: cm.scrollDOM.scrollTop });
      editor.current = null;
      cm.destroy();
    };
  }, [name, original]);
  useLayoutEffect(() => {
    const cm = editor.current;
    if (!cm || !jump || jump.line < 1 || jump.line > cm.state.doc.lines) return;
    const { from, to } = cm.state.doc.line(jump.line);
    cm.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    cm.focus();
  }, [jump]);
  useLayoutEffect(() => {
    const cm = editor.current;
    if (!cm || !visible) return;
    cm.requestMeasure();
    if (cm.hasFocus) cm.dispatch({ scrollIntoView: true });
  }, [visible, props.height]);
  return <section className="tex-draft" hidden={!visible}>
    <div className="tex-draft-tools">
      <button type="button" aria-label={copy.undo} title={copy.undo} disabled={!historySize.undo}
        onClick={() => { const cm = editor.current!; undo(cm); cm.focus(); }}><Undo2 /></button>
      <button type="button" aria-label={copy.redo} title={copy.redo} disabled={!historySize.redo}
        onClick={() => { const cm = editor.current!; redo(cm); cm.focus(); }}><Redo2 /></button>
      <button type="button" disabled={!changed} aria-label={copy.revertFile} title={copy.revertFile} onClick={() => {
        const cm = editor.current!;
        cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: original }, selection: { anchor: 0 } });
        cm.focus();
      }}><RotateCcw /><span>{copy.revertFile}</span></button>
      <button type="button" disabled={props.saving} onClick={props.save}>{input.single ? copy.saveTex : copy.saveZip}</button>
    </div>
    <div ref={host} className="tex-code" />
  </section>;
}
