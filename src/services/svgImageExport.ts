import { decodeDataUrl } from '../model/assets';
import { ImageEditingError } from '../model/imageEditing';
import { walkManuscriptStructure } from '../model/manuscriptTreeTraversal';
import { publicPublicationManuscript } from '../model/publicationAnnotations';
import type { OmiManuscript } from '../types/omi';
import { inspectSvgImage, SVG_IMAGE_MAX_SOURCE_BYTES } from './svgImageEditing';

const MAX_COMPATIBILITY_PIXELS = 16_000_000;
const MAX_COMPATIBILITY_EDGE = 8192;
const MAX_COMPATIBILITY_BYTES = 25 * 1024 * 1024;

/** Admit a local SVG before passing it to a renderer or packaging its exact bytes. */
export function readSvgImageDataUrl(source: string): { bytes: Uint8Array; width: number; height: number } | undefined {
  if (!/^\s*data:image\/svg\+xml(?:;|,)/i.test(source)) return undefined;
  // Percent encoding is the largest supported representation. Bound it before
  // allocating decoded strings/bytes; the XML inspector enforces its own budget.
  if (source.length > SVG_IMAGE_MAX_SOURCE_BYTES * 3 + 128) {
    throw new ImageEditingError('source-limit', 'The SVG image exceeds the 4 MiB limit.');
  }
  const decoded = decodeDataUrl(source);
  if (decoded?.mediaType !== 'image/svg+xml') {
    throw new ImageEditingError('invalid-source', 'The embedded SVG image is malformed.');
  }
  const { width, height } = inspectSvgImage(decoded.bytes);
  return { bytes: decoded.bytes, width, height };
}

/** An explicit sampling density must never be silently downscaled. */
export function artworkPngSize(width: number, height: number, ppi: number) {
  const w = Math.max(1, Math.round(width * ppi / 96)), h = Math.max(1, Math.round(height * ppi / 96));
  if (![width, height].every(x => Number.isFinite(x) && x > 0) || !Number.isInteger(ppi) || ppi < 36 || ppi > 1200 ||
    w > MAX_COMPATIBILITY_EDGE || h > MAX_COMPATIBILITY_EDGE || w * h > MAX_COMPATIBILITY_PIXELS) return;
  return { width: w, height: h };
}

/** A transparent, bounded compatibility preview. The SVG stays authoritative;
 * only destinations which require a raster consume this detached PNG. */
export async function svgImagePngFallback(bytes: Uint8Array, options: { signal?: AbortSignal; ppi?: number } = {}): Promise<Uint8Array> {
  const { width, height } = inspectSvgImage(bytes);
  const signal = options.signal;
  const cancelled = () => new ImageEditingError('cancelled', 'SVG compatibility rendering was cancelled.');
  if (signal?.aborted) throw cancelled();
  if (typeof document === 'undefined' || typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new ImageEditingError('unsupported-browser', 'SVG compatibility images require a browser canvas.');
  }
  const scale = Math.min(300 / 96, MAX_COMPATIBILITY_EDGE / width, MAX_COMPATIBILITY_EDGE / height,
    Math.sqrt(MAX_COMPATIBILITY_PIXELS / (width * height)));
  const requested = options.ppi === undefined ? undefined : artworkPngSize(width, height, options.ppi);
  if (options.ppi !== undefined && !requested) throw new ImageEditingError('output-limit', 'Invalid PNG size or resolution.');
  const outputWidth = requested?.width ?? Math.max(1, Math.floor(width * scale));
  const outputHeight = requested?.height ?? Math.max(1, Math.floor(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new ImageEditingError('unsupported-browser', 'A canvas is required for SVG compatibility images.');
  const source = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], { type: 'image/svg+xml' }));
  const image = new Image();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      abort = () => reject(cancelled());
      signal?.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => reject(new ImageEditingError('timeout', 'SVG compatibility rendering timed out.')), 30_000);
      image.onload = () => {
        if (signal?.aborted) { reject(cancelled()); return; }
        try {
          context.drawImage(image, 0, 0, outputWidth, outputHeight);
          canvas.toBlob(blob => {
            if (signal?.aborted) { reject(cancelled()); return; }
            if (!blob) { reject(new ImageEditingError('render-failed', 'The SVG compatibility PNG could not be encoded.')); return; }
            if (blob.size > MAX_COMPATIBILITY_BYTES) { reject(new ImageEditingError('output-limit', 'The SVG compatibility image exceeds 25 MiB.')); return; }
            void blob.arrayBuffer().then(buffer => resolve(new Uint8Array(buffer)), reject);
          }, 'image/png');
        } catch (error) { reject(error); }
      };
      image.onerror = () => reject(new ImageEditingError('decode-failed', 'The SVG compatibility image could not be decoded.'));
      image.src = source;
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
    image.onload = null;
    image.onerror = null;
    image.removeAttribute('src');
    URL.revokeObjectURL(source);
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Call after asset hydration. Current public SVGs are paired with previews;
 * retained originals and signed revision snapshots never enter the export. */
export async function prepareSvgImageFallbacks(manuscript: OmiManuscript): Promise<ReadonlyMap<string, Uint8Array>> {
  const result = new Map<string, Uint8Array>();
  for (const entry of walkManuscriptStructure(publicPublicationManuscript(manuscript).sections)) {
    if (entry.kind !== 'block' || entry.block.visual?.kind !== 'image') continue;
    const image = entry.block.visual;
    if (image.textBoxes?.length || image.wordPicture?.originalRaster || result.has(image.src)) continue;
    const svg = readSvgImageDataUrl(image.src);
    if (svg) result.set(image.src, await svgImagePngFallback(svg.bytes));
  }
  return result;
}
