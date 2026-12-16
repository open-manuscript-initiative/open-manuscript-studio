import { useState } from 'react';
import { rasterToneCopy } from '../i18n/rasterTone';
import { DEFAULT_RASTER_TONE, type RasterToneRecipe } from '../model/imageEditing';

export function RasterToneControls({ locale, tone, onChange, onEnd }: {
  locale: string; tone?: RasterToneRecipe;
  onChange(tone: RasterToneRecipe | undefined, group: string | null): void; onEnd(): void;
}) {
  const copy = rasterToneCopy(locale);
  const [open, setOpen] = useState(!!tone);
  const value = tone ?? DEFAULT_RASTER_TONE;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const control = (key: string, label: string, current: number, min: number, max: number, step: number,
    change: (next: number) => RasterToneRecipe) => <label key={key}>
    <span className="image-editor-range-label"><span>{label}</span><output>{number.format(current)}</output></span>
    <input type="range" aria-label={label} min={min} max={max} step={step} value={current}
      onChange={event => onChange(change(event.currentTarget.valueAsNumber), 'raster-tone-' + key)}
      onPointerUp={onEnd} onKeyUp={onEnd} onBlur={onEnd} />
  </label>;
  return <section className="raster-tone-controls">
    <button type="button" aria-expanded={open} onClick={() => setOpen(current => !current)}>{copy.title}</button>
    {open && <>
      <p className="image-editor-hint">{copy.hint}</p>
      <fieldset><legend>{copy.levels}</legend>
        {control('black', copy.black, value.blackPoint, 0, value.whitePoint - 1, 1, blackPoint => ({ ...value, blackPoint }))}
        {control('white', copy.white, value.whitePoint, value.blackPoint + 1, 255, 1, whitePoint => ({ ...value, whitePoint }))}
        {control('gamma', copy.gamma, value.gamma, .1, 5, .05, gamma => ({ ...value, gamma }))}
      </fieldset>
      <fieldset><legend>{copy.balance}</legend>
        {(['redGain', 'greenGain', 'blueGain'] as const).map((key, index) =>
          control(key, [copy.red, copy.green, copy.blue][index]!, value[key], .5, 2, .01, next => ({ ...value, [key]: next })))}
      </fieldset>
      <fieldset><legend>{copy.curve}</legend>
        <svg className="raster-tone-curve" viewBox="0 0 255 255" role="img" aria-label={copy.curve}>
          <path d="M0 191H255M0 127H255M0 63H255M64 0V255M128 0V255M192 0V255" className="raster-tone-grid" />
          <path d="M0 255L255 0" className="raster-tone-grid" strokeDasharray="4 4" />
          <polyline points={'0,255 64,' + (255 - value.curve[0]) + ' 128,' + (255 - value.curve[1]) + ' 192,' + (255 - value.curve[2]) + ' 255,0'} className="raster-tone-line" />
          {value.curve.map((ordinate, index) => <circle key={index} cx={64 * (index + 1)} cy={255 - ordinate} r={4} className="raster-tone-point" />)}
        </svg>
        <div className="raster-tone-axis" aria-hidden="true"><span>0</span><span>128</span><span>255</span></div>
        {([copy.shadows, copy.midtones, copy.highlights] as const).map((label, index) =>
          control('curve-' + index, label, value.curve[index]!, index === 0 ? 0 : value.curve[index - 1]!,
            index === 2 ? 255 : value.curve[index + 1]!, 1, ordinate => {
              const curve: [number, number, number] = [...value.curve];
              curve[index] = ordinate;
              return { ...value, curve };
            }))}
      </fieldset>
      <button type="button" disabled={!tone} onClick={() => { onEnd(); onChange(undefined, null); }}>{copy.reset}</button>
    </>}
  </section>;
}
