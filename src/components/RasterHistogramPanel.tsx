import { useEffect, useState } from 'react';
import { rasterHistogramCopy } from '../i18n/rasterHistogram';
import { HISTOGRAM_CHANNELS, histogramFraction, type HistogramChannel, type RasterHistogram } from '../model/rasterHistogram';
import type { ImageEditRecipe } from '../model/imageEditing';
import type { ScanCorners } from '../model/scanCorrection';
import type { ImageEditingSession } from '../app/imageEditingActions';
import { renderEditedImage } from '../services/imageEditing';
import { analyzeRasterPreview } from '../services/rasterHistogram';

type Measurement = { histogram: RasterHistogram } | { failed: true };
type SourceResult = { session: ImageEditingSession; geometryKey: string; perspective?: ScanCorners; measurement: Measurement };
type EditedResult = { blob: Blob; measurement: Measurement };

export function RasterHistogramPanel(props: {
  locale: string; session: ImageEditingSession; geometryKey: string; perspective?: ScanCorners;
  edited?: Blob; previewFailed: boolean; previewMaxEdge: number;
}) {
  const copy = rasterHistogramCopy(props.locale);
  const [open, setOpen] = useState(false);
  return <section className="raster-histogram">
    <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>{copy.title}</button>
    {open && <HistogramMeasurement {...props} />}
  </section>;
}

function HistogramMeasurement({ locale, session, geometryKey, perspective, edited, previewFailed, previewMaxEdge }: {
  locale: string; session: ImageEditingSession; geometryKey: string; perspective?: ScanCorners;
  edited?: Blob; previewFailed: boolean; previewMaxEdge: number;
}) {
  const copy = rasterHistogramCopy(locale);
  const [channel, setChannel] = useState<HistogramChannel>('luma');
  const [sourceResult, setSourceResult] = useState<SourceResult>();
  const [editedResult, setEditedResult] = useState<EditedResult>();

  // Only geometry changes invalidate the neutral reference, not slider moves.
  useEffect(() => {
    const controller = new AbortController();
    const publish = (measurement: Measurement) => {
      if (!controller.signal.aborted) setSourceResult({ session, geometryKey, perspective, measurement });
    };
    const timer = setTimeout(() => {
      void renderEditedImage(session.sourceBytes, session.sourceMediaType, JSON.parse(geometryKey) as ImageEditRecipe,
        { previewMaxEdge, perspective, signal: controller.signal })
        .then(result => analyzeRasterPreview(result.blob, previewMaxEdge, controller.signal))
        .then(histogram => publish({ histogram }), () => publish({ failed: true }));
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [session, geometryKey, perspective, previewMaxEdge]);

  useEffect(() => {
    if (!edited) return;
    const controller = new AbortController();
    const publish = (measurement: Measurement) => {
      if (!controller.signal.aborted) setEditedResult({ blob: edited, measurement });
    };
    void analyzeRasterPreview(edited, previewMaxEdge, controller.signal)
      .then(histogram => publish({ histogram }), () => publish({ failed: true }));
    return () => controller.abort();
  }, [edited, previewMaxEdge]);

  const source = sourceResult?.session === session && sourceResult.geometryKey === geometryKey &&
    sourceResult.perspective === perspective ? sourceResult.measurement : undefined;
  const result = edited && editedResult?.blob === edited ? editedResult.measurement : undefined;
  const failed = previewFailed || (source && 'failed' in source) || (result && 'failed' in result);
  const ready = source && 'histogram' in source && result && 'histogram' in result;
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 });
  const count = new Intl.NumberFormat(locale);
  const value = (histogram: RasterHistogram, key: 'black' | 'white' | 'channelLow' | 'channelHigh') => {
    const fraction = histogramFraction(histogram[key], histogram.pixels);
    return fraction === undefined ? '—' : percent.format(fraction);
  };
  return <>
    <p className="image-editor-hint">{copy.hint} {copy.preview}</p>
    <label>{copy.channel}<select value={channel} onChange={event => setChannel(event.target.value as HistogramChannel)}>
      {HISTOGRAM_CHANNELS.map(key => <option key={key} value={key}>{copy[key]}</option>)}
    </select></label>
    {failed ? <p role="status">{copy.failed}</p> : ready ? <>
      {source.histogram.pixels || result.histogram.pixels ? <HistogramChart before={source.histogram} after={result.histogram}
        channel={channel} sourceLabel={copy.source} editedLabel={copy.edited} /> : <p>{copy.empty}</p>}
      <table className="raster-histogram-values" aria-label={copy.title}>
        <thead><tr><th scope="col"></th><th scope="col">{copy.source}</th><th scope="col">{copy.edited}</th></tr></thead>
        <tbody>
          <tr><th scope="row">{copy.samples}</th><td>{count.format(source.histogram.pixels)}</td><td>{count.format(result.histogram.pixels)}</td></tr>
          {(['black', 'white', 'channelLow', 'channelHigh'] as const).map(key => <tr key={key}>
            <th scope="row">{copy[key]}</th><td>{value(source.histogram, key)}</td><td>{value(result.histogram, key)}</td>
          </tr>)}
        </tbody>
      </table>
    </> : <p role="status">{copy.preparing}</p>}
  </>;
}

function HistogramChart({ before, after, channel, sourceLabel, editedLabel }: {
  before: RasterHistogram; after: RasterHistogram; channel: HistogramChannel; sourceLabel: string; editedLabel: string;
}) {
  // Both panels use the same normalized vertical scale for the selected channel.
  const fractions = (histogram: RasterHistogram) => Array.from(histogram.bins[channel], count => histogramFraction(count, histogram.pixels) ?? 0);
  const original = fractions(before), edited = fractions(after);
  const peak = Math.max(...original, ...edited, Number.EPSILON);
  const path = (values: number[]) => values.map((value, i) => `M${i + .5} 64v${-64 * value / peak}`).join(' ');
  return <div className="raster-histogram-chart" aria-hidden="true">
    <small>{sourceLabel}</small>
    <svg viewBox="0 0 256 64" preserveAspectRatio="none"><path d={path(original)} className="raster-histogram-before" /></svg>
    <small>{editedLabel}</small>
    <svg viewBox="0 0 256 64" preserveAspectRatio="none"><path d={path(edited)} className="raster-histogram-after" /></svg>
    <div><span>0</span><span>128</span><span>255</span></div>
  </div>;
}
