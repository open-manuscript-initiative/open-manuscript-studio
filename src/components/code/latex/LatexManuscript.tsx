import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { EditorView, keymap, lineNumbers, highlightActiveLine } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { searchKeymap } from '@codemirror/search';
import { bracketMatching, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import type { Node } from '@tiptap/pm/model';
import { useStudioStore } from '../../../app/useStudioStore';
import { useFormattingStore } from '../../../editor/useFormattingEditor';
import { isExplicitAcceptanceMutationBlocked } from '../../../editor/publicationEditorActivity';
import { appendLatex, LatexError, latexTransaction, planLatex, projectLatex } from '../../../editor/latexManuscript';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { latexCopy } from '../../../i18n/latex';
import { saveExportText } from '../../../services/exportFileDelivery';
import { renderLatexMath } from '../../../model/equationRendering';
import { ToolchainPanel } from '../ToolchainPanel';
import type { Pairing } from '../runtime/toolchain';
import { activeSharedResults } from '../beforePublication';
import { sharedWritable } from '../sharedResults';
import { syntax } from '../codeLanguages';
import { completions } from '../checks/complete';
import './latex.css';

function capture(id: string) {
  const editor = useFormattingStore.getState().target?.editor;
  if (!editor || editor.isDestroyed) return;
  const shared = activeSharedResults(id);
  const doc = editor.state.doc;
  function current() {
    const target = useFormattingStore.getState().target;
    const state = useStudioStore.getState();
    return !!editor && !editor.isDestroyed && editor.isEditable && editor.view.dom.isConnected &&
      !editor.view.dom.closest('[hidden], [inert]') && editor.state.doc === doc && state.hasOpenDocument &&
      state.manuscript.id === id && state.manuscript.documentStructure?.kind !== 'project' &&
      !isExplicitAcceptanceMutationBlocked(id) && target?.editor === editor && !!target.canEditCode?.() &&
      shared === activeSharedResults(id) && (!shared || sharedWritable(shared));
  }
  if (!current()) return;
  try {
    const base = projectLatex(doc);
    return { base, editor, current, subscribe(notify: () => void) {
      editor.on('transaction', notify);
      editor.on('destroy', notify);
      const stop = [useFormattingStore.subscribe(notify), useStudioStore.subscribe(notify)];
      return () => {
        editor.off('transaction', notify); editor.off('destroy', notify);
        stop.forEach(dispose => dispose());
      };
    } };
  } catch { return; }
}

function Block({ node }: { node: Node }) {
  const visual = node.attrs.omiVisual;
  if (visual?.kind === 'equation' && visual.notation === 'latex') {
    const math = renderLatexMath(visual.source);
    return math.error ? <code>{visual.source}</code> : <div dangerouslySetInnerHTML={{ __html: math.mathml }} />;
  }
  if (node.type.name !== 'heading' && node.type.name !== 'paragraph') return <small>◆ {visual?.kind ?? node.type.name}</small>;
  const items = node.content.content.map((child, i) => {
    const marks = child.marks.map(m => m.type.name);
    return <span key={i} style={{ fontWeight: marks.includes('bold') ? 'bold' : undefined,
      fontStyle: marks.includes('italic') ? 'italic' : undefined,
      textDecoration: marks.includes('underline') ? 'underline' : undefined,
      fontFamily: marks.includes('code') ? 'monospace' : undefined }}>{child.textContent || '◆'}</span>;
  });
  return node.type.name === 'heading' ? <h3>{items}</h3> : <p>{items}</p>;
}

type Props = { id: string; lang: string; close: () => void };
type Session = NonNullable<ReturnType<typeof capture>>;
function Source({ session, lang, close, reload }: Props & { session: Session; reload: () => void }) {
  const { base, editor } = session;
  const copy = latexCopy(lang);
  const code = codeEditorCopy(lang);
  const current = useSyncExternalStore(session.subscribe, session.current);
  const [source, update] = useState(base.source);
  const [error, showError] = useState('');
  const [pairing, pair] = useState<Pairing>();
  const [lsp, enableLsp] = useState(false);
  const [pdf, showPdf] = useState(false);
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const files = useMemo(() => [{ name: 'manuscript.tex', language: 'latex' as const, id: 'main', source }], [source]);
  const tools = useMemo(() => pairing && { files, pairing, lsp }, [pairing, files, lsp]);
  const paired = useRef(tools);
  useLayoutEffect(() => { paired.current = tools; }, [tools]);
  const preview = useMemo(() => {
    try { return { plan: planLatex(base, source) }; }
    catch (e) { return { error: copy.invalid + (e instanceof LatexError && e.block ? ' · ' + e.block : '') }; }
  }, [base, source, copy]);
  const changed = new Map(preview.plan?.changes.map(change => [change.pos, change.nodes]));
  const locked = base.blocks.filter(block => block.locked).length;
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    const cm = new EditorView({
      parent: parent.current!, doc: base.source,
      extensions: [history(), lineNumbers(), highlightActiveLine(), bracketMatching(), closeBrackets(),
        syntax('latex'), syntaxHighlighting(defaultHighlightStyle), EditorView.lineWrapping,
        completions('latex', [], 'manuscript.tex', true, () => paired.current), EditorView.contentAttributes.of({ 'aria-label': copy.source }),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        EditorView.updateListener.of(u => { if (u.docChanged) { update(u.state.doc.toString()); showError(''); } })],
    });
    view.current = cm;
    cm.focus();
    return () => { view.current = null; cm.destroy(); dialog.close(); };
  }, [base, copy]);
  function discard() { return base.source === view.current?.state.doc.toString() || window.confirm(copy.discard); }
  function exit() { if (discard()) close(); }
  function go(offset: number) {
    const cm = view.current;
    cm?.dispatch({ selection: { anchor: offset }, effects: EditorView.scrollIntoView(offset, { y: 'center' }) });
    cm?.focus();
  }
  function apply() {
    if (!session.current() || source !== view.current?.state.doc.toString() || !preview.plan) return showError(copy.stale);
    if (preview.plan.visual && !useFormattingStore.getState().target?.canEditVisualBlocks?.()) return showError(copy.unavailable);
    try {
      const tr = latexTransaction(editor.state, base, preview.plan);
      if (!tr) return showError(copy.stale);
      editor.view.dispatch(tr);
      if (editor.state.doc === base.doc) return showError(copy.stale);
      close(); editor.commands.focus();
    } catch { showError(copy.invalid); }
  }
  async function append(file: File) {
    const cm = view.current;
    if (!cm || !discard()) return;
    const doc = cm.state.doc;
    try {
      if (file.size > 2 * 1024 * 1024) throw Error();
      const value = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).replace(/\r\n?/g, '\n');
      if (view.current !== cm || cm.state.doc !== doc || !session.current()) return showError(copy.stale);
      const insert = appendLatex(base, value);
      cm.dispatch({ changes: { from: 0, to: doc.length, insert } });
      showPdf(false);
    } catch (e) { showError(e instanceof LatexError ? copy.invalid : copy.error); }
  }
  return <dialog ref={modal} className="omi-tex" aria-label={copy.title} onCancel={e => { e.preventDefault(); exit(); }}>
    <header>
      <strong>{copy.title}</strong>
      <input hidden ref={input} type="file" accept=".tex" onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ''; if (file) void append(file);
      }} />
      <button type="button" disabled={!current} onClick={() => input.current?.click()}>{copy.import}</button>
      <button type="button" onClick={() => void saveExportText(source, 'manuscript.tex', 'text/x-tex').catch(() => showError(copy.error))}>{code.save}</button>
      <button type="button" aria-pressed={pdf} onClick={() => showPdf(!pdf)}>{pdf ? copy.preview : copy.tools}</button>
      <button type="button" className="apply" disabled={!current || !changed.size || !!preview.error} onClick={apply}>{copy.apply}</button>
      <button type="button" onClick={exit}>{code.close}</button>
    </header>
    <div className="tex-help">{copy.hint} {locked > 0 && <strong>{copy.locked} · {locked}</strong>}</div>
    {!current && <div role="alert">{copy.stale} <button type="button" onClick={() => { if (discard()) reload(); }}>{copy.reload}</button></div>}
    {(error || preview.error) && <div role="alert">{error || preview.error}</div>}
    <div className="tex-panes">
      <div ref={parent} className="tex-code" />
      <aside>
        {pdf ? <ToolchainPanel liveLatex tools={tools} navigation={null} lang={lang} files={files} pair={value => { pair(value); enableLsp(false); }} selected={new Set()}
          busy={!current} include={() => {}} remember={() => {}} enable={enableLsp}
          cursor={() => view.current?.state.selection.main.head ?? 0} go={(_, offset) => go(offset)} /> :
          <><strong>{copy.preview}</strong><div role="status">{copy.changes} · {changed.size}</div>
            {!preview.error && base.blocks.map(({ node, pos }, i) => <div key={pos} className="tex-block" data-change={changed.has(pos)}>
              <button type="button" onClick={() => {
                const from = source.indexOf('% OMI:' + (i + 1) + '\n');
                if (from >= 0) go(source.indexOf('\n', from) + 1);
              }}>{i + 1}</button>
              <div>{(changed.get(pos) ?? [node]).map((value, j) => <Block key={j} node={value} />)}</div>
            </div>)}</>}
      </aside>
    </div>
  </dialog>;
}

export default function LatexManuscript(props: Props) {
  const [session, setSession] = useState(() => capture(props.id));
  const [version, bump] = useState(0);
  function reload() { setSession(capture(props.id)); bump(n => n + 1); }
  return createPortal(session ? <Source {...props} key={version} session={session} reload={reload} /> :
    <dialog className="omi-tex unavailable" ref={el => { if (el && !el.open) el.showModal(); }} onCancel={props.close}>
      <p>{latexCopy(props.lang).unavailable}</p>
      <button type="button" onClick={props.close}>{codeEditorCopy(props.lang).close}</button>
    </dialog>, document.body);
}
