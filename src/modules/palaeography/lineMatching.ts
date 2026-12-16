import type { Hit, InkPage, Query } from './matching';
import { confirmedKeys, exclusions, inside, mapBox, searchExamples,
  type Box, type PageInfo, type Project, type Reading, type TranscriptLine } from './model';
import { stripContains, stripCoverage } from './lineStraightening';
import { lineReadings } from './transcription';

export const MAX_LINE_KEYS = 12;
const identity = (r: Reading) => JSON.stringify([r.kind, r.literal, r.variant]);

// One selectable entry per exact spelling, kind and form within this hand.
// Retain the preferred specimen even if a newer example has the same reading.
export function lineKeys(project: Project, hand: string, preferred?: string) {
  const keys = confirmedKeys(project, hand.trim()).reverse();
  const first = keys.find(k => k.id === preferred);
  const groups = new Map<string, Reading>();
  if (first) groups.set(identity(first), first);
  for (const key of keys) if (!groups.has(identity(key))) groups.set(identity(key), key);
  return [...groups.values()];
}

function clip(box: Box, bounds: Box): Box | undefined {
  const x = Math.max(box.x, bounds.x), y = Math.max(box.y, bounds.y);
  const width = Math.min(box.x + box.width, bounds.x + bounds.width) - x;
  const height = Math.min(box.y + box.height, bounds.y + bounds.height) - y;
  if (width > 0 && height > 0) return { x, y, width, height };
}

// Crop once per line. All worker coordinates are relative to the crop,
// whereas review, source links and saved boxes use full page coordinates.
export function lineRegion(ink: InkPage, page: PageInfo, line: TranscriptLine) {
  if (!inside(line.box, page) || ink.mask.length !== ink.width * ink.height) throw new RangeError('Invalid line');
  const area = mapBox(line.box, page, ink);
  const { x, y, width, height } = area;
  const mask = new Uint8Array(width * height);
  for (let row = 0; row < height; row++) {
    const start = (y + row) * ink.width + x;
    mask.set(ink.mask.subarray(start, start + width), row * width);
  }
  if (line.strip) {
    for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
      if (!stripContains(line.strip, (col + .5) / width, (row + .5) / height, page.rotation ?? 0))
        mask[row * width + col] = 0;
    }
  }
  function query(project: Project, key: Reading): Query {
    if (key.status !== 'verified' || !key.sample || key.hand !== line.hand.trim())
      throw new RangeError('Invalid reading key');
    const exclude = exclusions(project, page, key).flatMap(box => {
      const b = clip(mapBox(box, page, ink), area);
      return b ? [{ ...b, x: b.x - x, y: b.y - y }] : [];
    });
    return { page: { mask, width, height }, samples: searchExamples(project, key), exclude };
  }
  function onPage(hits: Hit[]): Hit[] {
    return hits.flatMap(hit => {
      const box = clip(mapBox({ ...hit.box, x: x + hit.box.x, y: y + hit.box.y }, ink, page), line.box);
      return box && (!line.strip || stripCoverage(box, line.box, line.strip, page.rotation ?? 0) >= .7) ? [{ ...hit, box }] : [];
    }).sort((a, b) => a.box.x - b.box.x);
  }
  return { query, onPage, crop: { width, height, mask } };
}

export interface LineCandidate { key: Reading; box: Box; similarity?: number }
export interface LinePosition { box: Box; alternatives: LineCandidate[] }

// A score ranks suggestions only. A located, verified reading comes first.
// Require similar footprints so separate letters inside a word remain usable.
function samePlace(a: Box, b: Box) {
  const shared = clip(a, b);
  return shared && shared.width * shared.height >= .6 * Math.max(a.width * a.height, b.width * b.height);
}

export function linePositions(candidates: LineCandidate[]) {
  const positions: LinePosition[] = [];
  const ranked = [...candidates].sort((a, b) => (b.similarity ?? 101) - (a.similarity ?? 101));
  for (const candidate of ranked) {
    const position = positions.find(p => samePlace(p.box, candidate.box));
    if (!position) positions.push({ box: candidate.box, alternatives: [candidate] });
    else if (!position.alternatives.some(item => identity(item.key) === identity(candidate.key)))
      position.alternatives.push(candidate);
  }
  return positions.sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y);
}

export async function matchLine(project: Project, page: PageInfo, line: TranscriptLine, ink: InkPage,
  selected: Reading[], signal: AbortSignal, search: (query: Query, signal: AbortSignal) => Promise<Hit[]>,
  progress: (done: number) => void) {
  signal.throwIfAborted();
  const identities = new Set(selected.map(identity));
  if (!selected.length || selected.length > MAX_LINE_KEYS || identities.size !== selected.length ||
      selected.some(k => !project.readings.includes(k) || k.status !== 'verified' || !k.sample || k.hand !== line.hand.trim()))
    throw new RangeError('Invalid line keys');
  const region = lineRegion(ink, page, line);
  const candidates: LineCandidate[] = lineReadings(project, page, line)
    .filter(r => identities.has(identity(r))).map(key => ({ key, box: clip(key.box, line.box)! }));
  for (const [i, key] of selected.entries()) {
    signal.throwIfAborted();
    const hits = await search(region.query(project, key), signal);
    signal.throwIfAborted();
    for (const hit of region.onPage(hits)) candidates.push({ ...hit, key });
    progress(i + 1);
  }
  return linePositions(candidates);
}
