import { aligned, profileOf, type HtrProfile, MAX_BATCH_FRAMES, MAX_FRAMES, MAX_SYMBOLS, MAX_TRAINING_LINES, teachingText, type HtrModel } from './htrModel';
import { features, fit, predict, type Example } from './htrNetwork';
import type { TeachingPage } from './letterRecognition';
import { lineRegion } from './lineMatching';
import { flattenedInk } from './lineStraightening';
import { mapBox, MAX_LINE_LENGTH, type TranscriptLine } from './model';
import { orientedSize, toView } from './orientation';

export interface TrainingJob extends TeachingPage {
  action: 'train'; hand: string; rtl: boolean; previous?: HtrModel; reference?: TeachingPage;
}
export interface InferenceJob extends TeachingPage {
  action: 'read'; model: HtrModel; lines: TranscriptLine[];
}
export interface EvaluationJob extends TeachingPage { action: 'evaluate'; model: HtrModel }
export interface BenchmarkJob extends TeachingPage { action: 'benchmark'; profile: HtrProfile; hand: string }
export type HtrJob = TrainingJob | InferenceJob | EvaluationJob | BenchmarkJob |
  { action: 'start'; profile: HtrProfile; hand: string };
export interface Predictions { suggestions: string[]; limited: boolean }

function extractor(model?: HtrModel) {
  const profile = profileOf(model);
  let pixels = 48_000_000;
  return ({ ink, page }: TeachingPage, line: TranscriptLine, rtl: boolean) => {
    const box = mapBox(line.box, page, ink);
    if (box.width * box.height > pixels) return;
    pixels -= box.width * box.height;
    const crop = line.strip ? flattenedInk(ink, page, line.box, line.strip) : lineRegion(ink, page, line).crop;
    return features(crop, rtl, profile);
  };
}

export function trainHtr(job: TrainingJob) {
  const { previous, hand, rtl, reference } = job;
  if (!hand || previous && (previous.hand !== hand || previous.rtl !== rtl)) throw new RangeError('Wrong HTR model');
  const alphabet = previous?.alphabet.slice() ?? [];
  const examples: Example[] = [];
  const extract = extractor(previous);
  const sources: TeachingPage[] = [job];
  if (reference && reference.page.sha256 !== job.page.sha256) {
    // The active line desk is already oriented. Stored reference boxes are not.
    const { page, ink } = reference, angle = page.rotation ?? 0;
    sources.push({ ink, page: { ...page, ...orientedSize(page, angle),
      lines: page.lines?.map(line => ({ ...line, box: toView(line.box, page, angle) })) } });
  }
  const eligible = sources.flatMap(source => (source.page.lines ?? []).flatMap(line => {
    const text = teachingText(line, source.page, hand);
    return text ? [{ source, line, text }] : [];
  }));
  // Large collections cycle through the reading order. Later corrections must
  // get their turn even if the opening lines exhaust the entire frame budget.
  const stride = Math.min(MAX_TRAINING_LINES, Math.floor(MAX_BATCH_FRAMES / MAX_FRAMES));
  const offset = eligible.length > stride ? (previous?.rounds ?? 0) * stride % eligible.length : 0;
  let frames = 0;
  for (let i = 0; i < eligible.length && examples.length < MAX_TRAINING_LINES; i++) {
    const { source, line, text } = eligible[(offset + i) % eligible.length];
    const input = extract(source, line, rtl);
    // A repeated symbol needs an intervening CTC blank.
    const minSteps = text.length + text.filter((s, j) => s === text[j - 1]).length;
    if (!input || input.steps < minSteps || frames + input.steps > MAX_BATCH_FRAMES) continue;
    const extra = [...new Set(text.filter(s => !alphabet.includes(s)))];
    if (alphabet.length + extra.length > MAX_SYMBOLS) continue;
    alphabet.push(...extra);
    frames += input.steps;
    examples.push({ ...input, labels: text.map(s => alphabet.indexOf(s) + 1) });
  }
  const skipped = eligible.length - examples.length;
  if (!examples.length) return { used: 0, exact: 0, skipped };
  const model = fit(examples, alphabet, hand, rtl, previous);
  const exact = examples.filter(line => predict(line, model) === line.labels.map(n => alphabet[n - 1]).join('')).length;
  return { model, used: examples.length, exact, skipped };
}

export function readHtr(job: InferenceJob): Predictions {
  const { model, page, lines } = job;
  const extract = extractor(model);
  let limited = false;
  const suggestions = lines.map(line => {
    if (line.verified || line.text || line.hand.trim() !== model.hand || !aligned(line, page)) return '';
    const frames = extract(job, line, model.rtl);
    if (!frames) { limited = true; return ''; }
    const decoded = predict(frames, model);
    const text = model.version === 2 ? decoded.replaceAll('�', '[…]') : decoded;
    if (text.length > MAX_LINE_LENGTH) { limited = true; return ''; }
    return text;
  });
  return { suggestions, limited };
}

// A missing reading counts as deletions. Never drop failed lines to improve CER.
export function characterErrors(target: string[], decoded: string) {
  const costs = Uint32Array.from({ length: target.length + 1 }, (_, i) => i);
  for (const token of decoded.normalize('NFC').match(/\P{M}\p{M}*/gu) ?? []) {
    let diagonal = costs[0]++;
    for (let j = 1; j <= target.length; j++) {
      const previous = costs[j];
      costs[j] = Math.min(previous + 1, costs[j - 1] + 1, diagonal + Number(token !== target[j - 1]));
      diagonal = previous;
    }
  }
  return costs[target.length];
}

export function evaluateHtr(job: EvaluationJob) {
  const { page, model } = job, extract = extractor(model);
  let errors = 0, characters = 0, lines = 0, unread = 0;
  for (const line of page.lines ?? []) {
    const target = teachingText(line, page, model.hand);
    if (!target) continue;
    const input = extract(job, line, model.rtl);
    const decoded = input ? predict(input, model) : '';
    if (!decoded) unread++;
    errors += characterErrors(target, decoded);
    characters += target.length;
    lines++;
  }
  return { errors, characters, lines, unread };
}
