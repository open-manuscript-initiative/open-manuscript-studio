import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Blend, Eye } from 'lucide-react';
import type { getVectorEffectsCopy } from '../i18n/vectorEffects';
import { applyVectorDocumentEdit, type VectorElementInfo } from '../services/vectorDocumentEditing';
import { blendModes, type BlendMode, type GraphicEffects } from '../services/vectorEffects';

type Copy = ReturnType<typeof getVectorEffectsCopy>;
const defaults = {
  blend: 'normal' as BlendMode, isolate: false, detach: false, blur: '0',
  shadow: false, x: '4', y: '4', softness: '3', color: '#000000', opacity: '40',
};
type Fields = typeof defaults;
type Draft = { source: string; item: VectorElementInfo; fields: Fields };

function initial(item: VectorElementInfo): Fields {
  const shadow = item.effects?.shadow;
  return {
    ...defaults, blend: (item.attributes['mix-blend-mode'] ?? 'normal') as BlendMode,
    isolate: item.attributes.isolation === 'isolate', blur: String(item.effects?.blur ?? 0),
    ...(shadow && { shadow: true, x: String(shadow.x), y: String(shadow.y), color: shadow.color,
      softness: String(shadow.blur), opacity: String(Number((100 * shadow.opacity).toPrecision(12))) }),
  };
}

function customFilter(item: VectorElementInfo) {
  return !item.effects && (item.attributes.filter ?? 'none') !== 'none';
}

function settings(item: VectorElementInfo, fields: Fields): GraphicEffects {
  const before = initial(item), effects: GraphicEffects = {};
  if (fields.blend !== before.blend) effects.blend = fields.blend;
  if (fields.isolate !== before.isolate) effects.isolate = fields.isolate;
  const changedShadow = fields.shadow && (['x', 'y', 'softness', 'color', 'opacity'] as const)
    .some(key => before[key] !== fields[key]);
  const numeric = (value: string) => value.trim() ? Number(value) : NaN;
  if (fields.detach || (!customFilter(item) &&
    (before.blur !== fields.blur || before.shadow !== fields.shadow || changedShadow))) {
    effects.filter = { blur: numeric(fields.blur) };
    if (fields.shadow) effects.filter.shadow = {
      x: numeric(fields.x), y: numeric(fields.y), blur: numeric(fields.softness),
      color: fields.color, opacity: numeric(fields.opacity) / 100,
    };
  }
  return effects;
}

/** A preview is always computed from the last committed source. It cannot
 * become an undo step, a clipboard source or a saved image until applied. */
export function useEffectsPreview(source: string | undefined, item: VectorElementInfo | undefined, disabled: boolean) {
  const panel = useRef<HTMLDetailsElement>(null);
  const [edit, setEdit] = useState<Draft>();
  const [result, setResult] = useState<{ draft: Draft; svg?: string }>();
  const [original, setOriginal] = useState(false);
  const draft = edit && !disabled && edit.item === item && edit.source === source ? edit : undefined;
  useEffect(() => {
    if (!draft) { setEdit(undefined); setResult(undefined); setOriginal(false); return; }
    const timer = setTimeout(() => {
      try {
        const svg = applyVectorDocumentEdit(draft.source, { type: 'effects', id: draft.item.id,
          settings: settings(draft.item, draft.fields) });
        setResult({ draft, svg });
      } catch { setResult({ draft }); }
    }, 75);
    return () => clearTimeout(timer);
  }, [draft]);
  const active = !!draft;
  useLayoutEffect(() => {
    if (panel.current?.open) panel.current.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const current = draft && result?.draft === draft ? result : undefined;
  const cancel = () => { setEdit(undefined); setOriginal(false); };
  function update(patch: Partial<Fields>) {
    if (!source || !item || disabled) return;
    const fields = { ...(draft?.fields ?? initial(item)), ...patch };
    setOriginal(false);
    if (!Object.keys(settings(item, fields)).length) cancel();
    else setEdit({ source, item, fields });
  }
  return { panel, draft, update, cancel, original, setOriginal, svg: current?.svg,
    preview: draft && !original && result?.draft.source === source && result?.draft.item === item ? result?.svg : undefined,
    invalid: !!current && !current.svg };
}

export function VectorEffectsControls({ item, copy, api, disabled, onApply }: {
  item: VectorElementInfo; copy: Copy; api: ReturnType<typeof useEffectsPreview>;
  disabled: boolean; onApply(svg: string): void;
}) {
  const { panel, draft, update, cancel, original, setOriginal, svg, invalid } = api;
  const values = draft?.fields ?? initial(item);
  const custom = customFilter(item);
  const field = (key: 'x' | 'y' | 'softness' | 'opacity' | 'blur', min = 0, max = 128) =>
    <label>{copy[key]}<input type="number" step="any" min={min} max={max} value={values[key]}
      onChange={event => update({ [key]: event.target.value })} /></label>;
  return <details className="vector-drawing-settings vector-graphic-effects" ref={panel} tabIndex={-1}
    onToggle={event => { if (!event.currentTarget.open) cancel(); }}>
    <summary><Blend size={16} aria-hidden="true" /> {copy.title}</summary>
    <fieldset disabled={disabled}>
      <label>{copy.blend}<select value={values.blend}
        onChange={event => update({ blend: event.target.value as BlendMode })}>
        {blendModes.map(mode => <option key={mode} value={mode}>{copy.modes[mode]}</option>)}
      </select></label>
      {(item.tag === 'g' || item.tag === 'svg' || values.isolate) && <label className="vector-fx-check">
        <input type="checkbox" checked={values.isolate} onChange={e => update({ isolate: e.target.checked })} />
        {copy.isolate}</label>}
      {custom && <>
        <small className="image-editor-hint">{copy.imported}</small>
        <label className="vector-fx-check"><input type="checkbox" checked={values.detach}
          onChange={e => update({ ...defaults, blend: values.blend, isolate: values.isolate, detach: e.target.checked })} />
          {copy.replace}</label>
      </>}
      {(!custom || values.detach) && <>
        {field('blur')}
        <label className="vector-fx-check"><input type="checkbox" checked={values.shadow}
          onChange={e => update({ shadow: e.target.checked })} />{copy.shadow}</label>
        {values.shadow && <div className="vector-property-grid">
          {field('x', -10000, 10000)}{field('y', -10000, 10000)}
          {field('softness')}{field('opacity', 0, 100)}
          <label>{copy.color}<input type="color" value={values.color}
            onChange={e => update({ color: e.target.value })} /></label>
          <output>{values.color.toUpperCase()}</output>
        </div>}
      </>}
      {invalid && <small role="alert">{copy.error}</small>}
      {draft && <>
        <button type="button" aria-pressed={original} onClick={() => setOriginal(!original)}>
          <Eye size={14} aria-hidden="true" /> {copy.original}</button>
        <div className="vector-editor-toolbar">
          <button type="button" onClick={cancel}>{copy.cancel}</button>
          <button type="button" className="image-editor-primary" disabled={!svg}
            onClick={() => { if (svg) { onApply(svg); cancel(); } }}>{copy.apply}</button>
        </div>
      </>}
      {!custom && (values.blend !== 'normal' || values.isolate || values.shadow || values.blur !== '0') &&
        <button type="button" onClick={() => update(defaults)}>{copy.clear}</button>}
      <small className="image-editor-hint">{copy.hint}</small>
    </fieldset>
  </details>;
}
