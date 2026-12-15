import { useEffect, useState, type Ref } from 'react';
import { AlignStartHorizontal, Blocks } from 'lucide-react';
import type { getVectorEditingCopy } from '../i18n/vectorEditing';
import type { getVectorLayoutCopy } from '../i18n/vectorLayout';
import type { Arrangement, GapGuide } from '../services/vectorArrangement';
import type { VectorDocumentView, VectorElementInfo } from '../services/vectorDocumentEditing';
import { drawingScale, type DrawingUnit } from '../services/vectorMeasurements';
import type { ArtworkSymbol, LibraryEdit, TileSettings } from '../services/vectorSymbols';
import { inspectSvgImage } from '../services/svgImageEditing';

type Copy = ReturnType<typeof getVectorLayoutCopy>;
type Panel = { panel: Ref<HTMLDetailsElement>; copy: Copy; picked: VectorElementInfo[] };

export function ArrangeControls({ panel, picked, copy, labels, unit, scale, onArrange }: Panel & {
  labels: ReturnType<typeof getVectorEditingCopy>; unit: DrawingUnit; scale: ReturnType<typeof drawingScale>;
  onArrange(rule: Arrangement): void;
}) {
  const multiple = picked.length > 1;
  const [basis, setBasis] = useState<Arrangement['reference']>('selection');
  const [keyId, setKeyId] = useState('');
  const [fixed, setFixed] = useState(false);
  const [distance, setDistance] = useState('0');
  const key = picked.find(el => el.id === keyId)?.id ?? picked[0]!.id;
  const reference = multiple ? basis : 'artboard';
  const exact = fixed || reference === 'key';
  const distribute = reference === 'artboard' || picked.length > 2;
  const valid = distance.trim() !== '' && Number.isFinite(Number(distance)) && Number(distance) >= 0;
  return <details className="vector-drawing-settings vector-arrange" ref={panel} tabIndex={-1}>
    <summary><AlignStartHorizontal size={16} aria-hidden="true" /> {copy.arrange}</summary>
    <fieldset>
      <label>{copy.relative}<select value={reference} disabled={!multiple}
        onChange={event => setBasis(event.target.value as Arrangement['reference'])}>
        {(['selection', 'artboard', 'key'] as const).map(item => <option value={item} key={item}>{copy[item]}</option>)}
      </select></label>
      {reference === 'key' && <label>{copy.key}<select value={key} onChange={event => setKeyId(event.target.value)}>
        {picked.map(el => <option key={el.id} value={el.id}>{el.label}</option>)}
      </select></label>}
      <div className="vector-property-grid">
        {([0, .5, 1] as const).flatMap((fraction, index) => (['x', 'y'] as const).map(axis =>
          <button type="button" key={axis + fraction} onClick={() => onArrange({ action: 'align', reference, key, axis, fraction })}>
            {(axis === 'x' ? [labels.alignLeft, labels.alignCenter, labels.alignRight] :
              [labels.alignTop, labels.alignMiddle, labels.alignBottom])[index]}
          </button>))}
      </div>
      {multiple && <>
        <div className="vector-property-grid">
          {(['x', 'y'] as const).map(axis => <button type="button" key={axis} disabled={reference === 'key' || !distribute}
            onClick={() => onArrange({ action: 'centres', reference, axis })}>{axis === 'x' ? labels.distributeX : labels.distributeY}</button>)}
        </div>
        <label className="vector-checkbox"><input type="checkbox" checked={exact} disabled={reference === 'key'}
          onChange={event => setFixed(event.target.checked)} />{copy.fixed}</label>
        {exact && <label>{copy.gap} ({unit})<input type="number" step="any" min={0} value={distance}
          onChange={event => setDistance(event.target.value)} /></label>}
        <div className="vector-property-grid">
          {(['x', 'y'] as const).map(axis => <button type="button" key={axis} disabled={exact ? !valid : !distribute}
            onClick={() => onArrange({ action: 'gaps', reference, key, axis,
              gap: exact ? scale.local(axis === 'x' ? 'width' : 'height', Number(distance)) : undefined })}>
            {axis === 'x' ? copy.horizontal : copy.vertical}
          </button>)}
        </div>
      </>}
    </fieldset>
  </details>;
}

export function GapIndicator({ guide, scale, unit, size }: {
  guide: GapGuide; scale: ReturnType<typeof drawingScale>; unit: DrawingUnit; size: number;
}) {
  const horizontal = guide.axis === 'x';
  const text = Number(scale.display(horizontal ? 'width' : 'height', guide.length).toFixed(3)) + ' ' + unit;
  return <g data-snap-kind="gap" data-snap-axis={guide.axis} className="vector-gap-guide">
    {guide.starts.map((start, index) => <g key={index}
      transform={horizontal ? 'translate(' + start + ' ' + guide.cross + ')' : 'translate(' + guide.cross + ' ' + start + ') rotate(90)'}>
      <path d={'M0 0 H' + guide.length + ' M0 ' + -size + ' V' + size + ' M' + guide.length + ' ' + -size + ' V' + size}
        vectorEffect="non-scaling-stroke" />
      <text x={guide.length / 2} y={-size * 1.5} fontSize={size * 2.45} strokeWidth={size * .7} textAnchor="middle">{text}</text>
    </g>)}
  </g>;
}

// Only render the selected symbol, from a revalidated, detached image. Avoid
// mounting imported XML in the host DOM or drawing the library while dragging.
function SymbolPreview({ source, entry }: { source: string; entry: ArtworkSymbol }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let next = '';
    try {
      const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
      for (const child of Array.from(root.children)) if (!['defs', 'style'].includes(child.localName)) child.remove();
      root.setAttribute('viewBox', '0 0 ' + entry.width + ' ' + entry.height);
      root.setAttribute('width', '96'); root.setAttribute('height', '64');
      for (const key of ['transform', 'style', 'preserveAspectRatio', 'filter', 'mask', 'clip-path']) root.removeAttribute(key);
      const use = root.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'use');
      use.setAttribute('href', '#' + entry.id); use.setAttribute('width', String(entry.width)); use.setAttribute('height', String(entry.height));
      root.appendChild(use);
      const svg = inspectSvgImage(new TextEncoder().encode(new XMLSerializer().serializeToString(root))).svg;
      next = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    } catch { /* Optional thumbnails may exceed the budget for a different viewport. */ }
    setUrl(next);
    return () => { if (next) URL.revokeObjectURL(next); };
  }, [source, entry]);
  return url ? <img className="vector-symbol-thumb" alt={entry.name} src={url} /> : null;
}

type Edit = (command: LibraryEdit) => VectorDocumentView | undefined;
function PatternControls({ entry, item, copy, edit }: { entry: ArtworkSymbol; item: VectorElementInfo; copy: Copy; edit: Edit }) {
  const initial = item.tile?.symbol === entry.id ? item.tile : { width: entry.width, gapX: 0, gapY: 0, x: 0, y: 0, angle: 0 };
  const keys = ['width', 'angle', 'gapX', 'gapY', 'x', 'y'] as const;
  const [values, setValues] = useState(() => Object.fromEntries(keys.map(key => [key, String(initial[key])])));
  const tile: TileSettings = { symbol: entry.id, width: Number(values.width), angle: Number(values.angle),
    gapX: Number(values.gapX), gapY: Number(values.gapY), x: Number(values.x), y: Number(values.y) };
  const valid = keys.every(key => values[key]?.trim() && Number.isFinite(tile[key])) && tile.width > 0 &&
    tile.gapX >= 0 && tile.gapY >= 0 && Math.abs(tile.angle) <= 360;
  return <>
    <div className="vector-property-grid">
      {keys.map(key => <label key={key}>{copy[key]}<input type="number" step="any" value={values[key]}
        onChange={event => setValues({ ...values, [key]: event.target.value })} /></label>)}
    </div>
    <button type="button" disabled={!valid} onClick={() => edit({ type: 'pattern', id: item.id, tile })}>{copy.apply}</button>
    {item.tile && <button type="button" onClick={() => edit({ type: 'pattern', id: item.id, tile: null })}>{copy.release}</button>}
  </>;
}

export function LibraryControls({ panel, picked, copy, view, edit, disabled, protectedSelection, layer, canInsert }: Panel & {
  view: VectorDocumentView; edit: Edit; disabled: boolean; protectedSelection: boolean; layer?: string; canInsert: boolean;
}) {
  const [name, setName] = useState('');
  const [current, setCurrent] = useState('');
  const [rename, setRename] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState(false);
  const item = picked.length === 1 ? picked[0] : undefined;
  const entry = view.symbols.find(s => s.id === current) ?? view.symbols[0];
  const linked = item?.symbolId ?? item?.tile?.symbol;
  const ids = picked.map(el => el.id);
  const selection = JSON.stringify(ids);
  useEffect(() => { if (linked) setCurrent(linked); }, [linked, item?.id]);
  useEffect(() => { setRename(entry?.name ?? ''); }, [entry?.id, entry?.name]);
  useEffect(() => { setConfirm(false); }, [view.svg, selection, entry?.id, open]);
  const canSave = picked.length > 0 && !protectedSelection && !picked.some(el => el.isLayer);
  return <details className="vector-drawing-settings vector-library" tabIndex={-1} ref={panel}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><Blocks size={16} aria-hidden="true" /> {copy.library}</summary>
    <fieldset disabled={disabled}>
      <label>{copy.name}<input type="text" maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      <button type="button" disabled={!canSave || !name.trim()} onClick={() => {
        const updated = edit({ type: 'symbol-save', ids, name });
        if (updated) {
          const created = updated.symbols.find(s => !view.symbols.some(old => s.id === old.id));
          if (created) setCurrent(created.id);
          setName('');
        }
      }}>{copy.save}</button>
      {entry && <>
        <div className="vector-symbol-choice">
          {open && !disabled && <SymbolPreview source={view.svg} entry={entry} />}
          <label>{copy.symbol}<select value={entry.id} onChange={event => setCurrent(event.target.value)}>
            {view.symbols.map((s, i) => <option key={s.id} value={s.id}>{i + 1} · {s.name}</option>)}
          </select></label>
        </div>
        <button type="button" disabled={!canInsert} onClick={() =>
          edit({ type: 'symbol-place', parentId: layer, symbol: entry.id })}>{copy.insert}</button>
        {item?.symbolId && view.symbols.find(s => s.id === item.symbolId)?.managed &&
          <button type="button" disabled={protectedSelection}
            onClick={() => edit({ type: 'symbol-detach', id: item.id })}>{copy.detach}</button>}
        {entry.managed && <details className="vector-library-manage">
          <summary>{copy.symbol} · {entry.name}</summary>
          <fieldset>
            <label>{copy.rename}<input type="text" value={rename} maxLength={120} onChange={event => setRename(event.target.value)} /></label>
            <button type="button" disabled={!rename.trim() || rename.trim() === entry.name}
              onClick={() => edit({ type: 'symbol-rename', symbol: entry.id, name: rename })}>{copy.rename}</button>
            {confirm ? <>
              <small role="alert">{copy.warning}</small>
              <div className="vector-editor-toolbar">
                <button type="button" onClick={() => setConfirm(false)}>{copy.cancel}</button>
                <button type="button" disabled={!canSave} onClick={() => {
                  edit({ type: 'symbol-save', ids, name: entry.name, replace: entry.id }); setConfirm(false);
                }}>{copy.confirm}</button>
              </div>
            </> : <button type="button" disabled={!canSave || item?.symbolId === entry.id || item?.tile?.symbol === entry.id}
              onClick={() => setConfirm(true)}>{copy.replace}</button>}
            <button type="button" disabled={entry.referenced}
              onClick={() => edit({ type: 'symbol-delete', symbol: entry.id })}>{copy.remove}</button>
            {entry.referenced && <small className="image-editor-hint">{copy.used}</small>}
          </fieldset>
        </details>}
        <strong>{copy.pattern}</strong>
        {item && !protectedSelection && ['rect', 'circle', 'ellipse', 'polygon', 'polyline', 'path', 'text'].includes(item.tag) &&
          <PatternControls key={JSON.stringify([item.id, entry.id, item.tile])} copy={copy} entry={entry} item={item} edit={edit} />}
        <small className="image-editor-hint">{copy.hint}</small>
      </>}
    </fieldset>
  </details>;
}
