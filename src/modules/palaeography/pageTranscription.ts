import { previewDraft, wordPairs, type Fragment } from './adaptiveReadings';
import { partAnalysis, partSpans, type Mode } from './lineParts';
import { learnLetters, letterBudget, spellWord, type Alphabet, type Spelling, type TeachingPage } from './letterRecognition';
import { aligned, type HtrModel } from './htrModel';
import { readLocal } from './htrClient';
import type { InferenceJob, Predictions } from './htrJobs';
import type { InkPage } from './matching';
import { mapBox, MAX_LINES, MAX_LINE_LENGTH, MAX_PROJECT_LINES,
  type Box, type PageInfo, type Project, type Reading, type TranscriptLine } from './model';
import { insertRows, rowTaken, sameBox } from './transcription';

export interface PageOptions {
  detect: boolean;
  hand: string;
  mode: Mode;
  rtl: boolean;
  spell?: boolean;
  neural?: HtrModel;
  reference?: TeachingPage;
}
export interface PageRow {
  line: TranscriptLine;
  original?: TranscriptLine;
  state: 'protected' | 'existing' | 'orientation' | 'hand' | 'noKeys' | 'unread' | 'tooLong' | 'draft' | 'neural' | 'otherHand';
  gaps: { left: number; right: number }[];
  spellings?: Spelling[];
  matched: number;
  total: number;
}
export interface PageReview {
  rows: PageRow[];
  limited: boolean;
  letterLimit: boolean;
  neuralLimit?: boolean;
}
export interface ReviewEdit { text: string; verified: boolean; excluded?: boolean }
export type ReviewEdits = Record<string, ReviewEdit>;
export const locked = (row: PageRow) => ['protected', 'orientation', 'hand'].includes(row.state);
export const meaningful = (text: string) => !!text.replaceAll('[…]', '').trim();
export const rowEdit = (row: PageRow, edits: ReviewEdits): ReviewEdit =>
  Object.hasOwn(edits, row.line.id) ? edits[row.line.id] : row.line;

// The batch operates in the current view. LineDesk maps back to source pixels
// only after the researcher applies the complete review in one transaction.
export function reviewedLines(rows: PageRow[], edits: ReviewEdits): TranscriptLine[] {
  return rows.flatMap(row => {
    if (locked(row)) return [row.original!];
    const edit = rowEdit(row, edits);
    if (edit.excluded) return row.original ? [row.original] : [];
    if (edit.text.length > MAX_LINE_LENGTH || /[\r\n\u2028\u2029]/.test(edit.text))
      throw new RangeError('Invalid draft');
    return [{ ...row.line, text: edit.text, verified: edit.verified && meaningful(edit.text) }];
  });
}

export function nextReview(rows: PageRow[], edits: ReviewEdits, index: number, gapsOnly = false) {
  for (let step = 1; step <= rows.length; step++) {
    const next = (index + step) % rows.length;
    const row = rows[next], edit = rowEdit(row, edits);
    if (!locked(row) && !edit.excluded && !edit.verified &&
      (!gapsOnly || !edit.text.trim() || edit.text.includes('[…]'))) return next;
  }
  return -1;
}

function readAnchor(readings: Reading[], fragment: Fragment) {
  const part = fragment.sample;
  if (!part) return;
  // Do not mistake a small sign inside a word for the entire word.
  // A hand-drawn frame may include blank margins around the same ink.
  const { box: b, sample } = part;
  const matches = readings.filter(({ status, box, sample: key, literal }) =>
    status === 'verified' && key && !literal.includes('[…]') && (sameBox(box, b) ||
      (box.x <= b.x && box.y <= b.y && box.x + box.width >= b.x + b.width && box.y + box.height >= b.y + b.height &&
        key.width === sample.width && key.height === sample.height && key.cells === sample.cells)));
  if (matches.length && matches.every(r => r.literal === matches[0].literal)) return matches[0];
}

export async function transcribePage(project: Project, page: PageInfo, ink: InkPage, options: PageOptions,
  signal: AbortSignal, locate: (page: InkPage, area: Box, signal: AbortSignal) => Promise<Box[]>,
  makeId: () => string, progress: (done: number, total: number) => void,
  recognise: (job: InferenceJob, signal: AbortSignal) => Promise<Predictions> = readLocal): Promise<PageReview> {
  signal.throwIfAborted();
  const original = page.lines ?? [];
  const previous = new Map(original.map(r => [r.id, r]));
  const others = project.pages.reduce((n, p) => n + (p.sha256 === page.sha256 ? 0 : p.lines?.length ?? 0), 0);
  const capacity = Math.max(0, Math.min(MAX_LINES, MAX_PROJECT_LINES - others) - original.length);
  let lines = original, limited = false;
  if (options.detect) {
    if (!options.hand.trim()) throw new RangeError('Missing hand');
    const boxes = await locate(ink, { x: 0, y: 0, width: ink.width, height: ink.height }, signal);
    signal.throwIfAborted();
    const missing = boxes.map(box => mapBox(box, ink, page)).filter(box => !rowTaken(original, box));
    limited = missing.length > capacity || boxes.length === MAX_LINES;
    lines = insertRows(original, missing.slice(0, capacity), options.hand.trim(), makeId).next;
  }
  const rows: PageRow[] = [];
  const model = options.neural;
  if (model && (model.rtl !== options.rtl || model.hand !== options.hand.trim())) throw new RangeError('Wrong HTR model');
  progress(0, lines.length);
  const predictions = model ? await recognise({ action: 'read', page, ink, lines, model }, signal) : undefined;
  signal.throwIfAborted();
  const rotation = page.rotation ?? 0;
  // Only empty, unverified lines are candidates. All such lines of a hand
  // share one immutable vocabulary, so earlier guesses can never reinforce later ones.
  const alphabets = new Map<string, Alphabet>();
  const budget = letterBudget();
  const contexts = new Map<string, Map<string, number>>();
  const byHand = new Map<string, Reading[]>();
  for (const r of project.readings) {
    if (r.status === 'uncertain') continue;
    const readings = byHand.get(r.hand) ?? [];
    readings.push(r);
    byHand.set(r.hand, readings);
  }
  async function prepare(line: TranscriptLine): Promise<PageRow> {
    const base = { line, original: previous.get(line.id), matched: 0, total: 0, gaps: [] };
    if (line.verified) return { ...base, state: 'protected' };
    const hand = line.hand.trim();
    if (!hand) return { ...base, state: 'hand' };
    if (!aligned(line, page))
      return { ...base, state: 'orientation' };
    if (line.text) return { ...base, state: 'existing' };
    if (model && predictions) {
      if (hand !== model.hand) return { ...base, state: 'otherHand' };
      const text = predictions.suggestions[rows.length];
      if (!text) return { ...base, state: 'unread' };
      return { ...base, state: 'neural', line: { ...line, text, verified: false } };
    }
    const mode = line.parts?.mode ?? options.mode;
    const handKeys = byHand.get(hand) ?? [];
    const keys = handKeys.filter(r => r.kind === mode);
    if (options.spell && !alphabets.has(hand))
      alphabets.set(hand, await learnLetters(page, ink, hand, handKeys, options.rtl, signal, options.reference, budget));
    const alphabet = alphabets.get(hand);
    if (!alphabet?.examples.length && !keys.some(r => r.status === 'verified' && r.sample))
      return { ...base, state: 'noKeys' };
    const local = keys.filter(r => r.page === page.sha256);
    const analysis = partAnalysis(ink, page, line, !!alphabet?.examples.length && mode === 'word');
    const cuts = line.parts?.cuts ?? analysis.cuts(analysis.minimum(mode));
    const spans = partSpans(line.box.width, cuts);
    const fragments = spans.map(span => {
      const fragment: Fragment = { sample: analysis.at(span), kind: mode };
      fragment.verified = readAnchor(local, fragment);
      return fragment;
    });
    if (mode === 'word' && !contexts.has(hand))
      contexts.set(hand, wordPairs(project.pages, page.sha256, line.id, hand));
    const result = await previewDraft(fragments, keys, page.sha256, hand, contexts.get(hand) ?? new Map(),
      options.rtl, mode, signal);
    const spellings: Spelling[] = [], gaps: PageRow['gaps'] = [], pieces: string[] = [];
    let matched = 0;
    for (const part of result.parts) {
      const span = spans[part.index];
      if (part.verified || part.suggestion) {
        pieces.push(part.text);
        matched++;
        continue;
      }
      const spelling = alphabet && await spellWord(analysis, line, span, alphabet, page.sha256,
        options.rtl, signal, budget);
      if (spelling) {
        spellings.push(spelling);
        gaps.push(...spelling.gaps);
        pieces.push(spelling.text);
        matched++;
      } else {
        gaps.push(span);
        pieces.push(part.text);
      }
    }
    if (!matched) return { ...base, state: 'unread', total: spans.length };
    const text = pieces.join(mode === 'word' ? ' ' : '');
    if (text.length > MAX_LINE_LENGTH) return { ...base, state: 'tooLong' };
    return { ...base, state: 'draft', gaps, spellings, matched, total: spans.length,
      line: { ...line, text, verified: false, parts: line.parts ?? { mode, cuts, rotation } } };
  }
  let start = performance.now();
  for (const line of lines) {
    signal.throwIfAborted();
    rows.push(await prepare(line));
    signal.throwIfAborted();
    progress(rows.length, lines.length);
    if (performance.now() - start > 12) {
      await new Promise<void>(resolve => { setTimeout(resolve, 0); });
      start = performance.now();
    }
  }
  signal.throwIfAborted();
  return { rows, limited, neuralLimit: predictions?.limited, letterLimit: budget.limited || [...alphabets.values()].some(a => a.truncated) };
}
