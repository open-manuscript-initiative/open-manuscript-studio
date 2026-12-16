import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Brush, Eraser, Feather, Redo2, RotateCcw, Undo2, X } from 'lucide-react';
import type { ImageEditingSession } from '../app/imageEditingActions';
import { getImageEditingCopy } from '../i18n/imageEditing';
import { inkCopy } from '../i18n/manuscriptInk';
import { getRasterVectorizationCopy } from '../i18n/rasterVectorization';
import { ImageEditingError, type ImageEditRecipe } from '../model/imageEditing';
import type { ScanCorners } from '../model/scanCorrection';
import { runBoundedLocalWorker, type LocalWorkerPort } from '../services/boundedLocalWorker';
import { inkPixels, inkTraceRequest, paintInk, type InkAction, type InkDetection, type InkPoint, type InkSettings, type InkView } from '../services/manuscriptInk';
import { prepareRasterGrid, type RasterTraceGrid } from '../services/rasterVectorization';
import { RASTER_VECTORIZATION_TIMEOUT_MS, type RasterVectorizationRequest } from '../services/rasterVectorizationProtocol';
import './manuscript-ink.css';

interface Props {
  session: Pick<ImageEditingSession, 'sourceBytes' | 'sourceMediaType'>;
  standalone?: { outputLabel: string; contrast: number; rotation?: -90 | 0 | 90 | 180 };
  crop?: ImageEditRecipe['crop'];
  perspective?: ScanCorners;
  locale: string;
  pending: boolean;
  replacing: boolean;
  error: unknown;
  onClose(): void;
  onTrace(request: RasterVectorizationRequest): void;
}

export function ManuscriptInkDialog(props: Props) {
  const { session, crop, perspective, locale, onClose } = props;
  const rotation = props.standalone?.rotation;
  const dialog = useRef<HTMLDialogElement>(null), title = useId();
  const c = inkCopy(locale), copy = getImageEditingCopy(locale);
  const [grid, setGrid] = useState<RasterTraceGrid>();
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => target.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void prepareRasterGrid(session.sourceBytes, session.sourceMediaType, { crop, perspective, standaloneRotation: rotation, signal: controller.signal })
        .then(value => { if (!controller.signal.aborted) setGrid(value); })
        .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [session, crop, perspective, rotation]);
  return <dialog ref={dialog} aria-labelledby={title} className={props.standalone ? 'image-editor-dialog raster-detail ink-dialog' : 'raster-detail ink-dialog'}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); onClose(); }}>
    <header className="image-editor-header">
      <h2 id={title}><Feather size={17} />{c.title}</h2>
      <span className="artwork-name">{crop ? c.region : c.whole}{grid && ' · ' + grid.width + ' × ' + grid.height + ' px'}</span>
      <button type="button" className="image-editor-close" aria-label={copy.close} onClick={onClose}><X size={18} /></button>
    </header>
    {grid ? <InkReview {...props} grid={grid} /> : <p className="image-editor-loading" role={failed ? 'alert' : 'status'}>
      {failed ? copy.previewFailed : copy.preparing}</p>}
  </dialog>;
}

function useDetection(grid: RasterTraceGrid, settings: InkSettings) {
  const job = useMemo(() => ({ grid, settings }), [grid, settings]);
  const [result, setResult] = useState<{ job: InkDetection; mask?: Uint8Array }>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void runBoundedLocalWorker(() => new Worker(new URL('../services/manuscriptInk.worker.ts', import.meta.url),
        { type: 'module', name: 'omi-manuscript-ink' }) as unknown as LocalWorkerPort<InkDetection>, job,
      value => value instanceof Uint8Array && value.length === grid.width * grid.height && value.every(n => n <= 1) ? value : undefined,
      RASTER_VECTORIZATION_TIMEOUT_MS, controller.signal).then(outcome => {
        if (!controller.signal.aborted) setResult({ job, mask: outcome.status === 'completed' ? outcome.value : undefined });
      }).catch(() => { if (!controller.signal.aborted) setResult({ job }); });
    }, 120);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [grid, job]);
  return result?.job === job ? result : undefined;
}

const clamp = (x: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(x)));
const actions = { add: Brush, erase: Eraser, restore: RotateCcw };
interface History { past: Int8Array[]; edits: Int8Array; future: Int8Array[] }
interface Gesture { id: number; last: InkPoint; draft: Int8Array; radius: number; action: InkAction }

function InkReview({ grid, locale, onTrace, onClose, pending, error, replacing, standalone }: Props & { grid: RasterTraceGrid }) {
  const c = inkCopy(locale), copy = getImageEditingCopy(locale), trace = getRasterVectorizationCopy(locale);
  const { width, height } = grid;
  const [settings, setSettings] = useState<InkSettings>({ radius: 12, contrast: standalone?.contrast ?? 18, minArea: 1 });
  const result = useDetection(grid, settings), mask = result?.mask;
  const [history, setHistory] = useState<History>(() => ({ past: [], edits: new Int8Array(width * height), future: [] }));
  const [action, setAction] = useState<InkAction>('add');
  const [diameter, setDiameter] = useState(3), [smoothing, setSmoothing] = useState(1.5);
  const [zoom, setZoom] = useState(0), [view, setView] = useState<InkView>('overlay');
  const [cursor, setCursor] = useState<InkPoint>({ x: Math.floor(width / 2), y: Math.floor(height / 2) });
  const canvas = useRef<HTMLCanvasElement>(null), ring = useRef<HTMLSpanElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [drawing, setDrawing] = useState(false);
  const blocked = pending || drawing;
  const selection = useMemo(() => mask?.some((bit, i) => (history.edits[i] || bit) > 0), [mask, history.edits]);
  const reduced = width < (grid.region?.width ?? grid.sourceWidth) || height < (grid.region?.height ?? grid.sourceHeight);
  const hasChanges = useMemo(() => history.edits.some(Boolean), [history.edits]);
  function commit(edits: Int8Array) {
    // At most 20 one-megapixel planes for undo, one step per stroke.
    setHistory(h => ({ past: [...h.past.slice(-19), h.edits], edits, future: [] }));
  }
  function undo(redo = false) {
    if (pending || gesture.current) return;
    setHistory(h => {
      if (redo) return h.future.length ? { past: [...h.past, h.edits], edits: h.future[0], future: h.future.slice(1) } : h;
      return h.past.length ? { past: h.past.slice(0, -1), edits: h.past.at(-1)!, future: [h.edits, ...h.future] } : h;
    });
  }
  function point(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: clamp((event.clientX - bounds.left) * width / bounds.width, width),
      y: clamp((event.clientY - bounds.top) * height / bounds.height, height) };
  }
  function extend(drag: Gesture, next: InkPoint) {
    paintInk(drag.draft, width, drag.last, next, drag.radius, drag.action);
    drag.last = next; setCursor(next);
  }
  // Avoid a full repaint for mere hover. The committed mask and the active
  // stroke both use the same binary selection that is handed to the tracer.
  useLayoutEffect(() => {
    if (zoom) ring.current?.scrollIntoView({ block: 'center', inline: 'center' });
  }, [zoom]);
  const moving = drawing ? cursor : null;
  useLayoutEffect(() => {
    if (!mask) return;
    const context = canvas.current?.getContext('2d');
    const rgba = inkPixels(grid, mask, gesture.current?.draft ?? history.edits, view);
    context?.putImageData(new ImageData(rgba, width, height), 0, 0);
  }, [mask, grid, history.edits, view, width, height, moving]);

  return <div className="ink-review" onKeyDown={e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === 'z' || key === 'y') { e.preventDefault(); undo(key === 'y' || e.shiftKey); }
  }}>
    <div className="artwork-context">
      <div className="artwork-switch">
        {(['overlay', 'ink', 'source'] as const).map(mode => <button key={mode} type="button" disabled={blocked}
          aria-pressed={mode === view} onClick={() => setView(mode)}>{c[mode]}</button>)}
      </div>
      <label>{c.zoom}<select aria-label={c.zoom} disabled={blocked} value={zoom} onChange={e => setZoom(Number(e.target.value))}>
        {[0, 1, 2, 4, 8, 16].map(n => <option key={n} value={n}>{n ? n * 100 + '%' : c.fit}</option>)}
      </select></label>
      <button type="button" disabled={blocked || !history.past.length} onClick={() => undo()}><Undo2 size={15} />{copy.undo}</button>
      <button type="button" disabled={blocked || !history.future.length} onClick={() => undo(true)}><Redo2 size={15} />{copy.redo}</button>
    </div>
    <div className="ink-stage">
      {!mask && <p role={result ? 'alert' : 'status'}>{result ? copy.previewFailed : copy.preparing}</p>}
      <div className="ink-sheet" data-loading={!mask} style={{ width: zoom ? width * zoom : 'min(100%, ' + width / height * 100 + 'cqh)', aspectRatio: width / height }}>
        <canvas aria-label={c.canvas} ref={canvas} width={width} height={height} tabIndex={mask ? 0 : -1} aria-busy={!mask} data-source={view === 'source'}
          onPointerDown={e => {
            if (!mask || pending || view === 'source' || !e.isPrimary || e.button !== 0 || gesture.current) return;
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            const last = point(e);
            const drag = { id: e.pointerId, last, draft: history.edits.slice(), radius: (diameter - 1) / 2, action };
            gesture.current = drag; setDrawing(true); extend(drag, last);
          }}
          onPointerMove={e => {
            if (gesture.current?.id === e.pointerId) extend(gesture.current, point(e));
            else if (!gesture.current) setCursor(point(e));
          }}
          onPointerUp={e => {
            const drag = gesture.current;
            if (drag?.id !== e.pointerId) return;
            extend(drag, point(e)); gesture.current = null; setDrawing(false); commit(drag.draft);
          }}
          onLostPointerCapture={e => {
            if (gesture.current?.id !== e.pointerId) return;
            gesture.current = null; setDrawing(false);
          }}
          onKeyDown={e => {
            if (!mask || blocked || view === 'source') return;
            const step = e.shiftKey ? 10 : 1;
            const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
            const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
            if (dx || dy) {
              e.preventDefault();
              setCursor({ x: clamp(cursor.x + dx, width), y: clamp(cursor.y + dy, height) });
              requestAnimationFrame(() => ring.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
            } else if (e.key === ' ') {
              e.preventDefault();
              const edits = history.edits.slice();
              paintInk(edits, width, cursor, cursor, (diameter - 1) / 2, action); commit(edits);
            }
          }} />
        {view !== 'source' && <span className="ink-ring" aria-hidden="true" ref={ring} style={{
          left: (cursor.x + .5) * 100 / width + '%', top: (cursor.y + .5) * 100 / height + '%', width: diameter * 100 / width + '%',
        }} />}
      </div>
    </div>
    <aside className="ink-tools">
      <fieldset disabled={blocked}>
        <legend>{c.detect}</legend>
        {(['contrast', 'radius', 'minArea'] as const).map(name => <Slider key={name} label={c[name]} value={settings[name]}
          min={1} max={name === 'contrast' ? 160 : 64} change={n => setSettings({ ...settings, [name]: n })} />)}
        <p className="image-editor-hint">{c.fine}</p>
      </fieldset>
      <fieldset disabled={blocked || !mask}>
        <legend>{c.manual}</legend>
        <div className="image-editor-button-row">
          {(Object.keys(actions) as InkAction[]).map(name => {
            const Icon = actions[name];
            return <button key={name} type="button" aria-pressed={action === name && view !== 'source'}
              onClick={() => { setAction(name); if (view === 'source') setView('overlay'); }}><Icon size={15} />{c[name]}</button>;
          })}
        </div>
        <Slider label={c.diameter} value={diameter} min={1} max={41} step={2} change={setDiameter} />
        <p className="image-editor-hint">{c.hint}</p>
        <button type="button" disabled={!hasChanges} onClick={() => commit(new Int8Array(width * height))}>{c.clear}</button>
      </fieldset>
      <fieldset disabled={blocked}>
        <legend>SVG</legend>
        <Slider label={trace.smoothing} value={smoothing} min={0} max={2} step={.1} change={setSmoothing} />
        <p className="image-editor-hint">{c.description}</p>
        {reduced && <p className="image-editor-notice">{c.reduced}</p>}
        {replacing && <p className="image-editor-notice">{c.replace}</p>}
      </fieldset>
    </aside>
    <footer className="image-editor-footer">
      {pending ? <span role="status">{trace.processing}</span> : error ? <span className="image-editor-error" role="alert">
        {error instanceof ImageEditingError && error.code === 'output-limit' ? c.complex : trace.failed}</span>
        : mask && !selection ? <span role="status">{c.empty}</span>
        : view === 'overlay' && <span className="ink-key"><span>{c.detected}</span><span>{c.added}</span><span>{c.erased}</span></span>}
      <div className="image-editor-actions">
        <button type="button" onClick={onClose}>{copy.cancel}</button>
        <button type="button" className="image-editor-primary" disabled={blocked || !mask || !selection}
          onClick={() => { if (mask) onTrace(inkTraceRequest(grid, mask, history.edits, smoothing)); }}>{standalone?.outputLabel ?? c.output}</button>
      </div>
    </footer>
  </div>;
}

function Slider({ label, min, max, step = 1, value, change }: {
  label: string; min: number; max: number; step?: number; value: number; change(n: number): void;
}) {
  return <label><span className="image-editor-range-label">{label}<span>{value}</span></span>
    <input type="range" min={min} max={max} step={step} value={value} aria-label={label}
      onChange={e => change(e.target.valueAsNumber)} /></label>;
}
