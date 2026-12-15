import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ZoomIn, X } from 'lucide-react';
import type { ImageEditingSession } from '../app/imageEditingActions';
import { getImageEditingCopy } from '../i18n/imageEditing';
import { rasterWorkspaceCopy } from '../i18n/rasterWorkspace';
import type { ScanCorners } from '../model/scanCorrection';
import type { ImageEditDimensions, ImageEditRecipe } from '../model/imageEditing';
import { openRasterDetail } from '../services/imageEditing';
import { scanRenderPage, paintImageEditingCanvas } from '../services/imageEditingWorkerProtocol';

interface Props {
  session: ImageEditingSession;
  geometry: ImageEditDimensions;
  perspective?: ScanCorners;
  recipe: ImageEditRecipe;
  locale: string;
  onClose(): void;
}
const clamp = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n)));

export function RasterDetailDialog({ session, geometry, recipe, perspective, locale, onClose }: Props) {
  const c = rasterWorkspaceCopy(locale), copy = getImageEditingCopy(locale), title = useId();
  const dialog = useRef<HTMLDialogElement>(null), viewport = useRef<HTMLDivElement>(null);
  const [tile] = useState(() => document.createElement('canvas'));
  const before = useRef<HTMLCanvasElement>(null), after = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; divider: boolean; left: number; top: number; x: number; y: number } | null>(null);
  const [source, setSource] = useState<CanvasImageSource>();
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1), [split, setSplit] = useState(50);
  const [area, setArea] = useState({ width: 0, height: 0 });
  const centre = { x: geometry.width / 2, y: geometry.height / 2 };
  const [point, setPoint] = useState(centre);
  const width = Math.min(geometry.width, Math.floor(area.width / zoom));
  const height = Math.min(geometry.height, Math.floor(area.height / zoom));
  const x = clamp(point.x - width / 2, geometry.width - width);
  const y = clamp(point.y - height / 2, geometry.height - height);
  function pan(left: number, top: number) {
    setPoint({ x: clamp(left, geometry.width - width) + width / 2, y: clamp(top, geometry.height - height) + height / 2 });
  }
  useLayoutEffect(() => {
    const element = dialog.current!, board = viewport.current!;
    element.showModal();
    board.focus();
    const measure = () => setArea({ width: board.clientWidth, height: board.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => { observer.disconnect(); element.close(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let dispose: (() => void) | undefined;
    void openRasterDetail(session.sourceBytes, session.sourceMediaType, controller.signal).then(result => {
      if (controller.signal.aborted) { result.dispose(); return; }
      dispose = result.dispose;
      setSource(result.decoded);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); dispose?.(); };
  }, [session]);
  useEffect(() => {
    if (!source || !width || !height) return;
    const controller = new AbortController();
    const frame = requestAnimationFrame(() => {
      const original = before.current!, result = after.current!;
      tile.width = width;
      tile.height = height;
      const a = original.getContext('2d'), b = result.getContext('2d');
      const context = tile.getContext('2d', { willReadFrequently: true });
      if (!a || !b || !context) { setFailed(true); return; }
      const plan = { geometry, width: geometry.width, height: geometry.height,
        page: scanRenderPage(session.sourceWidth, session.sourceHeight, perspective) };
      void paintImageEditingCanvas(context, source, recipe, plan,
        async () => {
          await new Promise<void>(resolve => { setTimeout(resolve, 0); });
          controller.signal.throwIfAborted();
        }, { x, y, before: a, after: b }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    });
    return () => { cancelAnimationFrame(frame); controller.abort(); };
  }, [source, recipe, geometry, session, perspective, x, y, width, height, tile]);

  return <dialog ref={dialog} className="raster-detail" aria-labelledby={title}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.stopPropagation(); event.preventDefault(); onClose(); }}>
    <header className="image-editor-header">
      <h2 id={title}><ZoomIn size={17} />{c.details}</h2>
      <div className="artwork-switch">
        {[1, 2].map(n => <button key={n} type="button" aria-pressed={zoom === n}
          onClick={() => { pan(x, y); setZoom(n); }}>{n * 100}%</button>)}
      </div>
      <button type="button" onClick={() => setPoint(centre)}>{c.centre}</button>
      <button type="button" className="image-editor-close" aria-label={copy.close} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="raster-detail-board" ref={viewport} tabIndex={0} role="group" aria-label={c.pan}
      onKeyDown={event => {
        const step = event.shiftKey ? 100 : 10;
        if (event.key === 'ArrowLeft') pan(x - step, y);
        else if (event.key === 'ArrowRight') pan(x + step, y);
        else if (event.key === 'ArrowUp') pan(x, y - step);
        else if (event.key === 'ArrowDown') pan(x, y + step);
        else return;
        event.preventDefault();
      }}
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, divider: event.target instanceof HTMLElement && event.target.hasAttribute('data-divider'),
          left: event.clientX, top: event.clientY, x, y };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (start?.id !== event.pointerId) return;
        if (start.divider && before.current) {
          const bounds = before.current.getBoundingClientRect();
          setSplit(clamp((event.clientX - bounds.left) * 100 / bounds.width, 100));
        } else pan(start.x + (start.left - event.clientX) / zoom, start.y + (start.top - event.clientY) / zoom);
      }}
      onLostPointerCapture={() => { drag.current = null; }}>
      {failed ? <span role="alert">{copy.previewFailed}</span> : !source ? <span role="status">{copy.preparing}</span> : null}
      <div className="raster-detail-tile" hidden={failed || !source} style={{ width: width * zoom, height: height * zoom }}>
        <canvas aria-label={c.before} ref={before} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
        <canvas aria-label={c.after} ref={after} style={{ clipPath: `inset(0 0 0 ${split}%)` }} />
        {split > 0 && split < 100 && <i data-divider="" aria-hidden="true" style={{ left: split + '%' }} />}
      </div>
    </div>
    <label className="raster-detail-compare">{c.before}
      <input type="range" min={0} max={100} value={split} aria-label={c.split} onChange={event => setSplit(event.target.valueAsNumber)} />
      {c.after}
    </label>
    <footer className="image-editor-footer"><span className="image-editor-hint">{c.pan}</span>
      <span>X {x} · Y {y} · {width} × {height} px</span>
    </footer>
  </dialog>;
}
