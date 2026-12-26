import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Redo2, RotateCcw, Undo2 } from 'lucide-react';
import { EditorView } from '@codemirror/view';
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import type { Node } from '@tiptap/pm/model';
import type { LatexInput } from '../../../editor/latexDraft';
import type { LatexFile } from '../../../editor/latexFiles';
import { latexCopy } from '../../../i18n/latex';
import CodeEditor from '../CodeEditor';
import type { CheckFocus } from '../useCodeEditor';
import { latexWorkspace, normalize, updateRaw, type LatexPane } from './workspace';

type Props = Pick<LatexPane, 'expanded' | 'lang' | 'pairing' | 'pair' | 'lsp' | 'enable' | 'save' | 'open'> & {
  parent: Node; initial: LatexInput; name: string; jump?: { line: number }; visible: boolean;
  height: number; edit: (files: LatexFile[]) => void; saving: boolean; select: (name: string) => void;
  linkedView?: RefObject<EditorView | null>; collapse: () => void;
};

// Compact source and the full toolbox are layouts of the same editor.
// Neither toggling the toolbar nor showing the preview replaces a buffer.
export function LatexFileEditor(props: Props) {
  const { name, jump, visible, lang, initial, linkedView, expanded } = props;
  const copy = latexCopy(lang);
  const [select] = useState(() => latexWorkspace(props.parent, initial));
  const [active, activate] = useState(() => ({ target: select('tex/' + name), checks: undefined as CheckFocus | undefined }));
  const files = useRef(initial.files);
  const local = useRef<EditorView | null>(null);
  const editor = linkedView ?? local;
  const switchTab = useRef<((id: string) => void) | undefined>(undefined);
  const [depth, count] = useState({ undo: 0, redo: 0 });
  const original = initial.files.find(f => f.name === name)!.source;
  const changed = files.current.find(f => f.name === name)!.source !== original;
  const id = active.target?.sourceId;
  useLayoutEffect(() => {
    if (id !== 'tex/' + name) switchTab.current?.('tex/' + name);
  }, [name, id]);
  useLayoutEffect(() => {
    const cm = editor.current;
    if (!cm || id !== 'tex/' + name || !visible) return;
    if (!jump || jump.line < 1 || jump.line > cm.state.doc.lines) {
      cm.focus();
      return;
    }
    // A mobile preview link can reveal the pane and switch tabs in one
    // commit. Focus only after the new, visible view owns the DOM selection.
    const doc = cm.state.doc;
    const frame = requestAnimationFrame(() => {
      const target = editor.current;
      if (!target || !target.state.doc.eq(doc) || target.dom.closest('[hidden]')) return;
      const { from, to } = doc.line(jump.line);
      target.focus();
      target.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, name, id, jump, visible]);
  useLayoutEffect(() => {
    const cm = editor.current;
    if (cm && visible) {
      cm.requestMeasure();
      if (cm.hasFocus) cm.dispatch({ scrollIntoView: true });
    }
  }, [editor, visible, expanded, props.height, id]);
  const pane: LatexPane = {
    ...props, linked: !!linkedView, label: linkedView ? copy.source : name,
    ready(cm, navigate) { editor.current = cm; switchTab.current = navigate; },
    changed(units) {
      const current = editor.current;
      if (current && !linkedView) count({ undo: undoDepth(current.state), redo: redoDepth(current.state) });
      const byName = new Map(units.map(f => [f.name, f.source]));
      const next = files.current.map((file, i) => {
        const value = byName.get(file.name);
        if (value === undefined) return file;
        const source = updateRaw(initial.files[i]!.source, file.source, value);
        return source === file.source ? file : { ...file, source };
      });
      if (next.every((file, i) => file === files.current[i])) return;
      files.current = next;
      props.edit(next);
    },
  };
  return <section className={linkedView ? 'tex-code' : 'tex-draft'} data-expanded={expanded} hidden={!visible}>
    {!linkedView && <div className="tex-draft-tools">
      <button type="button" aria-label={copy.undo} title={copy.undo} disabled={!depth.undo}
        onClick={() => { if (editor.current) undo(editor.current); }}><Undo2 /></button>
      <button type="button" aria-label={copy.redo} title={copy.redo} disabled={!depth.redo}
        onClick={() => { if (editor.current) redo(editor.current); }}><Redo2 /></button>
      <button type="button" disabled={!changed} aria-label={copy.revertFile} title={copy.revertFile} onClick={() => {
        const cm = editor.current!;
        cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: normalize(original) }, selection: { anchor: 0 } });
        cm.focus();
      }}><RotateCcw /><span>{copy.revertFile}</span></button>
      <button type="button" disabled={props.saving} onClick={props.save}>{initial.single ? copy.saveTex : copy.saveZip}</button>
    </div>}
    <CodeEditor target={active.target} locale={lang} checksFocus={active.checks} latex={pane} onClose={props.collapse}
      onNavigate={(target, checks) => {
        if (!target?.sourceId) return;
        activate({ target, checks });
        props.select(target.sourceId.slice(4));
      }} />
  </section>;
}
