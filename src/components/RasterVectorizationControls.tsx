import { rasterWorkspaceCopy } from '../i18n/rasterWorkspace';
import { useEffect, useRef } from 'react';
import { getRasterVectorizationCopy, type RasterVectorizationCopy } from '../i18n/rasterVectorization';
import type { RasterVectorizationOptions } from '../services/rasterVectorizationProtocol';
import './raster-vectorization.css';

export interface RasterVectorizationSummary {
  pathCount: number;
  nodeCount: number;
  colorCount: number;
  workingWidth: number;
  workingHeight: number;
  omittedPixels: number;
}

interface Props {
  locale: string;
  settings: RasterVectorizationOptions;
  disabled: boolean;
  locked: boolean;
  pending: boolean;
  hasVector: boolean;
  objectMode: boolean;
  summary?: RasterVectorizationSummary;
  error?: unknown;
  onChange(settings: RasterVectorizationOptions): void;
  onTrace(): void;
  onTraceRegion?: () => void;
  onCancel(): void;
}

/** Tracing only prepares the enclosing editor's draft; Apply owns persistence. */
export function RasterVectorizationControls({ locale, settings, disabled, locked, pending, hasVector, objectMode,
  summary, error, onChange, onTrace, onTraceRegion, onCancel }: Props) {
  const copy = getRasterVectorizationCopy(locale);
  const raster = rasterWorkspaceCopy(locale);
  const details = useRef<HTMLDetailsElement>(null);
  const lastSummary = useRef<RasterVectorizationSummary | undefined>(undefined);
  useEffect(() => {
    // Let the canvas take the available space when entering object editing.
    // The user can still reopen the controls to retrace without leaving it.
    if (objectMode && details.current) details.current.open = false;
  }, [objectMode]);
  useEffect(() => {
    // Reveal the comparison after a completed attempt. Cancellation retains
    // the same summary and leaves the settings open for the next attempt.
    if (summary && summary !== lastSummary.current) {
      lastSummary.current = summary;
      if (details.current) details.current.open = false;
    }
  }, [summary]);
  const patch = (change: Partial<RasterVectorizationOptions>) => onChange({ ...settings, ...change });
  return <><details ref={details} className="raster-vectorization">
    <summary>{copy.title}</summary>
    <div className="raster-vectorization-content">
      <p>{copy.description}</p>
      <p className="image-editor-hint">{copy.approximateHint}</p>
      <fieldset disabled={disabled || locked || pending}>
        <legend>{copy.mode}</legend>
        <div className="raster-vectorization-settings">
          <label>{copy.mode}<select value={settings.mode} onChange={event => patch({ mode: event.target.value as RasterVectorizationOptions['mode'] })}>
            <option value="color">{copy.color}</option><option value="monochrome">{copy.monochrome}</option>
          </select></label>
          {settings.mode === 'color'
            ? <Range label={copy.colors} min={2} max={16} value={settings.colors} onChange={colors => patch({ colors })} />
            : <Range label={copy.threshold} min={0} max={255} value={settings.threshold} onChange={threshold => patch({ threshold })} />}
          <Range label={copy.smoothing} min={0} max={2} step={0.1} value={settings.smoothing} onChange={smoothing => patch({ smoothing })} />
          <Range label={copy.minArea} min={0} max={64} value={settings.minArea} onChange={minArea => patch({ minArea })} />
          <Range label={copy.alphaThreshold} min={0} max={254} value={settings.alphaThreshold} onChange={alphaThreshold => patch({ alphaThreshold })} />
        </div>
        <p className="image-editor-hint">{copy.smoothingHint} {copy.minAreaHint}</p>
        <p className="image-editor-hint">{copy.alphaHint}</p>
        {settings.mode === 'monochrome' ? <p className="image-editor-hint">{copy.monochromeHint}</p> : null}
      </fieldset>
      <p className="image-editor-hint">{copy.sourceHint}</p>
      <p className="image-editor-hint">{raster.region}</p>
      {hasVector ? <p className="image-editor-hint">{copy.retraceHint}</p> : null}
      {locked ? <p className="image-editor-notice">{copy.locked}</p> : null}
      <div className="image-editor-button-row">
        <button type="button" disabled={disabled || locked || pending} onClick={onTrace}>{hasVector ? copy.retrace : copy.start}</button>
        {onTraceRegion && <button type="button" disabled={disabled || locked || pending} onClick={onTraceRegion}>{raster.trace}</button>}
        {pending ? <><span role="status">{copy.processing}</span><button type="button" onClick={onCancel}>{copy.cancel}</button></> : null}
      </div>
      {error ? <p className="image-editor-error" role="alert">{errorText(error, copy)}</p> : null}
    </div>
  </details>
    {summary && !pending && !error ? <div className="raster-vectorization-result" role="status">
      <p>{copy.ready}</p>
      <p className="image-editor-hint">{summary.pathCount} {copy.paths} · {summary.nodeCount} {copy.nodes} · {summary.colorCount} {copy.colorCount}</p>
      <p className="image-editor-hint">{copy.resolution}: {summary.workingWidth} × {summary.workingHeight} px{summary.omittedPixels > 0 ? ` · ${copy.omitted}: ${summary.omittedPixels}` : ''}</p>
    </div> : null}
  </>;
}

function Range({ label, min, max, step = 1, value, onChange }: {
  label: string; min: number; max: number; step?: number; value: number; onChange(value: number): void;
}) {
  return <label><span className="image-editor-range-label"><span>{label}</span><output>{value}</output></span>
    <input type="range" aria-label={label} min={min} max={max} step={step} value={value}
      onChange={event => onChange(event.currentTarget.valueAsNumber)} />
  </label>;
}

function errorText(error: unknown, copy: RasterVectorizationCopy): string {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  return code === 'unsupported-source' ? copy.empty : code === 'source-limit' ? copy.sourceLimit : code === 'output-limit' ? copy.outputLimit
    : code === 'timeout' ? copy.timeout : code === 'unsupported-browser' ? copy.unavailable : copy.failed;
}
