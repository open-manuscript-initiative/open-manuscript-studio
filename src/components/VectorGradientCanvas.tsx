import { GradientSwatches } from './PublicationSwatches';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { getVectorDefinitionsCopy } from '../i18n/vectorDefinitions';
import { checkedGradient, reverseVectorGradient, type VectorDefinitionEdit, type VectorGradient, type VectorGradientStop } from '../services/vectorDefinitions';
import { collectVectorSnapTargets, snapVectorPoint, type VectorPoint } from '../services/vectorDrawingTools';
import { changeGradientStop, gradientGeometry, gradientOffset, moveGradientHandle,
  type GradientHandle, type GradientSpace } from '../services/vectorGradientGeometry';
import { VectorCanvasStage, VectorCanvasZoom, VectorCoordinate, useVectorPreview, type VectorCanvasProps } from './VectorCanvasStage';
import { hexColor, interpolatedStop } from './vectorGradientColor';

export interface GradientPanel {
  source: string; id: string; paint: 'fill' | 'stroke'; gradientId: string; gradient: VectorGradient;
}
export interface GradientSession extends GradientPanel { effect: 'gradient'; space: GradientSpace }
type Selection = GradientHandle | number;
interface Drag {
  pointer: number; capture: SVGElement; handle: Selection | 'move'; start: VectorPoint; origin: VectorPoint;
  clientX: number; clientY: number; moved: boolean;
  base: VectorGradient; screenToWorld: DOMMatrix;
}
type Entry = { gradient: VectorGradient; selected: Selection };
const rounded = (n: number) => Number(n.toFixed(8));
const at = (a: VectorPoint, b: VectorPoint, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

export function VectorGradientCanvas({ session, view, locale, zoom, setZoom, grid, guides,
  snapping, snapObjects, snapNodes, onExit }: VectorCanvasProps & { session: GradientSession }) {
  const copy = getVectorDefinitionsCopy(locale);
  const { space, paint, id } = session;
  const [history, setHistory] = useState<{ past: Entry[]; current: Entry; future: Entry[] }>(() => ({
    past: [], current: { gradient: checkedGradient(session.gradient), selected: session.gradient.kind === 'linear' ? 'start' : 'centre' }, future: [],
  }));
  const [transient, setTransient] = useState<VectorGradient>();
  const [error, setError] = useState(false);
  const [snapped, setSnapped] = useState<VectorPoint | null>(null);
  const canvas = useRef<SVGSVGElement>(null), drag = useRef<Drag | null>(null);
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const targets = useMemo(() => collectVectorSnapTargets(view.elements, { bounds: snapObjects, nodes: snapNodes }),
    [view, snapObjects, snapNodes]);
  const { selected } = history.current;
  const g = transient ?? history.current.gradient, dragging = !!transient;
  const command = useMemo<VectorDefinitionEdit>(() => ({ type: 'gradient', ids: [id], paint, gradient: g }), [g, id, paint]);
  const { preview, failed } = useVectorPreview(view.svg, command);
  const ready = !dragging && !error && !failed && preview?.command === command;
  const geometry = useMemo(() => gradientGeometry(space, g), [space, g]);
  const [a, b] = geometry.axis, dx = b.x - a.x, dy = b.y - a.y, span = Math.hypot(dx, dy);
  const box = view.viewBox, unit = Math.max(box.width, box.height) / (180 * zoom);
  const point = typeof selected === 'number' ? undefined : geometry.handles[selected];
  const stop = typeof selected === 'number' ? g.stops[selected] : undefined;
  const labels = { start: copy.gradientStart, end: copy.gradientEnd, focus: copy.gradientFocus, centre: copy.gradientCentre,
    radius: copy.outerRadius, inner: copy.innerRadius };
  const handles = Object.keys(geometry.handles) as GradientHandle[];
  const primary = g.kind === 'linear' ? 'start' : 'centre';
  useEffect(() => { canvas.current?.focus({ preventScroll: true }); }, []);

  function select(next: Selection) {
    setError(false);
    setHistory(h => ({ ...h, current: { ...h.current, selected: next } }));
  }
  function record(update: () => VectorGradient, next = selected) {
    try {
      const gradient = update();
      gradientGeometry(space, gradient);
      setError(false);
      setHistory(h => JSON.stringify(h.current.gradient) === JSON.stringify(gradient)
        ? { ...h, current: { gradient: h.current.gradient, selected: next } }
        : { past: [h.current, ...h.past].slice(0, 40), current: { gradient, selected: next }, future: [] });
    } catch { setError(true); }
  }
  function step(redo: boolean) {
    if (dragging) return;
    setError(false);
    setHistory(({ past, current, future }) => {
      if (redo && future.length) return { past: [current, ...past], current: future[0]!, future: future.slice(1) };
      if (!redo && past.length) return { past: past.slice(1), current: past[0]!, future: [current, ...future] };
      return { past, current, future };
    });
  }
  function adjustStop(patch: Partial<VectorGradientStop>) {
    if (typeof selected === 'number') record(() => changeGradientStop(g, selected, patch));
  }
  function insert(offset?: number) {
    if (drag.current || g.stops.length >= 32) return;
    if (offset === undefined) {
      const positions = [0, ...g.stops.map(s => s.offset), 1];
      let gap = -1;
      for (let i = 1; i < positions.length; i++) {
        const size = positions[i]! - positions[i - 1]!;
        if (size > gap) { gap = size; offset = positions[i]! - size / 2; }
      }
    }
    const position = rounded(offset!);
    const index = g.stops.filter(s => s.offset <= position).length;
    const stops = g.stops.slice();
    stops.splice(index, 0, interpolatedStop(stops, position));
    record(() => checkedGradient({ ...g, stops }), index);
  }
  function remove() {
    if (typeof selected !== 'number' || g.stops.length <= 2 || dragging) return;
    record(() => ({ ...g, stops: g.stops.filter((_s, i) => i !== selected) }), Math.min(selected, g.stops.length - 2));
  }
  function start(event: PointerEvent<SVGElement>, handle: Drag['handle']) {
    const root = canvas.current, screen = root?.getScreenCTM();
    if (!root || !screen || event.button !== 0 || drag.current) return;
    event.preventDefault(); event.stopPropagation();
    root.focus({ preventScroll: true });
    const screenToWorld = screen.inverse();
    const start = new DOMPoint(event.clientX, event.clientY).matrixTransform(screenToWorld);
    const item = handle === 'move' ? primary : handle;
    const origin = typeof item === 'number' ? at(a, b, g.stops[item]!.offset) : geometry.handles[item]!;
    if (handle !== 'move') lastTap.current = null;
    drag.current = { pointer: event.pointerId, capture: event.currentTarget, handle, base: g, origin, start, screenToWorld,
      clientX: event.clientX, clientY: event.clientY, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId); select(item); setTransient(g);
  }
  function candidate(event: PointerEvent<SVGSVGElement>, current: Drag) {
    if (current.handle === 'move' && !current.moved &&
        Math.hypot(event.clientX - current.clientX, event.clientY - current.clientY) < 2) return current.base;
    current.moved = true;
    const mouse = new DOMPoint(event.clientX, event.clientY).matrixTransform(current.screenToWorld);
    const { handle, base, origin, start } = current;
    const destination = { x: origin.x + (mouse.x - start.x), y: origin.y + (mouse.y - start.y) };
    setSnapped(null);
    if (mouse.x === start.x && mouse.y === start.y) return base;
    if (typeof handle === 'number') {
      const offset = gradientOffset(geometry.axis, destination);
      return changeGradientStop(base, handle, { offset: rounded(offset) });
    }
    const screen = canvas.current!.getScreenCTM()!;
    const result = snapVectorPoint(destination, { ...snapping, targets, bypass: event.altKey,
      scaleX: Math.hypot(screen.a, screen.b), scaleY: Math.hypot(screen.c, screen.d) });
    if (result.indicators.length) setSnapped(result.point);
    return moveGradientHandle(space, base, handle, result.point);
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    if (current?.pointer !== event.pointerId) return;
    try { setTransient(candidate(event, current)); setError(false); } catch { setError(true); }
  }
  function end(event?: PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    if (!current || (event && current.pointer !== event.pointerId)) return;
    drag.current = null;
    const previous = lastTap.current;
    lastTap.current = null;
    if (event?.type === 'pointerup') {
      record(() => candidate(event, current), current.handle === 'move' ? primary : current.handle);
      // A captured touch or pen can produce two individual clicks without
      // a dblclick event. Only stationary taps on the axis may insert a stop.
      if (current.handle === 'move' && !current.moved && span > 1e-9) {
        const { clientX: x, clientY: y, timeStamp: time } = event;
        if (previous && time - previous.time < 450 && Math.hypot(previous.x - x, previous.y - y) < 5)
          insert(gradientOffset(geometry.axis, current.start));
        else lastTap.current = { time, x, y };
      }
    } else setError(false);
    setTransient(undefined); setSnapped(null);
    if (current.capture.hasPointerCapture(current.pointer)) current.capture.releasePointerCapture(current.pointer);
  }
  const radius = g.kind === 'radial' && (selected === 'radius' || selected === 'inner')
    ? { value: String(selected === 'radius' ? g.r : g.fr), field: selected === 'radius' ? 'r' : 'fr', label: labels[selected] }
    : undefined;
  const radiusUnit = /[a-z%]+$/i.exec(radius?.value ?? '')?.[0] ?? '';
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (drag.current) end(); else onExit();
      return;
    }
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || dragging) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
      event.preventDefault(); event.stopPropagation(); step(key === 'y' || event.shiftKey); return;
    }
    if (event.target !== canvas.current) return;
    if (key === 'enter' && ready) { event.preventDefault(); onExit(preview.svg); return; }
    if (key === 'delete' || key === 'backspace') { event.preventDefault(); remove(); return; }
    if (!['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) return;
    event.preventDefault(); event.stopPropagation();
    const delta = (event.shiftKey ? 10 : 1) * (key === 'arrowleft' || key === 'arrowup' ? -1 : 1);
    if (stop) adjustStop({ offset: rounded(stop.offset + delta / 100) });
    else if (radius) {
      // The radius fields follow their original unit. With a normalized
      // object box, one key step is one percent of that box.
      const amount = !radiusUnit && g.units === 'objectBoundingBox' ? delta / 100 : delta;
      record(() => checkedGradient({ ...g, [radius.field]: rounded(Number.parseFloat(radius.value) + amount) + radiusUnit }));
    } else if (point && typeof selected !== 'number') {
      const axis = key === 'arrowleft' || key === 'arrowright' ? 'x' : 'y';
      record(() => moveGradientHandle(space, g, selected, { ...point, [axis]: point[axis] + delta }));
    }
  }

  // Put the swatches beside the line so terminal stops never cover the
  // geometry handles. Prefer the side facing into the drawing.
  const normal = span ? { x: -dy / span, y: dx / span } : { x: 0, y: 1 };
  const side = normal.x * (box.x + box.width / 2 - a.x) + normal.y * (box.y + box.height / 2 - a.y) >= 0 ? 1 : -1;
  const title = copy.gradientCanvas + ' · ' + copy[paint];
  return <section className="vector-editor vector-effect-editor vector-gradient-editor" aria-label={title} onKeyDown={keyboard}>
    <div className="vector-editor-toolbar">
      <strong>{title}</strong>
      <button type="button" disabled={!ready} onClick={() => ready && onExit(preview.svg)}>{copy.applyGradient}</button>
      <button type="button" onClick={() => onExit()}>{copy.cancelGradient}</button>
      <button type="button" disabled={dragging || !history.past.length} onClick={() => step(false)}>{copy.undoGradient}</button>
      <button type="button" disabled={dragging || !history.future.length} onClick={() => step(true)}>{copy.redoGradient}</button>
      <VectorCanvasZoom locale={locale} zoom={zoom} setZoom={setZoom} disabled={dragging} />
    </div>
    <p className="image-editor-hint">{copy.gradientHelp} {g.kind === 'radial' && copy.radialHelp}</p>
    <div className="vector-editor-workspace">
      <VectorCanvasStage canvas={canvas} view={view} locale={locale} grid={grid} guides={guides}
        zoom={zoom} url={preview?.url} snapped={snapped} move={move} end={end}>
        <g transform={'matrix(' + space.matrix.join(' ') + ')'} pointerEvents="none">
          {geometry.circles.map((circle, i) => <circle key={i} cx={circle.x} cy={circle.y} r={circle.r}
            vectorEffect="non-scaling-stroke" fill="none" stroke="#1b5b95" strokeWidth="1.5" strokeDasharray="5 3" />)}
        </g>
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="white" strokeWidth="4" vectorEffect="non-scaling-stroke" />
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#164779" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        <line data-gradient-axis="" x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth="14"
          vectorEffect="non-scaling-stroke" cursor="move" onPointerDown={event => start(event, 'move')} />
        {g.stops.map((s, index) => {
          const spot = at(a, b, s.offset), x = spot.x + side * normal.x * unit * 6, y = spot.y + side * normal.y * unit * 6;
          return <g key={index}>
            <line x1={spot.x} y1={spot.y} x2={x} y2={y} stroke="#164779" pointerEvents="none" vectorEffect="non-scaling-stroke" />
            <circle cx={x} cy={y} r={unit * 2.45} fill="white" stroke={selected === index ? '#0077cc' : '#173451'}
              strokeWidth={selected === index ? 3 : 1} pointerEvents="none" vectorEffect="non-scaling-stroke" />
            <circle data-gradient-stop={index} cx={x} cy={y} r={unit * 2} fill={s.color} fillOpacity={s.opacity}
              stroke="transparent" strokeWidth="8" vectorEffect="non-scaling-stroke" pointerEvents="all" cursor="grab" onPointerDown={event => start(event, index)}>
              <title>{copy.selectedStop} {index + 1} · {rounded(s.offset * 100)}%</title>
            </circle>
          </g>;
        })}
        {handles.map(handle => {
          const pos = geometry.handles[handle]!;
          if (handle === 'inner' && !geometry.circles[1]!.r && selected !== 'inner') return null;
          return <circle key={handle} data-gradient-handle={handle} cx={pos.x} cy={pos.y}
            r={unit * (handle === 'centre' ? 3.1 : handle === 'focus' ? 1.45 : 2)}
            stroke={selected === handle ? '#0077cc' : '#163d67'} strokeWidth={selected === handle ? 3 : 1.5}
            fill={handle === 'focus' ? '#ffd06e' : 'white'} vectorEffect="non-scaling-stroke"
            cursor="grab" onPointerDown={event => start(event, handle)}><title>{labels[handle]}</title></circle>;
        })}
      </VectorCanvasStage>
      <aside className="vector-editor-properties">
        <fieldset disabled={dragging}>
          <label>{copy.gradientHandle}<select value={point ? selected : ''} onChange={event => select(event.target.value as GradientHandle)}>
            <option value="" disabled>—</option>
            {handles.map(handle => <option key={handle} value={handle}>{labels[handle]}</option>)}
          </select></label>
          {radius ? <label>{radius.label}{radiusUnit ? ' (' + radiusUnit + ')' : ''}
            <VectorCoordinate value={Number.parseFloat(radius.value)} onEdit={value =>
              record(() => checkedGradient({ ...g, [radius.field]: value + radiusUnit }))} />
          </label> : point && typeof selected !== 'number' ? <div>
            <div>{copy.canvasPoint}</div>
            <div className="vector-property-grid">
              {(['x', 'y'] as const).map(axis => <label key={axis}>{axis.toUpperCase()}
                <VectorCoordinate value={point[axis]} onEdit={value =>
                  record(() => moveGradientHandle(space, g, selected, { ...point, [axis]: value }))} />
              </label>)}
            </div>
          </div> : null}
          <div className="vector-gradient-strip"><div style={{ backgroundImage: 'linear-gradient(to right, ' +
            g.stops.map(s => 'color-mix(in srgb, ' + s.color + ' ' + (s.opacity * 100) + '%, transparent) ' +
              (s.offset * 100) + '%').join(', ') + ')' }} /></div>
          <label>{copy.selectedStop}<select value={stop ? selected : ''} onChange={event => select(Number(event.target.value))}>
            <option value="" disabled>—</option>
            {g.stops.map((item, index) => <option key={index} value={index}>{index + 1} · {rounded(item.offset * 100)}% · {item.color}</option>)}
          </select></label>
          {stop ? <div className="vector-gradient-stop">
            <label>{copy.stopColor}<input type="color" value={hexColor(stop.color)}
              onChange={event => adjustStop({ color: event.target.value })} /></label>
            <GradientSwatches locale={locale} onPick={color => adjustStop({ color })} />
            <label>{copy.stopPosition}<VectorCoordinate value={stop.offset * 100} onEdit={value => adjustStop({ offset: value / 100 })} /></label>
            <label>{copy.stopOpacity}<VectorCoordinate value={stop.opacity * 100} onEdit={value => adjustStop({ opacity: value / 100 })} /></label>
            <button type="button" disabled={g.stops.length <= 2} onClick={remove}>{copy.removeStop}</button>
          </div> : null}
          <div className="vector-editor-toolbar">
            <button type="button" disabled={g.stops.length >= 32} onClick={() => insert()}>{copy.addStop}</button>
            <button type="button" onClick={() => record(() => reverseVectorGradient(g),
              typeof selected === 'number' ? g.stops.length - 1 - selected : selected)}>{copy.reverseStops}</button>
          </div>
        </fieldset>
        {error || failed ? <p role="alert">{copy.invalid}</p> : null}
      </aside>
    </div>
  </section>;
}
