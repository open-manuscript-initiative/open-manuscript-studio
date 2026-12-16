import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, Rows3, Undo2, X } from 'lucide-react';
import type { Copy } from './copy';
import { guidedCopy } from './guidedCopy';
import { cutBounds, inkRows, moveCut, planRows, suggestCuts } from './lineGuides';
import { lineCopy } from './lineCopy';
import type { InkPage } from './matching';
import { MAX_LINES, type Box, type LineStrip, type TranscriptLine } from './model';
import type { Scan } from './recognition';
import { Detail } from './ScanBoard';
import { StraightenedDetail } from './StraightenedDetail';
import { straighteningCopy } from './straighteningCopy';
import { estimateStraightening, flattenedInk, stripPlan, FLAT, STRAIGHTEN_LIMIT } from './lineStraightening';
import { detectRows } from './lineDetection';

interface Props {
  c: Copy; scan: Scan; ink?: InkPage; area: Box; lines: TranscriptLine[]; original?: TranscriptLine;
  capacity: number; straighten?: boolean; close(): void; apply(cuts: number[], plan?: LineStrip): void;
}

export function GuidedLines({ c, scan, ink, area, lines, original, capacity, straighten = false, close, apply }: Props) {
  const st = straighteningCopy(c.locale);
  const title = useId(), hint = useId(), t = guidedCopy(c.locale), l = lineCopy(c.locale);
  const dialog = useRef<HTMLDialogElement>(null), paper = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; index: number; y: number; scale: number } | null>(null);
  const [zoom, setZoom] = useState(1), [active, setActive] = useState(0);
  const rotation = scan.page.rotation ?? 0;
  const prior = original?.strip?.rotation === rotation ? original.strip : undefined;
  const [correction, setCorrection] = useState(() => straighten && prior ? {
    slant: Math.round(100 * (prior.tops[8] - prior.tops[0]) / area.height),
    bend: Math.round(100 * (prior.tops[4] - (prior.tops[0] + prior.tops[8]) / 2) / area.height),
  } : straighten && ink ? estimateStraightening(ink, scan.page, area) : FLAT);
  const [usePrior, setUsePrior] = useState(!!prior);
  const plan = useMemo(() => straighten ? (usePrior && prior ? prior : stripPlan(area, correction, rotation)) : undefined, [straighten, usePrior, prior, area, correction, rotation]);
  const flattened = useMemo(() => ink && plan ? flattenedInk(ink, scan.page, area, plan) : undefined, [ink, scan, area, plan]);
  const [count, setCount] = useState(() => {
    if (straighten && original?.strip) return '1';
    if (!flattened) return '2';
    const detected = detectRows(flattened, { x: 0, y: 0, width: flattened.width, height: flattened.height });
    return String(detected.length || Math.min(2, plan!.height));
  }), [snap, setSnap] = useState(true);
  const [showOriginal, setShowOriginal] = useState(false);
  const [history, setHistory] = useState<number[][]>([]), [preview, setPreview] = useState<number[]>();
  const height = plan?.height ?? area.height;
  const max = Math.min(MAX_LINES, height), n = Number(count);
  const valid = Number.isInteger(n) && n >= (straighten ? 1 : 2) && n <= max;
  const profile = useMemo(() => flattened ? inkRows(flattened, flattened,
    { x: 0, y: 0, width: flattened.width, height: flattened.height }) : ink && inkRows(ink, scan.page, area),
    [flattened, ink, scan, area]);
  const canSnap = valid && !!profile && Math.min(height, profile.length) >= n * 4;
  const initial = useMemo(() => valid && n > 1 ? suggestCuts(height, n, snap && canSnap ? profile : undefined) : [],
    [height, valid, n, snap, canSnap, profile]);
  const saved = history.at(-1) ?? initial;
  const cuts = preview ?? saved;
  const rows = valid ? planRows(lines, area, cuts, !!original, plan) : [];
  const skipped = rows.filter(r => r.skip).length;
  const added = rows.length - skipped - Number(!!original);
  const warning = !valid ? t.invalid + ' · ' + (straighten ? 1 : 2) + '–' + max : (!rows.length || (!added && !straighten) || skipped === rows.length) ? t.blocked :
    added > capacity ? t.limit + ' · ' + capacity : '';
  const limits = cutBounds(height, cuts, active);
  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => target.close();
  }, []);

  function reset() {
    drag.current = null; setPreview(undefined); setHistory([]); setActive(0);
  }
  function adjust(index: number, position: number) {
    const next = moveCut(height, saved, index, position);
    if (next !== saved) {
      // Starting a manual adjustment before the mask arrives locks the current layout.
      if (!profile) setSnap(false);
      setHistory(old => [...old.slice(-49), next]);
    }
  }
  function navigate(index: number) {
    setActive(index);
    paper.current?.querySelectorAll('[role=slider]')[index]?.scrollIntoView({ block: 'nearest' });
  }
  function pointer(e: PointerEvent<HTMLDivElement>, done: boolean) {
    const start = drag.current;
    if (!start || start.id !== e.pointerId) return;
    const value = saved[start.index] + (e.clientY - start.y) * start.scale;
    if (done) {
      drag.current = null; setPreview(undefined); adjust(start.index, value);
    } else setPreview(moveCut(height, saved, start.index, value));
  }
  return createPortal(<dialog className="paleo-dialog paleo-guided" ref={dialog} aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}>
    <header className="paleo-row"><h2 id={title}><Rows3 size={19}/>{straighten ? st.title : t.title}</h2>
      <span>{original ? l.line + ' ' + (lines.indexOf(original) + 1) : l.selection}</span>
      <button type="button" className="paleo-push" aria-label={c.close} onClick={close}><X size={17}/></button>
    </header>
    <div className="paleo-row paleo-tools">
      <label>{t.count}<input type="number" inputMode="numeric" min={straighten ? 1 : 2} max={max} value={count} aria-invalid={!valid}
        onChange={e => { reset(); setCount(e.target.value); }}/></label>
      <label><input type="checkbox" checked={snap && canSnap} disabled={!canSnap}
        onChange={e => { reset(); setSnap(e.target.checked); }}/>{t.gaps}</label>
      <label className="paleo-push">{c.zoom}<select value={zoom} onChange={e => {
        setZoom(+e.target.value);
        requestAnimationFrame(() => paper.current?.querySelector('.paleo-divider.active')?.scrollIntoView({ block: 'center', inline: 'center' }));
      }}>
        {[1, 1.5, 2, 4, 8].map(n => <option key={n} value={n}>{n === 1 ? c.fit : n * 100 + '%'}</option>)}
      </select></label>
    </div>
    {straighten && <div className="paleo-row paleo-tools paleo-straighten-tools">
      <label>{st.slant}<input type="range" min={-STRAIGHTEN_LIMIT} max={STRAIGHTEN_LIMIT} value={correction.slant}
        onChange={e => { reset(); setUsePrior(false); setCorrection({ ...correction, slant: +e.target.value }); }}/><bdi>{correction.slant}%</bdi></label>
      <label>{st.bend}<input type="range" min={-STRAIGHTEN_LIMIT} max={STRAIGHTEN_LIMIT} value={correction.bend}
        onChange={e => { reset(); setUsePrior(false); setCorrection({ ...correction, bend: +e.target.value }); }}/><bdi>{correction.bend}%</bdi></label>
      <button type="button" disabled={!ink} onClick={() => { reset(); setUsePrior(false); setCorrection(estimateStraightening(ink!, scan.page, area)); }}>{st.auto}</button>
      <button type="button" onClick={() => { reset(); setUsePrior(false); setCorrection(FLAT); }}>{st.reset}</button>
      <label><input type="checkbox" checked={showOriginal} onChange={e => setShowOriginal(e.target.checked)}/>{st.original}</label>
    </div>}
    <div className="paleo-stage">
      <div className="paleo-guide-paper" ref={paper} style={{
        width: 'min(' + 100 * zoom + '%, ' + 100 * zoom * area.width / (showOriginal ? area.height : height) + 'cqh)', aspectRatio: area.width / (showOriginal ? area.height : height) }}>
        {plan && !showOriginal ? <StraightenedDetail scan={scan} box={area} strip={plan} label={st.preview}/> : <Detail scan={scan} box={area} label={c.excerpt}/>}
        {!showOriginal && rows.map(({ skip }, i) => <div key={i} className={'paleo-band' + (skip ? ' skipped' : '')}
          style={{ top: (cuts[i - 1] ?? 0) / height * 100 + '%', height: ((cuts[i] ?? height) - (cuts[i - 1] ?? 0)) / height * 100 + '%' }}>
          <span>{skip ? '–' : i + 1}</span></div>)}
        {!showOriginal && valid && cuts.map((cut, i) => {
          const { min, max } = cutBounds(height, cuts, i);
          return <div key={i} role="slider" aria-orientation="vertical" aria-label={t.divider + ' ' + (i + 1)}
            aria-valuemin={min} aria-valuemax={max} aria-valuenow={cut} aria-describedby={hint}
            className={'paleo-divider' + (active === i ? ' active' : '')} tabIndex={active === i ? 0 : -1}
            style={{ top: cut * 100 / height + '%', height: 'min(1.15rem, ' + (60 / n) + '%)' }} onFocus={() => setActive(i)}
            onKeyDown={e => {
              if (drag.current) return;
              const delta = e.shiftKey ? 10 : 1;
              const next = { ArrowUp: cut - delta, ArrowDown: cut + delta, Home: min, End: max,
                ArrowLeft: cut - delta, ArrowRight: cut + delta }[e.key];
              if (next !== undefined) { e.preventDefault(); adjust(i, next); }
            }}
            onPointerDown={e => {
              if (!e.isPrimary || e.button !== 0 || drag.current) return;
              if (!profile) setSnap(false);
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { id: e.pointerId, index: i, y: e.clientY, scale: height / paper.current!.getBoundingClientRect().height };
              setActive(i);
            }}
            onPointerMove={e => pointer(e, false)} onPointerUp={e => pointer(e, true)}
            onLostPointerCapture={e => {
              if (drag.current?.id === e.pointerId) { drag.current = null; setPreview(undefined); }
            }}/>;
        })}
      </div>
    </div>
    <div className="paleo-guide-controls">
      {valid && cuts.length > 0 && !showOriginal && <div className="paleo-row">
        <div className="paleo-row">
          <button type="button" aria-label={t.earlier} title={t.earlier} disabled={!active}
            onClick={() => navigate(active - 1)}><ChevronLeft size={16}/></button>
          <strong>{t.divider} {active + 1}/{cuts.length}</strong>
          <button type="button" aria-label={t.later} title={t.later} disabled={active === cuts.length - 1}
            onClick={() => navigate(active + 1)}><ChevronRight size={16}/></button>
        </div>
        <div className="paleo-row">
          <button type="button" aria-label={t.up} title={t.up} disabled={cuts[active] <= limits.min}
            onClick={() => adjust(active, cuts[active] - 1)}><ArrowUp size={16}/></button>
          <bdi>{cuts[active]} px</bdi>
          <button type="button" aria-label={t.down} title={t.down} disabled={cuts[active] >= limits.max}
            onClick={() => adjust(active, cuts[active] + 1)}><ArrowDown size={16}/></button>
        </div>
        <button type="button" className="paleo-push" aria-label={t.undo} title={t.undo} disabled={!history.length}
          onClick={() => setHistory(old => old.slice(0, -1))}><Undo2 size={16}/></button>
      </div>}
      <small id={hint}>{straighten ? st.hint + " " + st.local : t.hint}</small>
      {original?.text && n > 1 && <p className="uncertain">{t.existing}</p>}
      {warning && <p role="alert">{warning}</p>}
    </div>
    <footer className="paleo-row">
      <strong role="status">{t.frames} · {rows.length - skipped}{skipped > 0 && ' · ' + t.skip + ' ' + skipped}</strong>
      <button type="button" className="paleo-push" onClick={close}>{c.cancel}</button>
      <button type="button" className="paleo-primary" disabled={!!warning || !!preview || showOriginal}
        onClick={() => apply(cuts, plan)}><Check size={15}/>{t.apply}</button>
    </footer>
  </dialog>, document.body);
}
