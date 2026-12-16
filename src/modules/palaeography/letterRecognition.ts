import { partAnalysis, partSpans } from './lineParts';
import { overlaps, specimenScorer, type InkPage } from './matching';
import { orientedSize, toSource, toView } from './orientation';
import type { Box, PageInfo, Reading, Sample, TranscriptLine } from './model';

interface Span { left: number; right: number }
type Analysis = ReturnType<typeof partAnalysis>;
interface Example {
  literal: string;
  sample: Sample;
  page: string;
  box: Box;
  line?: number;
  word?: string;
}
export interface LetterMatch extends Span {
  text: string;
  similarity: number;
  source: Example;
}
export interface Spelling {
  text: string;
  matches: LetterMatch[];
  gaps: Span[];
}
export interface TeachingPage { page: PageInfo; ink: InkPage }
export interface LetterBudget { pixels: number; comparisons: number; windows: number; limited: boolean }
export const letterBudget = (): LetterBudget => ({ pixels: 48_000_000, comparisons: 2_000_000, windows: 25_000, limited: false });

export function letterKey(r: Reading) {
  return r.status === 'verified' && r.sample && (r.kind === 'letter' || r.kind === 'ligature' || r.kind === 'group') &&
    r.literal.length <= 16 && !/\s|\[…\]/.test(r.literal);
}

// Cuts and matches stay in the oriented line's source pixels. Short thin
// connecting strokes are candidate cuts for decoding only, never for learning.
function boundaries(analysis: Analysis, width: number, span: Span, links: boolean) {
  const { crop } = analysis;
  const start = Math.round(span.left * crop.width / width), end = Math.round(span.right * crop.width / width);
  const columns = new Uint16Array(end - start);
  let peak = 0;
  for (let y = 0; y < crop.height; y++) for (let x = start; x < end; x++) {
    if (crop.mask[y * crop.width + x]) peak = Math.max(peak, ++columns[x - start]);
  }
  const ceiling = links ? Math.floor(peak * .14) : 0;
  const cuts = [span.left], starts = [span.left], ends = [span.left];
  let last = -1;
  for (let i = 0; i < columns.length; i++) {
    if (columns[i] <= ceiling) continue;
    if (last >= 0 && i > last + 1) {
      const blank = columns.subarray(last + 1, i).indexOf(0);
      const middle = blank < 0 ? (last + 1 + i) / 2 : last + 1 + blank + .5;
      const cut = Math.round((start + middle) * width / crop.width);
      if (cut > cuts[cuts.length - 1] && cut < span.right) {
        cuts.push(cut);
        // Keep the entire stroke in the display and in a ligature spanning
        // this cut. Omit only the bridge when matching the two sides separately.
        ends.push(blank >= 0 ? cut : Math.round((start + last + 1) * width / crop.width));
        starts.push(blank >= 0 ? cut : Math.round((start + i) * width / crop.width));
      }
    }
    last = i;
  }
  cuts.push(span.right);
  ends.push(span.right);
  return { cuts, starts, ends };
}

export interface Alphabet {
  examples: Example[];
  rejected: Reading[];
  truncated: boolean;
}

// Rebuild per hand from the current snapshot. Automatically aligned letters
// are transient evidence only. They are never added to the specimen library.
export async function learnLetters(page: PageInfo, ink: InkPage, hand: string, readings: Reading[],
  rtl: boolean, signal: AbortSignal, reference?: TeachingPage, budget = letterBudget()): Promise<Alphabet> {
  signal.throwIfAborted();
  const keys = readings.filter(r => r.hand === hand);
  const examples: Example[] = keys.filter(letterKey).map(r =>
    ({ literal: r.literal, sample: r.sample!, page: r.page, box: r.box }));
  const rejected = keys.filter(r => r.page === page.sha256 && (r.status === 'rejected' ||
    r.status === 'verified' && r.proposal && r.proposal.text !== r.literal));
  const limit = examples.length + 512;
  let start = performance.now(), truncated = false;
  function align(row: TranscriptLine, line?: number, source = page, image = ink) {
    const rotation = source.rotation ?? 0;
    const text = row.text.trim();
    if (!text || text.includes('[…]') || row.parts && row.parts.rotation !== rotation ||
        row.strip && row.strip.rotation !== rotation) return;
    const tokens = text.split(/\s+/);
    budget.pixels -= Math.ceil(row.box.width * image.width / source.width) * Math.ceil(row.box.height * image.height / source.height);
    if (budget.pixels < 0) { truncated = true; return; }
    const analysis = partAnalysis(image, source, row, true);
    const cuts = row.parts?.mode === 'word' ? row.parts.cuts :
      tokens.length === 1 ? [] : analysis.cuts(analysis.minimum('word'));
    if (cuts.length + 1 !== tokens.length) return;
    const spans = partSpans(row.box.width, cuts);
    for (const [i, span] of spans.entries()) {
      const word = tokens[rtl ? tokens.length - 1 - i : i];
      if (!/^(?:[\p{L}\p{N}]\p{M}*){2,32}$/u.test(word)) continue;
      const letters = word.match(/[\p{L}\p{N}]\p{M}*/gu)!;
      const edges = row.parts?.mode === 'group' && tokens.length === 1
        ? [0, ...row.parts.cuts, row.box.width] : boundaries(analysis, row.box.width, span, false).cuts;
      if (edges.length !== letters.length + 1) continue;
      const pieces = letters.map((_, j) => analysis.at({ left: edges[j], right: edges[j + 1] }));
      if (pieces.some(p => !p || p.sample.height < 5 || p.sample.width > 2 * p.sample.height)) continue;
      if (examples.length + letters.length > limit) { truncated = true; return; }
      for (const [j, part] of pieces.entries()) {
        const { box, sample } = part!;
        examples.push({ sample, literal: letters[rtl ? letters.length - 1 - j : j], page: source.sha256, word, line,
          box: source === page ? box : toSource(box, orientedSize(source, rotation), rotation) });
      }
    }
  }
  // Verified words and complete verified lines are useful even if no isolated
  // letter keys have been supplied. Use only a specifically selected extra leaf.
  for (const [index, row] of (page.lines ?? []).entries()) {
    signal.throwIfAborted();
    if (row.verified && row.hand.trim() === hand) align(row, index + 1);
    if (truncated) break;
    if (performance.now() - start > 10) { await new Promise<void>(resolve => { setTimeout(resolve, 0); }); start = performance.now(); }
  }
  for (const r of keys) {
    signal.throwIfAborted();
    if (truncated) break;
    if (r.kind !== 'word' || r.status !== 'verified' || r.page !== page.sha256 || !r.sample) continue;
    align({ id: r.id, hand, text: r.literal, box: r.box, verified: true });
    if (performance.now() - start > 10) { await new Promise<void>(resolve => { setTimeout(resolve, 0); }); start = performance.now(); }
  }
  if (reference && reference.page.sha256 !== page.sha256 && !truncated) {
    const { page: original, ink: image } = reference;
    const angle = original.rotation ?? 0;
    const view = { ...original, ...orientedSize(original, angle) };
    for (const [index, row] of (original.lines ?? []).entries()) {
      signal.throwIfAborted();
      if (row.verified && row.hand.trim() === hand)
        align({ ...row, box: toView(row.box, original, angle) }, index + 1, view, image);
      if (truncated) break;
      if (performance.now() - start > 10) { await new Promise<void>(resolve => { setTimeout(resolve, 0); }); start = performance.now(); }
    }
  }
  signal.throwIfAborted();
  return { examples, rejected, truncated };
}

interface Edge {
  from: number;
  to: number;
  value: number;
  match?: LetterMatch;
}

// Compare full paths rather than greedily taking the first plausible letter.
// Allow several cuts inside a ligature. A near-tied alternative such as m
// versus rn suppresses only the contested section, leaving both neighbours.
function decode(edges: Edge[][], cuts: number[], rtl: boolean): Spelling | undefined {
  const size = edges.length;
  const best = new Float64Array(size + 1), suffix = new Float64Array(size + 1);
  const chosen: Edge[] = [];
  const before = Array<string>(size + 1).fill(''), after = [...before];
  const join = (a: string, b: string) => rtl ? b + a : a + b;
  for (const options of edges) for (const edge of options) {
    const score = best[edge.from] + edge.value;
    if (!chosen[edge.to] || score > best[edge.to]) {
      best[edge.to] = score;
      chosen[edge.to] = edge;
      before[edge.to] = join(before[edge.from], edge.match?.text ?? '[…]');
    }
  }
  if (!best[size]) return;
  for (let i = size - 1; i >= 0; i--) for (const edge of edges[i]) {
    const score = edge.value + suffix[edge.to];
    if (score > suffix[i] || !after[i]) {
      suffix[i] = score;
      after[i] = join(edge.match?.text ?? '[…]', after[edge.to]);
    }
  }
  const path: Edge[] = [];
  for (let i = size; i > 0; i = chosen[i].from) path.unshift(chosen[i]);
  const disputed = new Set<Edge>();
  for (const options of edges) for (const edge of options) {
    if (!edge.match || path.includes(edge)) continue;
    const loss = best[size] - best[edge.from] - edge.value - suffix[edge.to];
    if (loss >= 4 * (edge.to - edge.from)) continue;
    if (join(join(before[edge.from], edge.match.text), after[edge.to]) === before[size]) continue;
    for (const item of path) if (edge.from < item.to && edge.to > item.from) disputed.add(item);
  }
  const matches: LetterMatch[] = [], gaps: Span[] = [], text: string[] = [];
  for (const edge of path) {
    if (edge.match && !disputed.has(edge)) {
      matches.push(edge.match);
      text.push(edge.match.text);
    } else if (gaps.at(-1)?.right === cuts[edge.from]) {
      gaps.at(-1)!.right = cuts[edge.to];
    } else {
      gaps.push({ left: cuts[edge.from], right: cuts[edge.to] });
      text.push('[…]');
    }
  }
  if (!matches.length) return;
  if (rtl) { matches.reverse(); text.reverse(); }
  return { text: text.join(''), matches, gaps };
}

export async function spellWord(analysis: Analysis, line: TranscriptLine, span: Span, alphabet: Alphabet,
  page: string, rtl: boolean, signal: AbortSignal, budget: LetterBudget): Promise<Spelling | undefined> {
  signal.throwIfAborted();
  if (!alphabet.examples.length || budget.limited) return;
  const width = line.box.width;
  const { cuts, starts, ends } = boundaries(analysis, width, span, true);
  if (cuts.length > 65) { alphabet.truncated = true; return; }
  const edges: Edge[][] = [];
  let start = performance.now();
  for (let i = 0; i < cuts.length - 1; i++) {
    // Unidentified ink is a gap, never an invitation to guess from a dictionary.
    const options: Edge[] = [{ from: i, to: i + 1, value: 0 }];
    edges.push(options);
    for (let j = i + 1; j < cuts.length && j <= i + 6; j++) {
      if (--budget.windows < 0) { budget.limited = true; return; }
      const left = cuts[i], right = cuts[j];
      const part = analysis.at({ left: starts[i], right: ends[j] });
      if (!part || part.sample.height < 4) continue;
      const score = specimenScorer(part.sample);
      const candidates = new Map<string, Edge>();
      const blocked = new Set(alphabet.rejected.filter(r => overlaps(r.box, part.box)).map(r => r.proposal?.text));
      budget.comparisons -= alphabet.examples.length;
      if (budget.comparisons < 0) { budget.limited = true; return; }
      for (const source of alphabet.examples) {
        if (source.word && source.page === page && overlaps(source.box, part.box)) continue;
        const similarity = score(source.sample);
        const rank = similarity - (source.word ? 2 : 0);
        if (rank < 87) continue;
        const text = source.literal;
        if (blocked.has(text)) continue;
        const value = (rank - 80) * (j - i);
        if (value <= (candidates.get(text)?.value ?? 0)) continue;
        candidates.set(text, { from: i, to: j, value, match: { left, right, text, similarity, source } });
      }
      // Two distinct spellings suffice to detect a disputed edge.
      options.push(...[...candidates.values()].sort((a, b) => b.value - a.value).slice(0, 2));
      if (performance.now() - start > 10) {
        await new Promise<void>(resolve => { setTimeout(resolve, 0); });
        signal.throwIfAborted();
        start = performance.now();
      }
    }
  }
  const result = decode(edges, cuts, rtl);
  if (result && alphabet.rejected.some(r => r.proposal?.text === result.text &&
    overlaps(r.box, { ...line.box, x: line.box.x + span.left, width: span.right - span.left }))) return;
  return result;
}
