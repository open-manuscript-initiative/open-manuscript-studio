import { ImageEditingError, validateImageEditSourceDimensions, type ImageEditingErrorCode } from '../model/imageEditing';

export const RASTER_VECTORIZATION_MAX_EDGE = 1024;
export const RASTER_VECTORIZATION_MAX_PIXELS = 1_000_000;
export const RASTER_VECTORIZATION_MAX_PATHS = 2048;
export const RASTER_VECTORIZATION_MAX_NODES = 12_000;
export const RASTER_VECTORIZATION_MAX_SVG_BYTES = 2 * 1024 * 1024;
export const RASTER_VECTORIZATION_TIMEOUT_MS = 15_000;

export interface RasterVectorizationOptions {
  mode: 'color' | 'monochrome';
  /** Maximum palette size, including retained opacity variants. */
  colors: number;
  /** Monochrome pixels at or below this Rec.709 luminance become black. */
  threshold: number;
  /** Zero keeps exact pixel edges; larger values simplify and round contours. */
  smoothing: number;
  /** Drop connected foreground islands smaller than this working-pixel area. */
  minArea: number;
  /** Pixels at or below this alpha become transparent. */
  alphaThreshold: number;
}

export const DEFAULT_RASTER_VECTORIZATION_OPTIONS: Readonly<RasterVectorizationOptions> = Object.freeze({
  mode: 'color', colors: 8, threshold: 128, smoothing: 0.5, minArea: 2, alphaThreshold: 16,
});

export interface RasterVectorizationRequest {
  kind: 'raster-vectorization/1';
  width: number;
  height: number;
  /** EXIF-oriented original viewport; tracing may use a smaller pixel grid. */
  sourceWidth: number;
  sourceHeight: number;
  /** Integer bounds in the oriented source. The working grid covers this rectangle only. */
  region?: { x: number; y: number; width: number; height: number };
  rgba: Uint8ClampedArray;
  options: RasterVectorizationOptions;
}

export interface RasterVectorizationResult {
  svg: string;
  /** The SVG retains the original viewport and can receive existing image edits. */
  width: number;
  height: number;
  pathCount: number;
  /** All SVG path commands, including each M and Z. */
  nodeCount: number;
  colorCount: number;
  /** Pixels deliberately removed by minArea; excludes already transparent pixels. */
  omittedPixels: number;
}

export type RasterVectorizationReply =
  | { kind: 'raster-vectorization/1'; status: 'completed'; result: RasterVectorizationResult }
  | { kind: 'raster-vectorization/1'; status: 'failed'; code: ImageEditingErrorCode; message: string };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function bounded(value: unknown, min: number, max: number, label: string, integer = true): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value)))
    throw new ImageEditingError('invalid-recipe', `${label} must be ${integer ? 'a whole number' : 'a number'} between ${min} and ${max}.`);
  return value;
}

export function normalizeRasterVectorizationOptions(value: unknown = {}): RasterVectorizationOptions {
  if (!record(value) || Object.keys(value).some(key => !Object.hasOwn(DEFAULT_RASTER_VECTORIZATION_OPTIONS, key)))
    throw new ImageEditingError('invalid-recipe', 'The vectorization settings contain an unknown or invalid field.');
  const options = { ...DEFAULT_RASTER_VECTORIZATION_OPTIONS, ...value };
  if (options.mode !== 'color' && options.mode !== 'monochrome')
    throw new ImageEditingError('invalid-recipe', 'Choose color or monochrome vectorization.');
  return {
    mode: options.mode,
    colors: bounded(options.colors, 2, 16, 'Palette size'),
    threshold: bounded(options.threshold, 0, 255, 'Monochrome threshold'),
    smoothing: bounded(options.smoothing, 0, 2, 'Contour smoothing', false),
    minArea: bounded(options.minArea, 0, 64, 'Noise removal area'),
    alphaThreshold: bounded(options.alphaThreshold, 0, 254, 'Transparency threshold'),
  };
}

/** Inspect dimensions and typed buffers before allocating a histogram or labels. */
export function validateRasterVectorizationRequest(request: RasterVectorizationRequest): void {
  if (!record(request) || request.kind !== 'raster-vectorization/1' ||
      ![request.width, request.height].every(value => Number.isSafeInteger(value) && value > 0 && value <= RASTER_VECTORIZATION_MAX_EDGE))
    throw new ImageEditingError('invalid-source', 'The vectorization pixel grid is invalid.');
  if (request.width * request.height > RASTER_VECTORIZATION_MAX_PIXELS)
    throw new ImageEditingError('source-limit', 'Vectorization supports at most one million working pixels.');
  validateImageEditSourceDimensions(request.sourceWidth, request.sourceHeight);
  if (request.sourceWidth > 1_000_000 || request.sourceHeight > 1_000_000 ||
      request.width > request.sourceWidth || request.height > request.sourceHeight)
    throw new ImageEditingError('invalid-source', 'The vectorization viewport is invalid or exceeds the original image.');
  const rect = request.region;
  if (rect !== undefined && (!record(rect) ||
      ![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) ||
      rect.x < 0 || rect.y < 0 || rect.width < request.width || rect.height < request.height ||
      rect.x + rect.width > request.sourceWidth || rect.y + rect.height > request.sourceHeight))
    throw new ImageEditingError('invalid-source', 'The tracing region must lie inside the oriented original.');
  if (!(request.rgba instanceof Uint8ClampedArray) || !(request.rgba.buffer instanceof ArrayBuffer) ||
      request.rgba.length !== request.width * request.height * 4)
    throw new ImageEditingError('invalid-source', 'Vectorization requires a complete, private RGBA pixel buffer.');
  normalizeRasterVectorizationOptions(request.options);
}

function count(value: unknown, maximum: number, minimum = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

/** The receiving service additionally inspects SVG and matches its actual geometry
 * and viewport to the request before exposing the draft to the image editor. */
export function decodeRasterVectorizationReply(value: unknown): RasterVectorizationReply | undefined {
  if (!record(value) || value.kind !== 'raster-vectorization/1') return undefined;
  const reply = value as unknown as RasterVectorizationReply;
  if (reply.status === 'failed') return typeof reply.message === 'string' && reply.message.length <= 2048 &&
    ['invalid-recipe', 'invalid-source', 'unsupported-source', 'source-limit', 'output-limit', 'render-failed'].includes(reply.code) ? reply : undefined;
  if (reply.status !== 'completed' || !record(reply.result)) return undefined;
  const result = reply.result;
  if (typeof result.svg !== 'string' || !result.svg.length || result.svg.length > RASTER_VECTORIZATION_MAX_SVG_BYTES ||
      !count(result.width, 1_000_000, 1) || !count(result.height, 1_000_000, 1) || result.width * result.height > 40_000_000 ||
      !count(result.pathCount, RASTER_VECTORIZATION_MAX_PATHS, 1) || !count(result.nodeCount, RASTER_VECTORIZATION_MAX_NODES, 1) ||
      !count(result.colorCount, 16, 1) || result.colorCount > result.pathCount || !count(result.omittedPixels, RASTER_VECTORIZATION_MAX_PIXELS)) return undefined;
  return reply;
}
