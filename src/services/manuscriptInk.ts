import { DEFAULT_RASTER_VECTORIZATION_OPTIONS, validateRasterVectorizationRequest, type RasterVectorizationRequest } from './rasterVectorizationProtocol';
import type { RasterTraceGrid } from './rasterVectorization';

export interface InkSettings { contrast: number; radius: number; minArea: number }
export interface InkDetection { grid: RasterTraceGrid; settings: InkSettings }
export type InkAction = 'add' | 'erase' | 'restore';
export type InkPoint = { x: number; y: number };
export type InkView = 'overlay' | 'ink' | 'source';

// Sliding extrema over clipped windows. The monotone queue visits each sample
// at most twice, even on a large parchment with a wide pen stroke.
function sweep(input: Uint8Array, output: Uint8Array, length: number, lines: number, vertical: boolean,
  radius: number, maximum: boolean) {
  const queue = new Int32Array(length), step = vertical ? lines : 1;
  for (let line = 0; line < lines; line++) {
    const offset = vertical ? line : line * length;
    let first = 0, end = 0, next = 0;
    for (let i = 0; i < length; i++) {
      if (first < end && queue[first] < i - radius) first++;
      while (next < length && next <= i + radius) {
        const value = input[offset + next * step];
        while (end > first) {
          const previous = input[offset + queue[end - 1] * step];
          if (maximum ? previous > value : previous < value) break;
          end--;
        }
        queue[end++] = next++;
      }
      output[offset + i * step] = input[offset + queue[first] * step];
    }
  }
}

/** Grayscale closing estimates the paper around dark strokes. The difference
 * from this local background preserves weak ink even across a lighting gradient. */
export function manuscriptInkDifference(grid: RasterTraceGrid, radius: number): Uint8Array {
  validateRasterVectorizationRequest({ ...grid, options: DEFAULT_RASTER_VECTORIZATION_OPTIONS });
  const { width, height, rgba } = grid;
  if (!Number.isSafeInteger(radius) || radius < 1 || radius > 64) throw new RangeError('Invalid ink radius.');
  const luminance = new Uint8Array(width * height);
  for (let i = 0, k = 0; i < luminance.length; i++, k += 4) {
    const luma = rgba[k] * .2126 + rgba[k + 1] * .7152 + rgba[k + 2] * .0722;
    luminance[i] = Math.round(255 - (255 - luma) * rgba[k + 3] / 255);
  }
  const mask = new Uint8Array(luminance.length), paper = new Uint8Array(luminance.length);
  sweep(luminance, mask, width, height, false, radius, true);
  sweep(mask, paper, height, width, true, radius, true);
  sweep(paper, mask, width, height, false, radius, false);
  sweep(mask, paper, height, width, true, radius, false);
  for (let i = 0; i < mask.length; i++) mask[i] = paper[i] - luminance[i];
  return mask;
}

export function detectManuscriptInk({ grid, settings }: InkDetection): Uint8Array {
  const { radius, contrast, minArea } = settings;
  if (![contrast, minArea].every(Number.isSafeInteger) || contrast < 1 || contrast > 255 || minArea < 1 || minArea > 64)
    throw new RangeError('Invalid ink detection settings.');
  const { width } = grid;
  const mask = manuscriptInkDifference(grid, radius);
  for (let i = 0; i < mask.length; i++) mask[i] = Number(mask[i] >= contrast);
  if (minArea > 1) removeSpecks(mask, width, minArea);
  return mask;
}

// Keep diagonally touching ink together for noise filtering. Pixels explicitly
// placed by the editor are applied later and always survive this filter.
function removeSpecks(mask: Uint8Array, width: number, minArea: number) {
  const queue = new Int32Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 1) continue;
    let count = 1;
    mask[i] = 2; queue[0] = i;
    for (let j = 0; j < count; j++) {
      const current = queue[j], x = current % width;
      for (let y = current - width; y <= current + width; y += width) {
        for (let k = x ? y - 1 : y; k <= (x + 1 < width ? y + 1 : y); k++) {
          if (mask[k] === 1) { mask[k] = 2; queue[count++] = k; }
        }
      }
    }
    if (count < minArea) for (let j = 0; j < count; j++) mask[queue[j]] = 0;
  }
  for (let i = 0; i < mask.length; i++) mask[i] = Number(mask[i] === 2);
}

/** A separate ternary plane survives changes to the automatic segmentation.
 * Paint a continuous line between pointer events, including single-pixel dots. */
export function paintInk(edits: Int8Array, width: number, a: InkPoint, b: InkPoint, radius: number, action: InkAction) {
  const value = action === 'add' ? 1 : action === 'erase' ? -1 : 0;
  const steps = Math.max(1, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  const height = edits.length / width;
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(a.x + (b.x - a.x) * i / steps);
    const y = Math.round(a.y + (b.y - a.y) * i / steps);
    for (let dy = -radius; dy <= radius; dy++) {
      if (y + dy < 0 || y + dy >= height) continue;
      const span = Math.floor(Math.sqrt(radius * radius - dy * dy));
      const row = (y + dy) * width;
      edits.fill(value, row + Math.max(0, x - span), row + Math.min(width, x + span + 1));
    }
  }
}

export function inkPixels(grid: RasterTraceGrid, mask: Uint8Array, edits: Int8Array, view: InkView) {
  if (mask.length !== grid.width * grid.height || edits.length !== mask.length || grid.rgba.length !== mask.length * 4)
    throw new RangeError('Inconsistent ink selection.');
  const rgba = view === 'ink' ? new Uint8ClampedArray(grid.rgba.length) : grid.rgba.slice();
  if (view === 'source') return rgba;
  for (let i = 0; i < mask.length; i++) {
    const k = i * 4, marked = edits[i] || mask[i];
    if (view === 'ink') {
      if (marked > 0) rgba[k + 3] = 255;
    } else if (marked) {
      // Blue automatic ink, green additions, amber exclusions.
      rgba[k] = rgba[k] * .25 + (marked < 0 ? 190 : 0);
      rgba[k + 1] = rgba[k + 1] * .25 + (marked < 0 ? 105 : edits[i] ? 132 : 72);
      rgba[k + 2] = rgba[k + 2] * .25 + (marked < 0 ? 0 : edits[i] ? 70 : 184);
      rgba[k + 3] = 255;
    }
  }
  return rgba;
}

export function inkTraceRequest(grid: RasterTraceGrid, mask: Uint8Array, edits: Int8Array, smoothing: number): RasterVectorizationRequest {
  return { ...grid, rgba: inkPixels(grid, mask, edits, 'ink'),
    options: { ...DEFAULT_RASTER_VECTORIZATION_OPTIONS, mode: 'monochrome', threshold: 0, smoothing, minArea: 0 } };
}
