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
  series: Array<{ name: string; color?: string; labels: string[]; values: number[] }>;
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
  | { kind: 'field'; code: string; through?: { paragraphs: number; offset: number; text: string } }
  | { kind: 'review'; id: string }
);
export interface WordCellParagraph { originalPath?: string; text: string; features: CellFeature[] }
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
  const match = /^(REF|PAGEREF|NOTEREF)\s+"?([A-Za-z_][A-Za-z_0-9]{0,39})"?((?:\s+\\(?:[hfpnrwt]|[*] (?:MERGEFORMAT|CHARFORMAT)))*)$/i.exec(value);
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

/** Change a choice without destroying text styles or moving adjacent fields.
 * Work on a copy. A stale selection or a non-text atom requires a fresh edit. */
export function changeCellChoice(source: WordCellParagraph, paragraph: import('./noteRichText').NoteJsonNode,
  index: number, label: string) {
  const item = source.features[index];
  if (item?.kind !== 'control' || paragraph.type !== 'paragraph' || !label || label.length > 256) return;
  const control = item.control;
  if (control.type === 'checkbox' ? !['☒', '☐'].includes(label)
    : !control.choices?.some(choice => (choice.label || choice.value) === label)) return;
  const nodes = paragraph.content ?? [];
  if (nodes.some(n => n.type !== 'text') || nodes.map(n => n.text).join('') !== source.text) return;
  const { start, end } = item;
  const delta = label.length - (end - start);
  const features: CellFeature[] = [];
  for (const other of source.features) {
    if (other === item) {
      features.push({ ...item, end: end + delta, control: control.type === 'checkbox' ? { ...control, checked: label === '☒' } : control });
    } else if (other.end <= start) features.push(other);
    else if (other.start >= end) features.push({ ...other, start: other.start + delta, end: other.end + delta });
    else if (other.start <= start && other.end >= end && (other.kind === 'bookmark' || other.kind === 'review' || other.kind === 'link'))
      features.push({ ...other, end: other.end + delta });
    else return;
  }
  let offset = 0, inserted = false;
  const content = nodes.flatMap(node => {
    const value = node.text ?? '', from = offset;
    offset += value.length;
    if (offset <= start || from >= end && (inserted || from > start)) return [node];
    const text = value.slice(0, Math.max(0, start - from)) + (inserted ? '' : label) + value.slice(Math.max(0, end - from));
    inserted = true;
    return text ? [{ ...node, text }] : [];
  });
  if (!inserted) content.push({ type: 'text', text: label });
  return { paragraph: { ...paragraph, content }, source: { ...source, text: source.text.slice(0, start) + label + source.text.slice(end), features } };
}

export function validWordCells(value: unknown): value is WordCells {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const string = (s: unknown): s is string => typeof s === 'string';
  const picture = (s: unknown) => string(s) && s.length <= 24 * 1024 * 1024 && /^data:image\/(?:jpeg|png|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(s);
  for (const [path, p] of Object.entries(value as WordCells)) {
    if (!validCellPath(path) || !string(p?.text) || (p.originalPath !== undefined && (!string(p.originalPath) || !validCellPath(p.originalPath))) || !Array.isArray(p.features)
        || p.features.length > 32768 || currentCellFeatures(p, p.text).length !== p.features.length) return false;
    for (const f of p.features) {
      switch (f.kind) {
        case 'bookmark': case 'review': if (!string(f.id)) return false; break;
        case 'link': if (!isWordBookmarkName(f.name)) return false; break;
        case 'field':
          if (!cellFieldCode(f.code)) return false;
          if (f.through !== undefined) {
            const to = f.through;
            if (!/^(TOC|INDEX)\b/i.test(f.code) || !string(to?.text) || !Number.isSafeInteger(to.paragraphs)
                || to.paragraphs < 1 || !Number.isSafeInteger(to.offset) || to.offset < 0 || to.offset > to.text.length) return false;
          }
          break;
        case 'picture': if (!picture(f.src) || !string(f.alt)) return false; break;
        case 'embedding': if (!string(f.id) || (f.preview !== undefined && !picture(f.preview))) return false; break;
        case 'shape': if (!string(f.label) || !string(f.shape)) return false; break;
        case 'math': if (!string(f.omml) || f.omml.length > 131072) return false; break;
        case 'chart': {
          const chart = f.chart;
          if (!['barChart', 'lineChart', 'scatterChart', 'pieChart', 'areaChart'].includes(chart?.type)
            || !Array.isArray(chart.series) || !chart.series.length || chart.series.length > 64
            || !chart.series.every(s => string(s?.name) && Array.isArray(s.labels) && s.labels.length <= 4096 && s.labels.every(string)
              && Array.isArray(s.values) && s.values.length > 0 && s.values.length <= 4096 && s.values.every(Number.isFinite))) return false;
          break;
        }
        case 'control': {
          const c = f.control;
          if (!['text','rich','date','dropDownList','comboBox','checkbox'].includes(c?.type)
              || (c.title !== undefined && !string(c.title)) || (c.tag !== undefined && !string(c.tag))
              || (c.checked !== undefined && typeof c.checked !== 'boolean')
              || (c.choices !== undefined && (!Array.isArray(c.choices) || c.choices.length > 256
                || !c.choices.every(choice => string(choice?.value) && string(choice.label))))) return false;
          break;
        }
        default: return false;
      }
    }
  }
  return true;
}
