import { lineRegion } from './lineMatching';
import { specimenSampler, type InkPage } from './matching';
import { MAX_PARTS, type Box, type LineParts, type PageInfo, type Sample, type TranscriptLine } from './model';

export type Mode = LineParts['mode'];

// Observe vertical gaps only within the selected row. A few faint strokes or
// a thin horizontal rule should not turn a whole column into one word.
export function partGaps({ mask, width, height }: InkPage, sourceWidth: number, stripHeight = height, keepStrokes = false) {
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
  // The letter decoder compares alternate cuts inside each word. Reserve
  // hard word breaks for nearly empty columns so a thin arch stays intact.
  const peak = Math.max(...columns);
  const floor = Math.floor(keepStrokes ? peak * .04 : Math.max(peak * .06, typical * .48));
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
export function partAnalysis(ink: InkPage, page: PageInfo, line: TranscriptLine, keepStrokes = false) {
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
  return { ...partGaps(crop, b.width, body, keepStrokes), at, crop };
}

export interface PartSample { box: Box; sample: Sample }
