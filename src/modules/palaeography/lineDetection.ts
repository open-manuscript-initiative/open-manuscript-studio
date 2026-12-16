import { EDGE, type InkPage } from './matching';
import { inside, MAX_LINES, type Box } from './model';

interface Band { top: number; bottom: number }

/** Find ink bands within one column. Estimate a common slope from how
 * concentrated the row projections are. Bounds stay in the original axes. */
export function detectRows(page: InkPage, area: Box): Box[] {
  const { width, height, mask } = page;
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= EDGE) ||
    mask.length !== width * height || !inside(area, page)) throw new RangeError('Invalid line detection area');
  const w = area.width, h = area.height;
  if (w < 6 || h < 3) return [];
  const pad = Math.ceil(w * .04);
  const columns = new Uint16Array(w);
  const rows = new Uint16Array(h);
  for (let y = 0; y < h; y++) {
    const start = (area.y + y) * width + area.x;
    for (let x = 0; x < w; x++) if (mask[start + x]) { columns[x]++; rows[y]++; }
  }
  // Suppress long straight rules, scanner edges and isolated specks.
  const offsets = new Int16Array(w);
  const profile = new Uint16Array(h + 2 * pad);
  function project(slope: number) {
    for (let x = 0; x < w; x++) offsets[x] = pad - Math.round(slope * (x - (w - 1) / 2));
    profile.fill(0);
    for (let y = 0; y < h; y++) {
      if (!rows[y] || rows[y] > w * .92) continue;
      const start = (area.y + y) * width + area.x;
      for (let x = 0; x < w; x++) {
        if (mask[start + x] && columns[x] <= Math.max(12, h * .88)) profile[y + offsets[x]]++;
      }
    }
    let score = 0;
    for (const n of profile) score += n * n;
    return score;
  }
  let best = project(0), slope = 0;
  if (!best) return [];
  if (w >= 100) {
    for (let step = 1; step <= 7; step++) for (const direction of [1, -1]) {
      const candidate = direction * step / 100;
      const score = project(candidate);
      if (score > best * 1.015) { best = score; slope = candidate; }
    }
    project(slope);
  }
  const counts = Array.from(profile).filter(n => n >= 3).sort((a, b) => a - b);
  if (!counts.length) return [];
  // A low density cut can separate rows even where an ascender and a
  // descender touch. Ignore single-row holes through otherwise solid strokes.
  const threshold = Math.max(3, Math.round(counts[Math.floor(.8 * counts.length)] * .12));
  const bands: Band[] = [];
  for (let i = 0; i < profile.length; i++) {
    if (profile[i] < threshold) continue;
    const last = bands.at(-1);
    if (last && i - last.bottom <= 2) last.bottom = i;
    else bands.push({ top: i, bottom: i });
  }
  // A row of ascenders or descenders may form a separate, faint band.
  // Fold it into the margin of its neighbour only when it is also short
  // and close. A distant short final line must remain independent.
  const strong = bands.filter(b => b.bottom - b.top >= 2).map(b => ({
    ...b, height: b.bottom - b.top + 1, peak: Math.max(...profile.subarray(b.top, b.bottom + 1)),
  }));
  const cores = strong.filter((b, i) => ![strong[i - 1], strong[i + 1]].some(other => other &&
    b.height < other.height * .6 && b.peak < other.peak * .32 &&
    Math.max(other.top - b.bottom, b.top - other.bottom) <= other.height * .6));
  const result: Box[] = [];
  for (const [i, band] of cores.entries()) {
    const margin = Math.max(2, Math.ceil(band.height * .32));
    const top = Math.max(band.top - margin, i ? Math.floor((cores[i - 1].bottom + band.top) / 2) + 1 : 0);
    const bottom = Math.min(band.bottom + margin, i + 1 < cores.length ? Math.floor((band.bottom + cores[i + 1].top) / 2) : profile.length - 1);
    let left = w, right = -1, low = h, high = -1, mass = 0;
    for (let x = 0; x < w; x++) {
      if (!columns[x] || columns[x] > Math.max(12, h * .88)) continue;
      let first = h, last = -1, n = 0;
      for (let y = Math.max(0, top - offsets[x]); y <= Math.min(h - 1, bottom - offsets[x]); y++) {
        if (rows[y] > w * .92 || !mask[(area.y + y) * width + area.x + x]) continue;
        first = Math.min(first, y); last = y; n++;
      }
      if (n < 2) continue;
      left = Math.min(left, x); right = x; low = Math.min(low, first); high = Math.max(high, last); mass += n;
    }
    if (mass < Math.max(16, w * .02) || right - left < 5 || high - low < 2) continue;
    const x = Math.max(0, left - 2), y = Math.max(0, low - 2);
    result.push({ x: area.x + x, y: area.y + y,
      width: Math.min(w, right + 3) - x, height: Math.min(h, high + 3) - y });
    if (result.length >= MAX_LINES) break;
  }
  return result;
}
