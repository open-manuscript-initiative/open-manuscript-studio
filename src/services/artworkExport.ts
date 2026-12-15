import type { ScanCorners } from '../model/scanCorrection';
import { XMLSerializer } from '@xmldom/xmldom';
import { hasImageEdits, type ImageEditRecipe } from '../model/imageEditing';
import { defaultPrintProductionSettings, validatePrintProductionSettings, type PrintProductionSettings } from '../model/printProduction';
import { solidRgb } from '../model/publicationSwatches';
import { inspectImageEditSource, renderEditedImage } from './imageEditing';
import { bytesToBase64, pdfSvgProjection } from './pdfImageProjection';
import { inspectSvgImage, parseSvgForPrint } from './svgImageEditing';
import { svgImagePngFallback } from './svgImageExport';

export type ArtworkFormat = 'svg' | 'png' | 'pdf' | 'press';
export type ArtworkSize = { width: number; height: number };
export type ArtworkDraft = { perspective?: ScanCorners; vectorSvg?: string; recipe: ImageEditRecipe; sourceBytes: Uint8Array; sourceMediaType: string };

export function artworkFileName(original: string | undefined, format: ArtworkFormat) {
  const name = original?.split(/[/\\]/).pop()?.replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N} _-]/gu, '_').trim();
  const base = Array.from(name || 'figure').slice(0, 80).join('');
  return base + (format === 'press' ? '-press.zip' : '-edited.' + format);
}

export function artworkPrintSettings(source?: PrintProductionSettings): PrintProductionSettings {
  const settings = structuredClone(source ?? defaultPrintProductionSettings());
  delete settings.marks;
  settings.cropMarks = false;
  settings.bleedMm = 0;
  validatePrintProductionSettings(settings);
  return settings;
}

// Suggestions only. A source colour may be clipped, covered, filtered or
// converted by the processor. Only the returned report identifies spot plates.
export function artworkPaints(svg: string): string[] {
  const { elements, presentations } = parseSvgForPrint(new TextEncoder().encode(svg));
  const result = new Set<string>();
  for (const element of elements) {
    if (!/^(rect|circle|ellipse|path|line|polygon|polyline|text|tspan|stop)$/.test(element.localName!)) continue;
    const paint = presentations.get(element)!;
    for (const key of element.localName === 'stop' ? ['stop-color'] : element.localName === 'line' ? ['stroke'] : ['fill', 'stroke']) {
      const value = paint[key] === 'currentColor' ? paint.color : paint[key];
      const rgb = value === 'black' ? '#000000' : value === 'white' ? '#ffffff' : solidRgb(value);
      if (rgb) result.add(rgb);
      if (result.size === 64) return [...result];
    }
  }
  return [...result];
}

// Omit Studio's private editing attributes (including original text and
// file names). Serialize only the admitted root, never the outer document.
function portableSvg(bytes: Uint8Array) {
  const { root, elements } = parseSvgForPrint(bytes);
  for (const element of elements) for (const attr of Array.from(element.attributes)) {
    if (/^data-omi-/i.test(attr.name)) element.removeAttribute(attr.name);
  }
  const clean = new TextEncoder().encode(new XMLSerializer().serializeToString(root));
  inspectSvgImage(clean);
  return clean;
}

export async function renderArtwork(draft: ArtworkDraft, format: ArtworkFormat, ppi: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const { vectorSvg, sourceBytes, sourceMediaType, recipe } = draft;
  const vector = vectorSvg !== undefined;
  if (!vector && (format === 'svg' || sourceMediaType === 'image/svg+xml')) throw new Error('Missing vector draft.');
  const input = vector ? new TextEncoder().encode(vectorSvg) : sourceBytes;
  // Preserve the native object hierarchy when no crop, tone or resize is needed.
  const rendered = vector && !hasImageEdits(recipe) ? undefined :
    await renderEditedImage(input, vector ? 'image/svg+xml' : sourceMediaType, recipe, { signal, perspective: vector ? undefined : draft.perspective });
  let bytes: Uint8Array = rendered ? new Uint8Array(await rendered.blob.arrayBuffer()) : input;
  signal.throwIfAborted();
  if (vector && format === 'png') bytes = await svgImagePngFallback(bytes, { ppi, signal });
  else if (vector) bytes = portableSvg(format === 'svg' ? bytes : pdfSvgProjection(bytes) ?? bytes);
  signal.throwIfAborted();
  const mediaType = vector && format !== 'png' ? 'image/svg+xml' : 'image/png';
  return new Blob([Uint8Array.from(bytes)], { type: mediaType });
}

export function artworkMm(size: ArtworkSize, widthMm?: number) {
  if (widthMm !== undefined) {
    const height = widthMm * size.height / size.width;
    if (![widthMm, height].every(mm => Number.isFinite(mm) && mm > 0)) throw new Error('Invalid print dimensions.');
    return { width: widthMm, height };
  }
  return { width: size.width * 25.4 / 96, height: size.height * 25.4 / 96 };
}

/** A single self-contained sheet. Never interpolate manuscript HTML, original
 * filenames, or editable SVG markup into the processor document. */
export async function artworkPdfDocument(blob: Blob, widthMm?: number) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (blob.type !== 'image/png' && blob.type !== 'image/svg+xml') throw new Error('Invalid artwork format.');
  const { width, height } = blob.type === 'image/png' ? inspectImageEditSource(bytes, blob.type) : inspectSvgImage(bytes);
  const mm = artworkMm({ width, height }, blob.type === 'image/png' ? widthMm : undefined);
  const w = mm.width.toFixed(6) + 'mm', h = mm.height.toFixed(6) + 'mm';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Figure</title><style>
@page { size: ${w} ${h}; margin: 0; bleed: 0; marks: none }
html, body { margin: 0; padding: 0 }
img { display: block; position: absolute; top: 0; left: 0; width: ${w}; height: ${h} }
</style></head><body><img alt="" src="data:${blob.type};base64,${bytesToBase64(bytes)}"></body></html>`;
  return { html, mm };
}

// Allow for sub-point page rounding in the PDF engine.
export function sameSize(size: ArtworkSize, page: ArtworkSize) {
  return Math.abs(page.width - size.width) <= .5 && Math.abs(page.height - size.height) <= .5;
}

export function matchesArtworkPage(size: ArtworkSize, pages: readonly { trimMm: [number, number]; bleedMm: number }[]) {
  const [page] = pages;
  return pages.length === 1 && page.bleedMm === 0 && sameSize(size, { width: page.trimMm[0], height: page.trimMm[1] });
}
