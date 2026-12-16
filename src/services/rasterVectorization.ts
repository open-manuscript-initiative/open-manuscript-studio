import { scanSurface, type ScanCorners } from '../model/scanCorrection';
import { DOMParser } from '@xmldom/xmldom';
import { imageEditDimensions, normalizeImageEdits, ImageEditingError, type ImageEditRecipe } from '../model/imageEditing';
import { runBoundedLocalWorker, type LocalWorkerPort } from './boundedLocalWorker';
import { inspectImageEditSource, renderEditedImage } from './imageEditing';
import {
  decodeRasterVectorizationReply, normalizeRasterVectorizationOptions, validateRasterVectorizationRequest,
  RASTER_VECTORIZATION_MAX_EDGE, RASTER_VECTORIZATION_MAX_PIXELS, RASTER_VECTORIZATION_MAX_SVG_BYTES, RASTER_VECTORIZATION_TIMEOUT_MS,
  type RasterVectorizationOptions, type RasterVectorizationRequest, type RasterVectorizationResult,
} from './rasterVectorizationProtocol';
import { inspectSvgImage } from './svgImageEditing';
import { readVectorPath } from './vectorDocumentEditing';

export type { RasterVectorizationOptions } from './rasterVectorizationProtocol';
export interface RasterVectorizationRunOptions {
  signal?: AbortSignal;
  workerFactory?: () => LocalWorkerPort<RasterVectorizationRequest>;
}
export interface RasterVectorizedImage extends RasterVectorizationResult {
  workingWidth: number;
  workingHeight: number;
}

const PIPELINE_TIMEOUT_MS = 50_000;
let active = false;

function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason instanceof ImageEditingError ? signal.reason
    : new ImageEditingError('cancelled', 'Image vectorization was cancelled.');
}

/** Validate the worker result again at the UI boundary. Only editable paths and
 * their groups may enter a trace: an SVG wrapper around a raster is not a trace. */
function validateArtwork(result: RasterVectorizationResult, request: RasterVectorizationRequest): string {
  const bytes = new TextEncoder().encode(result.svg);
  if (bytes.byteLength > RASTER_VECTORIZATION_MAX_SVG_BYTES)
    throw new ImageEditingError('output-limit', 'The traced SVG exceeds its output byte budget.');
  const admitted = inspectSvgImage(bytes);
  if (admitted.width !== request.sourceWidth || admitted.height !== request.sourceHeight ||
      result.width !== request.sourceWidth || result.height !== request.sourceHeight ||
      admitted.viewBox.x !== 0 || admitted.viewBox.y !== 0 ||
      admitted.viewBox.width !== request.sourceWidth || admitted.viewBox.height !== request.sourceHeight) {
    throw new ImageEditingError('render-failed', 'The traced SVG does not match the original image viewport.');
  }
  const document = new DOMParser().parseFromString(admitted.svg, 'image/svg+xml');
  let paths = 0, nodes = 0;
  for (const element of Array.from(document.getElementsByTagName('*'))) {
    if (!['svg', 'g', 'path'].includes(element.localName ?? '') ||
        (element.localName === 'svg' && element !== document.documentElement)) {
      throw new ImageEditingError('render-failed', 'The local trace must contain editable vector paths only.');
    }
    if (element.localName === 'path') {
      paths++;
      const segments = readVectorPath(element.getAttribute('d') ?? '');
      let contourOpen = false;
      for (const segment of segments) {
        if (segment.command === 'M') {
          if (contourOpen) throw new ImageEditingError('render-failed', 'The traced image contains an incomplete contour.');
          contourOpen = true;
        } else if (segment.command === 'Z') {
          if (!contourOpen) throw new ImageEditingError('render-failed', 'The traced image contains an invalid contour.');
          contourOpen = false;
        }
      }
      if (!segments.length || contourOpen || segments.at(-1)?.command !== 'Z')
        throw new ImageEditingError('render-failed', 'The traced image contains an incomplete contour.');
      nodes += segments.length;
    }
  }
  if (paths !== result.pathCount || nodes !== result.nodeCount)
    throw new ImageEditingError('render-failed', 'The local trace returned inconsistent path statistics.');
  return admitted.svg;
}

/** Trace already bounded, oriented pixels in a disposable worker. The request
 * is snapshotted before asynchronous work; callers retain their original data. */
export async function vectorizeRasterPixels(request: RasterVectorizationRequest,
  options: RasterVectorizationRunOptions = {}): Promise<RasterVectorizationResult> {
  checkCancelled(options.signal);
  validateRasterVectorizationRequest(request);
  const snapshot: RasterVectorizationRequest = { ...request,
    ...(request.region && { region: { ...request.region } }),
    options: normalizeRasterVectorizationOptions(request.options), rgba: Uint8ClampedArray.from(request.rgba) };
  try {
    const outcome = await runBoundedLocalWorker(options.workerFactory ?? (() => new Worker(
      new URL('./rasterVectorization.worker.ts', import.meta.url),
      { type: 'module', name: 'omi-image-vectorization' },
    ) as unknown as LocalWorkerPort<RasterVectorizationRequest>), snapshot,
    decodeRasterVectorizationReply, RASTER_VECTORIZATION_TIMEOUT_MS, options.signal);
    checkCancelled(options.signal);
    if (outcome.status !== 'completed') throw new ImageEditingError(
      outcome.reason === 'timeout' ? 'timeout' : outcome.reason === 'startup' ? 'unsupported-browser' : 'render-failed',
      outcome.reason === 'timeout' ? 'Image vectorization exceeded its local processing deadline.'
        : 'The local vectorization worker could not complete the trace. The original image has been retained.',
    );
    if (outcome.value.status === 'failed') throw new ImageEditingError(outcome.value.code, outcome.value.message);
    const result = outcome.value.result;
    const svg = validateArtwork(result, snapshot);
    checkCancelled(options.signal);
    return { ...result, svg };
  } catch (error) {
    checkCancelled(options.signal);
    throw error;
  }
}

/** A canceled native decode may resolve later. Dispose its bitmap rather than
 * leaving it attached to an abandoned image-editing session. */
async function browserOperation<T>(operation: Promise<T>, signal: AbortSignal,
  disposeLate?: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const abort = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      reject(signal.reason instanceof ImageEditingError ? signal.reason
        : new ImageEditingError('cancelled', 'Image vectorization was cancelled.'));
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    operation.then(value => {
      if (settled) { disposeLate?.(value); return; }
      settled = true; signal.removeEventListener('abort', abort); resolve(value);
    }, error => {
      if (settled) return;
      settled = true; signal.removeEventListener('abort', abort); reject(error);
    });
  });
}

async function previewPixels(blob: Blob, width: number, height: number, signal: AbortSignal): Promise<Uint8ClampedArray> {
  checkCancelled(signal);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      Math.max(width, height) > RASTER_VECTORIZATION_MAX_EDGE || width * height > RASTER_VECTORIZATION_MAX_PIXELS)
    throw new ImageEditingError('source-limit', 'The tracing preview exceeds the local pixel budget.');
  let bitmap: ImageBitmap | undefined, image: HTMLImageElement | undefined, url: string | undefined;
  let canvas: OffscreenCanvas | HTMLCanvasElement | undefined;
  try {
    let decoded: CanvasImageSource;
    let decodedWidth: number, decodedHeight: number;
    if (typeof createImageBitmap === 'function') {
      bitmap = await browserOperation(createImageBitmap(blob), signal, value => value.close());
      decoded = bitmap; decodedWidth = bitmap.width; decodedHeight = bitmap.height;
    } else if (typeof document !== 'undefined') {
      image = document.createElement('img');
      url = URL.createObjectURL(blob); image.src = url;
      await browserOperation(image.decode(), signal);
      decoded = image; decodedWidth = image.naturalWidth; decodedHeight = image.naturalHeight;
    } else throw new ImageEditingError('unsupported-browser', 'This browser cannot decode a local tracing preview.');
    checkCancelled(signal);
    if (decodedWidth !== width || decodedHeight !== height)
      throw new ImageEditingError('decode-failed', 'The tracing preview has inconsistent dimensions.');
    if (typeof OffscreenCanvas === 'function') canvas = new OffscreenCanvas(width, height);
    else if (typeof document !== 'undefined') {
      canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    } else throw new ImageEditingError('unsupported-browser', 'This browser cannot create a local tracing canvas.');
    const context = canvas.getContext('2d', { alpha: true, willReadFrequently: true }) as
      CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!context) throw new ImageEditingError('unsupported-browser', 'This browser cannot read local image pixels.');
    context.drawImage(decoded, 0, 0);
    const rgba = context.getImageData(0, 0, width, height).data;
    checkCancelled(signal);
    return rgba;
  } catch (error) {
    checkCancelled(signal);
    if (error instanceof ImageEditingError) throw error;
    throw new ImageEditingError('decode-failed', 'The browser could not decode the local tracing preview.');
  } finally {
    bitmap?.close();
    if (image) image.removeAttribute('src');
    if (url) URL.revokeObjectURL(url);
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}

type GridOptions = RasterVectorizationRunOptions & { crop?: ImageEditRecipe['crop']; perspective?: ScanCorners };
export type RasterTraceGrid = Omit<RasterVectorizationRequest, 'options'>;

/** Sample the same bounded, oriented grid for ordinary tracing and manual ink review.
 * Keep the deadline and single-job guard around both sampling and consumption. */
async function withRasterGrid<T>(bytes: Uint8Array, mediaType: string, options: GridOptions,
  consume: (grid: RasterTraceGrid, signal: AbortSignal) => Promise<T>, rotation?: -90 | 0 | 90 | 180): Promise<T> {
  checkCancelled(options.signal);
  const info = inspectImageEditSource(bytes, mediaType);
  const page = scanSurface(info, options.perspective);
  // Only the crop is sampled here. Map paths back to the full page so the
  // existing editable recipe still determines the final visible region.
  const cropped = !!options.crop;
  const selection = normalizeImageEdits({ crop: options.crop, rotation });
  const { crop, rotatedWidth, rotatedHeight } = imageEditDimensions(page.width, page.height, selection);
  if (!options.workerFactory && typeof Worker !== 'function')
    throw new ImageEditingError('unsupported-browser', 'Image vectorization requires a local worker.');
  if (active) throw new ImageEditingError('busy', 'Another local image vectorization is still running.');
  active = true;
  const controller = new AbortController();
  const abort = () => controller.abort(new ImageEditingError('cancelled', 'Image vectorization was cancelled.'));
  options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) abort();
  const deadline = setTimeout(() => controller.abort(new ImageEditingError('timeout', 'Local image vectorization exceeded its deadline.')),
    PIPELINE_TIMEOUT_MS);
  try {
    // Reuse the image editor's header/animation checks, EXIF orientation,
    // decode concurrency limits, worker backend and cancellation handling.
    const factor = Math.min(1, RASTER_VECTORIZATION_MAX_EDGE / Math.max(crop.width, crop.height),
      Math.sqrt(RASTER_VECTORIZATION_MAX_PIXELS / (crop.width * crop.height)));
    const previewMaxEdge = Math.max(1, Math.floor(Math.max(crop.width, crop.height) * factor));
    const preview = await renderEditedImage(bytes, info.mediaType, selection,
      { previewMaxEdge, signal: controller.signal, perspective: options.perspective });
    checkCancelled(controller.signal);
    const rgba = await previewPixels(preview.blob, preview.width, preview.height, controller.signal);
    // Standalone tracing uses the corrected crop as its entire viewport.
    // The editor still maps paths back to the original page.
    const viewport = rotation !== undefined
      ? { sourceWidth: rotatedWidth, sourceHeight: rotatedHeight }
      : { sourceWidth: page.width, sourceHeight: page.height, ...(cropped && { region: crop }) };
    const result = await consume({ kind: 'raster-vectorization/1', width: preview.width, height: preview.height,
      ...viewport, rgba }, controller.signal);
    checkCancelled(controller.signal);
    return result;
  } catch (error) {
    checkCancelled(controller.signal);
    throw error;
  } finally {
    clearTimeout(deadline); options.signal?.removeEventListener('abort', abort); active = false;
  }
}

export function prepareRasterGrid(bytes: Uint8Array, mediaType: string,
  options: GridOptions & { standaloneRotation?: -90 | 0 | 90 | 180 }): Promise<RasterTraceGrid> {
  // A standalone rotated selection is traced in its own local viewport.
  return withRasterGrid(bytes, mediaType, options, async grid => grid, options.standaloneRotation);
}

/** Whole-image edits remain separate so reopening never applies them twice. */
export async function vectorizeRasterImage(bytes: Uint8Array, mediaType: string,
  settings: RasterVectorizationOptions, options: GridOptions = {}): Promise<RasterVectorizedImage> {
  checkCancelled(options.signal);
  const normalized = normalizeRasterVectorizationOptions(settings);
  return withRasterGrid(bytes, mediaType, options, async (grid, signal) => {
    const result = await vectorizeRasterPixels({ ...grid, options: normalized }, { signal, workerFactory: options.workerFactory });
    return { ...result, workingWidth: grid.width, workingHeight: grid.height };
  });
}
