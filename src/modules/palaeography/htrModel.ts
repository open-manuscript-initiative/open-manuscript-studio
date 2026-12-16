import { z } from 'zod';
import latin from './medievalLatin.meta.json' with { type: 'json' };
import type { PageInfo, TranscriptLine } from './model';

// Version 1 fixes the raster scaling, window, filter order and CTC blank (class 0).
export const HEIGHT = 12, WINDOW = 7, FILTERS = 48, MAX_SYMBOLS = 160;
export const INPUTS = HEIGHT * WINDOW + 1; // final coefficient is the bias
export const MAX_TRAINING_LINES = 96, MAX_FRAMES = 640, MAX_BATCH_FRAMES = 32_768;
export const MODEL_LIMIT = 512 * 1024;
// Version 2 saves only the trainable projection. Its encoder is immutable,
// identified by the digest of the local asset, never a user-provided URL.
export const LATIN_UNITS = 96;
export const weightCount = (symbols: number, version: 1 | 2 = 1) => version === 2
  ? (symbols + 1) * (LATIN_UNITS + 1) : FILTERS * INPUTS + (symbols + 1) * (FILTERS + 1);
const maxWeights = Math.max(weightCount(MAX_SYMBOLS), weightCount(MAX_SYMBOLS, 2));
// U+F1AC is the MUFI abbreviation sign used in HTRomance.
const symbol = /^(?:[^\p{C}\p{Zl}\p{Zp}\p{M}]\p{M}*|\uf1ac)$/u;
const common = {
  format: z.literal('omi-line-htr'), hand: z.string().min(1).max(120),
  alphabet: z.array(z.string().max(12).regex(symbol)).min(1).max(MAX_SYMBOLS),
  weights: z.array(z.number().min(-32).max(32)).max(maxWeights),
};
const schema = z.discriminatedUnion('version', [
  z.strictObject({ ...common, version: z.literal(1), rtl: z.boolean(),
    rounds: z.number().int().positive().max(1_000_000) }),
  z.strictObject({ ...common, version: z.literal(2), rtl: z.literal(false),
    encoder: z.literal(latin.encoder), credit: z.literal(latin.credit),
    rounds: z.number().int().nonnegative().max(1_000_000) }),
]).refine(m => m.hand.trim() === m.hand && new Set(m.alphabet).size === m.alphabet.length &&
  m.weights.length === weightCount(m.alphabet.length, m.version) &&
  (m.version === 1 || latin.alphabet.every((s, i) => m.alphabet[i] === s)));
export type HtrModel = z.infer<typeof schema>;

export function validateModel(value: unknown, hand: string, rtl: boolean) {
  if (typeof value !== 'object' || value === null ||
    !('weights' in value) || !Array.isArray(value.weights) || value.weights.length > maxWeights ||
    !('alphabet' in value) || !Array.isArray(value.alphabet) || value.alphabet.length > MAX_SYMBOLS)
    throw new RangeError('Invalid HTR dimensions');
  const model = schema.parse(value);
  if (model.hand !== hand || model.rtl !== rtl) throw new RangeError('Wrong hand or direction');
  return model;
}

export function aligned(line: TranscriptLine, page: PageInfo) {
  return (!line.strip || line.strip.rotation === (page.rotation ?? 0)) &&
    (!line.parts || line.parts.rotation === (page.rotation ?? 0));
}

export function teachingText(line: TranscriptLine, page: PageInfo, hand: string) {
  if (!line.verified || !hand || line.hand.trim() !== hand || !aligned(line, page)) return;
  const text = line.text.trim().normalize('NFC');
  if (!text || text.includes('[…]') || text.includes('�') || text.length > 512) return;
  const symbols = text.match(/\P{M}\p{M}*/gu);
  if (!symbols || symbols.length > 128 || symbols.join('') !== text ||
    symbols.some(s => s.length > 12 || !symbol.test(s))) return;
  return symbols;
}
