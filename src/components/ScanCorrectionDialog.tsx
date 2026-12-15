import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Check, ScanLine, X } from 'lucide-react';
import type { ImageEditingSession } from '../app/imageEditingActions';
import { getImageEditingCopy } from '../i18n/imageEditing';
import { scanCopy } from '../i18n/scanCorrection';
import { DEFAULT_IMAGE_EDITS, imageEditDimensions, normalizeImageEdits, type ImageEditRecipe } from '../model/imageEditing';
import { rectangleCorners, scanSurface, straightenAngle, suggestScanCrop, type ScanCorners, type ScanPoint } from '../model/scanCorrection';
import { useScanPreview } from './useScanPreview';

type Tool = 'corners' | 'line' | 'trim';
interface Props {
  session: ImageEditingSession;
  sourceUrl: string;
  locale: string;
  recipe: ImageEditRecipe;
  perspective?: ScanCorners;
  onAccept(recipe: ImageEditRecipe, perspective?: ScanCorners): void;
  onClose(): void;
}
const full = rectangleCorners(DEFAULT_IMAGE_EDITS.crop);
const baseline = [{ x: .2, y: .5 }, { x: .8, y: .5 }];
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function ScanCorrectionDialog({ session, sourceUrl, locale, recipe, perspective, onAccept, onClose }: Props) {
  const title = useId(), hint = useId(), c = scanCopy(locale), copy = getImageEditingCopy(locale);
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLImageElement>(null);
  const [tool, setTool] = useState<Tool>(perspective ? 'corners' : 'line');
  const [corners, setCorners] = useState(perspective ?? full);
  const [line, setLine] = useState(baseline);
  const [crop, setCrop] = useState(recipe.crop);
  const [tolerance, setTolerance] = useState(16), [margin, setMargin] = useState(1);
  const [noBorder, setNoBorder] = useState(false);
  const [loaded, setLoaded] = useState(''), [reviewed, setReviewed] = useState('');
  const [active, setActive] = useState(0);
  const drag = useRef<{ id: number; index: number; before: ScanPoint[] } | null>(null);
  const projection = same(corners, full) ? undefined : corners;
  const page = useMemo(() => {
    try { return scanSurface(session.source, projection); } catch { return undefined; }
  }, [session, projection]);
  const surface = tool === 'corners' || !page ? session.source : page;
  const points = tool === 'corners' ? corners : tool === 'line' ? line : rectangleCorners(crop);
  const draft = useMemo(() => {
    if (!page) return;
    const rotation = line === baseline ? recipe.rotation : straightenAngle(line[0], line[1], page, recipe);
    if (rotation === undefined) return;
    const next = normalizeImageEdits({ ...recipe, crop, rotation, outputWidth: undefined });
    const native = imageEditDimensions(page.width, page.height, next);
    if (recipe.outputWidth) next.outputWidth = Math.min(native.width, recipe.outputWidth);
    return { recipe: next, size: imageEditDimensions(page.width, page.height, next) };
  }, [page, line, crop, recipe]);
  const rectified = useScanPreview(session, page && projection && tool !== 'corners' ? DEFAULT_IMAGE_EDITS : undefined, projection);
  const source = tool === 'corners' || !projection ? sourceUrl : rectified?.url;
  const result = useScanPreview(session, draft?.recipe, projection);
  const changed = !same(draft?.recipe, recipe) || !same(projection, perspective);
  const ready = !!source && loaded === source;
  const selected = points[active];
  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => target.close();
  }, []);

  function detect() {
    const image = input.current;
    if (!image || !ready || !image.naturalWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) { setNoBorder(true); return; }
      ctx.drawImage(image, 0, 0);
      const suggestion = suggestScanCrop(ctx.getImageData(0, 0, canvas.width, canvas.height), tolerance, margin);
      setNoBorder(!suggestion);
      if (suggestion) setCrop(suggestion);
    } catch { setNoBorder(true); } finally { canvas.width = canvas.height = 0; }
  }
  function move(index: number, x: number, y: number) {
    const next = points.map((p, i) => i === index ? { x: clamp(x), y: clamp(y) } : p);
    if (tool === 'corners') setCorners(next as ScanCorners);
    else if (tool === 'line') setLine(next);
    else {
      const fixed = points[(index + 2) % 4];
      const left = index === 0 || index === 3, top = index < 2;
      const px = left ? Math.max(0, Math.min(x, fixed.x - 1 / surface.width)) : Math.min(1, Math.max(x, fixed.x + 1 / surface.width));
      const py = top ? Math.max(0, Math.min(y, fixed.y - 1 / surface.height)) : Math.min(1, Math.max(y, fixed.y + 1 / surface.height));
      setCrop({ x: Math.min(fixed.x, px), y: Math.min(fixed.y, py), width: Math.abs(fixed.x - px), height: Math.abs(fixed.y - py) });
      setNoBorder(false);
    }
  }
  function pointer(event: PointerEvent<HTMLDivElement>, index: number) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width && rect.height) move(index, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
  }
  function reset() {
    setActive(0);
    if (tool === 'corners') setCorners(perspective ?? full);
    if (tool === 'line') setLine(baseline);
    if (tool === 'trim') { setCrop(recipe.crop); setNoBorder(false); }
  }
  const instructions = tool === 'corners' ? c.cornersHint : tool === 'line' ? c.lineHint : c.trimHint;
  const path = 'M' + points.map(p => [p.x * 100, p.y * 100].join(',')).join(' L') + (tool === 'line' ? '' : ' Z');
  return <dialog ref={dialog} className="raster-detail scan-correction" aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); onClose(); }}>
    <header className="image-editor-header">
      <h2 id={title}><ScanLine size={17} />{c.title}</h2>
      <div className="artwork-switch">
        {(['line', 'trim', 'corners'] as const).map(mode => <button key={mode} type="button" aria-pressed={tool === mode}
          disabled={!draft && mode !== tool} onClick={() => { setTool(mode); setActive(0); }}>{c[mode]}</button>)}
      </div>
      <button type="button" className="image-editor-close" aria-label={copy.cancel} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="artwork-context">
      {tool === 'trim' && <>
        <label>{c.tolerance} · {tolerance}<input type="range" min="0" max="96" value={tolerance} aria-label={c.tolerance}
          onChange={e => setTolerance(e.target.valueAsNumber)} /></label>
        <label>{c.padding} · {margin}<input type="range" min="0" max="10" step=".5" value={margin} aria-label={c.padding}
          onChange={e => setMargin(e.target.valueAsNumber)} /></label>
        <button type="button" disabled={!ready} onClick={detect}>{c.detect}</button>
        {noBorder && <span role="status">{c.noBorder}</span>}
      </>}
      {tool === 'corners' && projection && <button type="button" onClick={() => setCorners(full)}>{c.remove}</button>}
      {tool === 'line' && draft && <strong>{copy.rotation} · {draft.recipe.rotation.toFixed(2)}</strong>}
      <button type="button" onClick={reset}>{c.reset}</button>
    </div>
    <p id={hint}>{instructions} {c.keys}</p>
    <div className="image-editor-previews">
      <section className="image-editor-preview-panel">
        <div className="image-editor-board scan-stage" style={boardStyle(surface)}
          onPointerDown={e => {
            if (!ready || e.button !== 0 || !e.isPrimary || drag.current) return;
            e.preventDefault();
            const handle = (e.target as Element).closest('button');
            const index = handle ? Number(handle.dataset.index) : active;
            drag.current = { id: e.pointerId, index, before: points };
            setActive(index);
            e.currentTarget.setPointerCapture(e.pointerId);
            if (!handle) pointer(e, index);
            else handle.focus({ preventScroll: true });
          }}
          onPointerMove={e => { if (drag.current?.id === e.pointerId) pointer(e, drag.current.index); }}
          onPointerUp={e => {
            if (drag.current?.id !== e.pointerId) return;
            setActive((drag.current.index + 1) % points.length);
            drag.current = null;
          }}
          onLostPointerCapture={e => {
            if (drag.current?.id !== e.pointerId) return;
            const prev = drag.current.before;
            drag.current = null;
            if (tool === 'line') setLine(prev);
            else if (tool === 'corners') setCorners(prev as ScanCorners);
            else setCrop({ ...prev[0], width: prev[2].x - prev[0].x, height: prev[2].y - prev[0].y });
          }}>
          {source ? <img ref={input} src={source} alt={session.visual.alt || copy.original} onLoad={() => setLoaded(source)} draggable={false} />
            : <span>{rectified?.failed ? copy.previewFailed : copy.preparing}</span>}
          {ready && <>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {tool !== 'line' && <path d={'M0,0 H100 V100 H0 Z ' + path} fill="#11182788" fillRule="evenodd" />}
              <path d={path} fill="none" stroke="#fff" vectorEffect="non-scaling-stroke" strokeWidth="4" />
              <path d={path} fill="none" stroke="#6d2130" vectorEffect="non-scaling-stroke" strokeWidth="2" />
            </svg>
            {points.map((point, index) => <button key={index} type="button" className="scan-point" data-index={index}
              data-active={index === active} aria-label={c.point + ' ' + (index + 1)} aria-describedby={hint}
              style={{ left: point.x * 100 + '%', top: point.y * 100 + '%' }}
              onFocus={() => setActive(index)} onKeyDown={e => {
                const step = e.shiftKey ? 10 : 1;
                const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
                const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
                if (!dx && !dy) return;
                e.preventDefault();
                setActive(index);
                move(index, point.x + dx / surface.width, point.y + dy / surface.height);
              }}>{index + 1}</button>)}
          </>}
        </div>
        <div className="image-editor-preview-meta"><strong>{tool === 'corners' || !projection ? copy.original : c.page}</strong>
          <span>{c.point} {active + 1} · X {Math.round(selected.x * surface.width)} · Y {Math.round(selected.y * surface.height)} px</span></div>
      </section>
      <section className="image-editor-preview-panel">
        {draft && result?.url ? <div className="image-editor-board" style={boardStyle(draft.size)}>
          <img src={result.url} alt={copy.preview} onLoad={e => setReviewed(e.currentTarget.src)} /></div>
          : <p role={!draft || result?.failed ? 'alert' : 'status'}>{!draft ? c.invalid : result?.failed ? copy.previewFailed : copy.preparing}</p>}
        <div className="image-editor-preview-meta"><strong>{copy.preview}</strong>
          {draft && <span>{draft.size.width} × {draft.size.height} px</span>}</div>
      </section>
    </div>
    <footer className="image-editor-footer">
      <span>{projection && c.compatibility}</span>
      <div className="image-editor-actions">
        <button type="button" onClick={onClose}>{copy.cancel}</button>
        <button type="button" className="image-editor-primary" disabled={!changed || !ready || !result?.url || reviewed !== result.url || !draft}
          onClick={() => { if (draft) onAccept(draft.recipe, projection); }}><Check size={16} />{c.accept}</button>
      </div>
    </footer>
  </dialog>;
}

function boardStyle(size: { width: number; height: number }) {
  const ratio = size.width / size.height;
  return { aspectRatio: ratio, width: 'min(100% - 2rem, calc((100cqh - 5rem) * ' + ratio + '))' };
}
