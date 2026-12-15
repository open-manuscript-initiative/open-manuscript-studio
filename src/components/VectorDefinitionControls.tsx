import { GradientSwatches } from './PublicationSwatches';
import { useEffect, useMemo, useState } from 'react';
import {
  applyVectorDefinitionEdit, defaultVectorGradient, reverseVectorGradient, DEFAULT_VECTOR_MASK, inspectVectorDefinitions,
  type VectorDefinitionEdit, type VectorEffectPath, type VectorGradient, type VectorGradientStop, type VectorMaskSettings, type VectorTextPathSettings,
} from '../services/vectorDefinitions';
import { getVectorDefinitionsCopy } from '../i18n/vectorDefinitions';
import { gradientSpace } from '../services/vectorGradientGeometry';
import type { GradientPanel } from './VectorGradientCanvas';
import { hexColor } from './vectorGradientColor';
import './vector-definition-controls.css';

export interface VectorDefinitionControlsProps {
  initialPanel?: GradientPanel;
  onEditGradient(panel: GradientPanel): void;
  onEditEffect(id: string, effect: 'clip' | 'mask' | 'text', path: VectorEffectPath): void;
  value: string; selected: string[]; locale: string; disabled: boolean; onChange(svg: string): void;
}
const SOURCE_SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline']);
const PREVIEW = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 100 100" preserveAspectRatio="none"><rect id="preview" width="100" height="100"/></svg>';
const valueOf = (value: number) => Number.isFinite(value) ? String(value) : '';
const parseNumber = (value: string) => value.trim() ? Number(value) : Number.NaN;
function Numeric({ label, value, onChange, min, max }: { label: string; value: number; onChange(value: number): void; min?: number; max?: number }) {
  return <label>{label}<input type="number" step="any" min={min} max={max} aria-label={label}
    value={valueOf(value)} onChange={event => onChange(parseNumber(event.target.value))} /></label>;
}

function EffectPathEditor({ id, effect, d, copy, apply }: {
  id: string; effect: 'clip' | 'mask'; d: string; copy: ReturnType<typeof getVectorDefinitionsCopy>;
  apply(command: VectorDefinitionEdit): void;
}) {
  const [data, setData] = useState(d);
  const [dx, setX] = useState(0), [dy, setY] = useState(0);
  const label = effect === 'clip' ? copy.clipGeometry : copy.maskGeometry;
  return <details>
    <summary>{label}</summary>
    <fieldset>
      <label>{copy.effectData}<textarea aria-label={label} rows={3} spellCheck={false} value={data}
        onChange={event => setData(event.target.value)} /></label>
      <div className="vector-property-grid">
        <Numeric label={copy.shiftX} value={dx} onChange={setX} />
        <Numeric label={copy.shiftY} value={dy} onChange={setY} />
      </div>
      <button type="button" disabled={!data.trim() || !Number.isFinite(dx + dy) || (data === d && !dx && !dy)}
        onClick={() => apply({ type: 'effect-path', id, effect, d: data, dx, dy })}>{copy.applyGeometry}</button>
    </fieldset>
  </details>;
}

/** Controls create validated, isolated definitions. Imported artwork is never
 * inserted as page markup; the gradient preview is also an isolated SVG image. */
export function VectorDefinitionControls({ value, selected, locale, disabled, onChange, onEditEffect, initialPanel, onEditGradient }: VectorDefinitionControlsProps) {
  const copy = getVectorDefinitionsCopy(locale);
  const inspection = useMemo(() => { try { return inspectVectorDefinitions(value); } catch { return null; } }, [value]);
  const selectionKey = selected.join('\0');
  const ids = useMemo(() => selectionKey ? selectionKey.split('\0') : [], [selectionKey]);
  const [paint, setPaint] = useState<'fill' | 'stroke'>(initialPanel?.paint ?? 'fill');
  const [gradient, setGradient] = useState<VectorGradient>(() => defaultVectorGradient());
  const [gradientId, setGradientId] = useState('');
  const [restored, setRestored] = useState(initialPanel);
  const [sourceId, setSourceId] = useState('');
  const [mask, setMask] = useState<VectorMaskSettings>({ ...DEFAULT_VECTOR_MASK });
  const [pathId, setPathId] = useState('');
  const [pathText, setPathText] = useState('');
  const [textSettings, setTextSettings] = useState<VectorTextPathSettings>({ startOffset: 0, offsetUnit: 'percent', anchor: 'start' });
  const [releasePosition, setReleasePosition] = useState({ x: 0, y: 0 });
  const [error, setError] = useState('');
  const elements = inspection?.elements ?? [];
  const picked = ids.map(id => elements.find(element => element.id === id)).filter(element => element !== undefined);
  const sourceShapes = elements.filter(element => SOURCE_SHAPES.has(element.tag));
  const textObjects = picked.filter(element => element.tag === 'text');
  const textObject = textObjects.length === 1 ? textObjects[0] : undefined;
  const pathState = textObject ? inspection?.objects[textObject.id]?.textPath : undefined;
  const effectTargets = ids.filter(id => id !== sourceId);
  const blocked = disabled || !inspection || !picked.length || picked.some(element => element.locked || element.hidden);
  const sourceAvailable = sourceShapes.some(element => element.id === sourceId && !element.locked && !element.hidden);
  const pathAvailable = sourceShapes.some(element => element.id === pathId && !element.locked && !element.hidden);
  const hasClip = picked.some(element => inspection?.objects[element.id]?.clip);
  const hasMask = picked.some(element => inspection?.objects[element.id]?.mask);
  const single = ids.length === 1 ? inspection?.objects[ids[0]!] : undefined;
  function canvasButtons(effect: 'clip' | 'mask') {
    const paths = single?.[effect]?.canvasPaths;
    if (!paths?.length) return null;
    const label = effect === 'clip' ? copy.clipCanvas : copy.maskCanvas;
    return <div className="vector-editor-toolbar">{paths.map(path =>
      <button key={path.index} type="button" onClick={() => onEditEffect(ids[0]!, effect, path)}>
        {label}{single?.[effect]?.pathData ? '' : ' ' + (path.index + 1)}
      </button>)}</div>;
  }
  const textReady = !!textObject && (!pathState || pathState.supported);
  const preview = useMemo(() => {
    try { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(applyVectorDefinitionEdit(PREVIEW,
      { type: 'gradient', ids: ['preview'], paint: 'fill', gradient })); } catch { return ''; }
  }, [gradient]);

  const canvasAvailable = useMemo(() => {
    if (!preview || ids.length !== 1 || !inspection || (gradientId &&
      !inspection.gradients.find(item => item.id === gradientId)?.gradient)) return false;
    const target = inspection.elements.find(item => item.id === ids[0]);
    if (!target) return false;
    try { gradientSpace(target, gradient); return true; } catch { return false; }
  }, [gradient, gradientId, ids, inspection, preview]);

  useEffect(() => {
    if (restored && restored.source === value && ids.length === 1 && restored.id === ids[0] && restored.paint === paint) {
      setGradient(restored.gradient); setGradientId(restored.gradientId); return;
    }
    setRestored(undefined);
    const object = inspection?.objects[ids[0] ?? ''];
    const id = object?.[paint === 'fill' ? 'fillGradient' : 'strokeGradient'];
    const current = inspection?.gradients.find(item => item.id === id)?.gradient;
    setGradient(current ? structuredClone(current) : defaultVectorGradient()); setGradientId(id ?? '');
  }, [inspection, ids, paint, restored, value]);
  useEffect(() => {
    const current = inspection?.objects[ids[0] ?? ''];
    const shapes = inspection?.elements.filter(element => SOURCE_SHAPES.has(element.tag) && !element.locked && !element.hidden) ?? [];
    const chosen = ids.length > 1 ? shapes.find(element => ids.includes(element.id)) : undefined;
    const unselected = shapes.find(element => !ids.includes(element.id));
    setSourceId(previous => current?.clip?.sourceId ?? current?.mask?.sourceId ??
      (shapes.some(element => element.id === previous && !ids.includes(element.id)) ? previous : undefined) ??
      chosen?.id ?? unselected?.id ?? '');
    setMask(current?.mask?.settings ? { ...current.mask.settings } : { ...DEFAULT_VECTOR_MASK });
    const texts = inspection?.elements.filter(element => element.tag === 'text' && ids.includes(element.id)) ?? [];
    const text = texts.length === 1 ? texts[0] : undefined, path = text ? inspection?.objects[text.id]?.textPath : undefined;
    setPathId(previous => path?.sourceId ??
      (shapes.some(element => element.id === previous && !ids.includes(element.id)) ? previous : undefined) ??
      chosen?.id ?? unselected?.id ?? '');
    setPathText(path?.text ?? text?.text ?? '');
    setTextSettings(path?.supported ? { startOffset: path.startOffset, offsetUnit: path.offsetUnit, anchor: path.anchor }
      : { startOffset: 0, offsetUnit: 'percent', anchor: 'start' });
    setReleasePosition({ x: Number.parseFloat(text?.attributes.x ?? '0') || 0, y: Number.parseFloat(text?.attributes.y ?? '0') || 0 });
    setError('');
  }, [inspection, ids]);

  function apply(command: VectorDefinitionEdit) {
    if (blocked) return;
    try { const next = applyVectorDefinitionEdit(value, command); onChange(next); setError(''); }
    catch (failure) {
      const code = failure && typeof failure === 'object' && 'code' in failure ? failure.code : '';
      setError(code === 'unsupported-source' ? copy.unsupported : code === 'invalid-source' ? copy.invalid :
        code === 'source-limit' || code === 'output-limit' ? copy.limit : copy.error);
    }
  }
  function changeStop(index: number, patch: Partial<VectorGradientStop>) {
    setGradient(current => ({ ...current, stops: current.stops.map((stop, position) => position === index ? { ...stop, ...patch } : stop) }));
  }
  function changeKind(kind: 'linear' | 'radial') {
    setGradient(current => ({ ...defaultVectorGradient(kind), stops: current.stops, units: current.units,
      spread: current.spread, transform: current.transform }));
  }
  function angle(value: number) {
    if (!Number.isFinite(value)) return;
    const radians = value * Math.PI / 180, x = 50 * Math.cos(radians), y = 50 * Math.sin(radians);
    setGradient(current => current.kind === 'linear' ? { ...current,
      x1: String(50 - x) + '%', y1: String(50 - y) + '%', x2: String(50 + x) + '%', y2: String(50 + y) + '%' } : current);
  }
  function addStop() {
    setGradient(current => {
      if (current.stops.length >= 32) return current;
      let index = 0;
      for (let position = 1; position < current.stops.length - 1; position++)
        if (current.stops[position + 1]!.offset - current.stops[position]!.offset >
          current.stops[index + 1]!.offset - current.stops[index]!.offset) index = position;
      const stops = [...current.stops];
      stops.splice(index + 1, 0, { offset: (stops[index]!.offset + stops[index + 1]!.offset) / 2, color: '#a855f7', opacity: 1 });
      return { ...current, stops };
    });
  }
  const direction = gradient.kind === 'linear'
    ? (Math.atan2(Number.parseFloat(String(gradient.y2)) - Number.parseFloat(String(gradient.y1)),
      Number.parseFloat(String(gradient.x2)) - Number.parseFloat(String(gradient.x1))) * 180 / Math.PI + 360) % 360 : 0;
  const geometry: Record<string, string | number> = gradient.kind === 'linear'
    ? { x1: gradient.x1, y1: gradient.y1, x2: gradient.x2, y2: gradient.y2 }
    : { cx: gradient.cx, cy: gradient.cy, r: gradient.r, fx: gradient.fx, fy: gradient.fy, fr: gradient.fr };
  const sourceOptions = sourceShapes.map(element => <option key={element.id} value={element.id}
    disabled={element.locked || element.hidden}>{element.label}</option>);

  return <section className="vector-definition-controls" aria-label={copy.title}>
    {!picked.length ? <p className="image-editor-hint">{copy.empty}</p> : null}
    <details open>
      <summary>{copy.gradient}</summary>
      <fieldset disabled={blocked}>
        <div className="vector-property-grid">
          <label>{copy.paint}<select aria-label={copy.paint} value={paint} onChange={event => setPaint(event.target.value as 'fill' | 'stroke')}>
            <option value="fill">{copy.fill}</option><option value="stroke">{copy.stroke}</option>
          </select></label>
          <label>{copy.kind}<select aria-label={copy.kind} value={gradient.kind} onChange={event => changeKind(event.target.value as 'linear' | 'radial')}>
            <option value="linear">{copy.linear}</option><option value="radial">{copy.radial}</option>
          </select></label>
        </div>
        <label>{copy.existing}<select aria-label={copy.existing} value={gradientId} onChange={event => {
          const id = event.target.value, preset = inspection?.gradients.find(item => item.id === id)?.gradient;
          setGradientId(id); setGradient(preset ? structuredClone(preset) : defaultVectorGradient(gradient.kind));
        }}><option value="">{copy.newGradient}</option>{inspection?.gradients.map(item =>
          <option key={item.id} value={item.id} disabled={!item.gradient}>{item.id}</option>)}</select></label>
        <div className="vector-gradient-preview">{preview ? <img src={preview} alt={copy.preview} /> : <p>{copy.previewInvalid}</p>}</div>
        <button type="button" disabled={!canvasAvailable} onClick={() => {
          if (!blocked && canvasAvailable) onEditGradient({ source: value, id: ids[0]!, paint, gradientId, gradient });
        }}>{copy.gradientCanvas}</button>
        {!canvasAvailable && picked.length ? <p className="image-editor-hint">{copy.gradientUnavailable}</p> : null}
        <h4>{copy.stops}</h4>
        <div className="vector-gradient-stops">{gradient.stops.map((stop, index) => <div key={index} className="vector-gradient-stop">
          <div className="vector-gradient-color">
            <label>{copy.stopColor + ' ' + (index + 1)}<input type="color" aria-label={copy.stopColor + ' ' + (index + 1)}
              value={hexColor(stop.color)} onChange={event => changeStop(index, { color: event.target.value })} /></label>
            <GradientSwatches locale={locale} index={index} disabled={disabled} onPick={color => changeStop(index, { color })} />
            <input type="text" aria-label={copy.stopColorValue + ' ' + (index + 1)} value={stop.color}
              onChange={event => changeStop(index, { color: event.target.value })} />
          </div>
          <Numeric label={copy.stopPosition + ' ' + (index + 1)} value={stop.offset * 100} min={0} max={100}
            onChange={value => changeStop(index, { offset: value / 100 })} />
          <input type="range" min={0} max={100} step={0.1} aria-label={copy.stopPositionSlider + ' ' + (index + 1)}
            value={Number.isFinite(stop.offset) ? Math.min(100, Math.max(0, stop.offset * 100)) : 0}
            onChange={event => changeStop(index, { offset: Number(event.target.value) / 100 })} />
          <Numeric label={copy.stopOpacity + ' ' + (index + 1)} value={stop.opacity * 100} min={0} max={100}
            onChange={value => changeStop(index, { opacity: value / 100 })} />
          <input type="range" min={0} max={100} step={1} aria-label={copy.stopOpacitySlider + ' ' + (index + 1)}
            value={Number.isFinite(stop.opacity) ? Math.min(100, Math.max(0, stop.opacity * 100)) : 0}
            onChange={event => changeStop(index, { opacity: Number(event.target.value) / 100 })} />
          <button type="button" disabled={gradient.stops.length <= 2} onClick={() => setGradient(current =>
            ({ ...current, stops: current.stops.filter((_stop, position) => position !== index) }))}>{copy.removeStop + ' ' + (index + 1)}</button>
        </div>)}</div>
        <div className="vector-editor-toolbar">
          <button type="button" disabled={gradient.stops.length >= 32} onClick={addStop}>{copy.addStop}</button>
          <button type="button" onClick={() => setGradient(current => ({ ...current, stops: [...current.stops].sort((a, b) => a.offset - b.offset) }))}>{copy.sortStops}</button>
          <button type="button" onClick={() => setGradient(reverseVectorGradient)}>{copy.reverseStops}</button>
        </div>
        <p className="image-editor-hint">{copy.stopHint}</p>
        {gradient.kind === 'linear' && gradient.units === 'objectBoundingBox' ? <>
          <Numeric label={copy.angle} value={direction} onChange={angle} />
          <input type="range" min={0} max={360} step={1} aria-label={copy.angleSlider}
            value={Number.isFinite(direction) ? direction : 0} onChange={event => angle(Number(event.target.value))} />
        </> : null}
        <details><summary>{copy.geometry}</summary>
          <label>{copy.units}<select aria-label={copy.units} value={gradient.units} onChange={event => setGradient(current =>
            ({ ...current, units: event.target.value as VectorGradient['units'] }))}>
            <option value="objectBoundingBox">{copy.relative}</option><option value="userSpaceOnUse">{copy.absolute}</option>
          </select></label>
          <div className="vector-property-grid">{Object.entries(geometry).map(([name, value]) => <label key={name}>{name}
            <input type="text" inputMode="decimal" aria-label={copy.geometry + ' ' + name} value={value}
              onChange={event => setGradient(current => ({ ...current, [name]: event.target.value }))} /></label>)}</div>
          <label>{copy.transform}<input type="text" aria-label={copy.transform} value={gradient.transform}
            onChange={event => setGradient(current => ({ ...current, transform: event.target.value }))} /></label>
          <label>{copy.spread}<select aria-label={copy.spread} value={gradient.spread} onChange={event => setGradient(current =>
            ({ ...current, spread: event.target.value as VectorGradient['spread'] }))}>
            <option value="pad">{copy.pad}</option><option value="reflect">{copy.reflect}</option><option value="repeat">{copy.repeat}</option>
          </select></label>
          <p className="image-editor-hint">{copy.geometryHint}</p>
        </details>
        <button type="button" onClick={() => apply({ type: 'gradient', ids, paint, gradient })}>{copy.applyGradient}</button>
        <p className="image-editor-hint">{copy.gradientHint}</p>
      </fieldset>
    </details>
    <details>
      <summary>{copy.clipping}</summary>
      <fieldset disabled={blocked}>
        <label>{copy.sourceShape}<select aria-label={copy.sourceShape} value={sourceId} onChange={event => setSourceId(event.target.value)}>
          <option value="">{copy.chooseSource}</option>{sourceOptions}</select></label>
        <p className="image-editor-hint">{copy.sourceHint}</p>
        <div className="vector-editor-toolbar">
          <button type="button" disabled={!sourceAvailable || !effectTargets.length}
            onClick={() => apply({ type: 'clip', ids: effectTargets, sourceId })}>{copy.applyClip}</button>
          <button type="button" disabled={!hasClip} onClick={() => apply({ type: 'release-clip', ids })}>{copy.releaseClip}</button>
        </div>
        {hasClip ? <p>{copy.currentClip}</p> : null}
        {canvasButtons('clip')}
        {single?.clip?.pathData ? <EffectPathEditor key={JSON.stringify([ids[0], single.clip.id])}
          id={ids[0]!} effect="clip" d={single.clip.pathData} copy={copy} apply={apply} /> : null}
        <label>{copy.maskMode}<select aria-label={copy.maskMode} value={mask.mode}
          onChange={event => setMask(current => ({ ...current, mode: event.target.value as VectorMaskSettings['mode'] }))}>
          <option value="luminance">{copy.luminance}</option><option value="alpha">{copy.alpha}</option></select></label>
        <details><summary>{copy.maskRegion}</summary>
          <div className="vector-property-grid">{(['x', 'y', 'width', 'height'] as const).map(name => <Numeric key={name}
            label={copy[({ x: 'regionX', y: 'regionY', width: 'regionWidth', height: 'regionHeight' } as const)[name]]}
            value={mask[name]} min={name === 'width' || name === 'height' ? 0.0001 : undefined}
            onChange={value => setMask(current => ({ ...current, [name]: value }))} />)}</div>
          <p className="image-editor-hint">{copy.regionHint}</p>
        </details>
        <div className="vector-editor-toolbar">
          <button type="button" disabled={!sourceAvailable || !effectTargets.length}
            onClick={() => apply({ type: 'mask', ids: effectTargets, sourceId, settings: mask })}>{copy.applyMask}</button>
          <button type="button" disabled={!hasMask} onClick={() => apply({ type: 'release-mask', ids })}>{copy.releaseMask}</button>
        </div>
        {hasMask ? <p>{copy.currentMask}</p> : null}
        {canvasButtons('mask')}
        {single?.mask?.pathData ? <EffectPathEditor key={JSON.stringify([ids[0], single.mask.id])}
          id={ids[0]!} effect="mask" d={single.mask.pathData} copy={copy} apply={apply} /> : null}
        <p className="image-editor-hint">{copy.sourceRetained}</p>
      </fieldset>
    </details>
    <details>
      <summary>{copy.textOnPath}</summary>
      {!textObject ? <p className="image-editor-hint">{copy.selectText}</p> : <fieldset disabled={blocked || !textReady}>
        {pathState && !pathState.supported ? <p className="image-editor-hint">{copy.importedText}</p> : null}
        <label>{copy.text}<textarea aria-label={copy.text} rows={2} maxLength={8192} value={pathText} onChange={event => setPathText(event.target.value)} /></label>
        <label>{copy.pathSource}<select aria-label={copy.pathSource} value={pathId} onChange={event => setPathId(event.target.value)}>
          <option value="">{copy.chooseSource}</option>{sourceOptions}</select></label>
        <div className="vector-property-grid">
          <Numeric label={copy.offset} value={textSettings.startOffset} onChange={value => setTextSettings(current => ({ ...current, startOffset: value }))} />
          <label>{copy.offsetUnit}<select aria-label={copy.offsetUnit} value={textSettings.offsetUnit}
            onChange={event => setTextSettings(current => ({ ...current, offsetUnit: event.target.value as VectorTextPathSettings['offsetUnit'] }))}>
            <option value="percent">{copy.percent}</option><option value="distance">{copy.distance}</option></select></label>
          <label>{copy.alignment}<select aria-label={copy.alignment} value={textSettings.anchor}
            onChange={event => setTextSettings(current => ({ ...current, anchor: event.target.value as VectorTextPathSettings['anchor'] }))}>
            <option value="start">{copy.start}</option><option value="middle">{copy.middle}</option><option value="end">{copy.end}</option></select></label>
        </div>
        <div className="vector-editor-toolbar">
          <button type="button" disabled={!pathAvailable} onClick={() => apply({ type: 'text-path', id: textObject.id,
            pathId, text: pathText, ...textSettings })}>{copy.attachText}</button>
          <button type="button" disabled={!pathAvailable} onClick={() => apply({ type: 'text-path', id: textObject.id,
            pathId, reverse: true, text: pathText, ...textSettings })}>{copy.attachReverse}</button>
          <button type="button" disabled={!pathState} onClick={() => apply({ type: 'update-text-path', id: textObject.id,
            text: pathText, ...textSettings })}>{copy.updateText}</button>
        </div>
        {pathState?.canvasPath && ids.length === 1 ? <button type="button"
          onClick={() => onEditEffect(textObject.id, 'text', pathState.canvasPath!)}>{copy.textCanvas}</button> : null}
        <p className="image-editor-hint">{copy.pathHint}</p>
        {pathState && !pathState.restorable ? <div className="vector-property-grid">
          <Numeric label={copy.detachX} value={releasePosition.x} onChange={x => setReleasePosition(current => ({ ...current, x }))} />
          <Numeric label={copy.detachY} value={releasePosition.y} onChange={y => setReleasePosition(current => ({ ...current, y }))} />
        </div> : null}
        <button type="button" disabled={!pathState} onClick={() => apply({ type: 'release-text-path', id: textObject.id,
          ...(!pathState?.restorable ? { position: releasePosition } : {}) })}>{copy.releaseText}</button>
        <p className="image-editor-hint">{copy.detachHint}</p>
      </fieldset>}
    </details>
    {error ? <p role="alert">{error}</p> : null}
  </section>;
}
