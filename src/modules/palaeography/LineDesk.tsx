import { sourceLabel } from './pdfPage';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, FileText, ListOrdered, Rows3, Save, ScanLine, Scissors, Trash2, X } from 'lucide-react';
import { newWorkspaceId } from '../disciplineWorkspace';
import { singleLine } from './lineDraft';
import { lineView, orientedSize, toSource, toView, viewScan, withRotation, type Rotation } from './orientation';
import { rotationCopy } from './rotationCopy';
import { StraightenedDetail } from './StraightenedDetail';
import { straighteningCopy } from './straighteningCopy';
import { GuidedLines } from './GuidedLines';
import { applyRows } from './lineGuides';
import { guidedCopy } from './guidedCopy';
import { lineCopy } from './lineCopy';
import type { Copy } from './copy';
import type { InkPage } from './matching';
import { mapBox, MAX_LINES, MAX_LINE_LENGTH, MAX_PROJECT_LINES, type Box, type LineStrip, type PageInfo, type Project, type Reading, type TranscriptLine } from './model';
import { locateRows, prepareInk, type Scan } from './recognition';
import { Coordinates, Detail, ScanBoard } from './ScanBoard';
import { insertRows, mergeRows, sameBox, sameTranscript, splitRow, withTranscript } from './transcription';
import { TraceSelection } from './TraceSelection';
import type { SourceFile } from './specimenImages';
import { LineKeys } from './LineKeys';
import { LinePartsDialog } from './LinePartsDialog';
import { partsCopy } from './partsCopy';
import { pageCopy } from './pageCopy';
import { PageTranscriptDialog } from './PageTranscriptDialog';

interface Props {
  project: Project; page: PageInfo; c: Copy; scan?: Scan; initialScan?: Scan; initialInk?: InkPage; initialContrast: number;
  sourceFile: SourceFile; hand: string; preferred?: string; commit(next: Project): boolean; close(): void;
}

export function LineDesk({ sourceFile, page: source, project, c, scan: original, initialScan, initialInk, initialContrast, hand, preferred, commit, close }: Props) {
  const t = lineCopy(c.locale), title = useId();
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const job = useRef<AbortController | null>(null);
  const rotate = rotationCopy(c.locale), guide = guidedCopy(c.locale);
  const [guiding, setGuiding] = useState<'divide' | 'straighten'>();
  const st = straighteningCopy(c.locale);
  const [originalDetail, setOriginalDetail] = useState(false);
  const [angle, setAngle] = useState<Rotation>(source.rotation ?? 0);
  const [stored, setStored] = useState<TranscriptLine[]>(source.lines ?? []);
  const lines = useMemo(() => angle ? stored.map(r => ({ ...r, box: toView(r.box, source, angle) })) : stored,
    [stored, source, angle]);
  const turned = angle !== (source.rotation ?? 0);
  const scan = useMemo(() => turned && original ? viewScan(original, angle) : initialScan,
    [turned, original, angle, initialScan]);
  const page = { ...source, ...orientedSize(source, angle), rotation: angle || undefined, lines };
  const parts = partsCopy(c.locale);
  const [dividing, setDividing] = useState(false);
  const [wholePage, setWholePage] = useState(false);
  const [pending, setPending] = useState<Reading[]>([]);
  // New specimens are anchored to the source as soon as the preview is accepted.
  // Keep them in the same unsaved transaction as the transcript.
  const working = useMemo<Project>(() => pending.length
    ? { ...project, version: 7, readings: [...project.readings, ...pending] } : project, [project, pending]);
  const lookup = useMemo(() => lineView(working, source, angle, lines), [working, source, angle, lines]);
  const [id, setId] = useState(lines[0]?.id);
  const [area, setArea] = useState<Box>();
  const [contrast, setContrast] = useState(initialContrast);
  const [ink, setInk] = useState(initialInk), [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(''), [error, setError] = useState('');
  const index = lines.findIndex(row => row.id === id), line = lines[index];
  const merged = line && lines[index + 1] ? mergeRows(line, lines[index + 1]) : undefined;
  const stripScan = useMemo(() => {
    if (!line?.strip || !scan) return undefined;
    return line.strip.rotation === angle ? scan : original ? viewScan(original, line.strip.rotation) : undefined;
  }, [line?.strip, scan, angle, original]);
  const wrongAngle = (line?.strip?.rotation ?? line?.parts?.rotation ?? angle) !== angle;
  const dirty = pending.length > 0 || turned || !sameTranscript(stored, source.lines ?? []);
  const emptyFrames = lines.filter(r => !r.text && !r.verified).length;
  const full = lines.length >= MAX_LINES;
  const target = area ?? line?.box;
  const otherCount = project.pages.reduce((n, p) => n + (p.sha256 === source.sha256 ? 0 : p.lines?.length ?? 0), 0);
  const capacity = Math.max(0, Math.min(MAX_LINES, MAX_PROJECT_LINES - otherCount) - lines.length);
  const defaultHand = hand.trim() || c.firstHand;

  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => { target.close(); job.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!scan) return;
    if (!turned && contrast === initialContrast && initialInk) { setInk(initialInk); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void prepareInk(scan, contrast, controller.signal).then(result => {
        if (!controller.signal.aborted) setInk(result);
      }).catch(() => { if (!controller.signal.aborted) setError(c.failed); });
    }, 140);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [scan, contrast, initialContrast, initialInk, turned, c]);

  function select(next: string) {
    setId(next); setArea(undefined); if (next !== id) setOriginalDetail(false); setStatus(''); setError('');
  }
  function change(next: TranscriptLine[], focus = id) {
    setStored(angle ? next.map(r => ({ ...r, box: toSource(r.box, source, angle) })) : next);
    select(focus);
  }
  function orient(next: Rotation) {
    if (busy) return;
    if (area) setArea(toView(toSource(area, source, angle), source, next));
    setAngle(next); setInk(undefined); setStatus(''); setError('');
  }
  function clearEmpty() {
    if (!window.confirm(rotate.confirm)) return;
    const kept = lines.filter(r => r.text || r.verified);
    change(kept, kept.some(r => r.id === id) ? id : kept[0]?.id ?? '');
  }
  function edit(patch: Partial<TranscriptLine>) {
    change(lines.map(r => r === line ? { ...r, ...(patch.box && !sameBox(patch.box, r.box) ? { strip: undefined, parts: undefined } : {}), verified: false, ...patch } : r));
  }
  function save() {
    if (lines.some(r => !r.hand.trim())) { setError(t.missingHand); return; }
    const clean = stored.map(r => ({ ...r, hand: r.hand.trim() }));
    if (!commit(withRotation(withTranscript(working, source, clean), source, angle))) { setError(c.storage); return; }
    setPending([]); setStored(clean); setStatus(t.saved); setError('');
  }
  function exit() { if (!dirty || window.confirm(t.discard)) close(); }

  async function detect(region?: Box) {
    if (!ink || busy || full) return;
    const controller = new AbortController();
    job.current = controller; setBusy(true); setError(''); setStatus('');
    try {
      const bounds = region ? mapBox(region, page, ink) : { x: 0, y: 0, width: ink.width, height: ink.height };
      const boxes = await locateRows(ink, bounds, controller.signal);
      if (controller.signal.aborted) return;
      const { next, first } = insertRows(lines, boxes.map(b => mapBox(b, ink, page)), defaultHand, newWorkspaceId);
      if (first) change(next, first);
      else setStatus(t.noRows);
    } catch { if (!controller.signal.aborted) setError(c.failed); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  function divide(cuts: number[], plan?: LineStrip) {
    if (!target || busy) return;
    const result = applyRows(lines, target, cuts, area ? undefined : line.id, defaultHand, capacity, newWorkspaceId, plan);
    if (!result) return;
    setGuiding(undefined); setOriginalDetail(false);
    change(result.next, result.first);
    if (!area && line.text && cuts.length) setStatus(guide.existing);
  }
  function add(box: Box) {
    const row = { id: newWorkspaceId(), box, text: '', hand: defaultHand, verified: false };
    const next = [...lines];
    next.splice(index + 1, 0, row);
    change(next, row.id);
  }
  function move(delta: number) {
    const next = [...lines];
    next.splice(index, 1); next.splice(index + delta, 0, line);
    change(next);
  }
  function remove() {
    if (line.text && !window.confirm(t.removePrompt)) return;
    const next = lines.filter(r => r !== line);
    change(next, (next[index] ?? next.at(-1))?.id ?? '');
  }
  function verify() {
    if (!scan || !line.text.trim() || !line.hand.trim()) return;
    edit({ verified: true });
    if (lines[index + 1]) setId(lines[index + 1].id);
    input.current?.focus();
  }
  function insert(literal: string, at?: number) {
    const text = singleLine(literal);
    const field = input.current;
    if (!field) return;
    const start = at ?? field.selectionStart, end = at ?? field.selectionEnd;
    const next = line.text.slice(0, start) + text + line.text.slice(end);
    if (next.length > MAX_LINE_LENGTH) { setError(t.tooLong); return; }
    edit({ text: next });
    // A nested modal can still own focus until React unmounts it.
    requestAnimationFrame(() => {
      if (field !== input.current) return;
      field.focus();
      field.setSelectionRange(start + text.length, start + text.length);
    });
  }

  return createPortal(<dialog className="paleo-dialog paleo-transcript" ref={dialog} aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); exit(); }}>
    <header className="paleo-row"><h2 id={title}><ListOrdered size={20}/>{t.title}</h2>
      <span title={sourceLabel(page)}>{sourceLabel(page)}</span>
      <strong>{t.done} · {lines.filter(r => r.verified).length}/{lines.length}</strong>
      <button className="paleo-push paleo-primary" type="button" disabled={!dirty || busy} onClick={save}><Save size={15}/>{t.save}</button>
      <button type="button" aria-label={c.close} onClick={exit}><X size={17}/></button>
    </header>
    {(busy || status || error || full) && <div className="paleo-notice" role={error ? 'alert' : 'status'}>
      {error || (busy ? t.busy : status || t.limit)}
    </div>}
    {wholePage && scan && ink && <PageTranscriptDialog c={c} project={lookup} page={page} scan={scan} ink={ink}
      hand={defaultHand} sourceFile={sourceFile} contrast={contrast} close={() => setWholePage(false)} apply={(next, focus) => {
        setWholePage(false); setOriginalDetail(false); change(next, focus);
      }}/>}
    {dividing && line && ink && scan && <LinePartsDialog c={c} page={page} scan={scan} ink={ink} project={lookup} line={line}
      close={() => setDividing(false)} apply={(parts, readings, text) => {
        setDividing(false);
        if (readings.length) setPending(old => [...old, ...readings.map(r => ({ ...r, box: toSource(r.box, source, angle) }))]);
        change(lines.map(r => r === line ? { ...r, parts, ...(text ? { text, verified: false } : {}) } : r));
      }}/>}
    {guiding && target && scan && <GuidedLines c={c} area={target} original={area ? undefined : line}
      lines={lines} scan={scan} ink={ink} capacity={capacity} straighten={guiding === 'straighten'} close={() => setGuiding(undefined)} apply={divide}/>}
    <div className="paleo-desk">
      <div className="paleo-line-main">
        {scan ? <ScanBoard c={c} onRotate={orient} scan={scan} ink={ink} box={area ?? line?.box} lines={lines} onLine={select}
          onSelect={box => { setArea(box); setStatus(''); setError(''); }} contrast={contrast}
          onContrast={n => { setContrast(n); setInk(undefined); setError(''); }} disabled={busy}
          reviewing={false} focusId={area ? '' : id} /> : <div className="paleo-empty">{c.noImage}</div>}
        {scan && target && <div className="paleo-row paleo-straighten-action">
          <button type="button" disabled={busy || (area ? capacity < 1 : false) || target.height < 2}
            onClick={() => setGuiding('straighten')}><Rows3 size={15}/>{st.title}</button>
          <small>{st.local}</small>
        </div>}
        {line && !area && <div className="paleo-line-editor">
          {stripScan && line.strip && !originalDetail
            ? <StraightenedDetail scan={stripScan} box={toView(stored[index].box, source, line.strip.rotation)} strip={line.strip} label={st.preview}/>
            : scan && <Detail scan={scan} box={line.box} label={c.excerpt}/>}
          {line.strip && <label className="paleo-row"><input type="checkbox" checked={originalDetail}
            onChange={e => setOriginalDetail(e.target.checked)}/>{st.original}</label>}
          <div className="paleo-row">
            <strong>{t.line} {index + 1} · {line.verified ? t.done : t.draft}</strong>
            <label>{c.hand}<input value={line.hand} maxLength={120} disabled={busy} onChange={e => edit({ hand: e.target.value })}/></label>
            <div className="paleo-row paleo-push">
              <button type="button" aria-label={t.previous} disabled={busy || index === 0} onClick={() => select(lines[index - 1].id)}><ChevronLeft size={16}/></button>
              <button type="button" aria-label={t.next} disabled={busy || !lines[index + 1]} onClick={() => select(lines[index + 1].id)}><ChevronRight size={16}/></button>
              {line.verified ? <button type="button" disabled={busy} onClick={() => edit({})}>{t.reopen}</button> :
                <button className="paleo-primary" type="button" disabled={busy || !scan || !line.text.trim() || !line.hand.trim()}
                  onClick={verify}><Check size={16}/>{t.verify}</button>}
            </div>
          </div>
          <textarea ref={input} rows={2} aria-label={t.text} placeholder={t.text} dir="auto" spellCheck={false}
            disabled={busy} value={line.text} maxLength={MAX_LINE_LENGTH}
            onChange={e => edit({ text: singleLine(e.target.value) })}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (e.ctrlKey || e.metaKey) verify();
              }
            }}/>
        </div>}
      </div>
      <aside className="paleo-inspector">
        {scan && <fieldset disabled={busy}>
          <legend>{area ? t.selection : t.title}</legend>
          {area ? <>
            <Coordinates c={c} box={area} page={page} change={setArea}/>
            <button type="button" className="paleo-primary" disabled={full || !ink} onClick={() => void detect(area)}>{t.region}</button>
            <button type="button" disabled={full || area.height < 2} onClick={() => setGuiding('divide')}>
              <Rows3 size={15}/>{guide.title}</button>
            <button type="button" disabled={full} onClick={() => add(area)}>{t.add}</button>
            {line && <button type="button" onClick={() => edit({ box: area })}>{t.replace}</button>}
            <button type="button" onClick={() => setArea(undefined)}>{t.cancel}</button>
          </> : <>
            <button type="button" disabled={!ink} onClick={() => setWholePage(true)}>
              <FileText size={15}/>{pageCopy(c.locale).title}</button>
            <button type="button" disabled={!ink || full} className="paleo-primary" onClick={() => void detect()}><ScanLine size={16}/>{t.detect}</button>
            {emptyFrames > 0 && <button type="button" onClick={clearEmpty}>
              <Trash2 size={15}/>{rotate.clear} · {emptyFrames}</button>}
            {line && <button type="button" disabled={full || line.box.height < 2} onClick={() => setGuiding('divide')}>
              <Rows3 size={15}/>{guide.title}</button>}
            <small>{emptyFrames && turned ? rotate.hint : line ? t.help : t.intro + ' ' + guide.split}</small>
          </>}
        </fieldset>}
        {line && !area && scan && <fieldset disabled={busy}>
          <legend>{t.line} {index + 1}</legend>
          <button type="button" disabled={!ink || wrongAngle || !line.hand.trim()}
            onClick={() => setDividing(true)}><Scissors size={15}/>{parts.title}</button>
          {wrongAngle && <small>{parts.rotate}</small>}
          {!line.hand.trim() && <small>{t.missingHand}</small>}
          {pending.length > 0 && <small>{parts.staged} · {pending.length} · {parts.save}</small>}
          <Coordinates key={id} c={c} page={page} box={line.box} change={box => edit({ box })}/>
          <TraceSelection key={line.id + angle + JSON.stringify(line.box)} c={c} scan={scan} box={line.box} contrast={contrast}/>
          <div className="paleo-row">
            <button type="button" disabled={index === 0} aria-label={t.up} title={t.up} onClick={() => move(-1)}><ArrowUp size={15}/></button>
            <button type="button" disabled={!lines[index + 1]} aria-label={t.down} title={t.down} onClick={() => move(1)}><ArrowDown size={15}/></button>
            <button type="button" disabled={full || line.box.height < 2} onClick={() => {
              change([...lines.slice(0, index), ...splitRow(line, newWorkspaceId()), ...lines.slice(index + 1)]);
              setStatus(t.splitHint);
            }}>{t.split}</button>
            <button type="button" aria-label={t.remove} title={t.remove} onClick={remove}><Trash2 size={15}/></button>
            <button type="button" disabled={!merged} onClick={() => {
              if (merged) change([...lines.slice(0, index), merged, ...lines.slice(index + 2)]);
            }}>{t.merge}</button>
          </div>
        </fieldset>}
        {line && !area && scan && !busy && <LineKeys key={[line.id, line.hand, JSON.stringify(line.box), contrast, angle].join('|')}
          sourceFile={sourceFile} cursor={() => input.current?.selectionEnd ?? line.text.length}
          page={page} project={lookup} scan={scan} ink={ink} c={c} line={line} preferred={preferred} insert={insert}/>}
        {lines.length > 0 && <fieldset disabled={busy}>
          <legend>{t.lines} · {lines.length}</legend>
          <div className="paleo-order">{lines.map((r, i) => <button key={r.id} type="button" aria-pressed={id === r.id}
            onClick={() => select(r.id)}><b>{i + 1}</b><span dir="auto">{r.text || t.empty}</span>
            <small className={r.verified ? 'verified' : 'uncertain'}>{r.verified ? t.done : t.draft}</small></button>)}</div>
        </fieldset>}
      </aside>
    </div>
  </dialog>, document.body);
}
