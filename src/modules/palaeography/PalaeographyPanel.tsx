import { PdfFailure, pdfCandidate, pdfPageId, sourceLabel, type PdfRef } from './pdfPage';
import { pdfCopy } from './pdfCopy';
import type { PdfSource } from './pdfSource';
import { PdfPagePicker } from './PdfPagePicker';
import type { PdfSearchState } from './PdfSearchDialog';
import { reviewFits, type PdfMatch, type PdfReview } from './pdfMatches';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Download, FileText, FileImage, FolderOpen, Trash2, X } from 'lucide-react';
import { useStudioStore } from '../../app/useStudioStore';
import { loadImageEditingSession } from '../../app/imageEditingActions';
import { walkManuscriptStructure } from '../../model/manuscriptTreeTraversal';
import { saveExportBlob } from '../../services/exportFileDelivery';
import { combineProject, parseProject, PROJECT_LIMIT, reviewedExcerpts, type PageInfo, type Project, type Reading } from './model';
import { loadProject, localScan, storeProject } from './storage';
import { openScan, type Scan } from './recognition';
import { palaeographyCopy, type Copy } from './copy';
import { transcriptText } from './transcription';
import { lineCopy } from './lineCopy';
import { htrCopy } from './htrCopy';
import { HtrSession, HtrStorageControl, useModelStorage } from './HtrControls';
import { ReadingDesk } from './ReadingDesk';
import './palaeography.css';

interface Relink { hash: string; focus?: string }
interface Props { storageKey: string; locale: string }
export function PalaeographyPanel({ storageKey, locale }: Props) {
  const c = palaeographyCopy(locale);
  const [open, setOpen] = useState(false);
  return <section className="paleo-launch">
    <button type="button" onClick={() => setOpen(true)}><BookOpen size={16} />{c.open}</button>
    <p>{c.privacy}</p>
    {open && createPortal(<HtrSession key={storageKey} storageKey={storageKey}><Workspace storageKey={storageKey} c={c} close={() => setOpen(false)} /></HtrSession>, document.body)}
  </section>;
}

function Workspace({ storageKey, c, close }: { storageKey: string; c: Copy; close(): void }) {
  const title = useId(), dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState(() => loadProject(storageKey));
  const { project } = state;
  const t = pdfCopy(c.locale);
  const pdf = useRef<PdfSource | undefined>(undefined);
  const [picker, setPicker] = useState<PdfSource>();
  const [results, setResults] = useState<PdfSearchState>();
  const [review, setReview] = useState<PdfReview>();
  useEffect(() => () => {
    if (picker && picker !== pdf.current) picker.dispose();
  }, [picker]);
  const [pageId, setPageId] = useState(project.pages[0]?.sha256 ?? '');
  const [keyId, setKeyId] = useState('');
  const [focusId, setFocusId] = useState('');
  const [revision, setRevision] = useState(0);
  const page = project.pages.find(p => p.sha256 === pageId);
  const [scan, setScan] = useState<Scan>(), [cached, setCached] = useState(false);
  // The initial restore replaces the desk. Keep file pickers disabled until it finishes.
  const [remember, setRemember] = useState(false), [busy, setBusy] = useState(!!page);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [hand, setHand] = useState(project.readings.at(-1)?.hand ?? c.firstHand);
  const dirty = useRef(false), job = useRef<AbortController | null>(null);
  // Only retain a few active file handles in this dialog. A persistent copy requires opt-in.
  const files = useRef(new Map<string, File>());
  const sourceFile = useCallback(async (p: PageInfo, signal: AbortSignal) => {
    if (scan?.page.sha256 === p.sha256) return scan.file;
    const file = files.current.get(p.sha256) ?? await localScan(storageKey, p.sha256, undefined, !!p.pdf).catch(() => undefined);
    return file ?? renderLinkedPage(pdf.current, p.pdf, signal);
  }, [scan, storageKey]);
  const [blockId, setBlockId] = useState('');
  const manuscript = useStudioStore(s => s.hasOpenDocument ? s.manuscript : null);
  const sources = useMemo(() => {
    const list: { id: string; name: string }[] = [];
    if (manuscript) for (const item of walkManuscriptStructure(manuscript.sections)) {
      if (item.kind !== 'block' || item.block.visual?.kind !== 'image') continue;
      const image = item.block.visual, original = image.imageEditing?.source;
      if (['image/png', 'image/jpeg', 'image/webp'].includes(original?.mediaType ?? image.mediaType ?? ''))
        list.push({ id: item.block.id, name: original?.fileName || image.fileName || image.alt || item.block.id });
    }
    return list;
  }, [manuscript]);
  const excerpts = reviewedExcerpts(project);
  const proceed = () => !dirty.current || window.confirm(c.warning);
  const models = useModelStorage();
  function exit() {
    if (models.saving || (models.failed && models.entries.size && !window.confirm(htrCopy(c.locale).leave))) return;
    if (proceed()) { job.current?.abort(); close(); }
  }
  function commit(next: Project) {
    if (state.failed) return false;
    try {
      setState(storeProject(storageKey, state.raw, next)); setError(''); setNotice(c.saved);
      return true;
    } catch { setError(c.storage); return false; }
  }
  async function run(task: (s: AbortSignal) => Promise<void>, failure = c.failed) {
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller; setBusy(true); setError(''); setNotice('');
    try { await task(controller.signal); }
    catch (e) { if (!controller.signal.aborted) setError(e instanceof PdfFailure ? t[e.code] : failure); }
    finally { if (job.current === controller) { job.current = null; setBusy(false); } }
  }
  function showPage(id: string, value: Scan | undefined, kept: boolean, focus = '', candidate?: PdfReview) {
    setReview(candidate);
    if (candidate) { setHand(candidate.key.hand); setKeyId(candidate.key.id); }
    setFocusId(focus); setPageId(id); setScan(value); setCached(kept); dirty.current = false;
    setRevision(n => n + 1);
  }
  function jumpTo(r: Reading) {
    const target = project.pages.find(p => p.sha256 === r.page);
    if (!target || !proceed()) return false;
    setHand(r.hand); setKeyId(r.id);
    void run(signal => restore(target, signal, r.id));
    return true;
  }
  async function restore(p: PageInfo, signal: AbortSignal, focus = '') {
    const kept = await localScan(storageKey, p.sha256, undefined, !!p.pdf).catch(() => undefined);
    signal.throwIfAborted();
    const file = files.current.get(p.sha256) ?? kept ?? await renderLinkedPage(pdf.current, p.pdf, signal);
    signal.throwIfAborted();
    if (!file) { showPage(p.sha256, undefined, false, focus); return; }
    let value: Scan;
    try { value = await openScan(file, signal, file === kept); }
    catch (e) {
      if (!signal.aborted) showPage(p.sha256, undefined, !!kept, focus);
      throw e;
    }
    signal.throwIfAborted();
    if ((!p.pdf && value.page.sha256 !== p.sha256) || value.page.width !== p.width || value.page.height !== p.height) {
      showPage(p.sha256, undefined, !!kept, focus); setError(c.mismatch); return;
    }
    showPage(p.sha256, { ...value, page: p }, !!kept, focus);
  }
  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => { target.close(); job.current?.abort(); pdf.current?.dispose(); };
  }, []);
  // Restore once for this account and workspace. Later transitions are explicit.
  const initialPage = useRef(page);
  useEffect(() => {
    const initial = initialPage.current;
    if (initial) void run(signal => restore(initial, signal));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function receive(file: File, signal: AbortSignal, expected?: Relink, ref?: PdfRef, candidate?: PdfReview) {
    const value = await openScan(file, signal);
    signal.throwIfAborted();
    if (ref) {
      if (candidate && !reviewFits(candidate, value.page, ref, project)) throw new PdfFailure('mismatch');
      const name = pdf.current!.name;
      value.page = { ...value.page, sha256: pdfPageId(ref), pdf: ref, name, source: name };
    }
    const id = value.page.sha256;
    const known = project.pages.find(p => p.sha256 === id);
    if ((expected && expected.hash !== id) || (known && (known.width !== value.page.width || known.height !== value.page.height))) {
      setError(c.mismatch); return;
    }
    if (known && known.pdf?.count !== ref?.count) { setError(c.mismatch); return; }
    if (!known && ref && project.pages.length >= 200) throw new PdfFailure('pdfLimit');
    if (!known && !commit({ ...project, version: ref && project.version < 4 ? 4 : project.version, pages: [...project.pages, value.page] })) return;
    if (known) value.page = known;
    files.current.set(id, file);
    if (files.current.size > 5) files.current.delete(files.current.keys().next().value!);
    let kept = false;
    try {
      if (remember) { await localScan(storageKey, id, file, !!ref); kept = true; }
      else if (known) kept = !!await localScan(storageKey, id, undefined, !!ref);
    } catch { if (remember && !signal.aborted) setError(c.storage); }
    signal.throwIfAborted();
    showPage(id, value, kept, expected?.focus, candidate);
  }
  async function receivePdf(source: PdfSource, number: number, signal: AbortSignal, expected?: Relink, candidate?: PdfReview) {
    if (pdf.current !== source) { pdf.current?.dispose(); pdf.current = source; setResults(undefined); }
    const ref = { sha256: source.sha256, number, count: source.count };
    const file = await source.render(number, false, signal);
    signal.throwIfAborted();
    await receive(file, signal, expected, ref, candidate);
  }
  function reviewMatch(state: PdfSearchState, match: PdfMatch) {
    const source = pdf.current;
    if (!source || source.sha256 !== match.ref.sha256 || !proceed()) return false;
    setResults(state);
    const { key, contrast } = state.report;
    void run(signal => receivePdf(source, match.ref.number, signal, undefined, { match, key, contrast }), t.pdfRender);
    return true;
  }
  function chooseFile(file: File, expected?: Relink) {
    const linked = expected ? page?.pdf : undefined;
    if (!pdfCandidate(file)) {
      if (linked) { setError(t.mismatch); return; }
      if (proceed()) void run(signal => receive(file, signal, expected));
      return;
    }
    if (expected && !linked) { setError(c.mismatch); return; }
    if (expected && !proceed()) return;
    void run(async signal => {
      const { openPdf } = await import('./pdfSource');
      const source = await openPdf(file, signal, linked);
      if (signal.aborted) { source.dispose(); return; }
      if (linked) await receivePdf(source, linked.number, signal, expected);
      else setPicker(source);
    }, t.pdfInvalid);
  }
  function fromManuscript() {
    if (!blockId || !proceed()) return;
    void run(async signal => {
      const session = await loadImageEditingSession(blockId, signal);
      signal.throwIfAborted();
      await receive(new File([Uint8Array.from(session.sourceBytes)], session.source.fileName || 'scan',
        { type: session.sourceMediaType }), signal);
    });
  }
  function remove(p: PageInfo) {
    if (!window.confirm(c.removePrompt)) return;
    void run(async signal => {
      const next = { ...project, pages: project.pages.filter(other => other !== p),
        readings: project.readings.filter(r => r.page !== p.sha256) };
      // Keep the entry available for retry if removal of the local copy fails.
      if (cached) {
        if (localStorage.getItem(storageKey) !== state.raw) throw new Error('Stale page list');
        await localScan(storageKey, p.sha256, null);
        signal.throwIfAborted(); setCached(false);
      }
      if (!commit(next)) return;
      files.current.delete(p.sha256);
      if (p.pdf && pdf.current?.sha256 === p.pdf.sha256 && !next.pages.some(other => other.pdf?.sha256 === p.pdf?.sha256)) {
        pdf.current.dispose(); pdf.current = undefined; setResults(undefined);
      }
      const first = next.pages[0];
      showPage(first?.sha256 ?? '', undefined, false);
      if (first) await restore(first, signal);
    }, c.storage);
  }
  function importProject(file: File) {
    if (!proceed()) return;
    void run(async signal => {
      if (file.size > PROJECT_LIMIT) throw new RangeError();
      const next = combineProject(project, parseProject(await file.text()));
      signal.throwIfAborted();
      if (!commit(next)) return;
      setNotice(c.imported);
      if (!page && next.pages[0]) {
        setHand(next.readings[0]?.hand ?? hand);
        await restore(next.pages[0], signal);
      }
    }, c.invalid);
  }
  const exportProject = () => run(async signal => {
    await saveExportBlob(new Blob([JSON.stringify(project)], { type: 'application/json' }), 'palaeography.json', () => signal.throwIfAborted());
  }, c.storage);
  const exportLines = () => run(async signal => {
    await saveExportBlob(new Blob([transcriptText(project)], { type: 'text/plain;charset=utf-8' }), 'transcript.txt',
      () => signal.throwIfAborted());
  }, c.storage);
  const exportReadings = () => run(async signal => {
    const text = excerpts.map(item => item.source + '\n' + item.text).join('\n\n');
    await saveExportBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), 'readings.txt', () => signal.throwIfAborted());
  }, c.storage);

  return <dialog ref={dialog} className="paleo-dialog" aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); exit(); }}>
    {picker && <PdfPagePicker source={picker} c={c} close={() => setPicker(undefined)}
      initial={page?.pdf?.sha256 === picker.sha256 ? page.pdf.number : 1}
      open={number => {
        if (!proceed()) return;
        setPicker(undefined);
        void run(signal => receivePdf(picker, number, signal), t.pdfRender);
      }}/>}
    <header className="paleo-row"><h2 id={title}><BookOpen size={19} />{c.title}</h2>
      <span>{c.local}</span>
      <div className="paleo-row paleo-push">
        <Picker label={c.load} accept=".json,application/json" disabled={busy || state.failed} onFile={importProject} />
        <button type="button" disabled={busy || !project.pages.length} onClick={() => void exportProject()}><Download size={15} />{c.saveFile}</button>
        <button type="button" disabled={busy || !excerpts.length} onClick={() => void exportReadings()}>{c.export} · TXT</button>
        {project.pages.some(p => p.lines?.length) && <button type="button"
          disabled={busy || !project.pages.some(p => p.lines?.some(line => line.verified))} onClick={() => void exportLines()}>
          {lineCopy(c.locale).export} · TXT</button>}
        <button type="button" aria-label={c.close} disabled={models.saving} onClick={exit}><X size={18}/></button>
      </div>
    </header>
    {state.failed ? <p role="alert">{c.readOnly}</p> : <>
      <div className="paleo-row paleo-files">
        <Picker label={c.add} disabled={busy} onFile={file => chooseFile(file)} />
        {pdf.current && <button type="button" disabled={busy} title={pdf.current.name} onClick={() => setPicker(pdf.current)}>
          <FileText size={15}/>{t.browse}</button>}
        {!!project.pages.length && <select aria-label={c.page} value={pageId} disabled={busy} onChange={e => {
          const selected = project.pages.find(p => p.sha256 === e.target.value);
          if (selected && proceed()) void run(signal => restore(selected, signal));
        }}>{project.pages.map(p => <option key={p.sha256} value={p.sha256}>{sourceLabel(p)}</option>)}</select>}
        {sources.length > 0 && <>
          <select aria-label={c.image} value={blockId} onChange={e => setBlockId(e.target.value)} disabled={busy}>
            <option value="">{c.image}</option>
            {sources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <button type="button" onClick={fromManuscript} disabled={busy || !blockId}>{c.use}</button>
        </>}
        <label><input type="checkbox" checked={remember} disabled={busy} onChange={e => setRemember(e.target.checked)} />{c.remember}</label>
        <HtrStorageControl locale={c.locale} compact/>
        {page && <div className="paleo-row paleo-push">
          {cached && <button type="button" disabled={busy} onClick={() => void run(async signal => {
            await localScan(storageKey, page.sha256, null); signal.throwIfAborted(); setCached(false);
          }, c.storage)}>{c.forget}</button>}
          <button type="button" disabled={busy} title={c.remove} aria-label={c.remove} onClick={() => remove(page)}><Trash2 size={16} /></button>
        </div>}
      </div>
      {(busy || error || notice) && <div className="paleo-notice" role={error ? 'alert' : 'status'}>{error || (busy ? c.busy : notice)}</div>}
      <ReadingDesk key={pageId + '-' + revision} page={page} scan={scan} c={c} project={project} hand={hand} onHand={setHand}
        sourceFile={sourceFile} jumpTo={jumpTo} keyId={keyId} setKeyId={setKeyId}
        volume={pdf.current} results={results} setResults={setResults} reviewMatch={reviewMatch} initialReview={review}
        initialReading={project.readings.find(r => r.id === focusId && r.page === pageId)}
        commit={commit} disabled={busy} dirty={dirty}
        attach={focus => <Picker label={page?.pdf ? t.relink : c.attach}
          accept={page?.pdf ? '.pdf,application/pdf' : 'image/png,image/jpeg,image/webp'} disabled={busy} onFile={file => chooseFile(file, { hash: pageId, focus })} />} />
    </>}
  </dialog>;
}

function renderLinkedPage(source: PdfSource | undefined, ref: PdfRef | undefined, signal: AbortSignal) {
  if (source && ref && source.sha256 === ref.sha256 && source.count === ref.count)
    return source.render(ref.number, false, signal);
}

function Picker({ label, accept, onFile, disabled }: { label: string; accept?: string; disabled: boolean; onFile(file: File): void }) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input hidden ref={input} aria-label={label} type="file" accept={accept ?? 'image/png,image/jpeg,image/webp,.pdf,application/pdf'} disabled={disabled}
      onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onFile(file); }} />
    <button type="button" className={accept ? '' : 'paleo-primary'} disabled={disabled} onClick={() => input.current?.click()}>
      {accept ? <FolderOpen size={15} /> : <FileImage size={16} />}{label}
    </button>
  </>;
}
