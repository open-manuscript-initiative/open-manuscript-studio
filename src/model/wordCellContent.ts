import { sequenceInstruction } from './wordSequence';
import { isWordBookmarkName } from './namedAnchors';

/** Offsets use the same UTF-16 projection as XE, including one unit per note.
 * Paths are relative to the owning table and include nested-table ordinals. */
export type WordCellControl = {
  type: 'text' | 'rich' | 'dropDownList' | 'comboBox' | 'date' | 'checkbox';
  title?: string;
  tag?: string;
  choices?: Array<{ label: string; value: string }>;
  checked?: boolean;
};
export type WordCellChart = {
  type: 'barChart' | 'lineChart' | 'pieChart' | 'areaChart' | 'scatterChart';
  series: Array<{ name: string; labels: string[]; values: number[] }>;
};
export type CellObject =
  | { kind: 'picture'; src: string; alt: string; width: number; height: number }
  | { kind: 'shape'; shape: string; label: string; width: number; height: number; color?: string }
  | { kind: 'chart'; chart: WordCellChart }
  | { kind: 'math'; omml: string }
  | { kind: 'embedding'; id: string; preview?: string };
export type CellFeature = { start: number; end: number } & (
  | CellObject
  | { kind: 'control'; control: WordCellControl }
  | { kind: 'bookmark'; id: string }
  | { kind: 'link'; name: string }
  | { kind: 'field'; code: string }
  | { kind: 'review'; id: string }
);
export interface WordCellParagraph { text: string; features: CellFeature[] }
export type WordCells = Record<string, WordCellParagraph>;
export type WordCellChange = 'ins' | 'del' | 'moveFrom' | 'moveTo' | 'rPrChange';

declare module '../types/omi' {
  interface OmiTableBlockData { wordCells?: WordCells }
  interface OmiAnnotation {
    wordCellPath?: string;
    wordCellChange?: { kind: WordCellChange; previous?: string[] };
    /** Inert private attachment. Never instantiate an OLE server or fetch a linked object. */
    wordCellAttachment?: { format: 'xlsx' | 'bin'; data: string; program: string };
  }
}

export function validCellPath(value: string) {
  return /^(?:\d{1,5}:\d{1,5}\/\d{1,5}\/){0,8}\d{1,5}:\d{1,5}\/\d{1,5}$/.test(value);
}
export function cellReference(value: string) {
  const match = /^(REF|PAGEREF|NOTEREF)\s+"?([A-Za-z_][A-Za-z_0-9]{0,39})"?((?:\s+\\[hfpnrwt])*)$/i.exec(value);
  return match && isWordBookmarkName(match[2]) ? { kind: match[1]!.toUpperCase(), name: match[2], switches: match[3] } : undefined;
}

/** Re-check on export too: portable OMI is an untrusted source of field codes.
 * Never re-emit external, executable or nested instructions. */
export function cellFieldCode(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 1024) return;
  const code = input.trim().replace(/\s+/g, ' ');
  if (/^SEQ\b/i.test(code)) return sequenceInstruction(code);
  if (cellReference(code)) return code;
  if (/^CITATION [\p{L}\p{N}_.:-]+(?: \\[mlpsvf] (?:"[\p{L}\p{N}_.: ,–-]{1,120}"|[\p{L}\p{N}_.:-]+))*$/iu.test(code)) return code;
  if (/^(?:TOC|INDEX)(?: \\[ahzunocftbdepwsxklr](?: (?:"[\p{L}\p{M}\p{N}_.:, –-]{1,128}"|[\p{L}\p{N}_.:-]{1,64}))?)*$/iu.test(code)) return code;
  return undefined;
}

/** Resolve local edits only if a unique unchanged selection remains. */
export function currentCellFeatures(source: WordCellParagraph, text: string): CellFeature[] {
  if (typeof source?.text !== 'string' || !Array.isArray(source.features)) return [];
  const result: CellFeature[] = [];
  for (const feature of source.features) {
    if (!feature || !Number.isSafeInteger(feature.start) || !Number.isSafeInteger(feature.end)
        || feature.start < 0 || feature.end < feature.start || feature.end > source.text.length) continue;
    let { start, end } = feature;
    if (text !== source.text) {
      if (start === 0 && end === source.text.length && (feature.kind === 'control' || feature.kind === 'bookmark')) {
        end = text.length;
      } else {
        const needle = source.text.slice(start, end);
        if (!needle) continue;
        start = text.indexOf(needle);
        if (start < 0 || start !== text.lastIndexOf(needle)) continue;
        end = start + needle.length;
      }
    }
    if (/[\uD800-\uDBFF]/.test(text.charAt(start - 1) + text.charAt(end - 1))) continue;
    result.push({ ...feature, start, end });
  }
  return result;
}
