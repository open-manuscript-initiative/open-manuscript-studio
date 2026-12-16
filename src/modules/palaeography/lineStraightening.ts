import { inside, mapBox, type Box, type LineStrip, type Size } from './model';
import type { InkPage } from './matching';
import type { Rotation } from './orientation';

export interface Straightening { slant: number; bend: number }
export const FLAT: Straightening = { slant: 0, bend: 0 };
export const STRAIGHTEN_LIMIT = 30;

// Nine samples of a shallow quadratic. The model translates columns vertically,
// never changes the source or stretches the horizontal letter spacing.
export function stripPlan(area: Box, correction: Straightening, rotation: Rotation) {
  const scale = area.height / 100;
  const values = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8;
    const clamp = (n: number) => Number.isFinite(n) ? Math.max(-STRAIGHTEN_LIMIT, Math.min(STRAIGHTEN_LIMIT, n)) : 0;
    return Math.round(scale * (clamp(correction.slant) * (t - .5) + clamp(correction.bend) * 4 * t * (1 - t)));
  });
  const min = Math.min(...values), tops = values.map(v => v - min);
  const height = area.height - Math.max(...tops);
  return { rotation, tops, height };
}

export function stripTop(tops: number[], x: number) {
  const p = Math.max(0, Math.min(1, x)) * (tops.length - 1);
  const i = Math.min(tops.length - 2, Math.floor(p));
  return tops[i] + (tops[i + 1] - tops[i]) * (p - i);
}

// Offset and extent use the SAME geometry in preview and persisted source boxes.
export function stripBand(area: Box, plan: LineStrip, top: number, bottom: number) {
  if (!Number.isInteger(top) || !Number.isInteger(bottom) || top < 0 || bottom > plan.height || bottom <= top)
    throw new RangeError('Invalid straightened line');
  const height = bottom - top;
  const box = { ...area, y: area.y + top, height: height + Math.max(...plan.tops) };
  return { box, strip: { ...plan, height } };
}

export function stripContains(strip: LineStrip, u: number, v: number, rotation: Rotation) {
  if (u < 0 || u > 1 || v < 0 || v > 1) return false;
  switch ((rotation - strip.rotation + 360) % 360) {
    case 90: [u, v] = [v, 1 - u]; break;
    case 180: [u, v] = [1 - u, 1 - v]; break;
    case 270: [u, v] = [1 - v, u]; break;
  }
  const y = v * (strip.height + Math.max(...strip.tops)), top = stripTop(strip.tops, u);
  return y >= top && y <= top + strip.height;
}

// Reject neighbouring-line candidates even where the rectangular source
// envelopes overlap. Use a fixed grid so this never scales with source size.
export function stripCoverage(box: Box, outer: Box, strip: LineStrip, rotation: Rotation) {
  let inside = 0;
  for (let y = .1; y < 1; y += .2) for (let x = .1; x < 1; x += .2) {
    if (stripContains(strip, (box.x + x * box.width - outer.x) / outer.width,
      (box.y + y * box.height - outer.y) / outer.height, rotation)) inside++;
  }
  return inside / 25;
}

export function flattenedInk(ink: InkPage, page: Size, area: Box, plan: LineStrip): InkPage {
  if (!inside(area, page) || ink.mask.length !== ink.width * ink.height) throw new RangeError('Invalid line area');
  const clip = mapBox(area, page, ink);
  const width = clip.width, height = Math.max(1, Math.floor(clip.height * plan.height / area.height));
  const mask = new Uint8Array(width * height);
  for (let x = 0; x < width; x++) {
    const dy = Math.min(clip.height - height, Math.round(stripTop(plan.tops, (x + .5) / width) * clip.height / area.height));
    for (let y = 0; y < height; y++) mask[y * width + x] = ink.mask[(clip.y + dy + y) * ink.width + clip.x + x];
  }
  return { width, height, mask };
}

// Estimate a common slope and bend from the concentration of deskewed ink.
// Sample at most ~16k positions, ignore nearly solid rows and columns,
// and demand a material improvement over the original before suggesting it.
export function estimateStraightening(ink: InkPage, page: Size, area: Box): Straightening {
  if (!inside(area, page) || ink.mask.length !== ink.width * ink.height) throw new RangeError('Invalid line area');
  const b = mapBox(area, page, ink);
  if (b.width < 24 || b.height < 12) return FLAT;
  const stride = Math.max(1, Math.ceil(Math.sqrt(b.width * b.height / 16000)));
  const w = Math.ceil(b.width / stride), h = Math.ceil(b.height / stride);
  const cols = new Uint16Array(w), rows = new Uint16Array(h), points: [number, number][] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (ink.mask[(b.y + y * stride) * ink.width + b.x + x * stride]) {
      cols[x]++; rows[y]++; points.push([x, y]);
    }
  }
  const useful = points.filter(([x, y]) => cols[x] <= h * .88 && rows[y] <= w * .92);
  if (useful.length < Math.max(30, w / 2)) return FLAT;
  const profile = new Uint16Array(h * 3);
  function score(slant: number, bend: number) {
    const offsets = Array.from({ length: w }, (_, x) => {
      const t = x / Math.max(1, w - 1);
      return h - Math.round(h / 100 * (slant * (t - .5) + bend * 4 * t * (1 - t)));
    });
    profile.fill(0);
    for (const [x, y] of useful) profile[y + offsets[x]]++;
    let total = 0;
    for (const n of profile) total += n * n;
    return total;
  }
  const original = score(0, 0);
  let best = original, result = FLAT;
  function tryValue(slant: number, bend: number) {
    if ([slant, bend].some(v => Math.abs(v) > STRAIGHTEN_LIMIT)) return;
    const s = score(slant, bend);
    if (s > best) { best = s; result = { slant, bend }; }
  }
  for (let slant = -30; slant <= 30; slant += 5) for (let bend = -30; bend <= 30; bend += 5) tryValue(slant, bend);
  const coarse = result;
  for (let slant = coarse.slant - 4; slant <= coarse.slant + 4; slant++)
    for (let bend = coarse.bend - 4; bend <= coarse.bend + 4; bend++) tryValue(slant, bend);
  if (best > original * 1.08) return result;
  // On dense pages even the gaps can contain many ascenders. The constant
  // component then dominates the sum of squares. Require a clear increase
  // in the varying part as well as a minimum gain over the entire profile.
  const variation = original - useful.length ** 2 / h;
  const dense = useful.length >= w * h / 4;
  return dense && best > original * 1.01 && best - original > variation * .2 ? result : FLAT;
}

// Normalized polygon in the current page orientation. Keeping the geometry
// inside the original source envelope makes overlapping line frames selectable.
export function stripPolygon(strip: LineStrip, rotation: Rotation) {
  const height = strip.height + Math.max(...strip.tops);
  const top = strip.tops.map((n, i) => [i / (strip.tops.length - 1), n / height]);
  const bottom = strip.tops.map((n, i) => [i / (strip.tops.length - 1), (n + strip.height) / height]).reverse();
  return [...top, ...bottom].map(([u, v]) => {
    switch ((rotation - strip.rotation + 360) % 360) {
      case 90: return [1 - v, u];
      case 180: return [1 - u, 1 - v];
      case 270: return [v, 1 - u];
      default: return [u, v];
    }
  });
}
