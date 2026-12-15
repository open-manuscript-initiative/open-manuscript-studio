import { useEffect, useRef, useState } from 'react';
import { getVectorPathOperationsCopy, vectorPathOperationError } from '../i18n/vectorPathOperations';
import { preparePathCanvas, type CanvasPath, type EndpointPair } from '../services/vectorPathCanvas';
import { applyVectorPathOperation, type VectorPathEndpoint, type VectorPathOperation, type VectorStrokeJoin } from '../services/vectorPathOperations';

export interface VectorPathOperationControlsProps {
  value: string;
  selected: string[];
  nodeIndex: number;
  locale: string;
  disabled: boolean;
  onChange(svg: string): void;
  onEditCanvas(paths: CanvasPath[], endpoints: EndpointPair): void;
  onPendingChange?(pending: boolean): void;
}

export function VectorPathOperationControls({ value, selected, nodeIndex, locale, disabled, onChange, onEditCanvas, onPendingChange }: VectorPathOperationControlsProps) {
  const copy = getVectorPathOperationsCopy(locale);
  const [firstEndpoint, setFirstEndpoint] = useState<VectorPathEndpoint>('end'), [secondEndpoint, setSecondEndpoint] = useState<VectorPathEndpoint>('start');
  const [distance, setDistance] = useState('2'), [tolerance, setTolerance] = useState('0.25'), [miterLimit, setMiterLimit] = useState('4');
  const [join, setJoin] = useState<VectorStrokeJoin>('miter');
  const [pending, setPending] = useState(false), [error, setError] = useState<unknown>(), [completedSource, setCompletedSource] = useState<string>();
  const selectionKey = JSON.stringify(selected), job = useRef<AbortController | null>(null);
  const latest = useRef({ value, selectionKey, nodeIndex, disabled, onChange, onPendingChange });
  latest.current = { value, selectionKey, nodeIndex, disabled, onChange, onPendingChange };
  useEffect(() => {
    // Source, selection, node and enabled-state changes invalidate the exact
    // snapshot that owns this job, even when a worker reply is already queued.
    if (job.current) {
      job.current.abort(); job.current = null;
      setPending(false); latest.current.onPendingChange?.(false);
    }
    setError(undefined);
  }, [value, selectionKey, nodeIndex, disabled]);
  useEffect(() => () => {
    if (job.current) { job.current.abort(); job.current = null; latest.current.onPendingChange?.(false); }
  }, []);
  const cancel = () => {
    job.current?.abort(); job.current = null; setPending(false); latest.current.onPendingChange?.(false);
  };
  const run = async (operation: VectorPathOperation) => {
    if (disabled || job.current) return;
    const controller = new AbortController(); job.current = controller;
    const source = value, ids = [...selected], key = selectionKey, node = nodeIndex;
    setPending(true); setCompletedSource(undefined); setError(undefined); onPendingChange?.(true);
    try {
      const svg = await applyVectorPathOperation(source, ids, operation, { signal: controller.signal });
      const state = latest.current;
      if (job.current === controller && !controller.signal.aborted && state.value === source && state.selectionKey === key && state.nodeIndex === node && !state.disabled) {
        state.onChange(svg); setCompletedSource(svg);
      }
    } catch (failure) {
      const state = latest.current;
      if (job.current === controller && !controller.signal.aborted && state.value === source && state.selectionKey === key && state.nodeIndex === node && !state.disabled) setError(failure);
    } finally {
      if (job.current === controller) { job.current = null; setPending(false); latest.current.onPendingChange?.(false); }
    }
  };
  const toleranceValue = tolerance.trim() ? Number(tolerance) : NaN, distanceValue = distance.trim() ? Number(distance) : NaN;
  const miterValue = miterLimit.trim() ? Number(miterLimit) : NaN;
  const validTolerance = Number.isFinite(toleranceValue) && toleranceValue >= 0.01 && toleranceValue <= 2;
  const validOffset = validTolerance && Number.isFinite(distanceValue) && distanceValue !== 0 && Math.abs(distanceValue) <= 10_000 &&
    Number.isFinite(miterValue) && miterValue >= 1 && miterValue <= 100;
  return <details className="vector-node-controls" data-vector-path-operations="true">
    <summary>{copy.title}</summary>
    {!selected.length || selected.length > 2 ? <p className="image-editor-hint">{copy.selection}</p> : null}
    <fieldset disabled={disabled || pending}>
      <button type="button" disabled={!selected.length || selected.length > 2} onClick={() => {
        try {
          setError(undefined);
          onEditCanvas(preparePathCanvas(value, selected), [firstEndpoint, secondEndpoint]);
        } catch (failure) { setError(failure); }
      }}>{selected.length === 2 ? copy.joinCanvas : copy.cutCanvas}</button>
      <div className="vector-property-grid">
        <label>{copy.first}{selected[0] ? ` (${selected[0]})` : ''}<select aria-label={copy.first} value={firstEndpoint} onChange={event => setFirstEndpoint(event.target.value as VectorPathEndpoint)}>
          <option value="start">{copy.start}</option><option value="end">{copy.end}</option>
        </select></label>
        <label>{copy.second}{selected[1] ? ` (${selected[1]})` : ''}<select aria-label={copy.second} value={secondEndpoint} onChange={event => setSecondEndpoint(event.target.value as VectorPathEndpoint)}>
          <option value="start">{copy.start}</option><option value="end">{copy.end}</option>
        </select></label>
      </div>
      <p className="image-editor-hint">{copy.joinHint}</p>
      <div className="vector-editor-toolbar">
        <button type="button" data-vector-path-operation="join" disabled={selected.length !== 2} onClick={() => void run({ type: 'join', firstEndpoint, secondEndpoint })}>{copy.join}</button>
        <button type="button" data-vector-path-operation="reverse" disabled={selected.length !== 1} onClick={() => void run({ type: 'reverse' })}>{copy.reverse}</button>
        <button type="button" data-vector-path-operation="close" disabled={selected.length !== 1} onClick={() => void run({ type: 'close' })}>{copy.close}</button>
        <button type="button" data-vector-path-operation="split" disabled={selected.length !== 1 || nodeIndex < 0} onClick={() => void run({ type: 'split', nodeIndex })}>{copy.split}</button>
        <button type="button" data-vector-path-operation="break-apart" disabled={selected.length !== 1} onClick={() => void run({ type: 'break-apart' })}>{copy.breakApart}</button>
      </div>
      <p className="image-editor-hint">{copy.splitHint}</p>
      <div className="vector-property-grid">
        <label>{copy.distance}<input type="number" min="-10000" max="10000" step="0.25" value={distance} onChange={event => setDistance(event.target.value)} /></label>
        <label>{copy.joinStyle}<select value={join} onChange={event => setJoin(event.target.value as VectorStrokeJoin)}>
          <option value="miter">{copy.miter}</option><option value="round">{copy.round}</option><option value="bevel">{copy.bevel}</option>
        </select></label>
        <label>{copy.miterLimit}<input type="number" min="1" max="100" step="0.5" value={miterLimit} onChange={event => setMiterLimit(event.target.value)} /></label>
        <label>{copy.tolerance}<input type="number" min="0.01" max="2" step="0.01" value={tolerance} onChange={event => setTolerance(event.target.value)} /></label>
      </div>
      <p className="image-editor-hint">{copy.distanceHint}</p>
      <p className="image-editor-hint">{copy.approximateHint}</p>
      <div className="vector-editor-toolbar">
        <button type="button" data-vector-path-operation="offset" disabled={selected.length !== 1 || !validOffset}
          onClick={() => void run({ type: 'offset', distance: distanceValue, join, miterLimit: miterValue, tolerance: toleranceValue })}>{copy.offset}</button>
        <button type="button" data-vector-path-operation="stroke-to-path" disabled={selected.length !== 1 || !validTolerance}
          onClick={() => void run({ type: 'stroke-to-path', tolerance: toleranceValue })}>{copy.outline}</button>
      </div>
      <p className="image-editor-hint">{copy.outlineHint}</p>
    </fieldset>
    {pending ? <div className="vector-editor-toolbar"><span role="status">{copy.processing}</span><button type="button" onClick={cancel}>{copy.cancel}</button></div> : null}
    {error ? <p className="image-editor-error" role="alert">{vectorPathOperationError(error, copy)}</p> : null}
    {completedSource === value && !pending && !error ? <p className="image-editor-hint" role="status">{copy.ready}</p> : null}
  </details>;
}
