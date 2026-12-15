import { useState, type Ref } from 'react';
import { MoveRight, Shapes, Spline } from 'lucide-react';
import { getVectorShapeCopy } from '../i18n/vectorShapes';
import { defaultShape, readShape, shapeKinds, shapePathData, SHAPE_KEY, type ShapeSettings } from '../services/vectorShapes';
import { arrowColor, arrowKinds, type ArrowChoice, type ArrowEnd, type ArrowSettings } from '../services/vectorArrowheads';
import { simplifyVectorPath, type Simplification } from '../services/vectorSimplify';
import { pixelsPerUnit, type DrawingUnit } from '../services/vectorMeasurements';
import { serializeVectorPath, type VectorDocumentView, type VectorElementInfo } from '../services/vectorDocumentEditing';

type Copy = ReturnType<typeof getVectorShapeCopy>;
type NumericKey = Exclude<keyof ShapeSettings, 'kind'>;
type ShapeFormProps = { copy: Copy; onCommit(settings: ShapeSettings): void };

function ShapeForm({ copy, initial, onCommit }: ShapeFormProps & { initial?: ShapeSettings }) {
  const [values, setValues] = useState(initial ?? defaultShape);
  const { kind } = values;
  function field(key: NumericKey, label: string, min: number, max: number) {
    return <label>{label}<input type="number" min={min} max={max} step={key === 'sides' ? 1 : 'any'}
      value={Number.isFinite(values[key]) ? values[key] : ''}
      onChange={event => setValues({ ...values, [key]: event.target.valueAsNumber })} /></label>;
  }
  let d: string | undefined;
  try { d = shapePathData({ ...values, box: { x: 4, y: 4, width: 92, height: 92 } }); }
  catch { /* Leave the preview empty while a numeric field is incomplete. */ }
  return <>
    <div className="vector-shape-preview">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {d && <path d={d} fill={kind === 'arc' ? 'none' : 'currentColor'} fillOpacity=".15" stroke="currentColor" strokeWidth="2" />}
      </svg>
      {initial ? <strong>{copy[kind]}</strong> :
        <label>{copy.kind}<select value={kind} onChange={event => setValues({ ...defaultShape, kind: event.target.value as ShapeSettings['kind'] })}>
          {shapeKinds.map(option => <option value={option} key={option}>{copy[option]}</option>)}
        </select></label>}
    </div>
    <div className="vector-property-grid">
      {(kind === 'polygon' || kind === 'star') && field('sides', kind === 'star' ? copy.tips : copy.sides, 3, 64)}
      {(kind === 'star' || kind === 'ring') && field('inner', copy.inner, 1, 99)}
      {kind === 'rounded' && field('corner', copy.corner, 0, 100)}
      {kind !== 'ring' && kind !== 'rounded' && field('angle', copy.angle, -360, 360)}
      {(kind === 'arc' || kind === 'sector') && field('sweep', copy.sweep, 1, 359)}
    </div>
    <button type="button" disabled={!d} onClick={() => onCommit(values)}>{initial ? copy.update : copy.add}</button>
  </>;
}

export function ShapeControls({ copy, panel, selected, disabled, onCommit }: ShapeFormProps & {
  panel?: Ref<HTMLDetailsElement>; selected?: VectorElementInfo; disabled: boolean;
}) {
  const initial = selected && readShape(selected.attributes);
  if (selected && !initial) return null;
  return <details className="vector-drawing-settings vector-shape-controls" ref={panel} tabIndex={-1}>
    <summary><Shapes size={14} aria-hidden="true" /> {initial ? copy.edit : copy.shapes}</summary>
    <fieldset disabled={disabled}>
      <ShapeForm key={selected && selected.id + selected.attributes[SHAPE_KEY]} copy={copy} initial={initial} onCommit={onCommit} />
    </fieldset>
  </details>;
}

const current = (item: VectorElementInfo, end: ArrowEnd): ArrowChoice => item.arrows?.[end]?.kind ??
  ((item.attributes['marker-' + end] ?? 'none') === 'none' ? 'none' : 'keep');

function ArrowForm({ item, copy, onCommit }: { item: VectorElementInfo; copy: Copy; onCommit(value: ArrowSettings): void }) {
  const [settings, setSettings] = useState<ArrowSettings>(() => ({
    start: current(item, 'start'), end: current(item, 'end'), size: item.arrows?.end?.size ?? item.arrows?.start?.size ?? 6,
  }));
  const needsStroke = [settings.start, settings.end].some(value => value !== 'none' && value !== 'keep');
  const missing = needsStroke && !arrowColor(item.attributes);
  const hasMarker = current(item, 'start') !== 'none' || current(item, 'end') !== 'none';
  const valid = !needsStroke || (settings.size >= 1 && settings.size <= 30);
  return <fieldset>
    <div className="vector-property-grid">
      {(['start', 'end'] as const).map(side => <label key={side}>{copy[side]}
        <select value={settings[side]} onChange={event => setSettings({ ...settings, [side]: event.target.value })}>
          {current(item, side) === 'keep' && <option value="keep">{copy.keep}</option>}
          <option value="none">{copy.none}</option>
          {arrowKinds.map(kind => <option key={kind} value={kind}>{copy[kind]}</option>)}
        </select></label>)}
    </div>
    <label>{copy.size}<input type="number" min={1} max={30} step="any" value={Number.isFinite(settings.size) ? settings.size : ''}
      onChange={event => setSettings({ ...settings, size: event.target.valueAsNumber })} /></label>
    {missing && <small className="image-editor-hint">{copy.stroke}</small>}
    <button type="button" disabled={!valid || missing} onClick={() => onCommit(settings)}>{copy.apply}</button>
    {hasMarker && <button type="button" onClick={() => onCommit({ start: 'none', end: 'none', size: 6 })}>{copy.remove}</button>}
  </fieldset>;
}

export function ArrowControls({ item, copy, onCommit }: { item: VectorElementInfo; copy: Copy; onCommit(value: ArrowSettings): void }) {
  if (!['line', 'polyline', 'path'].includes(item.tag)) return null;
  const key = [item.id, item.attributes['marker-start'], item.attributes['marker-end']].join('|');
  return <details className="vector-drawing-settings vector-arrow-controls">
    <summary><MoveRight size={14} aria-hidden="true" /> {copy.arrows}</summary>
    <ArrowForm key={key} item={item} copy={copy} onCommit={onCommit} />
  </details>;
}

export interface SimplifyPreview extends Simplification { source: string; id: string; d: string }

export function SimplifyControls({ view, item, unit, copy, preview, onPreview, onCommit }: {
  view: VectorDocumentView; item: VectorElementInfo; unit: DrawingUnit; copy: Copy;
  preview?: SimplifyPreview; onPreview(result?: SimplifyPreview): void; onCommit(result: SimplifyPreview): void;
}) {
  const [text, setText] = useState(String(Number((.5 / pixelsPerUnit[unit]).toPrecision(4))));
  const [failed, setFailed] = useState(false);
  const tolerance = Number(text) * pixelsPerUnit[unit];
  const valid = tolerance > 0 && tolerance <= 100;
  const changed = preview && preview.after < preview.before;
  function show() {
    try {
      const result = simplifyVectorPath(view, item, tolerance);
      onPreview({ ...result, source: view.svg, id: item.id, d: serializeVectorPath(result.segments) });
      setFailed(false);
    } catch { setFailed(true); onPreview(); }
  }
  return <details className="vector-drawing-settings vector-simplify-controls"
    onToggle={event => { if (!event.currentTarget.open) onPreview(); }}>
    <summary><Spline size={14} aria-hidden="true" /> {copy.simplify}</summary>
    <fieldset>
      <label>{copy.tolerance + ' (' + unit + ')'}<input type="number" min={0} step="any" max={100 / pixelsPerUnit[unit]}
        value={text} onChange={event => { setText(event.target.value); setFailed(false); onPreview(); }} /></label>
      <button type="button" disabled={!valid} onClick={show}>{copy.preview}</button>
      {failed && <small role="alert">{copy.unsupported}</small>}
      {preview && <div role="status"><strong>{copy.nodes} {preview.before} → {preview.after}</strong>
        <p className="image-editor-hint">{changed ? copy.caution : copy.unchanged}</p></div>}
      {preview && <div className="vector-editor-toolbar">
        <button type="button" disabled={!changed} onClick={() => onCommit(preview)}>{copy.confirm}</button>
        <button type="button" onClick={() => onPreview()}>{copy.cancel}</button>
      </div>}
    </fieldset>
  </details>;
}
