import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  applyVectorDocumentEdit, inspectVectorDocument, invertVectorMatrix, readVectorPath,
  serializeVectorPath, transformVectorPoint,
  type VectorBounds, type VectorDocumentEdit, type VectorElementInfo, type VectorPathSegment,
} from '../services/vectorDocumentEditing';
import { getVectorEditingCopy } from '../i18n/vectorEditing';
import './vector-artwork-editor.css';

type Point = { x: number; y: number };
type Tool = 'select' | 'nodes' | 'pen' | 'freehand';
type Handle = { index: number; point: 'end' | 'control1' | 'control2' };
interface Gesture {
  pointerId: number; start: Point; base: string; output: string;
  ids: string[]; element?: VectorElementInfo; handle?: Handle; points?: Point[];
}
interface Props {
  value: string; locale: string; disabled: boolean;
  onChange(svg: string, group?: string | null): void;
  onEndGroup(): void; onPendingChange(pending: boolean): void;
}

/** SVG is displayed in an isolated image. Only our own controls enter the page DOM. */
export function VectorArtworkEditor({ value, locale, disabled, onChange, onEndGroup, onPendingChange }: Props) {
  const copy = getVectorEditingCopy(locale);
  const [tool, setTool] = useState<Tool>('select');
  const [selected, setSelected] = useState<string[]>([]);
  const [nodeIndex, setNodeIndex] = useState(0);
  const [draft, setDraft] = useState<string | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [dragging, setDragging] = useState(false);
  const [operation, setOperation] = useState<'font' | 'boolean' | null>(null);
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const [zoom, setZoom] = useState(1);
  const [angle, setAngle] = useState(0);
  const [font, setFont] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [pathData, setPathData] = useState('');
  const overlay = useRef<SVGSVGElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pendingController = useRef<AbortController | null>(null);
  const fontReadGeneration = useRef(0);
  const valueRef = useRef(value), disabledRef = useRef(disabled);
  valueRef.current = value; disabledRef.current = disabled;
  const inspection = useMemo(() => {
    try { return { view: inspectVectorDocument(draft ?? value), error: '' }; }
    catch { return { view: null, error: copy.unsupportedEdit }; }
  }, [draft, value, copy.unsupportedEdit]);
  const view = inspection.view;
  const picked = selectionRoots(view?.elements ?? [], selected);
  const first = picked.length === 1 ? picked[0] : undefined;
  const bounds = combinedBounds(picked);
  const node = first?.path?.[nodeIndex];
  const pathLength = first?.path?.length;
  const waiting = operation !== null;
  const blocked = disabled || waiting || dragging || points.length > 0;
  const pending = dragging || waiting || points.length > 0;

  useEffect(() => { onPendingChange(pending); return () => onPendingChange(false); }, [pending, onPendingChange]);
  useEffect(() => () => { pendingController.current?.abort(); fontReadGeneration.current++; }, []);
  useEffect(() => {
    if (!view) { setUrl(''); return; }
    const next = URL.createObjectURL(new Blob([view.svg], { type: 'image/svg+xml' }));
    setUrl(next); return () => URL.revokeObjectURL(next);
  }, [view]);
  useEffect(() => {
    setPathData(first?.attributes.d ?? '');
    if (pathLength !== undefined && nodeIndex >= pathLength) setNodeIndex(Math.max(0, pathLength - 1));
  }, [first?.attributes.d, first?.id, pathLength, nodeIndex]);
  useEffect(() => {
    if (!disabled) return;
    pendingController.current?.abort(); gesture.current = null;
    fontReadGeneration.current++;
    setDraft(null); setPoints([]); setDragging(false); setOperation(null);
  }, [disabled]);

  function report(failure: unknown) {
    const code = failure && typeof failure === 'object' && 'code' in failure ? failure.code : '';
    setError(code === 'unsupported-source' ? copy.unsupportedEdit : copy.error);
  }
  function commit(command: VectorDocumentEdit, group: string | null = null) {
    if (!view || blocked) return;
    try {
      const svg = applyVectorDocumentEdit(view.svg, command);
      const next = inspectVectorDocument(svg);
      if (command.type === 'add' || command.type === 'duplicate' || command.type === 'group') {
        const previous = new Set(view.elements.map(element => element.id));
        const created = next.elements.filter(element => !previous.has(element.id));
        setSelected(command.type === 'group' ? created.filter(element => element.tag === 'g').map(element => element.id)
          : created.filter(element => !created.some(parent => parent.id === element.parentId)).map(element => element.id));
      } else setSelected(current => current.filter(id => next.elements.some(element => element.id === id)));
      onChange(svg, group); setError('');
    } catch (failure) { report(failure); }
  }
  function choose(id: string, additive = false) {
    if (blocked) return;
    setSelected(current => additive ? current.includes(id) ? current.filter(value => value !== id) : [...current, id] : [id]);
    setNodeIndex(0); setError(''); onEndGroup();
  }
  function pointAt(clientX: number, clientY: number): Point | null {
    const matrix = overlay.current?.getScreenCTM();
    if (!matrix) return null;
    try {
      const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
      return Number.isFinite(point.x) && Number.isFinite(point.y) ? { x: point.x, y: point.y } : null;
    } catch { return null; }
  }
  function start(event: PointerEvent<SVGSVGElement>, handle?: Handle) {
    if (!view || disabled || waiting || event.button !== 0) return;
    const point = pointAt(event.clientX, event.clientY);
    if (!point) return;
    event.preventDefault(); event.stopPropagation();
    overlay.current?.focus();
    if (tool === 'pen') {
      if (points.length < 4000) setPoints(current => [...current, point]);
      return;
    }
    if (tool === 'freehand') {
      gesture.current = { pointerId: event.pointerId, start: point, base: view.svg, output: view.svg, ids: [], points: [point] };
      setPoints([point]); setDragging(true); overlay.current?.setPointerCapture(event.pointerId); return;
    }
    let ids = selected;
    if (handle && first?.path) setNodeIndex(handle.index);
    else {
      const tolerance = Math.max(view.viewBox.width, view.viewBox.height) / 180;
      const hit = [...view.elements].reverse().find(element => {
        const b = element.bounds;
        return point.x >= b.x - tolerance && point.x <= b.x + b.width + tolerance
          && point.y >= b.y - tolerance && point.y <= b.y + b.height + tolerance;
      });
      if (!hit) { if (!event.shiftKey && !event.ctrlKey && !event.metaKey) setSelected([]); return; }
      if (event.shiftKey || event.ctrlKey || event.metaKey) { choose(hit.id, true); return; }
      ids = selected.includes(hit.id) ? selected : [hit.id];
      setSelected(ids); setNodeIndex(0);
    }
    if (!ids.length) return;
    gesture.current = { pointerId: event.pointerId, start: point, base: view.svg, output: view.svg,
      ids, ...(handle && first ? { handle, element: first } : {}) };
    setDragging(true); onEndGroup(); overlay.current?.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const current = gesture.current, point = pointAt(event.clientX, event.clientY);
    if (!current || current.pointerId !== event.pointerId || !point || disabled) return;
    try {
      if (current.points) {
        const previous = current.points.at(-1)!;
        if (current.points.length < 4000 && Math.hypot(point.x - previous.x, point.y - previous.y) > 0.5) {
          current.points.push(point); setPoints([...current.points]);
        }
      } else {
        const local = current.handle && current.element ? transformVectorPoint(invertVectorMatrix(current.element.matrix), point.x, point.y) : point;
        current.output = applyVectorDocumentEdit(current.base, current.handle && current.element
          ? { type: 'path-node', id: current.element.id, ...current.handle, ...local }
          : { type: 'transform', ids: current.ids, translateX: point.x - current.start.x, translateY: point.y - current.start.y });
        setDraft(current.output);
      }
    } catch (failure) { report(failure); }
  }
  function finish(event: PointerEvent<SVGSVGElement>, cancel = false) {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    gesture.current = null;
    if (!cancel && !disabled && current.points && current.points.length > 1) finishDrawing(false, current.points, current.base);
    else if (!cancel && !disabled && current.output !== current.base) onChange(current.output);
    setDraft(null); setPoints([]); setDragging(false); onEndGroup();
    if (overlay.current?.hasPointerCapture(event.pointerId)) overlay.current.releasePointerCapture(event.pointerId);
  }
  function finishDrawing(close: boolean, vertices = points, base = view?.svg) {
    if (!base || disabled || vertices.length < 2) return;
    try {
      const path: VectorPathSegment[] = vertices.map((point, index) => ({ command: index === 0 ? 'M' : 'L', ...point }));
      if (close) path.push({ command: 'Z' });
      const svg = applyVectorDocumentEdit(base, { type: 'add', kind: 'path', attributes: {
        d: serializeVectorPath(path), fill: close ? '#99b9e8' : 'none', stroke: '#243c5a', 'stroke-width': 2,
      } });
      const previous = new Set(inspectVectorDocument(base).elements.map(element => element.id));
      setSelected(inspectVectorDocument(svg).elements.filter(element => !previous.has(element.id)).map(element => element.id));
      setPoints([]); setTool('nodes'); onChange(svg); onEndGroup(); setError('');
    } catch (failure) { report(failure); }
  }
  function add(kind: 'rect' | 'ellipse' | 'line' | 'text') {
    if (!view) return;
    const b = view.viewBox, x = b.x + b.width / 4, y = b.y + b.height / 4, width = b.width / 3, height = b.height / 3;
    const attributes: Record<string, string | number | null> = kind === 'ellipse' ? { cx: x + width / 2, cy: y + height / 2, rx: width / 2, ry: height / 2 }
      : kind === 'line' ? { x1: x, y1: y, x2: x + width, y2: y + height }
      : kind === 'text' ? { x, y: y + height / 2, 'font-size': Math.max(12, b.height / 8), 'font-family': 'serif' }
      : { x, y, width, height };
    commit({ type: 'add', kind, attributes: { ...attributes, fill: kind === 'line' ? 'none' : kind === 'text' ? '#243c5a' : '#99b9e8',
      stroke: kind === 'text' ? 'none' : '#243c5a', 'stroke-width': 2 }, ...(kind === 'text' ? { text: copy.textSample } : {}) });
    setTool('select');
  }
  function attr(name: string, value: string | number) {
    if (!view || blocked || !picked.length) return;
    try {
      let next = view.svg;
      for (const element of picked) next = applyVectorDocumentEdit(next, { type: 'attributes', id: element.id, attributes: { [name]: value } });
      onChange(next, `vector-attribute-${selected.join(',')}-${name}`); setError('');
    } catch (failure) { report(failure); }
  }
  function resize(axis: 'x' | 'y' | 'width' | 'height', value: number) {
    if (!bounds) return;
    if (axis === 'x' || axis === 'y') commit({ type: 'transform', ids: selected,
      translateX: axis === 'x' ? value - bounds.x : 0, translateY: axis === 'y' ? value - bounds.y : 0 }, `vector-${axis}`);
    else if (bounds[axis] > 0 && value > 0) commit({ type: 'transform', ids: selected, centerX: bounds.x, centerY: bounds.y,
      scaleX: axis === 'width' ? value / bounds.width : 1, scaleY: axis === 'height' ? value / bounds.height : 1 }, `vector-${axis}`);
  }
  function align(axis: 'x' | 'y', fraction: number, distribute = false) {
    if (!view || !bounds || picked.length < (distribute ? 3 : 2) || blocked) return;
    try {
      let next = view.svg;
      const extent = axis === 'x' ? 'width' : 'height';
      const sorted = [...picked].sort((a, b) => a.bounds[axis] + a.bounds[extent] / 2 - b.bounds[axis] - b.bounds[extent] / 2);
      const start = sorted[0]!.bounds[axis] + sorted[0]!.bounds[extent] / 2;
      const end = sorted.at(-1)!.bounds[axis] + sorted.at(-1)!.bounds[extent] / 2;
      sorted.forEach((element, index) => {
        const target = distribute ? start + (end - start) * index / (sorted.length - 1) : bounds[axis] + bounds[extent] * fraction;
        const delta = target - element.bounds[axis] - element.bounds[extent] * (distribute ? 0.5 : fraction);
        next = applyVectorDocumentEdit(next, { type: 'transform', ids: [element.id], translateX: axis === 'x' ? delta : 0, translateY: axis === 'y' ? delta : 0 });
      });
      onChange(next); onEndGroup(); setError('');
    } catch (failure) { report(failure); }
  }
  function updateNode(key: keyof VectorPathSegment, value: number | VectorPathSegment['command']) {
    if (!first?.path || !node) return;
    if (typeof value === 'number' && ['x', 'y', 'x1', 'y1', 'x2', 'y2'].includes(key)) {
      const point = key === 'x' || key === 'y' ? 'end' : key === 'x1' || key === 'y1' ? 'control1' : 'control2';
      const x = key.startsWith('x') ? value : point === 'end' ? node.x : point === 'control1' ? node.x1 : node.x2;
      const y = key.startsWith('y') ? value : point === 'end' ? node.y : point === 'control1' ? node.y1 : node.y2;
      if (x !== undefined && y !== undefined) commit({ type: 'path-node', id: first.id, index: nodeIndex, point, x, y },
        `vector-node-${first.id}-${nodeIndex}-${key}`);
      return;
    }
    const segments = first.path.map(segment => ({ ...segment }));
    if (key === 'command') {
      const previous = segments.slice(0, nodeIndex).reverse().find(segment => segment.x !== undefined && segment.y !== undefined);
      const x = node.x ?? 0, y = node.y ?? 0, px = previous?.x ?? x, py = previous?.y ?? y;
      segments[nodeIndex] = { command: value as VectorPathSegment['command'], x, y,
        x1: px + (x - px) / 3, y1: py + (y - py) / 3, x2: px + (x - px) * 2 / 3, y2: py + (y - py) * 2 / 3,
        rx: Math.max(1, Math.abs(x - px) / 2), ry: Math.max(1, Math.abs(y - py) / 2), rotation: 0, largeArc: 0, sweep: 1 };
    } else segments[nodeIndex] = { ...segments[nodeIndex]!, [key]: value };
    commit({ type: 'path', id: first.id, segments }, `vector-node-${first.id}-${nodeIndex}-${key}`);
  }
  async function outline() {
    if (!first || first.tag !== 'text' || !view || blocked) return;
    if (!font) { setError(copy.noFont); return; }
    const source = value, id = first.id, svg = view.svg, controller = new AbortController();
    pendingController.current = controller; setOperation('font'); setError('');
    try {
      const { outlineVectorText } = await import('../services/vectorFontOutlines');
      const result = await outlineVectorText(svg, id, font.bytes, { fileName: font.name, signal: controller.signal });
      if (controller.signal.aborted || disabledRef.current || valueRef.current !== source) return;
      onChange(result.svg); setSelected([id]); setTool('nodes'); onEndGroup();
    } catch (failure) { if (!controller.signal.aborted) { report(failure); setError(copy.outlineUnsupported); } }
    finally { if (!controller.signal.aborted) setOperation(null); }
  }
  async function boolean(operation: 'union' | 'intersection' | 'subtract' | 'exclude') {
    if (!view || blocked || selected.length < 2) return;
    const source = value, svg = view.svg, controller = new AbortController();
    pendingController.current = controller; setOperation('boolean'); setError('');
    try {
      const { applyVectorBoolean } = await import('../services/vectorBooleanOperations');
      const result = await applyVectorBoolean(svg, selected, operation, { signal: controller.signal });
      if (controller.signal.aborted || disabledRef.current || valueRef.current !== source) return;
      onChange(result); setSelected([]); setTool('nodes'); onEndGroup();
    } catch (failure) { if (!controller.signal.aborted) report(failure); }
    finally { if (!controller.signal.aborted) setOperation(null); }
  }
  function keyboard(event: KeyboardEvent<SVGSVGElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); gesture.current = null; setDraft(null); setDragging(false); setPoints([]); return; }
    if (event.key === 'Enter' && points.length > 1) { event.preventDefault(); finishDrawing(false); return; }
    if (blocked) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); commit({ type: 'delete', ids: selected }); return; }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const step = event.shiftKey ? 10 : 1, dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (tool === 'nodes' && first && node?.x !== undefined && node.y !== undefined) commit({ type: 'path-node', id: first.id,
      index: nodeIndex, point: 'end', x: node.x + dx, y: node.y + dy }, 'vector-keyboard-node');
    else commit({ type: 'transform', ids: selected, translateX: dx, translateY: dy }, 'vector-keyboard');
  }

  if (!view) return <p role="alert">{inspection.error}</p>;
  const unit = Math.max(view.viewBox.width, view.viewBox.height) / (180 * zoom);
  const box = view.viewBox;
  const centre = bounds ? { centerX: bounds.x + bounds.width / 2, centerY: bounds.y + bounds.height / 2 } : {};
  const handle = (index: number, point: Handle['point'], x: number, y: number) => {
    if (!first) return null;
    const transformed = transformVectorPoint(first.matrix, x, y);
    return <circle key={`${index}-${point}`} cx={transformed.x} cy={transformed.y} r={unit * (point === 'end' ? 1.25 : 0.9)}
      data-node-index={index} data-node-point={point} className={`vector-node ${point === 'end' ? 'vector-node--end' : 'vector-node--control'} ${nodeIndex === index ? 'is-selected' : ''}`}
      onPointerDown={event => { event.stopPropagation(); start(event as unknown as PointerEvent<SVGSVGElement>, { index, point }); }} />;
  };
  return <section className="vector-editor" aria-label={copy.objects}>
    <div className="vector-editor-toolbar" role="toolbar" aria-label={copy.objects}>
      {(['select', 'nodes', 'pen', 'freehand'] as const).map(item => <button key={item} type="button" disabled={blocked}
        aria-pressed={tool === item} onClick={() => { setTool(item); onEndGroup(); }}>{copy[item]}</button>)}
      {(['rect', 'ellipse', 'line', 'text'] as const).map(kind => <button key={kind} type="button" disabled={blocked} onClick={() => add(kind)}>
        {copy[({ rect: 'addRect', ellipse: 'addEllipse', line: 'addLine', text: 'addText' } as const)[kind]]}</button>)}
      <label className="vector-zoom">{copy.zoom}<select aria-label={copy.zoom} value={zoom} onChange={event => setZoom(Number(event.target.value))}>
        {[0.5, 1, 1.5, 2, 4, 8].map(value => <option key={value} value={value}>{value * 100}%</option>)}
      </select></label>
    </div>
    <p className="image-editor-hint">{tool === 'nodes' ? copy.nodeHint : tool === 'pen' || tool === 'freehand' ? copy.drawHint : copy.selectionHint}</p>
    {points.length ? <div className="vector-editor-toolbar">
      <button type="button" disabled={disabled || dragging || points.length < 2} onClick={() => finishDrawing(false)}>{copy.finishPath}</button>
      <button type="button" disabled={disabled || dragging || points.length < 3} onClick={() => finishDrawing(true)}>{copy.closePath}</button>
      <button type="button" onClick={() => { gesture.current = null; setPoints([]); setDragging(false); setDraft(null); }}>{copy.cancelPath}</button>
    </div> : null}
    {waiting ? <div className="vector-editor-toolbar"><span role="status">{operation === 'font' ? copy.outlining : copy.processing}</span>
      <button type="button" onClick={() => { pendingController.current?.abort(); setOperation(null); }}>{copy.cancelOperation}</button></div> : null}
    <div className="vector-editor-workspace">
      <aside className="vector-editor-elements" aria-label={copy.elements}>
        <h3>{copy.elements}</h3>
        <div className="vector-element-list">
          {view.elements.map(element => <button key={element.id} type="button" data-element-id={element.id}
            aria-pressed={selected.includes(element.id)} disabled={blocked} title={`${element.tag} · ${element.id}`}
            style={{ paddingInlineStart: `${8 + Math.min(element.depth, 12) * 12}px` }}
            onClick={event => choose(element.id, event.ctrlKey || event.metaKey || event.shiftKey)}>
            <span className="vector-element-tag">{element.tag}</span> {element.label || element.id}
          </button>)}
        </div>
      </aside>
      <div className="vector-editor-canvas-scroll">
        <div className="vector-editor-canvas" style={{ width: `${zoom * 100}%`, aspectRatio: `${view.width} / ${view.height}` }}>
          {url ? <img src={url} alt="" draggable={false} /> : null}
          <svg ref={overlay} viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
            preserveAspectRatio={view.preserveAspectRatio ?? 'xMidYMid meet'} tabIndex={0} role="application" aria-label={copy.canvas}
            onPointerDown={event => start(event)} onPointerMove={move} onPointerUp={event => finish(event)}
            onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
            onKeyDown={keyboard} onKeyUp={onEndGroup}>
            {picked.map(element => <rect key={element.id} {...element.bounds} fill="none" className="vector-selection"
              strokeWidth={unit / 3} strokeDasharray={`${unit} ${unit / 2}`} pointerEvents="none" />)}
            {tool === 'nodes' && first?.path ? first.path.flatMap((segment, index) => {
              const items = [];
              if (segment.x !== undefined && segment.y !== undefined) items.push(handle(index, 'end', segment.x, segment.y));
              if (nodeIndex !== index) return items;
              for (const [point, x, y] of [['control1', segment.x1, segment.y1], ['control2', segment.x2, segment.y2]] as const) {
                if (x === undefined || y === undefined) continue;
                const endpoint = point === 'control1' ? first.path!.slice(0, index).reverse().find(item => item.x !== undefined) : segment;
                const start = transformVectorPoint(first.matrix, endpoint?.x ?? segment.x ?? 0, endpoint?.y ?? segment.y ?? 0);
                const end = transformVectorPoint(first.matrix, x, y);
                items.push(<line key={`${index}-${point}-line`} x1={start.x} y1={start.y} x2={end.x} y2={end.y} className="vector-control-line" strokeWidth={unit / 3} pointerEvents="none" />);
                items.push(handle(index, point, x, y));
              }
              return items;
            }) : null}
            {points.length ? <polyline points={points.map(point => `${point.x},${point.y}`).join(' ')} fill="none" stroke="#2671cc" strokeWidth={unit / 2} pointerEvents="none" /> : null}
          </svg>
        </div>
      </div>
      <aside className="vector-editor-properties" aria-label={copy.properties}>
        <h3>{copy.properties}{picked.length ? ` · ${picked.length}` : ''}</h3>
        {!picked.length ? <p className="image-editor-hint">{copy.empty}</p> : <>
          <fieldset disabled={blocked}><div className="vector-property-grid">
            {bounds ? (['x', 'y', 'width', 'height'] as const).map(axis => <VectorNumber key={axis} label={copy[axis]} value={bounds[axis]}
              min={axis === 'width' || axis === 'height' ? 0.0001 : undefined} onChange={value => resize(axis, value)} onEnd={onEndGroup} />) : null}
            <VectorNumber label={copy.rotation} value={angle} onChange={setAngle} onEnd={onEndGroup} />
            <button type="button" onClick={() => commit({ type: 'transform', ids: selected, rotation: angle, ...centre })}>{copy.rotate}</button>
          </div>
          <div className="vector-editor-toolbar">
            <button type="button" onClick={() => commit({ type: 'transform', ids: selected, scaleX: -1, ...centre })}>{copy.flipX}</button>
            <button type="button" onClick={() => commit({ type: 'transform', ids: selected, scaleY: -1, ...centre })}>{copy.flipY}</button>
          </div>
          <div className="vector-property-grid">
            <VectorText label={copy.fill} value={styleValue(picked[0]!, 'fill', '#000000')} onChange={value => attr('fill', value)} onEnd={onEndGroup} />
            <VectorText label={copy.stroke} value={styleValue(picked[0]!, 'stroke', 'none')} onChange={value => attr('stroke', value)} onEnd={onEndGroup} />
            <VectorNumber label={copy.strokeWidth} value={numericStyle(picked[0]!, 'stroke-width', 1)} min={0} onChange={value => attr('stroke-width', value)} onEnd={onEndGroup} />
            <VectorNumber label={copy.opacity} value={numericStyle(picked[0]!, 'opacity', 1)} min={0} max={1} onChange={value => attr('opacity', value)} onEnd={onEndGroup} />
            <label>{copy.linecap}<select aria-label={copy.linecap} value={styleValue(picked[0]!, 'stroke-linecap', 'butt')} onChange={event => attr('stroke-linecap', event.target.value)} onBlur={onEndGroup}>
              {['butt', 'round', 'square'].map(value => <option key={value}>{value}</option>)}</select></label>
            <label>{copy.linejoin}<select aria-label={copy.linejoin} value={styleValue(picked[0]!, 'stroke-linejoin', 'miter')} onChange={event => attr('stroke-linejoin', event.target.value)} onBlur={onEndGroup}>
              {['miter', 'round', 'bevel'].map(value => <option key={value}>{value}</option>)}</select></label>
          </div>
          <VectorText label={copy.dash} value={styleValue(picked[0]!, 'stroke-dasharray', 'none')} onChange={value => attr('stroke-dasharray', value)} onEnd={onEndGroup} />
          <div className="vector-editor-toolbar">
            <button type="button" onClick={() => commit({ type: 'duplicate', ids: selected })}>{copy.duplicate}</button>
            <button type="button" onClick={() => commit({ type: 'delete', ids: selected })}>{copy.delete}</button>
            <button type="button" disabled={picked.length < 2} onClick={() => commit({ type: 'group', ids: selected })}>{copy.group}</button>
            <button type="button" disabled={first?.tag !== 'g'} onClick={() => first && commit({ type: 'ungroup', id: first.id })}>{copy.ungroup}</button>
            {(['front', 'forward', 'backward', 'back'] as const).map(direction => <button key={direction} type="button" disabled={!first} onClick={() => first && commit({ type: 'reorder', id: first.id, direction })}>{copy[direction]}</button>)}
          </div>
          {picked.length > 1 ? <div className="vector-editor-toolbar">
            {(['x', 'y'] as const).flatMap(axis => [0, 0.5, 1].map((fraction, index) => <button key={`${axis}${fraction}`} type="button" onClick={() => align(axis, fraction)}>
              {copy[(axis === 'x' ? ['alignLeft', 'alignCenter', 'alignRight'] : ['alignTop', 'alignMiddle', 'alignBottom'])[index] as 'alignLeft']}</button>))}
            <button type="button" disabled={picked.length < 3} onClick={() => align('x', 0.5, true)}>{copy.distributeX}</button>
            <button type="button" disabled={picked.length < 3} onClick={() => align('y', 0.5, true)}>{copy.distributeY}</button>
            {(['union', 'intersection', 'subtract', 'exclude'] as const).map(operation => <button key={operation} type="button" onClick={() => void boolean(operation)}>{copy[operation === 'intersection' ? 'intersect' : operation]}</button>)}
          </div> : null}
          <button type="button" onClick={() => { commit({ type: 'convert-to-path', ids: selected }); setTool('nodes'); }}>{copy.convertPath}</button>
          {first?.tag === 'text' ? <div className="vector-text-controls">
            <p className="image-editor-hint">{copy.textHint}</p>
            <VectorText label={copy.text} value={first.text ?? ''} onChange={text => commit({ type: 'attributes', id: first.id, attributes: {}, text }, `vector-text-${first.id}`)} onEnd={onEndGroup} />
            <VectorText label={copy.fontFamily} value={styleValue(first, 'font-family', 'serif')} onChange={value => attr('font-family', value)} onEnd={onEndGroup} />
            <div className="vector-property-grid">
              <VectorNumber label={copy.fontSize} value={numericStyle(first, 'font-size', 16)} min={0.01} onChange={value => attr('font-size', value)} onEnd={onEndGroup} />
              <VectorText label={copy.fontWeight} value={styleValue(first, 'font-weight', 'normal')} onChange={value => attr('font-weight', value)} onEnd={onEndGroup} />
              <VectorNumber label={copy.letterSpacing} value={numericStyle(first, 'letter-spacing', 0)} onChange={value => attr('letter-spacing', value)} onEnd={onEndGroup} />
            </div>
            <label>{copy.fontFile}<input type="file" aria-label={copy.fontFile} accept=".ttf,.otf" onChange={event => {
              const file = event.target.files?.[0], generation = ++fontReadGeneration.current; setFont(null); setError('');
              if (!file) return;
              if (file.size > 16 * 1024 * 1024) { setError(copy.fontLimit); return; }
              void file.arrayBuffer().then(buffer => {
                if (!disabledRef.current && fontReadGeneration.current === generation) setFont({ bytes: new Uint8Array(buffer), name: file.name });
              }).catch(failure => { if (fontReadGeneration.current === generation) report(failure); });
            }} /></label>
            <p className="image-editor-hint">{copy.fontHint}</p>
            <button type="button" disabled={!font} onClick={() => void outline()}>{copy.outlineText}</button>
          </div> : null}
          {first?.path ? <div className="vector-node-controls">
            <label>{copy.node}<select aria-label={copy.node} value={nodeIndex} onChange={event => { setNodeIndex(Number(event.target.value)); setTool('nodes'); onEndGroup(); }}>
              {first.path.map((segment, index) => <option key={index} value={index}>{index + 1} · {segment.command}</option>)}</select></label>
            {node && node.command !== 'Z' ? <>
              {node.command !== 'M' ? <label>{copy.nodeKind}<select aria-label={copy.nodeKind} value={node.command} onChange={event => updateNode('command', event.target.value as VectorPathSegment['command'])} onBlur={onEndGroup}>
                <option value="L">{copy.line}</option><option value="C">{copy.cubic}</option><option value="Q">{copy.quadratic}</option><option value="A">{copy.arc}</option>
              </select></label> : null}
              <div className="vector-property-grid">
                <VectorNumber label={copy.nodeX} value={node.x ?? 0} onChange={value => updateNode('x', value)} onEnd={onEndGroup} />
                <VectorNumber label={copy.nodeY} value={node.y ?? 0} onChange={value => updateNode('y', value)} onEnd={onEndGroup} />
                {node.command === 'C' || node.command === 'Q' ? <>
                  <VectorNumber label={copy.control1X} value={node.x1 ?? 0} onChange={value => updateNode('x1', value)} onEnd={onEndGroup} />
                  <VectorNumber label={copy.control1Y} value={node.y1 ?? 0} onChange={value => updateNode('y1', value)} onEnd={onEndGroup} />
                </> : null}
                {node.command === 'C' ? <>
                  <VectorNumber label={copy.control2X} value={node.x2 ?? 0} onChange={value => updateNode('x2', value)} onEnd={onEndGroup} />
                  <VectorNumber label={copy.control2Y} value={node.y2 ?? 0} onChange={value => updateNode('y2', value)} onEnd={onEndGroup} />
                </> : null}
                {node.command === 'A' ? <>
                  <VectorNumber label={copy.radiusX} value={node.rx ?? 0} min={0} onChange={value => updateNode('rx', value)} onEnd={onEndGroup} />
                  <VectorNumber label={copy.radiusY} value={node.ry ?? 0} min={0} onChange={value => updateNode('ry', value)} onEnd={onEndGroup} />
                  <VectorNumber label={copy.arcRotation} value={node.rotation ?? 0} onChange={value => updateNode('rotation', value)} onEnd={onEndGroup} />
                  <label><input type="checkbox" checked={node.largeArc === 1} onChange={event => updateNode('largeArc', event.target.checked ? 1 : 0)} />{copy.largeArc}</label>
                  <label><input type="checkbox" checked={node.sweep === 1} onChange={event => updateNode('sweep', event.target.checked ? 1 : 0)} />{copy.sweep}</label>
                </> : null}
              </div>
            </> : null}
            <div className="vector-editor-toolbar">
              {(['insert-node', 'delete-node', 'smooth-node', 'corner-node'] as const).map(type => <button key={type} type="button" onClick={() => { commit({ type, id: first.id, index: nodeIndex }); setTool('nodes'); }}>
                {copy[({ 'insert-node': 'insertNode', 'delete-node': 'deleteNode', 'smooth-node': 'smoothNode', 'corner-node': 'cornerNode' } as const)[type]]}</button>)}
            </div>
            <details><summary>{copy.pathData}</summary><p className="image-editor-hint">{copy.pathDataHint}</p>
              <textarea aria-label={copy.pathData} value={pathData} onChange={event => setPathData(event.target.value)} spellCheck={false} />
              <button type="button" onClick={() => { try { commit({ type: 'path', id: first.id, segments: readVectorPath(pathData) }); } catch (failure) { report(failure); } }}>{copy.applyPathData}</button>
            </details>
          </div> : null}
          </fieldset>
        </>}
      </aside>
    </div>
    {error ? <p className="image-editor-error" role="alert">{error}</p> : null}
  </section>;
}

function selectionRoots(elements: VectorElementInfo[], ids: string[]): VectorElementInfo[] {
  const selected = new Set(ids), byId = new Map(elements.map(element => [element.id, element]));
  return elements.filter(element => {
    if (!selected.has(element.id)) return false;
    let parent = element.parentId;
    while (parent) {
      if (selected.has(parent)) return false;
      parent = byId.get(parent)?.parentId;
    }
    return true;
  });
}

function combinedBounds(elements: VectorElementInfo[]): VectorBounds | null {
  if (!elements.length) return null;
  const x = Math.min(...elements.map(element => element.bounds.x)), y = Math.min(...elements.map(element => element.bounds.y));
  return { x, y, width: Math.max(...elements.map(element => element.bounds.x + element.bounds.width)) - x,
    height: Math.max(...elements.map(element => element.bounds.y + element.bounds.height)) - y };
}
function styleValue(element: VectorElementInfo, key: string, fallback: string): string {
  if (element.attributes[key]) return element.attributes[key];
  const declarations = (element.attributes.style ?? '').split(';').map(part => part.split(':'));
  const inline = declarations.find(([name]) => name?.trim().toLowerCase() === key)?.slice(1).join(':').replace(/\s*!important\s*$/i, '').trim();
  return inline || fallback;
}
function numericStyle(element: VectorElementInfo, key: string, fallback: number): number {
  const parsed = Number.parseFloat(styleValue(element, key, String(fallback)));
  return Number.isFinite(parsed) ? parsed : fallback;
}
function VectorNumber({ label, value, min = -1_000_000, max = 1_000_000, onChange, onEnd }: {
  label: string; value: number; min?: number; max?: number; onChange(value: number): void; onEnd(): void;
}) {
  const format = (number: number) => String(Math.round(number * 10000) / 10000);
  const [text, setText] = useState(format(value));
  useEffect(() => setText(format(value)), [value]);
  return <label>{label}<input type="number" aria-label={label} value={text} min={min} max={max} step="any"
    onChange={event => { setText(event.target.value); const next = event.target.valueAsNumber; if (Number.isFinite(next) && next >= min && next <= max) onChange(next); }}
    onBlur={() => { setText(format(value)); onEnd(); }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} /></label>;
}
function VectorText({ label, value, onChange, onEnd }: { label: string; value: string; onChange(value: string): void; onEnd(): void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return <label>{label}<input type="text" aria-label={label} value={text}
    onChange={event => { setText(event.target.value); onChange(event.target.value); }} onBlur={() => { setText(value); onEnd(); }} /></label>;
}
