import { aligned, profileOf, type HtrProfile, type HtrCheck, MAX_BATCH_FRAMES, MAX_FRAMES, MAX_SYMBOLS, MAX_TRAINING_LINES, teachingText, type HtrModel } from './htrModel';
import { features, fit, predict, type Example } from './htrNetwork';
import type { TeachingPage } from './letterRecognition';
import { lineRegion } from './lineMatching';
import { flattenedInk } from './lineStraightening';
import { mapBox, MAX_LINE_LENGTH, type TranscriptLine } from './model';
import { orientedSize, toView } from './orientation';

export interface TrainingJob extends TeachingPage {
  validation?: TeachingPage;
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

// The active line desk is already oriented. Stored page boxes are not.
function oriented({ page, ink }: TeachingPage): TeachingPage {
  const angle = page.rotation ?? 0;
  return { ink, page: { ...page, ...orientedSize(page, angle),
    lines: page.lines?.map(line => ({ ...line, box: toView(line.box, page, angle) })) } };
}

export function trainHtr(job: TrainingJob) {
  const { previous, hand, rtl, reference, validation } = job;
  if (!hand || previous && (previous.hand !== hand || previous.rtl !== rtl)) throw new RangeError('Wrong HTR model');
  const alphabet = previous?.alphabet.slice() ?? [];
  const examples: Example[] = [];
  const extract = extractor(previous);
  const sources: TeachingPage[] = [job];
  if (reference && reference.page.sha256 !== job.page.sha256) sources.push(oriented(reference));
  if (validation && sources.some(source => source.page.sha256 === validation.page.sha256))
    throw new RangeError('Validation page used for training');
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
  const check: HtrCheck = { source: 'training', lines: 0, characters: 0, before: previous ? 0 : undefined,
    after: 0, unread: 0 };
  // Reuse the same input features and reference for both heads, including
  // unread lines. Nothing from the validation page may enter the alphabet.
  function score(target: string[], input: ReturnType<typeof features>, decoded: string) {
    check.lines++;
    check.characters += target.length;
    check.after += characterErrors(target, decoded);
    if (!decoded) check.unread++;
    if (previous) check.before = (check.before ?? 0) + characterErrors(target, input ? predict(input, previous) : '');
  }
  if (validation) {
    const source = oriented(validation), extractTest = extractor(model);
    for (const line of source.page.lines ?? []) {
      const target = teachingText(line, source.page, hand);
      if (!target) continue;
      const input = extractTest(source, line, rtl);
      score(target, input, input ? predict(input, model) : '');
    }
    check.source = check.lines ? 'held-out' : 'unavailable';
    if (check.lines) check.pageId = source.page.sha256;
  }
  let exact = 0;
  for (const line of examples) {
    const target = line.labels.map(n => alphabet[n - 1]);
    const decoded = predict(line, model);
    if (decoded === target.join('')) exact++;
    if (check.source !== 'held-out') score(target, line, decoded);
  }
  return { model, used: examples.length, exact, skipped, check };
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
