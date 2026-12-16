import type { InkPage } from './matching';
import { inside, mapBox, MAX_LINES, type Box, type LineStrip, type Size, type TranscriptLine } from './model';
import { stripBand } from './lineStraightening';
import { insertRows, rowTaken, sameBox } from './transcription';

// A compact projection of the already bounded, oriented analysis mask.
// Keep the original pixel coordinates for cuts, even for large PDF pages.
export function inkRows(ink: InkPage, page: Size, area: Box) {
  if (!inside(area, page) || ink.mask.length !== ink.width * ink.height) throw new RangeError('Invalid line area');
  const box = mapBox(area, page, ink);
  const rows = new Uint16Array(box.height);
  for (let y = 0; y < box.height; y++) {
    const start = (box.y + y) * ink.width + box.x;
    for (let x = 0; x < box.width; x++) rows[y] += ink.mask[start + x];
  }
  return rows;
}

// Each divider is a local offset in [1, height - 1]. Look for a low-ink
// seam near the expected spacing, even when descenders bridge adjacent lines.
// Disjoint search intervals keep the requested number of rows intact.
export function suggestCuts(height: number, count: number, profile?: Uint16Array) {
  if (!Number.isSafeInteger(height) || !Number.isInteger(count) || count < 2 || count > Math.min(height, MAX_LINES))
    throw new RangeError('Invalid line count');
  const cuts = Array.from({ length: count - 1 }, (_, i) => Math.round(height * (i + 1) / count));
  if (!profile || Math.min(profile.length, height) < count * 4) return cuts;
  const pitch = profile.length / count;
  const half = Math.max(1, Math.round(pitch * .06));
  const sum = new Float64Array(profile.length + 1);
  for (let i = 0; i < profile.length; i++) sum[i + 1] = sum[i] + profile[i];
  const average = sum[profile.length] / profile.length;
  if (!average || profile.every(value => value === profile[0])) return cuts;
  return cuts.map((uniform, index) => {
    const center = (index + 1) * pitch;
    let best = Infinity, at = uniform;
    for (let y = Math.ceil(center - pitch * .32); y <= center + pitch * .32; y++) {
      const density = (sum[y + half] - sum[y - half]) / (2 * half);
      const distance = (y - center) / pitch;
      const score = density / average + 4 * distance * distance;
      if (score < best) {
        best = score;
        at = Math.round(height * y / profile.length);
      }
    }
    return at;
  });
}

export function cutBounds(height: number, cuts: number[], index: number) {
  return { min: (cuts[index - 1] ?? 0) + 1, max: (cuts[index + 1] ?? height) - 1 };
}

export function moveCut(height: number, cuts: number[], index: number, offset: number) {
  if (cuts[index] === undefined || !Number.isFinite(offset)) return cuts;
  const { min, max } = cutBounds(height, cuts, index);
  const value = Math.max(min, Math.min(max, Math.round(offset)));
  return value === cuts[index] ? cuts : cuts.map((cut, i) => index === i ? value : cut);
}

export function lineBands(area: Box, cuts: number[]) {
  if (!cuts.length || cuts.length >= MAX_LINES) throw new RangeError('Invalid line count');
  let top = 0;
  return [...cuts, area.height].map(bottom => {
    if (!Number.isInteger(bottom) || bottom <= top || bottom > area.height) throw new RangeError('Invalid divider');
    const box = { ...area, y: area.y + top, height: bottom - top };
    top = bottom;
    return box;
  });
}

export function planRows(lines: TranscriptLine[], area: Box, cuts: number[], replace: boolean, plan?: LineStrip) {
  const regions: { box: Box; strip?: LineStrip }[] = plan
    ? [...cuts, plan.height].map((bottom, i) => stripBand(area, plan, cuts[i - 1] ?? 0, bottom))
    : lineBands(area, cuts).map(box => ({ box }));
  return regions.map(row => ({ ...row, skip: !replace && rowTaken(lines, row.box) }));
}

// Commit the entire preview or nothing. New selections follow normal column
// ordering. Splitting a row preserves its place, hand, id and undivided text.
export function applyRows(lines: TranscriptLine[], area: Box, cuts: number[], replaceId: string | undefined,
  hand: string, capacity: number, makeId: () => string, plan?: LineStrip) {
  const replacing = replaceId !== undefined;
  const rows = planRows(lines, area, cuts, replacing, plan).filter(row => !row.skip);
  const added = rows.length - Number(replacing);
  if (!rows.length || (!added && !plan) || added > capacity || added + lines.length > MAX_LINES) return;
  if (!replacing) {
    // All generated bands use the same original selection. Their source
    // envelopes can overlap, so carry the shape by id, not by area matching.
    const shapes = new Map<string, LineStrip>();
    let created = 0;
    const result = insertRows(lines, rows.map(row => row.box), hand, () => {
      const id = makeId(), shape = rows[created++].strip;
      if (shape) shapes.set(id, shape);
      return id;
    });
    return { ...result, next: result.next.map(row => shapes.has(row.id) ? { ...row, strip: shapes.get(row.id) } : row) };
  }
  const index = lines.findIndex(line => line.id === replaceId);
  const original = lines[index];
  if (!original || !sameBox(original.box, area)) return;
  const replacements = rows.map(({ box, strip }, i) => ({ id: i ? makeId() : original.id, box, ...(strip ? { strip } : {}), hand: original.hand,
    text: i ? '' : original.text, verified: false }));
  return { next: [...lines.slice(0, index), ...replacements, ...lines.slice(index + 1)], first: original.id };
}

// Insert locally so correcting one missed line does not redistribute the
// dividers the researcher already placed elsewhere in the column.
export function insertCut(height: number, cuts: number[], offset: number) {
  const y = Math.round(offset);
  if (!Number.isSafeInteger(y) || y <= 0 || y >= height || cuts.length + 1 >= MAX_LINES || cuts.includes(y)) return cuts;
  return [...cuts, y].sort((a, b) => a - b);
}
