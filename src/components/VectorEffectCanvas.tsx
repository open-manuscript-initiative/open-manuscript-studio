import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { getVectorDefinitionsCopy } from '../i18n/vectorDefinitions';
import { getVectorPathOperationsCopy } from '../i18n/vectorPathOperations';
import { getVectorEditingCopy } from '../i18n/vectorEditing';
import type { VectorEffectPath, VectorDefinitionEdit } from '../services/vectorDefinitions';
import {
  deleteVectorPathNode, insertVectorPathNode, readVectorPath, reverseVectorPath, serializeVectorPath, shapeVectorPathNode,
  transformVectorPoint, type VectorPathSegment,
} from '../services/vectorDocumentEditing';
import { checkEffectCanvas, effectHandlePoint, moveEffectPoint, type EffectHandle } from '../services/vectorEffectGeometry';
import {
  collectVectorSnapTargets, snapVectorPoint, type VectorPoint,
} from '../services/vectorDrawingTools';
import { VectorCanvasStage, VectorCanvasZoom, VectorCoordinate, useVectorPreview, type VectorCanvasProps } from './VectorCanvasStage';

export interface VectorEffectSession {
  source: string; id: string; effect: 'clip' | 'mask' | 'text'; path: VectorEffectPath;
}
interface Drag {
  pointer: number; handle: EffectHandle; whole: boolean; start: VectorPoint;
  original: VectorPoint; base: VectorPathSegment[]; screenToWorld: DOMMatrix;
}
const first: EffectHandle = { index: 0, point: 'end' };
function limited(stack: string[]): string[] {
  let total = 0;
  return stack.slice(0, 40).filter(value => (total += value.length) <= 2_000_000);
}

/** Only a locally serialized contour enters the overlay. The complete artwork
 * remains isolated in an image, including while the effect is being dragged. */
export function VectorEffectCanvas({ session, view, locale, zoom, setZoom, grid, guides,
  snapping, snapObjects, snapNodes, onExit }: VectorCanvasProps & { session: VectorEffectSession }) {
  const copy = getVectorDefinitionsCopy(locale), editor = getVectorEditingCopy(locale);
  const title = session.effect === 'text' ? copy.textCanvas : session.effect === 'clip' ? copy.clipCanvas : copy.maskCanvas;
  const { matrix, index: pathIndex } = session.path;
  const box = view.viewBox, unit = Math.max(box.width, box.height) / (180 * zoom);
  const base = useMemo(() => serializeVectorPath(readVectorPath(session.path.d)), [session.path.d]);
  const [history, setHistory] = useState<{ past: string[]; d: string; future: string[] }>({ past: [], d: base, future: [] });
  const [transient, setTransient] = useState<string | null>(null);
  const [selected, setSelected] = useState<EffectHandle>(first);
  const [error, setError] = useState(false);
  const [snapped, setSnapped] = useState<VectorPoint | null>(null);
  const d = transient ?? history.d, dragging = transient !== null;
  const segments = useMemo(() => readVectorPath(d), [d]);
  const command = useMemo<VectorDefinitionEdit | null>(() => d === base ? null : session.effect === 'text'
    ? { type: 'text-baseline', id: session.id, d }
    : { type: 'effect-path', id: session.id, effect: session.effect, pathIndex, d, dx: 0, dy: 0 }, [d, base, session, pathIndex]);
  const { preview, failed } = useVectorPreview(view.svg, command);
  const canvas = useRef<SVGSVGElement>(null), drag = useRef<Drag | null>(null);
  const targets = useMemo(() => collectVectorSnapTargets(view.elements, { bounds: snapObjects, nodes: snapNodes }),
    [view, snapObjects, snapNodes]);
  const point = effectHandlePoint(segments, selected);
  const world = (value: VectorPoint) => transformVectorPoint(matrix, value.x, value.y);
  const changed = history.d !== base;
  const ready = !dragging && changed && preview?.command === command && !error;

  useEffect(() => { canvas.current?.focus({ preventScroll: true }); }, []);
  function record(next: string, handle = selected) {
    const path = readVectorPath(next);
    checkEffectCanvas(path, matrix);
    setSelected(path[handle.index] && path[handle.index]!.command !== 'Z' ? handle : first);
    setError(false);
    setHistory(state => state.d === next ? state : { past: limited([state.d, ...state.past]), d: next, future: [] });
  }
  function step(redo: boolean) {
    if (dragging) return;
    setError(false); setSelected(first);
    setHistory(({ past, d, future }) => redo
      ? future.length ? { past: limited([d, ...past]), d: future[0]!, future: future.slice(1) } : { past, d, future }
      : past.length ? { past: past.slice(1), d: past[0]!, future: limited([d, ...future]) } : { past, d, future });
  }
  function alter(action: 'insert' | 'delete' | 'smooth' | 'corner') {
    try {
      const i = selected.index;
      const path = action === 'insert' ? insertVectorPathNode(segments, i)
        : action === 'delete' ? deleteVectorPathNode(segments, i) : shapeVectorPathNode(segments, i, action);
      record(serializeVectorPath(path), { index: i, point: 'end' });
    } catch { setError(true); }
  }
  function start(event: PointerEvent<SVGElement>, handle: EffectHandle, whole = false) {
    const root = canvas.current, screen = root?.getScreenCTM();
    if (!root || !screen || drag.current || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    root.focus({ preventScroll: true });
    const screenToWorld = screen.inverse();
    const start = new DOMPoint(event.clientX, event.clientY).matrixTransform(screenToWorld);
    drag.current = { pointer: event.pointerId, handle, whole, start, screenToWorld, base: segments,
      original: world(effectHandlePoint(segments, handle)) };
    root.setPointerCapture(event.pointerId);
    setSelected(handle); setTransient(history.d); setError(false);
  }
  function moved(event: PointerEvent<SVGSVGElement>, current: Drag) {
    const mouse = new DOMPoint(event.clientX, event.clientY).matrixTransform(current.screenToWorld);
    const dx = mouse.x - current.start.x, dy = mouse.y - current.start.y;
    if (!dx && !dy) { setSnapped(null); return history.d; }
    const screen = canvas.current!.getScreenCTM()!;
    const result = snapVectorPoint({ x: current.original.x + dx, y: current.original.y + dy }, {
      ...snapping, targets, bypass: event.altKey,
      scaleX: Math.hypot(screen.a, screen.b), scaleY: Math.hypot(screen.c, screen.d),
    });
    setSnapped(result.indicators.length ? result.point : null);
    const next = moveEffectPoint(current.base, matrix, current.handle, result.point, current.whole);
    checkEffectCanvas(readVectorPath(next), matrix);
    return next;
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    if (current?.pointer !== event.pointerId) return;
    try { setTransient(moved(event, current)); setError(false); }
    catch { setError(true); }
  }
  function end(event?: PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    if (!current || (event && current.pointer !== event.pointerId)) return;
    drag.current = null;
    if (event?.type === 'pointerup') {
      try { record(moved(event, current), current.handle); } catch { setError(true); }
    } else setError(false);
    setTransient(null); setSnapped(null);
    if (canvas.current?.hasPointerCapture(current.pointer)) canvas.current.releasePointerCapture(current.pointer);
  }
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (drag.current) end(); else onExit();
      return;
    }
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
      event.preventDefault(); event.stopPropagation(); step(key === 'y' || event.shiftKey); return;
    }
    if (event.target !== canvas.current || dragging) return;
    if (key === 'enter' && ready) { event.preventDefault(); onExit(preview.svg); return; }
    if (key === 'delete' || key === 'backspace') { event.preventDefault(); alter('delete'); return; }
    if (!['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) return;
    event.preventDefault(); event.stopPropagation();
    const next = world(point), amount = event.shiftKey ? 10 : 1;
    if (key === 'arrowleft' || key === 'arrowright') next.x += key === 'arrowleft' ? -amount : amount;
    else next.y += key === 'arrowup' ? -amount : amount;
    try { record(moveEffectPoint(segments, matrix, selected, next, false)); } catch { setError(true); }
  }
  function handle(index: number, kind: EffectHandle['point']) {
    const item = { index, point: kind };
    const position = world(effectHandlePoint(segments, item));
    const active = selected.index === index && selected.point === kind;
    return <circle key={kind + index} data-effect-node={index} data-effect-point={kind}
      className={'vector-node' + (kind !== 'end' ? ' vector-node--control' : '') + (active ? ' is-selected' : '')}
      cx={position.x} cy={position.y} r={unit * (kind === 'end' ? 1.65 : 1.3)} vectorEffect="non-scaling-stroke"
      onPointerDown={event => start(event, item)} />;
  }
  function line(index: number, kind: 'control1' | 'control2', from: VectorPathSegment) {
    if (from.x === undefined || from.y === undefined) return null;
    const a = world({ x: from.x, y: from.y }), b = world(effectHandlePoint(segments, { index, point: kind }));
    return <line key={'line' + kind + index + (from === segments[index] ? 'in' : 'out')} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
      className="vector-control-line" vectorEffect="non-scaling-stroke" pointerEvents="none" />;
  }
  const part = segments[selected.index]!;
  return <section className="vector-editor vector-effect-editor" aria-label={title} onKeyDown={keyboard}>
    <div className="vector-editor-toolbar">
      <strong>{title}</strong>
      <button type="button" disabled={!ready} onClick={() => ready && onExit(preview.svg)}>{copy.saveEffect}</button>
      <button type="button" onClick={() => onExit()}>{copy.cancelEffect}</button>
      <button type="button" disabled={dragging || !history.past.length} onClick={() => step(false)}>{copy.undoEffect}</button>
      <button type="button" disabled={dragging || !history.future.length} onClick={() => step(true)}>{copy.redoEffect}</button>
      <VectorCanvasZoom locale={locale} zoom={zoom} setZoom={setZoom} disabled={dragging} />
    </div>
    <p className="image-editor-hint">{copy.canvasHint}</p>
    <div className="vector-editor-workspace">
      <VectorCanvasStage canvas={canvas} view={view} locale={locale} grid={grid} guides={guides}
        zoom={zoom} url={preview?.url} snapped={snapped} move={move} end={end}>
        <g transform={'matrix(' + matrix.join(' ') + ')'}>
          <path d={d} fill="none" stroke="#fff" strokeWidth="3" vectorEffect="non-scaling-stroke" pointerEvents="none" />
          <path d={d} fill="none" stroke="#135397" strokeWidth="1.5" vectorEffect="non-scaling-stroke" pointerEvents="none" />
          <path d={d} data-effect-outline="" fill="transparent" stroke="transparent" strokeWidth="10" vectorEffect="non-scaling-stroke"
            cursor="move" onPointerDown={event => start(event, first, true)}><title>{copy.moveOutline}</title></path>
        </g>
        {segments.flatMap((s, i) => s.command === 'C' || s.command === 'Q' ? [
          line(i, 'control1', segments[i - 1]!), line(i, s.command === 'Q' ? 'control1' : 'control2', s),
          handle(i, 'control1'), s.command === 'C' ? handle(i, 'control2') : null,
        ] : [])}
        {segments.map((s, i) => s.command === 'Z' ? null : handle(i, 'end'))}
      </VectorCanvasStage>
      <aside className="vector-editor-properties">
        <fieldset disabled={dragging}>
          <label>{editor.node}<select value={selected.index} onChange={e => setSelected({ index: Number(e.target.value), point: 'end' })}>
            {segments.map((s, i) => s.command === 'Z' ? null : <option value={i} key={i}>{i + 1} · {s.command}</option>)}
          </select></label>
          <div className="vector-editor-toolbar">
            <button type="button" disabled={part.command === 'M'} onClick={() => alter('insert')}>{editor.insertNode}</button>
            <button type="button" onClick={() => alter('delete')}>{editor.deleteNode}</button>
            <button type="button" onClick={() => alter('smooth')}>{editor.smoothNode}</button>
            <button type="button" onClick={() => alter('corner')}>{editor.cornerNode}</button>
          </div>
          <button type="button" onClick={() => {
            try { record(serializeVectorPath(reverseVectorPath(segments)), first); } catch { setError(true); }
          }}>{getVectorPathOperationsCopy(locale).reverse}</button>
          <label>{copy.pointKind}<select value={selected.point}
            onChange={event => setSelected({ ...selected, point: event.target.value as EffectHandle['point'] })}>
            <option value="end">{copy.anchorPoint}</option>
            {part.x1 !== undefined ? <option value="control1">{copy.handleOne}</option> : null}
            {part.x2 !== undefined ? <option value="control2">{copy.handleTwo}</option> : null}
          </select></label>
          <div>{copy.localPoint}</div>
          <div className="vector-property-grid">
            {(['x', 'y'] as const).map(axis => <label key={axis}>{axis.toUpperCase()}
              <VectorCoordinate value={point[axis]} onEdit={value => {
                try { record(moveEffectPoint(segments, matrix, selected, world({ ...point, [axis]: value }), false)); }
                catch { setError(true); }
              }} />
            </label>)}
          </div>
        </fieldset>
        {error || failed ? <p role="alert">{copy.invalid}</p> : null}
      </aside>
    </div>
  </section>;
}
