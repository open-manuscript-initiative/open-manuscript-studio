import { EDGE } from './matching';
import { MAX_LINES } from './model';

// Look for a vertical shift that reproduces the ink pattern much better than
// a half-shift. Trim the ends for the pitch estimate only (page margins).
function repeatingPitch(rows: number[]) {
  const trim = Math.floor(rows.length / 12);
  function difference(shift: number) {
    let sum = 0;
    for (let i = trim; i < rows.length - trim - shift; i++) sum += (rows[i] - rows[i + shift]) ** 2;
    return sum / (rows.length - 2 * trim - shift);
  }
  let best = .6, pitch = 0;
  for (let k = 6; k <= rows.length / 3; k++) {
    const half = difference(Math.round(k / 2));
    if (half < 16) continue;
    const score = 1 - difference(k) / half;
    // Prefer the fundamental spacing over a near-tied multiple.
    if (score > best + (pitch && k > 1.5 * pitch ? .08 : 0)) { best = score; pitch = k; }
  }
  return pitch;
}

// For distinct bands allow irregular spacing and a short last line. Ignore
// single-pixel flecks and small holes within a stroke.
function separatedCenters(rows: number[], peak: number) {
  const centers: number[] = [];
  let top = -1, bottom = -1;
  for (let y = 0; y <= rows.length; y++) {
    if (rows[y] >= Math.max(3, peak * .22)) {
      if (top < 0) top = y;
      bottom = y;
    } else if (top >= 0 && (y - bottom >= 3 || y === rows.length)) {
      if (bottom - top >= 2 && rows.slice(top, bottom + 1).some(n => n >= Math.max(5, peak * .32)))
        centers.push(Math.floor((top + bottom) / 2));
      top = -1;
    }
  }
  return centers;
}

// Connected cursive may have ink on every row. Select locally prominent
// bands at the observed spacing, never extrapolate into an empty margin.
function denseCenters(rows: number[], pitch: number, peak: number) {
  const radius = Math.max(1, Math.floor(pitch * .12));
  const strength = rows.map((_, y) => {
    const slice = rows.slice(Math.max(0, y - radius), y + radius + 1);
    return slice.reduce((sum, n) => sum + n, 0) / slice.length;
  });
  const candidates: number[] = [];
  const half = Math.round(pitch / 2);
  for (let y = 1; y < rows.length - 1; y++) {
    const v = strength[y];
    if (v < peak * .28 || v <= strength[y - 1] || v < strength[y + 1]) continue;
    const left = strength[Math.max(0, y - half)], right = strength[Math.min(rows.length - 1, y + half)];
    if (v - (left + right) / 2 >= Math.max(2, peak * .045)) candidates.push(y);
  }
  const centers: number[] = [];
  for (const y of candidates.sort((a, b) => strength[b] - strength[a]))
    if (centers.every(other => Math.abs(other - y) >= .64 * pitch)) centers.push(y);
  centers.sort((a, b) => a - b);
  const regular = centers.filter((y, i) => i && Math.abs(y - centers[i - 1] - pitch) <= .34 * pitch);
  return regular.length >= Math.max(2, (centers.length - 1) * .65) ? centers : [];
}

// A proposal always includes its actual gap positions in source units.
// No proposal is preferable to a guessed count on a blank or ambiguous crop.
export function estimateLineCuts(height: number, width: number, profile: Uint16Array) {
  if (!Number.isSafeInteger(height) || height < 8 || !Number.isSafeInteger(width) || width < 16 || width > EDGE ||
    profile.length < 10 || profile.length > EDGE) return;
  // Exclude page rules before smoothing spreads them across several rows.
  const ink = Array.from(profile, (n, i) => n > .92 * width ||
    !(profile[i - 1] || profile[i + 1]) ? 0 : n);
  const rows = ink.map((n, i) => ((ink[i - 1] ?? n) + n + (ink[i + 1] ?? n)) / 3);
  const peak = Math.max(...rows);
  // A few isolated pixels, or a nearly uniform field of speckles, cannot
  // establish multiple lines. A low percentile tolerates occasional holes.
  const sorted = [...rows].sort((a, b) => a - b);
  const floor = sorted[Math.floor(rows.length * .1)];
  const upper = sorted[Math.min(rows.length - 4, Math.floor(rows.length * .98))];
  if (upper - floor < Math.max(6, 3.8 * Math.sqrt(floor))) return;
  const separated = floor < peak * .45
    ? separatedCenters(rows.map(n => n - floor), peak - floor) : [];
  const pitch = repeatingPitch(rows);
  const dense = pitch ? denseCenters(rows, pitch, peak) : [];
  const centers = dense.length > separated.length ? dense : separated;
  if (centers.length < 2 || centers.length > Math.min(MAX_LINES, height / 4, profile.length / 4)) return;
  const cuts = centers.slice(1).map((next, i) => {
    const prev = centers[i], middle = (prev + next + 1) / 2;
    let at = Math.round(middle), best = Infinity;
    for (let y = prev + 1; y <= next; y++) {
      const cost = (rows[y - 1] + rows[y]) / 2 + peak * ((y - middle) / (next - prev)) ** 2;
      if (cost < best) { best = cost; at = y; }
    }
    return Math.round(at * height / rows.length);
  });
  if (cuts.every((y, i) => y > (cuts[i - 1] ?? 0) && y < height)) return cuts;
}
