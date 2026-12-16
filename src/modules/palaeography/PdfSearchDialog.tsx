import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, FileSearch, Pause, Play, Search, X } from 'lucide-react';
import type { Copy } from './copy';
import { MIN_SIMILARITY } from './matching';
import type { Project, Reading } from './model';
import { pdfMatchCopy } from './pdfMatchCopy';
import { pdfCopy } from './pdfCopy';
import { sourceLabel } from './pdfPage';
import { renderSpecimens, type Preview, type SourceFile } from './specimenImages';
import { RANGE_LIMIT, remainingMatches, startReport, validRange, type PdfMatch, type PdfReport } from './pdfMatches';
import { searchVolume } from './pdfSearch';
import type { PdfSource } from './pdfSource';

const batch = 12;
export interface PdfSearchState { report: PdfReport; minimum: number; byPage: boolean; offset: number }
interface Props {
  project: Project; source: PdfSource; example: Reading; contrast: number; first: number; c: Copy;
  sourceFile: SourceFile; initial?: PdfSearchState; close(state?: PdfSearchState): void; review(state: PdfSearchState, match: PdfMatch): void;
}

export function PdfSearchDialog({ project, source, example, contrast, first, c, initial, sourceFile, close, review }: Props) {
  const title = useId(), dialog = useRef<HTMLDialogElement>(null), task = useRef<AbortController | null>(null);
  const t = pdfMatchCopy(c.locale);
  const [start, setStart] = useState(String(initial?.report.from ?? first));
  const [end, setEnd] = useState(String(initial?.report.to ?? Math.min(first + RANGE_LIMIT - 1, source.count)));
  const [report, setReport] = useState(initial?.report);
  const [reference, setReference] = useState<Preview>();
  const original = project.pages.find(p => p.sha256 === example.page)!;
  useEffect(() => {
    const controller = new AbortController();
    void renderSpecimens([example], new Map([[original.sha256, original]]), sourceFile, controller.signal,
      batch => setReference(batch.get(example.id)));
    return () => controller.abort();
  }, [example, original, sourceFile]);
  const [minimum, setMinimum] = useState(initial?.minimum ?? MIN_SIMILARITY);
  const [byPage, setByPage] = useState(initial?.byPage ?? false);
  const [offset, setOffset] = useState(initial?.offset ?? 0);
  const [running, setRunning] = useState(false), [error, setError] = useState('');
  const from = Number(start), to = Number(end);
  const valid = validRange(from, to, source.count);
  const total = report ? report.to - report.from + 1 : 0;
  const paused = report && report.completed < total && !running;
  const matches = useMemo(() => report ? remainingMatches(report, project).filter(m => m.similarity >= minimum)
    .sort((a, b) => (byPage ? 0 : b.similarity - a.similarity) || a.ref.number - b.ref.number ||
      a.box.y - b.box.y || a.box.x - b.box.x) : [], [report, project, minimum, byPage]);
  const index = Math.min(offset, Math.max(0, Math.floor((matches.length - 1) / batch) * batch));
  const state = report && { report, byPage, minimum, offset: index };
  const labels = new Map(project.pages.filter(p => p.pdf?.sha256 === source.sha256).map(p => [p.pdf!.number, p.source]));
  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => { task.current?.abort(); target.close(); };
  }, []);
  function leave() { task.current?.abort(); close(state); }
  async function search(resume?: PdfReport) {
    if (task.current || !valid) return;
    const controller = new AbortController();
    task.current = controller;
    setError(''); setRunning(true); setOffset(0);
    try {
      const current = resume ?? startReport(source, project, example, contrast, from, to);
      setReport(current);
      await searchVolume(source, project, current, controller.signal, setReport);
    } catch { if (!controller.signal.aborted) setError(c.failed); }
    finally { task.current = null; setRunning(false); }
  }
  function nextRange() {
    setStart(String(to + 1));
    setEnd(String(Math.min(source.count, to + RANGE_LIMIT)));
  }
  return createPortal(<dialog className="paleo-dialog paleo-range" ref={dialog} aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); leave(); }}>
    <header className="paleo-row"><h2 id={title}><FileSearch size={18}/>{t.title}</h2>
      <span title={source.name}>{source.name} · PDF 1–{source.count}</span>
      <button type="button" className="paleo-push" aria-label={c.close} onClick={leave}><X size={17}/></button>
    </header>
    <div className="paleo-range-key">
      {reference && 'url' in reference && <img src={reference.url} alt={c.reference}/>}
      <div>
        <strong>{example.literal}</strong> · {example.hand} · {c[example.kind ?? 'unclassified']}{example.variant && ' · ' + example.variant}
        <small>{sourceLabel(original)}{reference && 'error' in reference && ' · ' + c[reference.error]}</small>
      </div>
      <small>{t.hint}</small>
    </div>
    <div className="paleo-row paleo-tools">
      <label>{t.from}<input type="number" disabled={running} min={1} max={source.count} value={start}
        onChange={e => setStart(e.target.value)}/></label>
      <label>{t.to}<input type="number" disabled={running} min={1} max={source.count} value={end}
        onChange={e => setEnd(e.target.value)}/></label>
      {running ? <button type="button" onClick={() => task.current?.abort()}><Pause size={15}/>{t.pause}</button> :
        <>
          {paused && report.from === from && report.to === to &&
            <button type="button" className="paleo-primary" onClick={() => void search(report)}><Play size={15}/>{t.resume}</button>}
          <button type="button" className="paleo-primary" disabled={!valid} onClick={() => void search()}>
            <Search size={15}/>{t.start}</button>
          {source.count > RANGE_LIMIT && <button type="button" disabled={!valid || to >= source.count}
            onClick={nextRange}>{t.nextRange}<ChevronRight size={15}/></button>}
        </>}
    </div>
    {!valid && <p role="alert">{to - from >= RANGE_LIMIT ? t.limit : pdfCopy(c.locale).range}</p>}
    {error && <p role="alert">{error}</p>}
    {report && state ? <>
      <div className="paleo-row paleo-range-meter" role="status">
        <strong>{running ? t.current + ' ' + Math.min(report.to, report.from + report.completed) : paused ? t.paused : t.done}</strong>
        <span>PDF {report.from}–{report.to}</span>
        <progress aria-label={t.progress} value={report.completed} max={total}/>
        <span>{report.completed}/{total}</span><strong>{c.results} · {matches.length}</strong>
      </div>
      {report.failed.length > 0 && <p role="alert">{t.failed} · {report.failed.join(', ')}</p>}
      <div className="paleo-row paleo-tools">
        <label>{t.minimum}<input type="range" min={MIN_SIMILARITY} max={100} value={minimum}
          onChange={e => { setMinimum(+e.target.value); setOffset(0); }}/> {minimum}/100</label>
        <label>{t.order}<select value={byPage ? 'page' : 'score'}
          onChange={e => { setByPage(e.target.value === 'page'); setOffset(0); }}>
          <option value="score">{t.best}</option><option value="page">{t.pageOrder}</option>
        </select></label>
        {matches.length > batch && <div className="paleo-row paleo-push">
          <button type="button" disabled={!index} aria-label={t.previous} onClick={() => setOffset(index - batch)}><ChevronLeft size={15}/></button>
          <span>{index + 1}–{Math.min(matches.length, index + batch)} / {matches.length}</span>
          <button type="button" disabled={index + batch >= matches.length} aria-label={t.next}
            onClick={() => setOffset(index + batch)}><ChevronRight size={15}/></button>
        </div>}
      </div>
      <div className="paleo-range-list" key={index}>
        {matches.slice(index, index + batch).map(m => {
          const label = labels.get(m.ref.number);
          const position = 'PDF ' + m.ref.number + '/' + source.count;
          return <button type="button" disabled={running} key={[m.ref.number, m.box.x, m.box.y].join('-')}
            aria-label={[t.review, position, m.similarity + '/100', m.box.x + ',' + m.box.y].join(' · ')}
            onClick={() => review(state, m)}>
            <img src={m.preview} alt=""/>
            <span>{position}<strong>{m.similarity}/100</strong></span>
            <small title={label}>{label && label !== source.name && <span>{label}</span>}x {m.box.x} · y {m.box.y}</small>
          </button>;
        })}
        {!running && !matches.length && <p>{t.noMore}</p>}
      </div>
      <div className="paleo-caption"><small>{c.scoreHint} · {c.contrast} {report.contrast}</small></div>
    </> : <div className="paleo-empty"><FileSearch size={32}/><p>{t.ready}</p><small>{t.limit}</small></div>}
  </dialog>, document.body);
}
