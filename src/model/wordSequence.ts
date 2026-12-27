import type { OmiBlock } from '../types/omi';
import { resolveWordIndexMarker, type WordIndexMarker } from './indexing';

interface WordSequence {
  instruction: string;
  cached: string;
  marker: WordIndexMarker;
}

declare module '../types/omi' {
  interface OmiBlock {
    /** Word sequence results stay editable text. Recheck the range before restoring a field. */
    wordSequences?: WordSequence[];
  }
}

export function validCaptionLabel(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && value === value.trim()
    && /^\p{L}[\p{L}\p{M}\p{N}_. -]*$/u.test(value);
}

// Never pass arbitrary field instructions through from a portable manuscript.
export function sequenceInstruction(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 512) return;
  const match = /^SEQ\s+(?:"([^"]+)"|([^\s"]+))(.*)$/i.exec(input.trim().replace(/\s+/g,' '));
  const label = match?.[1] ?? match?.[2];
  if (!match || !validCaptionLabel(label)) return;
  const switches = match[3] ?? '';
  if (!/^(?: \\(?:[cnh]|r [0-9]{1,9}|s [1-9]|\* (?:arabic|roman|alphabetic|ordinal|cardtext|ordtext|mergeformat|charformat)))*$/i.test(switches)) return;
  return 'SEQ ' + (match[1] ? '"' + label + '"' : label) + switches;
}

export function validSequenceResult(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && !/[\r\n\t\uFFFC]/.test(value);
}

export function resolveSequenceRanges(sequences: NonNullable<OmiBlock['wordSequences']>, text: string, warnings: string[]) {
  const ranges: Array<{ start: number; end: number; instruction: string }> = [];
  if (!Array.isArray(sequences)) return ranges;
  let previousEnd = 0;
  for (const seq of sequences) {
    const instruction = sequenceInstruction(seq?.instruction);
    const start = seq?.marker && resolveWordIndexMarker(text, seq.marker);
    if (!instruction || !validSequenceResult(seq.cached) || typeof start !== 'number' || start < previousEnd
        || !text.startsWith(seq.cached, start)) {
      warnings.push('A Word SEQ field no longer matches the caption or uses unsupported syntax. Its current text was kept.');
      continue;
    }
    previousEnd = start + seq.cached.length;
    ranges.push({ start, end: previousEnd, instruction });
  }
  return ranges;
}

export function sequenceLabel(instruction: unknown): string | undefined {
  const match = /^SEQ (?:"([^"]+)"|([^ ]+))/.exec(sequenceInstruction(instruction) ?? '');
  return match?.[1] ?? match?.[2];
}
