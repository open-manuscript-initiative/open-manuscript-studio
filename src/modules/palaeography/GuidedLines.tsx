import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, Rows3, Undo2, X } from 'lucide-react';
import type { Copy } from './copy';
import { guidedCopy } from './guidedCopy';
import { cutBounds, inkRows, moveCut, planRows, suggestCuts } from './lineGuides';
import { lineCopy } from './lineCopy';
import type { InkPage } from './matching';
import { MAX_LINES, type Box, type TranscriptLine } from './model';
import type { Scan } from './recognition';
import { Detail } from './ScanBoard';

interface Props {
  c: Copy; scan: Scan; ink?: InkPage; area: Box; lines: TranscriptLine[]; original?: TranscriptLine;
  capacity: number; close(): void; apply(cuts: number[]): void;
}

export function GuidedLines({ c, scan, ink, area, lines, original, capacity, close, apply }: Props) {
  const title = useId(), hint = useId(), t = guidedCopy(c.locale), l = lineCopy(c.locale);
  const dialog = useRef<HTMLDialogElement>(null), paper = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; index: number; y: number; scale: number } | null>(null);
  const [zoom, setZoom] = useState(1), [active, setActive] = useState(0);
  const [count, setCount] = useState('2'), [snap, setSnap] = useState(true);
  const [history, setHistory] = useState<number[][]>([]), [preview, setPreview] = useState<number[]>();
  const { height } = area;
  const max = Math.min(MAX_LINES, height), n = Number(count);
  const valid = Number.isInteger(n) && n >= 2 && n <= max;
  const profile = useMemo(() => ink && inkRows(ink, scan.page, area), [ink, scan, area]);
  const canSnap = valid && !!profile && Math.min(height, profile.length) >= n * 4;
  const initial = useMemo(() => valid ? suggestCuts(height, n, snap && canSnap ? profile : undefined) : [],
    [height, valid, n, snap, canSnap, profile]);
  const saved = history.at(-1) ?? initial;
  const cuts = preview ?? saved;
  const rows = valid ? planRows(lines, area, cuts, !!original) : [];
  const skipped = rows.filter(r => r.skip).length;
  const added = rows.length - skipped - Number(!!original);
  const warning = !valid ? t.invalid + ' · 2–' + max : !added ? t.blocked :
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
    <header className="paleo-row"><h2 id={title}><Rows3 size={19}/>{t.title}</h2>
      <span>{original ? l.line + ' ' + (lines.indexOf(original) + 1) : l.selection}</span>
      <button type="button" className="paleo-push" aria-label={c.close} onClick={close}><X size={17}/></button>
    </header>
    <div className="paleo-row paleo-tools">
      <label>{t.count}<input type="number" inputMode="numeric" min={2} max={max} value={count} aria-invalid={!valid}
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
    <div className="paleo-stage">
      <div className="paleo-guide-paper" ref={paper} style={{
        width: 'min(' + 100 * zoom + '%, ' + 100 * zoom * area.width / height + 'cqh)', aspectRatio: area.width / height }}>
        <Detail scan={scan} box={area} label={c.excerpt}/>
        {rows.map(({ box, skip }, i) => <div key={i} className={'paleo-band' + (skip ? ' skipped' : '')}
          style={{ top: (box.y - area.y) / height * 100 + '%', height: box.height / height * 100 + '%' }}>
          <span>{skip ? '–' : i + 1}</span></div>)}
        {valid && cuts.map((cut, i) => {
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
      {valid && <div className="paleo-row">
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
      <small id={hint}>{t.hint}</small>
      {original?.text && <p className="uncertain">{t.existing}</p>}
      {warning && <p role="alert">{warning}</p>}
    </div>
    <footer className="paleo-row">
      <strong role="status">{t.frames} · {rows.length - skipped}{skipped > 0 && ' · ' + t.skip + ' ' + skipped}</strong>
      <button type="button" className="paleo-push" onClick={close}>{c.cancel}</button>
      <button type="button" className="paleo-primary" disabled={!!warning || !!preview}
        onClick={() => apply(cuts)}><Check size={15}/>{t.apply}</button>
    </footer>
  </dialog>, document.body);
}
