import { noteBibliography } from '../../../model/latexNoteBibliography';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { CodeXml, Info, PanelRightClose, PanelRightOpen, X } from 'lucide-react';
import { EditorView } from '@codemirror/view';
import type { CodeImport } from './workspace';
import type { OmiAnnotation } from '../../../types/omi';
import type { Node } from '@tiptap/pm/model';
import { useStudioStore } from '../../../app/useStudioStore';
import { useFormattingStore } from '../../../editor/useFormattingEditor';
import { isExplicitAcceptanceMutationBlocked } from '../../../editor/publicationEditorActivity';
import { latexZip, readLatexFiles, type LatexFile } from '../../../editor/latexFiles';
import { inspectLatexDraft, type LatexInput, type LatexReview } from '../../../editor/latexDraft';
import { planLatexSync } from '../../../editor/latexSync';
import { latexReviewCopy } from '../../../i18n/latexReview';
import { LatexComparison } from './LatexComparison';
import { Coverage } from './LatexPreflight';
import { LatexLinks } from './LatexLinks';
import { LatexFileEditor } from './LatexFileEditor';
import { LatexRuntime, AttachmentEditor } from './LatexResources';
import type { Measured } from '../../../editor/latexObservation';
import type { LatexAsset } from '../../../editor/latexAssets';
import { getAssetPayload } from '../../../services/assetRepository';
import { originalFiles, linkedPdfFigures, exportLatexPackage, manuscriptFiles, resolveLatexImages, importLatexProject, importSource, projectAttachments, projectMain, replaceLatexAsset, updateSource } from '../../../editor/latexSource';
import { isLatexArchive, packLatex, unpackLatex } from '../../../services/latexArchive';
import { MAX_OMI_IMPORT_BYTES } from '../../../model/omiContainerLimits';
import { decodeDataUrl, sha256Hex } from '../../../model/assets';
import { LatexError, latexTransaction, planLatex, projectLatex } from '../../../editor/latexManuscript';
import { codeEditorCopy } from '../../../i18n/codeEditor';
import { latexCopy } from '../../../i18n/latex';
import { saveExportBlob, saveExportText } from '../../../services/exportFileDelivery';
import { automaticChildren, isFootnoteNumber, nestedFootnote, maxFootnoteLevels } from '../../../model/footnoteNumbering';
import { citationLabel, displayMath, inlineMath, latexCitation, noteMath } from '../../../model/latexNoteContent';
import { parseNoteBodyContent, type NoteJsonNode } from '../../../model/noteRichText';
import { tableMergeLayout, parseTableCellContent } from '../../../model/tableLayout';
import { renderLatexMath } from '../../../model/equationRendering';
import { ToolchainPanel } from '../ToolchainPanel';
import type { Pairing } from '../runtime/toolchain';
import { activeSharedResults } from '../beforePublication';
import { sharedWritable } from '../sharedResults';
import './latex.css';

function capture(id: string) {
  const editor = useFormattingStore.getState().target?.editor;
  if (!editor || editor.isDestroyed) return;
  const shared = activeSharedResults(id);
  const doc = editor.state.doc;
  const manuscript = useStudioStore.getState().manuscript;
  const { annotations, bibliographicRecords, citations, crossReferences, namedAnchors } = manuscript;
  // A checkpoint can clone annotation records without editing their text.
  // Compare the projected content and visibility when references change.
  function sameNotes(next: typeof annotations) {
    return next === annotations || (next.length === annotations.length && next.every((note, i) => {
      const previous = annotations[i]!;
      return note === previous || (note.id === previous.id && note.body === previous.body &&
        note.bodyContent === previous.bodyContent && note.anchorId === previous.anchorId &&
        note.noteExplicitNumber === previous.noteExplicitNumber && note.noteCustomMark === previous.noteCustomMark && note.targetBlockId === previous.targetBlockId &&
        note.noteKind === previous.noteKind && JSON.stringify(note.noteCitations) === JSON.stringify(previous.noteCitations) &&
        note.type === previous.type && note.renderingHint === previous.renderingHint && !!note.visibility === !!previous.visibility);
    }));
  }
  function current() {
    const target = useFormattingStore.getState().target;
    const state = useStudioStore.getState();
    return !!editor && !editor.isDestroyed && editor.isEditable && editor.view.dom.isConnected &&
      !editor.view.dom.closest('[hidden], [inert]') && editor.state.doc === doc && state.hasOpenDocument &&
      (state.manuscript.crossReferences === crossReferences || JSON.stringify(state.manuscript.crossReferences) === JSON.stringify(crossReferences)) &&
      (state.manuscript.namedAnchors === namedAnchors || JSON.stringify(state.manuscript.namedAnchors) === JSON.stringify(namedAnchors)) &&
      (state.manuscript.citations === citations || JSON.stringify(state.manuscript.citations) === JSON.stringify(citations)) &&
      (state.manuscript.bibliographicRecords === bibliographicRecords ||
        JSON.stringify(state.manuscript.bibliographicRecords) === JSON.stringify(bibliographicRecords)) &&
      sameNotes(state.manuscript.annotations) && state.manuscript.id === id &&
      !isExplicitAcceptanceMutationBlocked(id) && target?.editor === editor && !!target.canEditCode?.() &&
      shared === activeSharedResults(id) && (!shared || sharedWritable(shared));
  }
  if (!current()) return;
  try {
    const base = projectLatex(doc, annotations, noteBibliography(bibliographicRecords,
      manuscript.embeddedPublicationProfile?.rules.citations?.noteFirstStyle ?? manuscript.citationStyle, manuscript.locale, citations, manuscript.citationStyle), { crossReferences, namedAnchors });
    return { base, editor, manuscript, current, subscribe(notify: () => void) {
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

type PreviewNote = { note: OmiAnnotation; label: string; start: number };

function previewNotes(nodes: readonly Node[], notes: ReadonlyMap<string, OmiAnnotation>) {
  const result = new Map<string, PreviewNote>();
  let counter = 0;
  for (const node of nodes) {
    if (node.type.name !== 'paragraph') continue;
    node.forEach(child => {
      if (child.type.name !== 'omiNote') return;
      const note = notes.get(child.attrs.noteId);
      if (!note || result.has(note.id)) return;
      const fixed = note.noteExplicitNumber ?? note.noteCustomMark;
      const label = String(fixed ?? ++counter);
      result.set(note.id, { note, label, start: counter });
      counter += automaticChildren(note);
    });
  }
  return result;
}

function NotePreview({ entry }: { entry: PreviewNote }) {
  const { note, start } = entry;
  const rich = parseNoteBodyContent(note.bodyContent);
  if (!Array.isArray(rich?.content) || !rich.content.length ||
      !rich.content.every(p => p.type === 'paragraph' && Array.isArray(p.content))) return note.body;
  let counter = start;
  function runs(children: NoteJsonNode[], depth: number): React.ReactNode {
    if (depth > maxFootnoteLevels) return '…';
    return children.map((child, i) => {
      if (child?.type === nestedFootnote && Array.isArray(child.content)) {
        const fixed = child.attrs?.number;
        const label = isFootnoteNumber(fixed) ? fixed : ++counter;
        return <span className="tex-inner-note" key={i}> [<sup>{label}</sup> {runs(child.content, depth + 1)}]</span>;
      }
      if (child?.type === 'hardBreak') return <br key={i} />;
      if ((child?.type === 'omiCitation' || child?.type === 'omiCrossReference') && typeof child.attrs?.label === 'string') return <span key={i}>{child.attrs.label}</span>;
      if (typeof child?.text !== 'string' || (child.marks && !Array.isArray(child.marks))) return null;
      const kind = child.marks?.[0]?.type;
      if (kind === latexCitation) return <span key={i} title={child.text}>{citationLabel(child.text) ?? child.text}</span>;
      if (kind === inlineMath || kind === displayMath) {
        const math = noteMath(child.text, kind === displayMath);
        if (math) return <span key={i} dangerouslySetInnerHTML={{ __html: math }} />;
      }
      return <span key={i} style={{ fontWeight: child.marks?.some(m => m.type === 'bold') ? 'bold' : undefined,
        fontStyle: child.marks?.some(m => m.type === 'italic') ? 'italic' : undefined }}>{child.text}</span>;
    });
  }
  return rich.content.map((paragraph, i) => <span key={i}>{i > 0 && <br />}{runs(paragraph.content!, 1)}</span>);
}

function Block({ node, notes }: { node: Node; notes?: ReadonlyMap<string, PreviewNote> }) {
  const visual = node.attrs.omiVisual;
  if (visual?.kind === 'equation' && visual.notation === 'latex') {
    const math = renderLatexMath(visual.source);
    return math.error ? <code>{visual.source}</code> : <div dangerouslySetInnerHTML={{ __html: math.mathml }} />;
  }
  if (visual?.kind === 'table' || visual?.kind === 'chart') {
    const layout = tableMergeLayout(visual.cells, visual.cellMerges, visual.headerRows);
    return <table>
      <caption>{visual.caption ?? visual.title}</caption><tbody>
        {(visual.cells as string[][]).slice(0, 100).map((cells, i) => <tr key={i}>
          {cells.slice(0, 50).map((value, j) => {
            const key = i + ':' + j;
            const merge = layout.at(i, j);
            if (merge && (merge.row !== i || merge.column !== j)) return null;
            const Cell = i < visual.headerRows ? 'th' : 'td';
            const rich = parseTableCellContent(visual.cellContent?.[key]);
            const runs = rich?.content?.length === 1 && rich.content[0]?.type === 'paragraph' ? rich.content[0].content : null;
            return <Cell key={j} rowSpan={merge?.rowSpan} colSpan={merge?.colSpan}
              style={{ textAlign: visual.cellFormats?.[key]?.horizontalAlign }}>
              {runs?.length && runs.every(run => run.type === 'text') ? runs.map((run, k) =>
                <span key={k} style={{ fontWeight: run.marks?.some(m => m.type === 'bold') ? 'bold' : undefined,
                  fontStyle: run.marks?.some(m => m.type === 'italic') ? 'italic' : undefined }}>{run.text}</span>) : value}
            </Cell>;
          })}
        </tr>)}
      </tbody></table>;
  }
  if (visual?.kind === 'image') return <figure>{/^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,/i.test(visual.src) ?
    <img alt={visual.alt} src={visual.src} /> : visual.alt}<figcaption>{visual.caption}</figcaption></figure>;
  if (node.type.name === 'codeBlock' && !node.attrs.omiHideFromPublication) return <pre>{node.textContent}</pre>;
  if (['blockquote', 'bulletList', 'orderedList'].includes(node.type.name)) {
    const List = node.type.name === 'blockquote' ? 'blockquote' : node.type.name === 'orderedList' ? 'ol' : 'ul';
    return <List>{node.content.content.map((item, i) => List === 'blockquote' ? <Block key={i} node={item} /> :
      <li key={i}>{item.content.content.map((child, j) => <Block key={j} node={child} />)}</li>)}</List>;
  }
  if (node.type.name !== 'heading' && node.type.name !== 'paragraph') return <small>◆ {visual?.kind ?? node.type.name}</small>;
  const references: PreviewNote[] = [];
  const items = node.content.content.map((child, i) => {
    if (child.type.name === 'omiNote') {
      const entry = notes?.get(child.attrs.noteId);
      const label = entry?.label || child.attrs.label || '•';
      if (entry?.note.body) references.push(entry);
      return <sup key={i}>{label}</sup>;
    }
    const marks = child.marks.map(m => m.type.name);
    if (marks.includes('omiInlineMath')) {
      const math = renderLatexMath(child.textContent);
      if (!math.error) return <span key={i} dangerouslySetInnerHTML={{ __html: math.mathml.replace('display="block"', 'display="inline"') }} />;
    }
    return <span key={i} style={{ fontWeight: marks.includes('bold') ? 'bold' : undefined,
      fontStyle: marks.includes('italic') ? 'italic' : undefined,
      textDecoration: marks.includes('underline') || marks.includes('omiUnderline') ? 'underline' : marks.includes('strike') ? 'line-through' : undefined,
      verticalAlign: marks.includes('omiSuperscript') ? 'super' : marks.includes('omiSubscript') ? 'sub' : undefined,
      fontVariant: marks.includes('omiSmallCaps') ? 'small-caps' : undefined,
      fontFamily: marks.includes('code') ? 'monospace' : undefined }}>{child.textContent || child.attrs.label || '◆'}</span>;
  });
  return <>{node.type.name === 'heading' ? <h3>{items}</h3> : <p>{items}</p>}
    {!!references.length && <div className="tex-notes">{references.map((entry, i) =>
      <div key={i}><sup>{entry.label}</sup> <NotePreview entry={entry} /></div>)}</div>}</>;
}

type Incoming = { exportCopy?: { index: number; baseline: LatexReview }; initial: LatexInput; input: LatexInput; selected: string; editing: boolean; jump?: { line: number } };
function FilePreview({ value, line }: { value: string; line?: number }) {
  const marker = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    marker.current?.scrollIntoView({ block: 'center' });
  }, [value, line]);
  if (!line) return <pre className="tex-code">{value}</pre>;
  const lines = value.split(/\r\n?|\n/);
  const start = lines.slice(0, line - 1).join('\n');
  return <pre className="tex-code">{start}{line > 1 && '\n'}<mark ref={marker}>{lines[line - 1] || ' '}</mark>
    {line < lines.length && '\n' + lines.slice(line).join('\n')}</pre>;
}

// Keep unconverted regions in reading order in the private draft only.
// Never inject their raw commands into manuscript text or a PDF build.
function SourcePreview({ review, notes, lang, edit }: {
  review: LatexReview; notes: ReturnType<typeof previewNotes>; lang: string; edit: (name: string, line: number) => void;
}) {
  const copy = latexCopy(lang);
  const items = [];
  let at = 0;
  for (let i = 0; i <= review.data.nodes.length; i++) {
    while (review.data.preserved[at]?.before === i) {
      const part = review.data.preserved[at++]!;
      const file = part.name ?? review.input.main;
      items.push(<details key={'raw-' + at} className="tex-retained">
        <summary>{copy.rawPart} · {file} · {copy.line} {part.line}</summary>
        <pre dir="ltr">{part.raw.length > 4096 ? part.raw.slice(0, 4096) + '…' : part.raw}</pre>
        <button type="button" onClick={() => edit(file, part.line)}>{copy.showRaw}</button>
      </details>);
    }
    const node = review.data.nodes[i];
    if (node) items.push(<Block key={i} node={node} notes={notes} />);
  }
  return <>{items}</>;
}

type Props = {
  id: string; lang: string; close: () => void; applied?: () => void;
  seed?: CodeImport; startExpanded?: boolean;
};
type Session = NonNullable<ReturnType<typeof capture>>;

// A phone keyboard can shrink and pan the visual viewport without resizing
// the layout viewport. Leave pinch zoom and horizontal panning to the browser.
function sourceViewport() {
  const viewport = window.visualViewport;
  const fit = viewport && viewport.width >= document.documentElement.clientWidth - 1;
  const height = fit ? Math.round(viewport.height) : window.innerHeight;
  return {
    height, top: fit ? Math.round(viewport.offsetTop) : 0,
    compact: window.innerWidth <= 750 || (window.innerWidth <= 1000 && height <= 480),
  };
}

function Source({ session, id: editorId, lang, close, applied, seed, startExpanded, reload, panel }: Props & {
  session: Session; reload: (index?: number) => void; panel?: number;
}) {
  const { base, editor } = session;
  const copy = latexCopy(lang);
  const code = codeEditorCopy(lang);
  const checks = latexReviewCopy(lang);
  const current = useSyncExternalStore(session.subscribe, session.current);
  const [source, update] = useState(base.source);
  const [compare, setCompare] = useState<number>();
  const [linksIndex, showLinks] = useState(panel);
  const [incoming, review] = useState<Incoming | undefined>(() => seed && {
    initial: seed.input, input: seed.input, selected: seed.selected, editing: true,
  });
  const [expanded, expandTools] = useState(!!startExpanded);
  const [conflict, setConflict] = useState(false);
  const linked = useMemo<LatexInput>(() => ({ main: 'manuscript.tex', single: true, assets: [],
    files: [{ name: 'manuscript.tex', source: base.source }] }), [base]);
  const [result, setResult] = useState<LatexReview>();
  const [failed, fail] = useState<LatexInput>();
  const draft = incoming?.input;
  // Never apply, display, or execute the previous analysis of a changed file.
  const checked = draft && result?.input === draft ? result : undefined;
  const project = draft && !draft.single ? draft : undefined;
  const runtime = checked?.runtime;
  const modified = draft && incoming ? draft.files.filter((file, i) => file.source !== incoming.initial.files[i]!.source) : [];
  const dirty = incoming && (modified.length || draft?.assets !== incoming.initial.assets);
  const linkedCopy = incoming?.exportCopy;
  const sync = useMemo(() => {
    if (!linkedCopy || !checked || !dirty) return;
    try { return planLatexSync(base, linkedCopy.index, linkedCopy.baseline, checked); }
    catch { return; }
  }, [base, checked, dirty, linkedCopy]);
  const last = useRef<LatexReview | undefined>(undefined);
  useEffect(() => {
    if (!draft) { last.current = undefined; setResult(undefined); fail(undefined); return; }
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      try {
        const next = await inspectLatexDraft(base, draft, signal, async (requests, assets, abort) => {
          const { renderPdfPages } = await import('../../../services/latexPdfFigures');
          abort.throwIfAborted();
          return renderPdfPages(requests, assets, abort);
        }, last.current);
        if (!signal.aborted) { last.current = next; setResult(next); fail(undefined); }
      } catch {
        if (!signal.aborted) fail(draft);
      }
    }, draft !== incoming?.initial ? 350 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [base, draft, incoming?.initial]);
  const [busy, setBusy] = useState(false);
  const [manager, manage] = useState<{ index: number; assets: LatexAsset[]; links: ReturnType<typeof linkedPdfFigures> }>();
  const rendering = useRef<AbortController | null>(null);
  const archives = useMemo(() => base.blocks.flatMap(({ node }, i) =>
    node.type.name === 'codeBlock' && node.attrs.omiLatexMap ? [{ i, main: projectMain(base, i) }] : []), [base]);
  const [error, showError] = useState('');
  const [pairing, pair] = useState<Pairing>();
  const [lsp, enableLsp] = useState(false);
  const [pdf, showPdf] = useState(false);
  const [{ compact, height, top }, resize] = useState(sourceViewport);
  const [fileMenu, showFiles] = useState(false);
  const [help, showHelp] = useState<boolean>();
  const [side, showSide] = useState(false);
  const [sourceOnly, expandSource] = useState(false);
  const showSource = !compact || !side;
  const picking = compact && showSource && incoming?.editing;
  const showPreview = compact ? side : !sourceOnly;
  const showHint = incoming && !incoming.editing ? true : (help ?? (height >= 540 && !(compact && (fileMenu || incoming))));
  const view = useRef<EditorView | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const files = useMemo(() => [{ name: 'manuscript.tex', language: 'latex' as const, id: 'main', source }], [source]);
  const [latexImages, setLatexImages] = useState<File[]>([]);
  useLayoutEffect(() => {
    let expired = false;
    setLatexImages([]);
    if (!pairing || !pdf) return;
    async function prepare() {
      const resolved = await resolveLatexImages(base, id => getAssetPayload(editorId, id));
      if (expired) return;
      const { standalonePdfs } = await import('../../../services/latexPdfFigures');
      // These are temporary preview pages. Inclusion still requires opt-in.
      const pages = await standalonePdfs(resolved, () => true);
      const images: File[] = [];
      let budget = 3 * 1024 * 1024;
      for (const [i, block] of resolved.blocks.entries()) {
        const image = block.node.attrs.omiVisual;
        if (image?.kind !== 'image') continue;
        const page = pages.get(i);
        const data = page ? { mediaType: 'application/pdf', bytes: page } :
          ['image/png', 'image/jpeg'].includes(image.mediaType) && image.src?.startsWith('data:') && decodeDataUrl(image.src);
        if (!data || (!page && data.mediaType !== image.mediaType)) continue;
        if ((budget -= data.bytes.length) < 0 || images.length === 32) return;
        const name = 'omi-figure-' + (i + 1) + (page ? '.pdf' : data.mediaType === 'image/jpeg' ? '.jpg' : '.png');
        images.push(new File([Uint8Array.from(data.bytes)], name, { type: data.mediaType }));
      }
      if (!expired) setLatexImages(images);
    }
    void prepare().catch(() => { if (!expired) showError(copy.pictureError); });
    return () => { expired = true; };
  }, [base, pairing, pdf, editorId, copy]);
  const tools = useMemo(() => pairing && { files, pairing, lsp }, [pairing, files, lsp]);
  const preview = useMemo(() => {
    try { return { plan: planLatex(base, source) }; }
    catch (e) { return { error: copy.invalid + (e instanceof LatexError && e.block ? ' · ' + e.block : '') }; }
  }, [base, source, copy]);
  const annotations = new Map(incoming ? [] : base.notes);
  for (const note of (incoming ? checked?.data.plan : preview.plan)?.notes ?? []) annotations.set(note.id, note);
  const changed = new Map(preview.plan?.changes.map(change => [change.pos, change.nodes]));
  const notes = previewNotes(incoming ? checked?.data.nodes ?? [] :
    base.blocks.flatMap(({ node, pos }) => changed.get(pos) ?? [node]), annotations);
  const locked = base.blocks.filter(block => block.locked).length;
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    if (!seed) view.current?.focus();
    return () => { rendering.current?.abort(); dialog.close(); };
  }, [seed]);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    function measure() {
      const next = sourceViewport();
      resize(prev => prev.height === next.height && prev.top === next.top && prev.compact === next.compact ? prev : next);
    }
    measure();
    window.addEventListener('resize', measure);
    viewport?.addEventListener('resize', measure);
    viewport?.addEventListener('scroll', measure);
    return () => {
      window.removeEventListener('resize', measure);
      viewport?.removeEventListener('resize', measure);
      viewport?.removeEventListener('scroll', measure);
    };
  }, []);
  useLayoutEffect(() => {
    const cm = view.current;
    if (!showSource || incoming || !cm) return;
    cm.requestMeasure();
    if (cm.hasFocus) cm.dispatch({ scrollIntoView: true });
  }, [showSource, incoming, height, showHint, showPreview]);
  function showEditor() {
    showSide(false);
    showFiles(false);
    if (incoming) return;
    if (showSource) view.current?.focus();
    else requestAnimationFrame(() => view.current?.focus());
  }
  function openSide(tools: boolean) {
    expandSource(false);
    showSide(true);
    showFiles(false);
    showPdf(tools);
  }
  function discardFiles() {
    return !dirty || (seed && !conflict && draft?.assets === seed.input.assets) || window.confirm(copy.discardFiles);
  }
  function discard() { return discardFiles() && (base.source === view.current?.state.doc.toString() || window.confirm(copy.discard)); }
  function exit() { if (discard()) close(); }
  function go(offset: number) {
    const cm = view.current;
    showEditor();
    cm?.dispatch({ selection: { anchor: offset }, effects: EditorView.scrollIntoView(offset, { y: 'center' }) });
  }
  function apply() {
    const plan = linkedCopy ? sync?.plan : incoming ? checked?.data.plan : preview.plan;
    if (linkedCopy && (!sync || !window.confirm(checks.confirm))) return;
    if (conflict || !session.current() || source !== view.current?.state.doc.toString() || !plan) return showError(copy.stale);
    if (plan.links && !useFormattingStore.getState().target?.canImportCrossReferences?.()) return showError(copy.linksUnavailable);
    if (plan.references && !useFormattingStore.getState().target?.canImportReferences?.()) return showError(copy.referencesUnavailable);
    if (plan.notes?.length && !useFormattingStore.getState().target?.canImportNotes?.()) return showError(copy.notesUnavailable);
    if (plan.visual && !useFormattingStore.getState().target?.canEditVisualBlocks?.()) return showError(copy.unavailable);
    try {
      const tr = latexTransaction(editor.state, base, plan);
      if (!tr) return showError(copy.stale);
      editor.view.dispatch(tr);
      if (editor.state.doc === base.doc) return showError(copy.stale);
      (applied ?? close)(); editor.commands.focus();
    } catch { showError(copy.invalid); }
  }
  function linkDigest() {
    return sha256Hex(new TextEncoder().encode(JSON.stringify([editorId, base.source])));
  }
  async function saveDraft() {
    try {
      await saveExportText('% OMI-LINK/1 ' + await linkDigest() + '\n' + source, 'manuscript.tex', 'text/x-tex');
    } catch { showError(copy.error); }
  }
  async function backup() {
    if (!useStudioStore.getState().manuscript.title.trim()) return showError(copy.titleRequired);
    if (!session.current() || view.current?.state.doc.toString() !== base.source || !window.confirm(copy.warning)) return;
    setBusy(true);
    try {
      useStudioStore.getState().checkpoint('export');
      const snapshot = useStudioStore.getState().manuscript;
      const { buildOmiContainer } = await import('../../../services/omiContainer');
      const { inspectOmiContainer } = await import('../../../services/omiContainerImport');
      const result = await buildOmiContainer(snapshot);
      if (!result.validForExport) throw Error(result.diagnostics.filter(d => d.severity === 'error').map(d => d.message).join(' '));
      const checked = await inspectOmiContainer(result.bytes);
      if (!checked.validForImport || checked.manuscript?.id !== snapshot.id) {
        throw Error(checked.diagnostics.filter(d => d.severity === 'error').map(d => d.message).join(' '));
      }
      const blob = await packLatex(base.source, result.bytes);
      if (!session.current() || useStudioStore.getState().manuscript !== snapshot ||
          view.current?.state.doc.toString() !== base.source) return showError(copy.stale);
      await saveExportBlob(blob, 'PRIVATE-manuscript.omi.tex');
    } catch (e) { showError(copy.error + (e instanceof Error ? ' ' + e.message.slice(0, 512) : '')); }
    finally { setBusy(false); }
  }
  async function saveFigures() {
    if (!session.current() || view.current?.state.doc.toString() !== base.source || !window.confirm(copy.figureWarning)) return;
    setBusy(true);
    try {
      const resolved = await resolveLatexImages(base, id => getAssetPayload(editorId, id));
      const { standalonePdfs } = await import('../../../services/latexPdfFigures');
      const output = manuscriptFiles(resolved, await standalonePdfs(resolved, () => window.confirm(copy.bitmap)));
      if (!session.current() || view.current?.state.doc.toString() !== base.source) return showError(copy.stale);
      await saveExportBlob(latexZip(output.files, output.assets), 'manuscript.zip');
    } catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) showError(copy.pictureError); }
    finally { setBusy(false); }
  }
  async function saveLinked(index: number, original: boolean, editCopy = false) {
    if (busy || !window.confirm(copy.linkedWarning)) return;
    setBusy(true);
    showError('');
    try {
      if (projectMain(base, index)) {
        const project = original ? base : await resolveLatexImages(base, id => getAssetPayload(editorId, id), index);
        if (!original && (!session.current() || view.current?.state.doc.toString() !== base.source)) return showError(copy.stale);
        const edits = !original && linkedPdfFigures(project, index).length
          ? await (await import('../../../services/latexPdfFigures')).pdfEdits(project, index, () => window.confirm(copy.bitmap)) : undefined;
        if (!view.current || (!original && (!session.current() || view.current.state.doc.toString() !== base.source))) return showError(copy.stale);
        const output = exportLatexPackage(project, index, original, edits);
        if (editCopy) return await openCopy(index, { ...output, single: false, main: projectMain(base, index)! });
        await saveExportBlob(latexZip(output.files, output.assets), original ? 'PRIVATE-original.zip' : 'PRIVATE-updated.zip');
        return;
      }
      let value: string;
      if (original) {
        const node = base.blocks[index]!.node;
        // A legacy archive with a damaged binding can still be recovered as text.
        value = String(node.attrs.omiLatexMap).includes('"importedFiles"') ?
          originalFiles(base, index)[0]!.source : node.textContent;
      } else value = updateSource(base, index);
      if (editCopy) return await openCopy(index, { main: 'main.tex', single: true, files: [{ name: 'main.tex', source: value }], assets: [] });
      await saveExportText(value, original ? 'PRIVATE-original.tex' : 'PRIVATE-updated.tex', 'text/x-tex');
    } catch (e) { if (!(e instanceof DOMException && e.name === 'AbortError')) showError(copy.conflict); }
    finally { setBusy(false); }
  }
  async function editAttachment(asset: LatexAsset, choice?: { id: string; page: number }) {
    if (!manager || !session.current() || source !== view.current?.state.doc.toString() || source !== base.source) return showError(copy.stale);
    if (!useFormattingStore.getState().target?.canEditVisualBlocks?.()) return showError(copy.unavailable);
    try {
      setBusy(true);
      const requests = choice ? [{ name: asset.name, page: choice.page }] :
        [...new Set(manager.links.filter(l => l.name === asset.name).map(l => l.info.page))].map(page => ({ name: asset.name, page }));
      const pages = await loadPages(requests, [asset]);
      if (pages.length !== requests.length) return showError(copy.pdfError);
      if (!session.current() || view.current?.state.doc.toString() !== base.source ||
          !useFormattingStore.getState().target?.canEditVisualBlocks?.()) return showError(copy.stale);
      editor.view.dispatch(replaceLatexAsset(editor.state, base, manager.index, asset, pages, choice));
      if (editor.state.doc === base.doc) return showError(copy.stale);
      reload();
    } catch { showError(copy.conflict); }
    finally { setBusy(false); }
  }
  async function loadPages(requests: { name: string; page: number }[], assets: LatexAsset[]) {
    if (!requests.length) return [];
    rendering.current?.abort();
    const controller = new AbortController();
    rendering.current = controller;
    const { renderPdfPages } = await import('../../../services/latexPdfFigures');
    return renderPdfPages(requests, assets, controller.signal);
  }
  async function openCopy(index: number, input: LatexInput) {
    const controller = new AbortController();
    rendering.current = controller;
    const baseline = await inspectLatexDraft(base, input, controller.signal, async (requests, assets, signal) =>
      (await import('../../../services/latexPdfFigures')).renderPdfPages(requests, assets, signal));
    if (controller.signal.aborted) return;
    last.current = baseline;
    if (!session.current() || view.current?.state.doc.toString() !== base.source) return showError(copy.stale);
    review({ initial: input, input, selected: input.main, editing: true, exportCopy: { index, baseline } });
    showEditor();
  }
  function startImport(input: LatexInput) {
    review({ initial: input, input, selected: input.main, editing: false });
    openSide(false);
  }
  function displayFile(name: string, line?: number) {
    if (!incoming?.input.files.some(f => f.name === name)) return;
    showEditor();
    review({ ...incoming, selected: name, jump: line ? { line } : undefined });
  }
  function editFiles(files: LatexFile[]) {
    if (!incoming?.editing) return;
    if (seed && !seed.sync(files)) setConflict(true);
    showError('');
    review(current => current?.initial === incoming.initial ?
      { ...current, input: { ...current.input, files }, jump: undefined } : current);
  }
  async function saveImport() {
    if (!draft || busy) return;
    setBusy(true);
    showError('');
    try {
      if (draft.single) await saveExportText(draft.files[0]!.source, 'draft.tex', 'text/x-tex');
      else await saveExportBlob(latexZip(draft.files, draft.assets), 'draft.zip');
    } catch { showError(copy.error); }
    finally { setBusy(false); }
  }
  async function append(selection: File[]) {
    const cm = view.current;
    if (!cm || !discard()) return;
    const doc = cm.state.doc;
    showError(''); setBusy(true); showFiles(false);
    const file = selection[0]!;
    const multi = selection.length > 1 || /\.zip$/i.test(file.name);
    try {
      if (multi) {
        const input = await readLatexFiles(selection);
        if (view.current !== cm || cm.state.doc !== doc || !session.current()) return showError(copy.stale);
        startImport({ ...input, single: false });
        return;
      }
      if (!/\.tex$/i.test(file.name)) throw Error();
      if (file.size > MAX_OMI_IMPORT_BYTES) throw Error();
      const portable = isLatexArchive(new Uint8Array(await file.slice(0, 64).arrayBuffer()));
      if (!portable && file.size > 2 * 1024 * 1024 + 128) throw Error();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const archive = isLatexArchive(bytes) ? await unpackLatex(bytes) : undefined;
      const saved = archive && await (await import('../../../services/omiContainerImport')).inspectOmiContainer(archive.bytes);
      if (saved && !saved.validForImport) throw Error();
      if (archive && (saved?.manuscript?.id !== editorId ||
          archive.originalDigest !== await sha256Hex(new TextEncoder().encode(base.source)))) {
        if (view.current !== cm || cm.state.doc !== doc || !session.current()) return showError(copy.stale);
        if (window.confirm(copy.restore)) await saveExportBlob(new Blob([archive.bytes]), 'PRIVATE-restored.omi');
        return showError(copy.conflict);
      }
      if (view.current !== cm || cm.state.doc !== doc || !session.current()) return showError(copy.stale);
      showPdf(false);
      showSide(false);
      if (archive) {
        planLatex(base, archive.source);
        cm.dispatch({ changes: { from: 0, to: doc.length, insert: archive.source } });
      } else {
        const value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
        if (value.startsWith('% OMI-LINK/1 ')) {
          const linked = value.replace(/\r\n?/g, '\n');
          const header = '% OMI-LINK/1 ' + await linkDigest() + '\n';
          if (!linked.startsWith(header)) return showError(copy.conflict);
          if (view.current !== cm || cm.state.doc !== doc || !session.current()) return showError(copy.stale);
          const insert = linked.slice(header.length);
          planLatex(base, insert);
          cm.dispatch({ changes: { from: 0, to: doc.length, insert } });
        } else {
          startImport({ main: file.name, files: [{ name: file.name, source: value }], assets: [], single: true });
        }
      }
    } catch (e) { showError(multi ? copy.projectError : e instanceof LatexError ? copy.invalid : copy.error); }
    finally { setBusy(false); }
  }
  function observe(observations: Measured[]) {
    if (!checked || !runtime || !session.current()) return showError(copy.stale);
    try {
      const data = !observations.length && runtime.single ? importSource(base, runtime.files[0]!.source) :
        importLatexProject(base, runtime.files, runtime.main, { assets: runtime.assets, sourceIds: runtime.sourceIds, observations, pdfPages: checked.pdfPages });
      setResult({ ...checked, observations, data });
      showError('');
    } catch { showError(copy.projectError); }
  }
  const fileActions = !incoming && <div className="tex-actions">
    <button type="button" disabled={!current || busy} onClick={() => { showError(''); input.current?.click(); }}>{copy.import}</button>
    <button type="button" disabled={busy || !current || base.source !== source}
      title={copy.warning} onClick={() => void backup()}>{copy.backup}</button>
    {base.blocks.some(b => b.node.attrs.omiVisual?.kind === 'image') && <button type="button"
      disabled={busy || !current || base.source !== source} onClick={() => void saveFigures()}>{copy.figuresZip}</button>}
    <button type="button" onClick={() => void saveDraft()}>{code.save}</button>
  </div>;
  const helpButton = (!incoming || incoming.editing) && <button type="button" aria-label={copy.help} title={copy.help} aria-expanded={showHint}
    onClick={() => showHelp(!showHint)}><Info /></button>;
  const codePane = {
    open: current && !incoming && !busy ? () => input.current?.click() : undefined,
    parent: base.doc, lang, height, expanded, collapse: () => expandTools(false),
    pairing, pair, lsp, enable: enableLsp, saving: busy,
  };
  return <dialog ref={modal} className="omi-tex" aria-label={copy.title} data-compact={compact}
    style={{ height, top }} onCancel={e => { e.preventDefault(); exit(); }}>
    <div className="tex-controls">
      <div className="tex-toolbar">
        <header>
          <strong>{copy.title}</strong>
          <button type="button" className="tex-tool-toggle" aria-pressed={expanded}
            aria-label={code.title} title={code.title} onClick={() => {
              if (incoming && !incoming.editing) review({ ...incoming, editing: true });
              expandTools(!expanded);
              showEditor();
            }}><CodeXml /><span>{code.title}</span></button>
          <input hidden ref={input} type="file" multiple onChange={e => {
            const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) void append(files);
          }} />
          {incoming ? <button type="button" disabled={!current || busy} aria-label={incoming.exportCopy ? copy.backToManuscript : copy.cancel} onClick={() => {
            if (seed) return exit();
            if (discardFiles()) { showError(''); review(undefined); showSide(false); }
          }}>{incoming.exportCopy ? copy.backToManuscript : compact ? copy.cancelShort : copy.cancel}</button> : compact ?
            <button type="button" aria-expanded={fileMenu} onClick={() => showFiles(!fileMenu)}>{copy.files}</button> :
            <>{fileActions}
              <button type="button" aria-pressed={pdf && showPreview}
                onClick={() => openSide(!pdf || !showPreview)}>{pdf && showPreview ? copy.preview : copy.tools}</button>
            </>}
          {!compact && <>
            <button type="button" aria-label={copy.sourceOnly} aria-pressed={sourceOnly} title={copy.sourceOnly}
              onClick={() => expandSource(!sourceOnly)}>{sourceOnly ? <PanelRightOpen /> : <PanelRightClose />}</button>
            {helpButton}
          </>}
          {linkedCopy && <button type="button" className="apply" disabled={!sync || conflict || !current || busy}
            onClick={apply}>{checks.sync}</button>}
          {!incoming?.exportCopy && <button type="button" className="apply" aria-label={copy.apply} disabled={conflict || !current || busy || (incoming ? !checked : !changed.size || !!preview.error)}
            onClick={apply}>{compact ? copy.applyShort : copy.apply}</button>}
          <button type="button" aria-label={code.close} onClick={exit}>{compact ? <X /> : code.close}</button>
        </header>
        {compact && <div className="tex-views">
          <button type="button" aria-pressed={showSource} onClick={showEditor}>{copy.source}</button>
          <button type="button" aria-pressed={side && !pdf} onClick={() => openSide(false)}>{copy.previewShort}</button>
          {!incoming && <button type="button" aria-label={copy.tools} aria-pressed={side && pdf} onClick={() => openSide(true)}>PDF</button>}
          {helpButton}
        </div>}
      </div>
      {compact && fileMenu && fileActions}
      {linkedCopy && <div className="tex-help">{copy.sourceCopy}
        {sync && <strong role="status"> {checks.delta} · {sync.changed} / {sync.added} / {sync.removed}</strong>}
        {!!dirty && checked && !sync && <div role="alert">{checks.conflict}</div>}
      </div>}
      {draft?.sourceIds && <div className="tex-help">{copy.convert}</div>}
      {showHint && !incoming?.exportCopy && <div className="tex-help">{incoming?.editing ? copy.draftHint : incoming ? project ? copy.projectHint : copy.importHint : copy.hint} {!incoming && locked > 0 && <strong>{copy.locked} · {locked}</strong>}</div>}
      {incoming && <div className={picking ? 'tex-files tex-project tex-picking' : 'tex-files tex-project'}>
        {!incoming.editing && <button type="button" onClick={() => {
          review({ ...incoming, editing: true }); showEditor();
        }}>{copy.editFile}</button>}
        {project ? <>
          {!picking && <label>{copy.mainFile} <select disabled={busy} value={project.main} onChange={e => {
            const main = e.target.value;
            showError(''); openSide(false);
            review({ ...incoming, input: { ...project, main }, selected: main, jump: undefined });
          }}>
            {project.files.filter(f => /\.tex$/i.test(f.name)).map(f => <option key={f.name}>{f.name}</option>)}
          </select></label>}
          <label>{copy.source} <select value={incoming.selected} onChange={e => displayFile(e.target.value)}>
            {project.files.map(f => <option value={f.name} key={f.name}>
              {f.name}{modified.includes(f) && ' *'}{runtime && !runtime.used.includes(f.name) && !checked?.data.references?.resources.includes(f.name) && ' · ' + copy.unused}
            </option>)}
          </select></label>
          {!picking && <>
            <span>{copy.used} · {runtime ? runtime.used.length + (checked?.data.references?.resources.length ?? 0) : '…'}/{project.files.length}</span>
            <span>{copy.assets} · {project.assets.length}</span>
          </>}
        </> : <span>{incoming.selected}{!!modified.length && ' *'}</span>}
        {!picking && !!modified.length && <strong>{copy.modifiedFiles} · {modified.length}</strong>}
      </div>}
      <div hidden={!!incoming || (compact && !fileMenu)}>
        {archives.length > 0 && <div className="tex-help tex-files">{archives.map(({ i, main }, j) => <span key={i}>
          {main ?? j + 1} <button type="button" onClick={() => void saveLinked(i, true)}>{main ? copy.originalZip : copy.original}</button>
          <button type="button" disabled={busy || !current || base.source !== source}
            onClick={() => void saveLinked(i, false, true)}>{copy.fullSource}</button>
          <button type="button" disabled={busy || !current || base.source !== source} aria-expanded={compare === i}
            onClick={() => { setCompare(compare === i ? undefined : i); openSide(false); }}>{checks.compare}</button>
          <button type="button" aria-expanded={linksIndex === i} disabled={!current || base.source !== source}
            onClick={() => { manage(undefined); showLinks(linksIndex === i ? undefined : i); }}>{copy.linksPanel}</button>
          {main && <button type="button" disabled={!current || base.source !== source} onClick={() => {
            showLinks(undefined);
            try { manage(manager?.index === i ? undefined : { index: i, assets: projectAttachments(base, i), links: linkedPdfFigures(base, i) }); }
            catch { showError(copy.conflict); }
          }}>{copy.assets}</button>}
          <button type="button" disabled={!current || base.source !== source} onClick={() => void saveLinked(i, false)}>{main ? copy.updatedZip : copy.updated}</button>
        </span>)}</div>}
        {!incoming && linksIndex !== undefined && <LatexLinks key={linksIndex} base={base} index={linksIndex} lang={lang}
          current={() => session.current() && view.current?.state.doc.toString() === base.source}
          disabled={!current || busy || base.source !== source} reload={() => reload(linksIndex)} />}
        {!incoming && manager && <AttachmentEditor key={manager.index} assets={manager.assets} lang={lang}
          replace={editAttachment} links={manager.links} disabled={busy || !current || base.source !== source} />}
      </div>
    </div>
    {conflict && <div role="alert">{copy.stale}</div>}
    {!current && <div role="alert">{copy.stale} <button type="button" onClick={() => { if (discard()) reload(); }}>{copy.reload}</button></div>}
    {draft && failed === draft && <div role="alert">{copy.draftError}</div>}
    {checked?.missingPages && <div role="alert">{copy.pdfError}</div>}
    {(error || (!incoming && preview.error)) && <div role="alert">{error || preview.error}</div>}
    <div className="tex-panes" data-split={showSource && showPreview}>
      <LatexFileEditor {...codePane} linkedView={view} name={linked.main} initial={linked} visible={!incoming && showSource}
        select={() => {}} edit={files => { update(files[0]!.source); showError(''); }} save={() => void saveDraft()} />
      {incoming && (incoming.editing ?
        <LatexFileEditor {...codePane} initial={incoming.initial} name={incoming.selected} jump={incoming.jump}
          visible={showSource} edit={editFiles} select={name => {
            if (name !== incoming.selected) displayFile(name);
          }} save={() => void saveImport()} /> :
        showSource && <FilePreview key={incoming.selected} value={incoming.input.files.find(f => f.name === incoming.selected)!.source} line={incoming.jump?.line} />)}
      <aside hidden={!showPreview}>
        {incoming && !checked ? <p role="status">{failed === draft ? copy.previewError : copy.checking}</p> :
          checked ? <><strong>{copy.preview}</strong><p role="status">{copy.protected} · {checked.data.protectedCount}</p>
          {!!(checked.data.labelsReview.targets.length || checked.data.labelsReview.skipped.length) && <details className="tex-cross-references">
            <summary>{copy.crossReferences} · {checked.data.labelsReview.linked} / {checked.data.labelsReview.targets.length}</summary>
            <p>{checked.data.labelsReview.targets.slice(0, 100).join(', ')}</p>
            {!!checked.data.labelsReview.skipped.length && <p>{copy.skippedLabels} · {checked.data.labelsReview.skipped.slice(0, 100).join(', ')}</p>}
          </details>}
          {checked.data.references && <details className="tex-bibliography">
            <summary>{copy.bibliography} · {checked.data.references.added} / {checked.data.references.total}</summary>
            <p>{copy.libraryHint}</p>
            <ul>{checked.data.references.resources.map(name => <li key={name}>{name}</li>)}</ul>
            {!!checked.data.references.blocked.length && <p>{copy.skippedKeys} · {checked.data.references.blocked.slice(0, 100).join(', ')}</p>}
            <ul>{checked.data.plan.references?.records.slice(0, 100).map(record => <li key={record.id}>
              <code>{record.identifiers.find(id => id.scheme === 'bibtex')?.value}</code> · {record.title}
            </li>)}</ul>
          </details>}
          {!!(checked.data.stats.definitions || checked.data.stats.runtime) && <details>
            <summary>{copy.definitions} · {checked.data.stats.definitions} · {copy.expansions} · {checked.data.stats.calls}</summary>
            {!!checked.data.stats.runtime && <p>{copy.runtimeSteps} · {checked.data.stats.runtime}</p>}
            <code>{checked.data.stats.names.join(', ')}</code>
          </details>}
          {!!checked.dependencies.length && <details open={checked.dependencies.some(d => d.reason !== 'external' && d.reason !== 'excluded')}>
            <summary>{copy.dependencies} · {checked.dependencies.length}</summary>
            <ul>{checked.dependencies.slice(0, 100).map(({ name, line, reason, target }, i) =>
              <li key={i}><button type="button" onClick={() => displayFile(name, line)}>{name} · {copy.line} {line}</button> {copy[reason]} {target}</li>)}</ul>
          </details>}
          {!!checked.data.issues.length && <details>
            <summary>{copy.unresolved}</summary><p>{copy.rawHint}</p>
            <ul>{checked.data.issues.slice(0, 100).map(({ name, line, reason }, i) =>
              <li key={i}><button type="button" onClick={() => displayFile(name ?? checked.input.main, line)}>{name ?? checked.input.main} · {copy.line} {line}</button> · {reason === 'limit' ? copy.limit : copy.unknown}</li>)}</ul>
          </details>}
          {!!checked.pdfPages?.length && <section className="tex-samples">
            <p>{copy.pdfHint}</p>
            <ul>{checked.pdfPages.map(p => <li key={p.name + ':' + p.page}>{p.name} · {copy.pdfPage} {p.page}/{p.count} · {p.src.startsWith('data:image/svg') ? 'SVG' : 'PNG'}</li>)}</ul>
          </section>}
          {project && <details><summary>{copy.assets} · {project.assets.length}</summary>
            <ul>{project.assets.map(a => <li key={a.name}>{a.name}</li>)}</ul>
            <AttachmentEditor key={project.main} assets={project.assets} lang={lang} disabled={busy || !current}
              replace={asset => {
                const assets = new Map(project.assets.map(a => [a.name, a]));
                assets.set(asset.name, asset);
                review(current => current?.input === project ?
                  { ...current, input: { ...project, assets: [...assets.values()] } } : current);
              }} />
          </details>}
          {runtime && <LatexRuntime key={runtime.main} input={runtime} lang={lang} disabled={!current || busy}
            pairing={pairing} pair={value => { pair(value); enableLsp(false); }} accept={observe} />}
          {!!checked.observations?.length && <section className="tex-samples">
            <strong>{copy.observed} · {checked.observations.length}</strong>
            <ul>{checked.observations.map((sample, i) => <li key={i}>{sample.name} · <code>{sample.call}</code> → {sample.value}</li>)}</ul>
            <p>{copy.snapshot}</p><button type="button" onClick={() => observe([])}>{copy.reset}</button>
          </section>}
          <SourcePreview review={checked} notes={notes} lang={lang} edit={(name, line) => {
            if (!incoming) return;
            review({ ...incoming, editing: true, selected: name, jump: { line } });
            showEditor();
          }} /></> :
          pdf ? <ToolchainPanel latexImages={latexImages} liveLatex tools={tools} navigation={null} lang={lang} files={files} pair={value => { pair(value); enableLsp(false); }} selected={new Set()}
          busy={!current} include={() => {}} remember={() => {}} enable={enableLsp}
          cursor={() => view.current?.state.selection.main.head ?? 0} go={(_, offset) => go(offset)} /> :
          <><strong>{copy.preview}</strong><div role="status">{copy.changes} · {changed.size}</div>
            {!!archives.length && current && <Coverage lang={lang} sections={session.manuscript.sections} />}
            {compare !== undefined && current && !busy && source === base.source &&
              <LatexComparison key={compare} index={compare} base={base} lang={lang} current={session.current}
                pairing={pairing} pair={pair} />}
            {!preview.error && base.blocks.map(({ node, pos }, i) => <div key={pos} className="tex-block" data-change={changed.has(pos)}>
              <button type="button" onClick={() => {
                const from = source.indexOf('% OMI:' + (i + 1) + '\n');
                if (from >= 0) go(source.indexOf('\n', from) + 1);
              }}>{i + 1}</button>
              <div>{(changed.get(pos) ?? [node]).map((value, j) => <Block key={j} node={value} notes={notes} />)}</div>
            </div>)}</>}
      </aside>
    </div>
  </dialog>;
}

export default function LatexManuscript(props: Props) {
  const [session, setSession] = useState(() => capture(props.id));
  const [version, bump] = useState(0);
  const [panel, setPanel] = useState<number>();
  function reload(index?: number) { setPanel(index); setSession(capture(props.id)); bump(n => n + 1); }
  return createPortal(session ? <Source {...props} panel={panel} key={version} session={session} reload={reload} /> :
    <dialog className="omi-tex unavailable" ref={el => { if (el && !el.open) el.showModal(); }} onCancel={props.close}>
      <p>{latexCopy(props.lang).unavailable}</p>
      <button type="button" onClick={props.close}>{codeEditorCopy(props.lang).close}</button>
    </dialog>, document.body);
}
