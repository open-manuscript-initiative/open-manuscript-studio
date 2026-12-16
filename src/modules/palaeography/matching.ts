import { manuscriptInkDifference } from '../../services/manuscriptInk';
import { inside, type Box, type Sample, type Size } from './model';

export interface InkPage extends Size { mask: Uint8Array }
export interface Hit { box: Box; similarity: number }
export interface Query { page: InkPage; samples: Sample[]; exclude: Box[] }
export const EDGE = 1600;
const cols = 16, rows = 8, count = cols * rows;

function checkPage(size: Size, length: number) {
  if (![size.width, size.height].every(n => Number.isSafeInteger(n) && n > 0 && n <= EDGE)
    || size.width * size.height !== length) throw new RangeError('Invalid analysis dimensions.');
}

// Otsu threshold on local paper-to-ink differences. Use a single histogram
// over all tiles so that a stroke crossing a seam receives the same treatment.
function automaticContrast(difference: Uint8Array) {
  const hist = new Uint32Array(256);
  let total = 0;
  for (const n of difference) { hist[n]++; total += n; }
  let count = 0, sum = 0, best = 0, threshold = 18;
  for (let i = 0; i < 255; i++) {
    count += hist[i]; sum += hist[i] * i;
    if (!count || count === difference.length) continue;
    const score = (count * total - difference.length * sum) ** 2 / (count * (difference.length - count));
    if (score > best) { best = score; threshold = Math.max(18, i + 1); }
  }
  return threshold;
}

/** Surround each tile by twice the closing radius so that strokes crossing a seam
 * see exactly the same neighbours as they would in a single pass. */
export function pageInk({ width, height, rgba, contrast }: Size & { rgba: Uint8ClampedArray; contrast: number | 'auto' }): InkPage {
  checkPage({ width, height }, rgba.length / 4);
  if (contrast !== 'auto' && (!Number.isSafeInteger(contrast) || contrast < 1 || contrast > 255))
    throw new RangeError('Invalid ink contrast.');
  const mask = new Uint8Array(width * height), radius = 16, overlap = 2 * radius, tile = 800;
  for (let y = 0; y < height; y += tile) for (let x = 0; x < width; x += tile) {
    const left = Math.max(0, x - overlap), top = Math.max(0, y - overlap);
    const w = Math.min(width, x + tile + overlap) - left, h = Math.min(height, y + tile + overlap) - top;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) {
      const start = ((j + top) * width + left) * 4;
      pixels.set(rgba.subarray(start, start + w * 4), j * w * 4);
    }
    const ink = manuscriptInkDifference({ kind: 'raster-vectorization/1', width: w, height: h,
      sourceWidth: w, sourceHeight: h, rgba: pixels }, radius);
    for (let j = y; j < Math.min(y + tile, height); j++) {
      const start = (j - top) * w + x - left;
      mask.set(ink.subarray(start, start + Math.min(tile, width - x)), j * width + x);
    }
  }
  const threshold = contrast === 'auto' ? automaticContrast(mask) : contrast;
  for (let i = 0; i < mask.length; i++) mask[i] = Number(mask[i] >= threshold);
  return { width, height, mask };
}

// Summed-area table. A descriptor contains 16 × 8 quantized densities of dark
// ink after trimming blank margins. Keep the researcher's actual box separately.
function features({ width, height, mask }: InkPage) {
  checkPage({ width, height }, mask.length);
  const stride = width + 1, sums = new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let line = 0;
    for (let x = 0; x < width; x++) {
      line += mask[y * width + x];
      const k = y * stride + x + 1;
      sums[k + stride] = sums[k] + line;
    }
  }
  function ink(x: number, y: number, w: number, h: number) {
    const a = y * stride + x, b = a + h * stride;
    return sums[b + w] - sums[b] - sums[a + w] + sums[a];
  }
  function trim({ x, y, width: w, height: h }: Box): Box | undefined {
    if (ink(x, y, w, h) < 4) return;
    while (!ink(x, y, 1, h)) { x++; w--; }
    while (!ink(x + w - 1, y, 1, h)) w--;
    while (!ink(x, y, w, 1)) { y++; h--; }
    while (!ink(x, y + h - 1, w, 1)) h--;
    if (w >= 2 && h >= 2) return { x, y, width: w, height: h };
  }
  const cells = new Uint8Array(count);
  function describe(x: number, y: number, w: number, h: number) {
    for (let j = 0, pos = 0; j < rows; j++) {
      const sy = Math.floor(j * h / rows), bh = Math.max(1, Math.floor((j + 1) * h / rows) - sy);
      for (let i = 0; i < cols; i++) {
        const sx = Math.floor(i * w / cols), bw = Math.max(1, Math.floor((i + 1) * w / cols) - sx);
        cells[pos++] = Math.round(15 * ink(x + sx, y + sy, bw, bh) / (bw * bh));
      }
    }
    return cells;
  }
  return { trim, describe, ink };
}

// Build the summed-area table only once when reviewing many parts of one line.
export function specimenSampler(page: InkPage) {
  const f = features(page);
  return (box: Box) => {
    if (!inside(box, page)) throw new RangeError('Selection outside the page.');
    const b = f.trim(box);
    if (!b) return;
    const cells = Array.from(f.describe(b.x, b.y, b.width, b.height), n => n.toString(16)).join('');
    if (/[1-9a-f]/.test(cells)) return { box: b, sample: { width: b.width, height: b.height, cells } };
  };
}

export function sampleInk(page: InkPage, box: Box): Sample | undefined {
  return specimenSampler(page)(box)?.sample;
}

function densityScore(values: Uint8Array, ref: Uint8Array, energy: number) {
  let dot = 0, total = energy;
  for (let i = 0; i < count; i++) { dot += values[i] * ref[i]; total += values[i] * values[i]; }
  return total ? 200 * dot / total : 0;
}

function decode(sample: Sample, values = new Uint8Array(count)) {
  // Both imported samples and the ink sampler use lowercase hexadecimal.
  for (let i = 0; i < count; i++) {
    const code = sample.cells.charCodeAt(i);
    values[i] = code <= 57 ? code - 48 : code - 87;
  }
  return values;
}

export function specimenScorer(a: Sample) {
  const ref = decode(a), energy = ref.reduce((sum, n) => sum + n * n, 0);
  const values = new Uint8Array(count);
  return (b: Sample) => {
    const ratio = a.width * b.height / (a.height * b.width);
    if (ratio < .69 || ratio > 1.45) return 0;
    const score = densityScore(decode(b, values), ref, energy);
    return Math.round(score * Math.min(ratio, 1 / ratio) ** .3);
  };
}

export function overlaps(a: Box, b: Box) {
  const x = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return x > 0 && y > 0 && x * y > .48 * Math.min(a.width * a.height, b.width * b.height);
}
const ranked = (a: Hit, b: Hit) => b.similarity - a.similarity || a.box.y - b.box.y || a.box.x - b.box.x;

export const MIN_SIMILARITY = 74;

/** Query by example. Local density similarity is a ranking score, not a
 * recognition probability. No proposed text is written during this operation. */
export function findSimilar({ page, samples, exclude }: Query): Hit[] {
  if (!samples.length || samples.length > 3 || exclude.length > 3000 || exclude.some(b => !inside(b, page)))
    throw new RangeError('Invalid handwriting query.');
  const f = features(page), candidates: Hit[] = [];
  for (const sample of samples) {
    if (!/^[0-9a-f]{128}$/.test(sample.cells) ||
      ![sample.width, sample.height].every(n => Number.isSafeInteger(n) && n >= 2 && n <= EDGE)) throw new RangeError('Invalid sample.');
    const ref = decode(sample);
    const energy = ref.reduce((sum, n) => sum + n * n, 0);
    if (!energy) continue;
    function score(x: number, y: number, w: number, h: number) {
      return densityScore(f.describe(x, y, w, h), ref, energy);
    }
    // Bound the sliding pass even for a two-pixel abbreviation. Refine the
    // best windows locally and suppress duplicates across scales and keys.
    for (const scale of [1, .84, 1.18, .68, 1.42]) {
      const w = Math.max(2, Math.round(sample.width * scale)), h = Math.max(2, Math.round(sample.height * scale));
      if (w > page.width || h > page.height) continue;
      const dx = Math.max(1, Math.round(w / 18)), dy = Math.max(1, Math.round(h / 12));
      const adjust = Math.max(1, Math.sqrt(page.width * page.height / (dx * dy * 160000)));
      const stepX = Math.ceil(dx * adjust), stepY = Math.ceil(dy * adjust);
      const peaks: Hit[] = [];
      let floor = 49;
      for (let y = 0; y + h <= page.height; y += stepY) for (let x = 0; x + w <= page.width; x += stepX) {
        if (f.ink(x, y, w, h) < 4) continue;
        const similarity = score(x, y, w, h);
        if (similarity < floor) continue;
        peaks.push({ box: { x, y, width: w, height: h }, similarity });
        if (peaks.length >= 192) { peaks.sort(ranked); peaks.length = 96; floor = peaks[95].similarity; }
      }
      for (const { box } of peaks.sort(ranked).slice(0, 96)) {
        const left = Math.max(0, box.x - stepX), top = Math.max(0, box.y - stepY);
        const area = { x: left, y: top, width: Math.min(page.width, box.x + w + stepX) - left,
          height: Math.min(page.height, box.y + h + stepY) - top };
        const tight = f.trim(area);
        if (!tight) continue;
        const ratio = tight.width * sample.height / (tight.height * sample.width);
        if (ratio < .69 || ratio > 1.45) continue;
        const similarity = Math.round(score(tight.x, tight.y, tight.width, tight.height) * Math.min(ratio, 1 / ratio) ** .3);
        if (similarity >= MIN_SIMILARITY) candidates.push({ box: tight, similarity });
      }
    }
  }
  const result: Hit[] = [];
  for (const hit of candidates.sort(ranked)) {
    if (exclude.some(b => overlaps(b, hit.box)) || result.some(r => overlaps(r.box, hit.box))) continue;
    result.push(hit);
    if (result.length === 30) break;
  }
  return result;
}
