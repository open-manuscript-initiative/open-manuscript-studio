import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { getVectorEditingCopy } from '../i18n/vectorEditing';
import { getVectorPathOperationsCopy, vectorPathOperationError } from '../i18n/vectorPathOperations';
import { applyVectorDocumentEdit, type VectorDocumentEdit } from '../services/vectorDocumentEditing';
import { collectVectorSnapTargets, snapVectorPoint, type VectorPoint } from '../services/vectorDrawingTools';
import { closestEndpoints, locatePathPoint, pathCut, type CanvasPath, type EndpointPair, type PathPosition } from '../services/vectorPathCanvas';
import { applyVectorPathOperation, type VectorPathEndpoint, type VectorPathOperation } from '../services/vectorPathOperations';
import { VectorCanvasStage, VectorCanvasZoom, type VectorCanvasProps } from './VectorCanvasStage';

export interface PathSession {
  effect: 'path'; source: string; paths: CanvasPath[]; endpoints: EndpointPair; nodeIndex: number;
}
type Edit = VectorPathOperation | Extract<VectorDocumentEdit, { type: 'insert-node' }>;
type Preview = { edit: Edit; svg: string; url: string } | { edit: Edit; error: unknown };
const colors = ['#1555a4', '#b13b05'];
const rounded = (n: number) => Number(n.toFixed(5));

function usePathPreview(source: string, paths: CanvasPath[], edit: Edit | null) {
  const [result, setResult] = useState<Preview>();
  useEffect(() => {
    if (!edit) return;
    const controller = new AbortController(), { signal } = controller;
    let url: string | undefined;
    const timer = setTimeout(async () => {
      try {
        const svg = edit.type === 'insert-node' ? applyVectorDocumentEdit(source, edit)
          : await applyVectorPathOperation(source, paths.map(path => path.id), edit, { signal });
        if (signal.aborted) return;
        url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        setResult({ edit, svg, url });
      } catch (error) { if (!signal.aborted) setResult({ edit, error }); }
    }, 100);
    return () => { clearTimeout(timer); controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [source, paths, edit]);
  // Never apply the previous result while a different edit is being computed.
  return result?.edit === edit ? result : undefined;
}

export function VectorPathCanvas({ session, view, locale, zoom, setZoom, grid, guides, originalUrl,
  snapping, snapObjects, snapNodes, onExit }: Omit<VectorCanvasProps, 'onExit'> & {
    session: PathSession; originalUrl: string; onExit(svg?: string, insertedNode?: number): void;
  }) {
  const { paths } = session, first = paths[0]!, second = paths[1];
  const copy = getVectorPathOperationsCopy(locale), editor = getVectorEditingCopy(locale);
  const title = second ? copy.joinCanvas : copy.cutCanvas;
  const canvas = useRef<SVGSVGElement>(null);
  const drag = useRef<{ pointer: number; offset: VectorPoint } | null>(null);
  const [pair, setPair] = useState(session.endpoints);
  const [insert, setInsert] = useState(first.compound);
  const [hidden, setHidden] = useState(false);
  const [position, setPosition] = useState<PathPosition>(() => ({
    edge: first.edges.find(e => e.index === session.nodeIndex) ?? first.edges[0]!, fraction: 0.5,
  }));
  const [transient, setTransient] = useState<PathPosition & { snapped?: boolean }>();
  const options = useMemo(() => first.edges.map(item =>
    <option key={item.index} value={item.index}>{item.index} · {item.command}</option>), [first]);
  const [typed, setTyped] = useState<string>();
  const dragging = !!transient;
  const { edge, fraction } = transient ?? position, point = edge.at(fraction);
  const invalid = typed !== undefined && (!typed.trim() || !(Number(typed) >= 0 && Number(typed) <= 100));
  const targets = useMemo(() => !second && snapping.enabled ? collectVectorSnapTargets(view.elements, {
    excludeIds: paths.map(p => p.id), bounds: snapObjects, nodes: snapNodes,
  }) : undefined, [paths, view, snapObjects, snapNodes, second, snapping.enabled]);
  const edit = useMemo<Edit | null>(() => {
    if (dragging || invalid) return null;
    if (second) return { type: 'join', firstEndpoint: pair[0], secondEndpoint: pair[1] };
    if (!insert) return pathCut(first, position);
    if (position.fraction === 0 || position.fraction === 1) return null;
    return { type: 'insert-node', id: first.id, index: position.edge.index, fraction: position.fraction };
  }, [dragging, invalid, second, first, pair, insert, position]);
  const preview = usePathPreview(view.svg, paths, edit);
  const ready = preview && 'svg' in preview ? preview : undefined;
  const unit = Math.max(view.viewBox.width, view.viewBox.height) / (180 * zoom);
  const a = first[pair[0]], b = second?.[pair[1]];
  function apply() {
    if (ready && drag.current === null) onExit(ready.svg, ready.edit.type === 'insert-node' ? ready.edit.index : undefined);
  }
  function locate(event: PointerEvent<SVGElement>) {
    const matrix = canvas.current?.getScreenCTM();
    if (!matrix) return;
    const scaleX = Math.hypot(matrix.a, matrix.b), scaleY = Math.hypot(matrix.c, matrix.d);
    if (!scaleX || !scaleY) return;
    const offset = drag.current?.offset;
    const mouse = new DOMPoint(event.clientX + (offset?.x ?? 0), event.clientY + (offset?.y ?? 0)).matrixTransform(matrix.inverse());
    if (!Number.isFinite(mouse.x) || !Number.isFinite(mouse.y)) return;
    // Magnets guide the hit test only. The new point must stay on the curve.
    if (!snapping.enabled || event.altKey) return locatePathPoint(first, mouse, scaleX, scaleY);
    try {
      const target = snapVectorPoint(mouse, { ...snapping, scaleX, scaleY, targets });
      const hit = locatePathPoint(first, target.point, scaleX, scaleY);
      if (snapNodes) {
        const distance = (p: VectorPoint) => Math.hypot((mouse.x - p.x) * scaleX, (mouse.y - p.y) * scaleY);
        const start = distance(hit.edge.at(0)), end = distance(hit.edge.at(1));
        if (Math.min(start, end) <= snapping.tolerancePx) return { edge: hit.edge, fraction: start < end ? 0 : 1, snapped: true };
      }
      return { ...hit, snapped: target.indicators.length > 0 };
    } catch {
      // Pointer capture can leave the snapping engine's bounded drawing area.
      return locatePathPoint(first, mouse, scaleX, scaleY);
    }
  }
  function start(event: PointerEvent<SVGElement>, handle = false) {
    const root = canvas.current, matrix = root?.getScreenCTM();
    if (event.button !== 0 || drag.current || !root || !matrix) return;
    const hit = handle ? position : locate(event);
    if (!hit) return;
    event.preventDefault(); root.focus({ preventScroll: true });
    const center = new DOMPoint(point.x, point.y).matrixTransform(matrix);
    const offset = handle ? { x: center.x - event.clientX, y: center.y - event.clientY } : { x: 0, y: 0 };
    root.setPointerCapture(event.pointerId); drag.current = { pointer: event.pointerId, offset };
    setTyped(undefined); setTransient(hit);
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    if (event.pointerId === drag.current?.pointer) {
      const hit = locate(event);
      if (hit) setTransient(hit);
    }
  }
  function end(event?: PointerEvent<SVGSVGElement>) {
    const pointer = drag.current?.pointer;
    if (pointer === undefined || (event && pointer !== event.pointerId)) return;
    if (event?.type === 'pointerup') setPosition(locate(event) ?? transient ?? position);
    drag.current = null; setTransient(undefined);
    if (canvas.current?.hasPointerCapture(pointer)) canvas.current.releasePointerCapture(pointer);
  }
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (drag.current !== null) end(); else onExit();
      return;
    }
    if (event.target !== canvas.current || dragging) return;
    if (event.key === 'Enter') { event.preventDefault(); apply(); return; }
    if (second || !['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const sign = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 1;
    const t = fraction + sign * (event.shiftKey ? 0.1 : event.altKey ? 0.001 : 0.01);
    setTyped(undefined); setPosition({ edge, fraction: Math.min(1, Math.max(0, Math.round(t * 1e9) / 1e9)) });
  }
  function choose(i: number, endpoint: VectorPathEndpoint) {
    setPair(current => i === 0 ? [endpoint, current[1]] : [current[0], endpoint]);
  }
  return <section className="vector-editor vector-effect-editor vector-path-editor" aria-label={title} onKeyDown={keyboard}>
    <div className="vector-editor-toolbar">
      <strong>{title}</strong>
      <button type="button" disabled={!ready} onClick={apply}>{copy.applyCanvas}</button>
      <button type="button" onClick={() => onExit()}>{copy.cancelCanvas}</button>
      <VectorCanvasZoom locale={locale} zoom={zoom} setZoom={setZoom} disabled={dragging} />
    </div>
    <p className="image-editor-hint">{second ? copy.joinHelp : copy.cutHelp}</p>
    <div className="vector-editor-workspace">
      <VectorCanvasStage canvas={canvas} view={view} locale={locale} grid={hidden ? { x: [], y: [] } : grid}
        guides={hidden ? [] : guides} zoom={zoom} url={ready?.url ?? originalUrl} snapped={transient?.snapped ? point : null} move={move} end={end}>
        {!hidden && <>
          {paths.map((path, i) => <g key={path.id} transform={path.transform} fill="none" pointerEvents="none">
            <path d={path.d} stroke="white" strokeWidth="4" vectorEffect="non-scaling-stroke" />
            <path d={path.d} stroke={colors[i]} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            {!second && <>
              <path d={edge.d} stroke="#b13b05" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
              <path d={path.d} stroke="transparent" strokeWidth="20" vectorEffect="non-scaling-stroke"
                pointerEvents="stroke" cursor="crosshair" onPointerDown={start} />
            </>}
          </g>)}
          {b ? <>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="white" strokeWidth="4" vectorEffect="non-scaling-stroke" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#27364d" strokeDasharray="5 3" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            {paths.map((path, i) => (['start', 'end'] as const).map(endpoint => {
              const p = path[endpoint], selected = pair[i] === endpoint, r = unit * 1.8;
              return <g key={path.id + endpoint} data-path-endpoint={path.id + '-' + endpoint} cursor="pointer"
                transform={'translate(' + p.x + ' ' + p.y + ')'} stroke={colors[i]} fill={selected ? colors[i] : 'white'}
                strokeWidth={unit * 0.6} onClick={() => { choose(i, endpoint); canvas.current?.focus({ preventScroll: true }); }}>
                <title>{path.id + ' · ' + copy[endpoint]}</title>
                {selected && <circle r={3 * unit} fill="none" stroke="white" strokeWidth={unit} />}
                {endpoint === 'start' ? <rect x={-r} y={-r} width={2 * r} height={2 * r} /> : <circle r={r} />}
                <circle r={r * 2} stroke="transparent" strokeWidth="10" vectorEffect="non-scaling-stroke" fill="transparent" />
              </g>;
            }))}
          </> : <g>
            {[edge.at(0), edge.at(1)].map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={unit * 1.25} className="vector-node" pointerEvents="none" />)}
            <circle data-path-position="" cx={point.x} cy={point.y} r={unit * 2.3} fill={insert ? '#1555a4' : '#b13b05'}
              stroke="white" strokeWidth="2" vectorEffect="non-scaling-stroke" cursor="grab" onPointerDown={event => start(event, true)} />
          </g>}
        </>}
      </VectorCanvasStage>
      <aside className="vector-editor-properties" aria-label={editor.properties}>
        <fieldset disabled={dragging}>
          {b && second ? <>
            {paths.map((path, i) => <label key={path.id}>{i ? copy.second : copy.first} ({path.id})
              <select aria-label={i ? copy.second : copy.first} value={pair[i]} onChange={event => choose(i, event.target.value as VectorPathEndpoint)}>
                <option value="start">{copy.start}</option><option value="end">{copy.end}</option>
              </select>
            </label>)}
            <button type="button" onClick={() => setPair(closestEndpoints(first, second))}>{copy.nearest}</button>
            <output>{copy.gap} {rounded(Math.hypot(a.x - b.x, a.y - b.y))}</output>
            <p className="image-editor-hint">{copy.joinHint}</p>
          </> : <>
            <div className="vector-editor-toolbar">
              <button type="button" disabled={first.compound} aria-pressed={!insert} onClick={() => setInsert(false)}>{copy.cut}</button>
              <button type="button" aria-pressed={insert} onClick={() => setInsert(true)}>{editor.insertNode}</button>
            </div>
            <label>{copy.segment}<select value={edge.index} onChange={event => {
              setTyped(undefined); setPosition({ edge: first.edges.find(item => item.index === Number(event.target.value))!, fraction });
            }}>
              {options}
            </select></label>
            <label>{copy.parameter}<input type="number" min="0" max="100" step="any" value={typed ?? rounded(fraction * 100)}
              aria-invalid={invalid} onChange={event => {
                const percent = event.target.valueAsNumber;
                setTyped(event.target.value);
                if (percent >= 0 && percent <= 100) setPosition({ edge, fraction: percent / 100 });
              }} onBlur={() => { if (!invalid) setTyped(undefined); }} /></label>
            <input type="range" aria-label={copy.parameter} min="0" max="100" step="0.1" value={fraction * 100}
              onChange={event => { setTyped(undefined); setPosition({ edge, fraction: event.target.valueAsNumber / 100 }); }} />
            <output>X {rounded(point.x)} · Y {rounded(point.y)}</output>
            <p className="image-editor-hint">{first.compound ? copy.compound : copy.splitHint}</p>
          </>}
          <label className="vector-checkbox"><input type="checkbox" checked={hidden} onChange={event => setHidden(event.target.checked)} />{copy.previewOnly}</label>
        </fieldset>
        {!dragging && !ready && (preview && 'error' in preview
          ? <p role="alert" className="image-editor-error">{vectorPathOperationError(preview.error, copy)}</p>
          : <p role="status">{edit ? copy.processing : invalid ? copy.invalid : insert ? copy.interior : copy.contour}</p>)}
      </aside>
    </div>
  </section>;
}
