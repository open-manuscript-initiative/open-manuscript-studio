import { createContext, useContext, useMemo, useState, type ReactNode, type Ref } from 'react';
import { Palette, Pencil, Plus, Trash2 } from 'lucide-react';
import { useStudioStore } from '../app/useStudioStore';
import { savePublicationSwatches } from '../app/publicationSwatchActions';
import { useExplicitAcceptanceMutationBlocked } from '../editor/publicationEditorActivity';
import { useTranslation } from '../i18n';
import { printProductionCopy } from '../i18n/printProduction';
import { getSwatchCopy } from '../i18n/publicationSwatches';
import { validatePrintProductionSettings, type PrintInk } from '../model/printProduction';
import { frameColorInventory, type FrameColorChannel } from '../model/publicationFrameColors';
import { getFrameLayout, type FrameTextStyle } from '../model/publicationFrames';
import { getAppliedPublicationTemplate } from '../model/publicationTemplates';
import { readSwatches, solidRgb, SWATCH_LIMIT, SWATCH_NAME_LIMIT, validSwatches, type Swatches } from '../model/publicationSwatches';
import './publication-swatches.css';

const basic = ['#000000', '#475569', '#94a3b8', '#e2e8f0', '#ffffff', '#78350f', '#b91c1c', '#ea580c',
  '#eab308', '#15803d', '#0f766e', '#0284c7', '#1d4ed8', '#312e81', '#7e22ce', '#be185d'];

interface PaletteData {
  swatches: Swatches | null;
  inks: readonly PrintInk[];
  frames: string[];
  onSwatches(items: Swatches): void;
}
const Colors = createContext<PaletteData>({ swatches: null, inks: [], frames: [], onSwatches() {} });

export function ArtworkColors({ children, inks, swatches, onSwatches }: {
  children: ReactNode; inks?: readonly PrintInk[]; swatches: Swatches | null; onSwatches(items: Swatches): void;
}) {
  const manuscript = useStudioStore(state => state.manuscript);
  const source = useMemo(() => {
    if (inks) return inks;
    const settings = (getAppliedPublicationTemplate(manuscript)?.style ?? manuscript.embeddedPublicationProfile?.publicationStyle)?.printProduction;
    if (!settings) return [];
    try { validatePrintProductionSettings(settings); return settings.inks; }
    catch { return []; }
  }, [manuscript, inks]);
  const frames = useMemo(() => {
    try {
      const layout = getFrameLayout(manuscript);
      return layout ? frameColorInventory(layout, []).map(entry => entry.rgb) : [];
    } catch { return []; }
  }, [manuscript]);
  return <Colors.Provider value={{ swatches, inks: source, frames, onSwatches }}>{children}</Colors.Provider>;
}

export function GradientSwatches({ locale, index, onPick, disabled }: {
  locale: string; index?: number; onPick(rgb: string): void; disabled?: boolean;
}) {
  const { swatches, inks } = useContext(Colors);
  if (!swatches?.length && !inks.length) return null;
  const copy = getSwatchCopy(locale);
  const label = copy.stop + (index === undefined ? '' : ' ' + (index + 1));
  return <select className="gradient-swatches" aria-label={label} disabled={disabled} value=""
    onChange={event => { if (event.target.value) onPick(event.target.value); }}>
    <option value="" disabled>{label}</option>
    {swatches?.length ? <optgroup label={copy.saved}>{swatches.map(item =>
      <option key={item.rgb} value={item.rgb}>{item.name} · {item.rgb}</option>)}</optgroup> : null}
    {inks.length ? <optgroup label={copy.inks}>{inks.map(ink =>
      <option key={ink.sourceRgb} value={ink.sourceRgb.toLowerCase()}>{ink.name} · {ink.sourceRgb}</option>)}</optgroup> : null}
  </select>;
}

export function FrameSwatches({ value, onChange }: { value: FrameTextStyle; onChange(patch: Partial<FrameTextStyle>): void }) {
  const manuscript = useStudioStore(state => state.manuscript);
  const swatches = useMemo(() => readSwatches(manuscript), [manuscript]);
  const [channel, setChannel] = useState<FrameColorChannel>('fill');
  const [failed, setFailed] = useState(false);
  const blocked = useExplicitAcceptanceMutationBlocked(manuscript.id);
  const { locale } = useTranslation();
  function save(items: Swatches) {
    try { savePublicationSwatches(manuscript.id, swatches, items); setFailed(false); }
    catch { setFailed(true); }
  }
  return <Colors.Provider value={{ swatches, onSwatches: save, inks: [], frames: [] }}>
    <PublicationSwatches locale={locale} disabled={blocked} channel={channel} onChannel={setChannel} rgb={solidRgb(value[channel])}
      onPick={color => onChange({ [channel]: color })} />
    {failed && <small role="alert">{getSwatchCopy(locale).unavailable}</small>}
  </Colors.Provider>;
}

function ColorRow({ title, colors, active, onPick, more }: {
  title: string; colors: string[]; active?: string; onPick(rgb: string): void; more: string;
}) {
  const [limit, setLimit] = useState(24);
  if (!colors.length) return null;
  return <div role="group" aria-label={title}><strong>{title}</strong>
    <div className="swatch-grid">{colors.slice(0, limit).map(rgb =>
      <button type="button" key={rgb} title={rgb} aria-label={title + ' ' + rgb} aria-pressed={rgb === active}
        onClick={() => onPick(rgb)}><span style={{ backgroundColor: rgb }} /></button>)}</div>
    {colors.length > limit && <button type="button" onClick={() => setLimit(limit + 24)}>{more}</button>}
  </div>;
}

export function PublicationSwatches({ locale, channel, onChannel, rgb, artwork, onPick, disabled, panel }: {
  locale: string; channel: FrameColorChannel; onChannel(key: FrameColorChannel): void;
  rgb?: string; artwork?: string[]; onPick(rgb: string): void; disabled?: boolean; panel?: Ref<HTMLDetailsElement>;
}) {
  const { swatches, inks, frames, onSwatches } = useContext(Colors);
  const copy = getSwatchCopy(locale);
  const [name, setName] = useState('');
  const [manage, setManage] = useState('');
  const [rename, setRename] = useState('');
  const editing = swatches?.find(item => item.rgb === manage);
  const renamed = swatches?.map(item => item === editing ? { ...item, name: rename.trim() } : item);
  const added = swatches && rgb && [...swatches, { name: name.trim(), rgb }];
  const valid = validSwatches(added);
  const channels: FrameColorChannel[] = artwork ? ['fill', 'stroke'] : ['color', 'fill', 'stroke'];
  const row = { active: rgb, onPick, more: copy.more };
  return <details className="publication-swatches" ref={panel} tabIndex={-1}>
    <summary><Palette size={15} aria-hidden="true" /> {copy.palette}
      <span className="swatch-chip" style={{ backgroundColor: rgb }} /></summary>
    <fieldset disabled={disabled}>
      <div className="swatch-channels" role="group" aria-label={copy.target}>{channels.map(key =>
        <button type="button" key={key} aria-pressed={channel === key} onClick={() => onChannel(key)}>{copy[key]}</button>)}</div>
      <div className="swatch-current">
        <input type="color" aria-label={copy.rgb} value={rgb ?? '#000000'} onChange={event => onPick(event.target.value)} />
        <span aria-live="polite">{rgb ?? copy.choose}</span>
      </div>
      {swatches?.length ? <div role="group" aria-label={copy.saved}><strong>{copy.saved}</strong>
        <div className="swatch-list">{swatches.map(item => <button key={item.rgb} type="button" title={item.rgb}
          aria-pressed={item.rgb === rgb} onClick={() => onPick(item.rgb)}>
          <span className="swatch-chip" style={{ backgroundColor: item.rgb }} />{item.name}</button>)}</div>
      </div> : null}
      {swatches ? <>
        <div className="swatch-input">
          <input type="text" aria-label={copy.name} maxLength={SWATCH_NAME_LIMIT} placeholder={copy.name}
            value={name} onChange={event => setName(event.target.value)} />
          <button type="button" aria-label={copy.save} title={copy.save} disabled={!valid}
            onClick={() => { if (valid) { onSwatches(added); setName(''); } }}><Plus size={16} /></button>
        </div>
        {swatches.length >= SWATCH_LIMIT ? <small>{copy.limit}</small> : name.trim() && rgb && !valid && <small>{copy.invalid}</small>}
        {swatches.length > 0 && <details>
          <summary>{copy.manage}</summary>
          <select aria-label={copy.manage} value={editing?.rgb ?? ''} onChange={event => {
            setManage(event.target.value); setRename(swatches.find(item => item.rgb === event.target.value)?.name ?? '');
          }}>
            <option value="">{copy.manage}</option>
            {swatches.map(item => <option key={item.rgb} value={item.rgb}>{item.name} · {item.rgb}</option>)}
          </select>
          {editing && <div className="swatch-input">
            <input aria-label={copy.rename} value={rename} maxLength={SWATCH_NAME_LIMIT} onChange={event => setRename(event.target.value)} />
            <button type="button" aria-label={copy.rename} title={copy.rename} disabled={rename.trim() === editing.name || !validSwatches(renamed)}
              onClick={() => { if (validSwatches(renamed)) onSwatches(renamed); }}><Pencil size={14} /></button>
            <button type="button" aria-label={copy.remove} title={copy.remove}
              onClick={() => { onSwatches(swatches.filter(item => item !== editing)); setManage(''); }}><Trash2 size={14} /></button>
          </div>}
          <small>{copy.note}</small>
        </details>}
      </> : <small>{copy.unavailable}</small>}
      <ColorRow {...row} title={copy.basic} colors={basic} />
      {artwork && <ColorRow {...row} title={copy.artwork} colors={artwork} />}
      <ColorRow {...row} title={copy.frames} colors={frames} />
      {inks.length > 0 && <div role="group" aria-label={copy.inks}><strong>{copy.inks}</strong>
        <div className="swatch-list">{inks.map(ink => <button type="button" key={ink.sourceRgb}
          aria-pressed={ink.sourceRgb.toLowerCase() === rgb} onClick={() => onPick(ink.sourceRgb.toLowerCase())}>
          <span className="swatch-chip" style={{ backgroundColor: ink.sourceRgb }} />
          <span>{ink.name} · {ink.sourceRgb}<small>{copy[ink.kind]} · CMYK {ink.cmyk.join(' / ')} %{ink.overprint && ' · ' + printProductionCopy(locale).overprint}</small></span>
        </button>)}</div>
      </div>}
    </fieldset>
  </details>;
}
