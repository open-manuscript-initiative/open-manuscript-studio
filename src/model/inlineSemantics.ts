import { normalizeSourceStyle } from './sourceWordStyles';
import { directFormattingFromMarks, type DirectFormatting } from './directFormatting';
export type OmiInlineSemanticKind =
  | 'strong'
  | 'emphasis'
  | 'strike'
  | 'underline'
  | 'small-caps'
  | 'superscript'
  | 'subscript'
  | 'code';

export interface OmiInlineMarkLike {
  type?: string;
  attrs?: Record<string, unknown>;
}

export interface OmiInlineRun {
  text: string;
  semantics: OmiInlineSemanticKind[];
  sourceFontFamily?: string;
  sourceWordStyle?: string;
  directFormatting?: DirectFormatting;
  language?: string;
  link?: string;
  linkTitle?:string;
  citation?: Record<string, unknown>;
  crossReference?: Record<string, unknown>;
  noteId?: string;
  noteType?: string;
}

interface JsonNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: OmiInlineMarkLike[];
  content?: JsonNode[];
}

export const OMI_CHARACTER_STYLE_NAMES: Record<OmiInlineSemanticKind, string> = {
  strong: 'OMI Strong',
  emphasis: 'OMI Emphasis',
  strike: 'OMI Strike',
  underline: 'OMI Underline',
  'small-caps': 'OMI Small Caps',
  superscript: 'OMI Superscript',
  subscript: 'OMI Subscript',
  code: 'OMI Code',
};

/**
 * Converts editor-specific Tiptap marks into the portable OMI inline semantic
 * vocabulary. The vocabulary describes meaning/role, not a particular font.
 */
export function semanticKindsFromMarks(
  marks: readonly OmiInlineMarkLike[] | undefined,
): OmiInlineSemanticKind[] {
  const result: OmiInlineSemanticKind[] = [];
  for (const mark of marks ?? []) {
    switch (mark.type) {
      case 'bold':
        result.push('strong');
        break;
      case 'italic':
        result.push('emphasis');
        break;
      case 'strike':
        result.push('strike');
        break;
      case 'omiUnderline':
        result.push('underline');
        break;
      case 'omiSmallCaps':
        result.push('small-caps');
        break;
      case 'omiSuperscript':
        result.push('superscript');
        break;
      case 'omiSubscript':
        result.push('subscript');
        break;
      case 'code':
        result.push('code');
        break;
    }
  }
  return Array.from(new Set(result));
}

export function inlineLanguageFromMarks(
  marks: readonly OmiInlineMarkLike[] | undefined,
): string | undefined {
  const mark = (marks ?? []).find((item) => item.type === 'omiLanguage');
  const value = mark?.attrs?.lang;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * Transitional editor mark for imported DOCX typeface fidelity. It is a
 * presentation hint, not an OMI inline semantic or a frozen portable AST field.
 * Keep its decoding here until ContentCodec defines a versioned OMI mapping.
 */
export function inlineSourceFontFamilyFromMarks(
  marks: readonly OmiInlineMarkLike[] | undefined,
): string | undefined {
  const mark = (marks ?? []).find((item) => item.type === 'omiSourceFont');
  const value = mark?.attrs?.family;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function inlineSourceWordStyle(marks: readonly OmiInlineMarkLike[] | undefined): string | undefined {
  return normalizeSourceStyle(marks?.find(mark=>mark.type==='omiWordCharacterStyle')?.attrs?.definition);
}

export function inlineLinkFromMarks(
  marks: readonly OmiInlineMarkLike[] | undefined,
): string | undefined {
  const mark = (marks ?? []).find((item) => item.type === 'omiLink');
  const value = mark?.attrs?.href;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function inlineLinkTitleFromMarks(marks:readonly OmiInlineMarkLike[]|undefined):string|undefined{
  const title=marks?.find(mark=>mark.type==='omiLink')?.attrs?.title;
  return typeof title==='string'&&title.length<=1024?title:undefined;
}

/** Extracts semantic text runs from one stored OMI/Tiptap block. */
export function extractOmiInlineRuns(content: string, keepReferences = false): OmiInlineRun[] {
  const input = content.trim();
  if (!input) return [];

  let root: JsonNode;
  try {
    root = JSON.parse(input) as JsonNode;
  } catch {
    return [{ text: content, semantics: [] }];
  }

  const runs: OmiInlineRun[] = [];
  walk(root, runs, keepReferences);
  return coalesceRuns(runs);
}

export function omiCharacterStyleName(
  semantics: readonly OmiInlineSemanticKind[],
): string | undefined {
  if (semantics.length === 0) return undefined;
  if (semantics.length === 1) return OMI_CHARACTER_STYLE_NAMES[semantics[0]!];

  // Preserve common compound emphasis as one reusable named style in DTP.
  if (semantics.includes('strong') && semantics.includes('emphasis')) {
    return 'OMI Strong Emphasis';
  }

  return OMI_CHARACTER_STYLE_NAMES[semantics[0]!];
}

function walk(node: JsonNode, runs: OmiInlineRun[], keepReferences: boolean): void {
  if (typeof node.text === 'string') {
    runs.push({
      text: node.text,
      semantics: semanticKindsFromMarks(node.marks),
      sourceFontFamily: inlineSourceFontFamilyFromMarks(node.marks),
      sourceWordStyle: inlineSourceWordStyle(node.marks),
      directFormatting: directFormattingFromMarks(node.marks),
      language: inlineLanguageFromMarks(node.marks),
      link: inlineLinkFromMarks(node.marks),
      linkTitle:inlineLinkTitleFromMarks(node.marks),
    });
    return;
  }

  if (node.type === 'hardBreak') {
    runs.push({ text: '\n', semantics: [] });
    return;
  }

  if (node.type === 'omiTab') {
    runs.push({ text: '\t', semantics: [] });
    return;
  }

  if (node.type === 'omiNote') {
    const label = node.attrs?.label;
    if (typeof label === 'string' && label) {
      const noteId = node.attrs?.noteId;
      const noteType = node.attrs?.noteType;
      runs.push({
        text: label,
        semantics: [],
        ...(typeof noteId === 'string' ? { noteId } : {}),
        ...(typeof noteType === 'string' ? { noteType } : {}),
      });
    }
    return;
  }

  // Atomic semantic objects keep their visible label when one is available.
  if (node.type === 'omiCitation' || node.type === 'omiCrossReference') {
    const label = node.attrs?.label;
    if (typeof label === 'string' && label) runs.push({ text: label, semantics: [],
      ...(keepReferences && node.type === 'omiCitation' && !node.marks?.length && { citation: node.attrs }),
      ...(keepReferences && node.type === 'omiCrossReference' && !node.marks?.length && { crossReference: node.attrs }) });
    return;
  }

  for (const child of node.content ?? []) walk(child, runs, keepReferences);

  if (
    (node.type === 'paragraph' || node.type === 'blockquote' || node.type === 'codeBlock') &&
    runs.length > 0 &&
    runs.at(-1)?.text !== '\n'
  ) {
    runs.push({ text: '\n', semantics: [] });
  }
}

function coalesceRuns(runs: readonly OmiInlineRun[]): OmiInlineRun[] {
  const result: OmiInlineRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const previous = result.at(-1);
    if (
      previous &&
      previous.sourceFontFamily === run.sourceFontFamily &&
      previous.sourceWordStyle === run.sourceWordStyle &&
      JSON.stringify(previous.directFormatting ?? {}) === JSON.stringify(run.directFormatting ?? {}) &&
      previous.language === run.language &&
      previous.link === run.link &&
      previous.linkTitle===run.linkTitle &&
      !previous.citation && !run.citation && !previous.crossReference && !run.crossReference &&
      previous.noteId === run.noteId &&
      previous.noteType === run.noteType &&
      previous.semantics.join('|') === run.semantics.join('|')
    ) {
      previous.text += run.text;
    } else {
      result.push({ ...run, semantics: [...run.semantics] });
    }
  }
  while (result.at(-1)?.text === '\n') result.pop();
  return result;
}
