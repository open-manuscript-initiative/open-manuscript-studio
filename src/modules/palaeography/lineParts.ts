import { lineRegion } from './lineMatching';
import { MIN_SIMILARITY, overlaps, specimenSampler, specimenScorer, type InkPage } from './matching';
import { MAX_PARTS, type Box, type LineParts, type PageInfo, type Reading, type Sample, type TranscriptLine } from './model';

export type Mode = LineParts['mode'];

// Observe vertical gaps only within the selected row. A few faint strokes or
// a thin horizontal rule should not turn a whole column into one word.
export function partGaps({ mask, width, height }: InkPage, sourceWidth: number, stripHeight = height) {
  const columns = new Uint16Array(width);
  let top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if (mask[y * width + x]) {
      columns[x]++; top = Math.min(top, y); bottom = y;
    }
  }
  const body = Math.max(1, Math.min(stripHeight, bottom - top + 1));
  // A narrow crop of dense cursive can have no fully blank columns.
  // Use the typical ink density, not just a single tall ascender.
  const typical = columns.slice().sort()[Math.floor(width * .6)];
  const floor = Math.floor(Math.max(Math.max(...columns) * .06, typical * .48));
  const gaps: { x: number; width: number }[] = [];
  let previous = -1;
  for (let x = 0; x < width; x++) {
    if (columns[x] <= floor) continue;
    if (previous >= 0 && x > previous + 1) {
      const at = Math.round((previous + 1 + x) / 2 * sourceWidth / width);
      if (at > 0 && at < sourceWidth) gaps.push({ x: at, width: x - previous - 1 });
    }
    previous = x;
  }
  return {
    minimum: (mode: Mode) => Math.max(mode === 'word' ? 2 : 1, Math.round(body * (mode === 'word' ? .25 : .07))),
    cuts: (minimum: number) => gaps.filter(g => g.width >= minimum).sort((a, b) => b.width - a.width)
      .slice(0, MAX_PARTS - 1).map(g => g.x).sort((a, b) => a - b),
  };
}

export function partSpans(width: number, cuts: number[]) {
  if (cuts.length >= MAX_PARTS) throw new RangeError('Too many parts');
  return [...cuts, width].map((right, i) => {
    const left = cuts[i - 1] ?? 0;
    if (!Number.isSafeInteger(right) || right <= left) throw new RangeError('Invalid part boundary');
    return { left, right, id: left + '-' + right };
  });
}

// Keep horizontal dividers in source pixels. The oriented mask is already
// clipped to the curved strip, so adjacent lines never enter the descriptor.
export function partAnalysis(ink: InkPage, page: PageInfo, line: TranscriptLine) {
  const { crop } = lineRegion(ink, page, line);
  const sample = specimenSampler(crop);
  const b = line.box;
  const x = (n: number) => Math.round(n * crop.width / b.width);
  const fromX = (n: number) => Math.round(n * b.width / crop.width);
  const fromY = (n: number) => Math.round(n * b.height / crop.height);
  function at({ left, right }: { left: number; right: number }) {
    const width = x(right) - x(left);
    if (width < 2) return;
    const result = sample({ x: x(left), y: 0, width, height: crop.height });
    if (!result) return;
    const { box: tight } = result;
    const start = Math.max(left, fromX(tight.x)), end = Math.min(right, fromX(tight.x + tight.width));
    const top = fromY(tight.y), bottom = fromY(tight.y + tight.height);
    if (end <= start || bottom <= top) return;
    return { sample: result.sample, box: { x: b.x + start, y: b.y + top, width: end - start, height: bottom - top } };
  }
  const body = line.strip ? Math.round(line.strip.height * crop.height / b.height) : crop.height;
  return { ...partGaps(crop, b.width, body), at };
}

export interface PartSample { box: Box; sample: Sample }
export interface PartSuggestion { key: Reading; similarity: number }

// Search only verified examples from this hand and class. Do not rank the
// same location as independent evidence, or count duplicate exemplars twice.
export function partSuggestions(readings: Reading[], page: string, hand: string, kind: Reading['kind'], current: PartSample) {
  const choices = new Map<string, PartSuggestion>();
  const score = specimenScorer(current.sample);
  for (const key of readings) {
    if (key.status !== 'verified' || !key.sample || key.kind !== kind || key.hand !== hand.trim() ||
      (key.page === page && overlaps(key.box, current.box))) continue;
    const similarity = score(key.sample);
    if (similarity < MIN_SIMILARITY) continue;
    const id = JSON.stringify([key.literal, key.variant]);
    if (similarity > (choices.get(id)?.similarity ?? 0))
      choices.set(id, { key, similarity });
  }
  return [...choices.values()].sort((a, b) => b.similarity - a.similarity).slice(0, 3);
}
