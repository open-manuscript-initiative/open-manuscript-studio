import { captionLabelFromToc } from './docxGeneratedListImport';
import { isTocInstruction } from './docxTocImport';

class GeneratedWordRows<T> extends Set<T> {
  tocStart?: T;
  readonly captionStarts = new Map<T, string>();
}

const generatedSimpleField = /<w:fldSimple\b[^>]*\bw:instr\s*=\s*["']\s*(?:TOC|INDEX)\b/i;

function isStandaloneGeneratedField(content: string): boolean {
  if (generatedSimpleField.exec(content)?.index !== 0) return false;

  // A nested page reference can have its own closing tag. Only the end of
  // the outer field may coincide with the end of the paragraph content.
  let depth = 0;
  for (const match of content.matchAll(/<\/?w:fldSimple\b[^>]*>/gi)) {
    const tag = match[0];
    if (tag.startsWith('</')) depth--;
    else if (!tag.endsWith('/>')) depth++;
    if (depth === 0) return match.index + tag.length === content.length;
  }
  return false;
}

/**
 * A cached row and its real heading/caption often have identical text. Use
 * only closed Word field boundaries to identify standalone result paragraphs.
 * Do not build a second DOM for book-size documents. Mixed paragraphs and
 * malformed fields are kept rather than risking loss of manuscript content.
 */
export function generatedWordRows<T>(xml: string, paragraphs: ArrayLike<T>): GeneratedWordRows<T> {
  const rows = new GeneratedWordRows<T>();
  if (!/<w:fld(?:Char|Simple)\b/i.test(xml)) return rows;
  const stack: { start: number; instruction: string; result: boolean }[] = [];
  const ranges: { start: number; end: number; toc: boolean; caption?: string }[] = [];
  for (const match of xml.matchAll(/<w:fldChar\b[^>]*>|<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/gi)) {
    const token = match[0];
    const current = stack.at(-1);
    if (/^<w:instrText\b/i.test(token)) {
      if (current && !current.result) current.instruction += token.slice(token.indexOf('>') + 1, token.lastIndexOf('<'));
      continue;
    }
    const type = /\bw:fldCharType\s*=\s*["']([^"']+)["']/i.exec(token)?.[1];
    if (type === 'begin') stack.push({ start: match.index, instruction: '', result: false });
    if (type === 'separate' && current) current.result = true;
    if (type === 'end' && current) {
      stack.pop();
      if (!stack.length && current.result && /^\s*(?:TOC|INDEX)\b/i.test(current.instruction)) {
        ranges.push({ start: current.start, end: match.index + token.length, toc: isTocInstruction(current.instruction), caption: captionLabelFromToc(current.instruction) });
      }
    }
  }

  if (!ranges.length && !generatedSimpleField.test(xml)) return rows;
  let cursor = 0;
  let count = 0;
  let indexTitle: T | undefined;
  for (const match of xml.matchAll(/<w:p\b[^>]*>/gi)) {
    const paragraph = paragraphs[count++];
    const previousTitle = indexTitle;
    indexTitle = undefined;
    if (!paragraph || match[0].endsWith('/>')) continue;
    const offset = match.index;
    const end = xml.indexOf('</w:p>', offset);
    if (end < 0) return new GeneratedWordRows<T>();
    while (cursor < ranges.length && ranges[cursor]!.end <= offset) cursor++;
    const source = xml.slice(offset + match[0].length, end);
    if (/<w:(?:p|drawing|pict|object|sectPr|footnoteReference|endnoteReference)\b/i.test(source)
      || /(?:<w:instrText\b[^>]*>|w:instr\s*=\s*["'])\s*XE\b/i.test(source)) continue;
    if (/<w:pStyle\b[^>]*\bw:val=["']OMIIndexTitle["']/i.test(source)) indexTitle = paragraph;
    const markGenerated = () => {
      rows.add(paragraph);
      if (previousTitle && /(?:<w:instrText\b[^>]*>|w:instr\s*=\s*["'])\s*INDEX\b/i.test(source)) {
        rows.add(previousTitle);
      }
    };
    const content = source.replace(/^\s*<w:pPr\b[^>]*?(?:\/>|>[\s\S]*?<\/w:pPr>)/i, '').trim();
    if (isStandaloneGeneratedField(content)) {
      const code = /\bw:instr\s*=\s*(["'])(.*?)\1/i.exec(content)?.[2];
      const caption = code && captionLabelFromToc(code);
      if (caption) rows.captionStarts.set(paragraph, caption);
      if (code && isTocInstruction(code)) rows.tocStart ??= paragraph;
      markGenerated();
      continue;
    }
    const field = ranges[cursor];
    if (!field || field.start >= end) continue;
    const prefix = xml.slice(offset, field.start).replace(/<w:pPr\b[^>]*?(?:\/>|>[\s\S]*?<\/w:pPr>)/i, '');
    const suffix = xml.slice(field.end, end);
    if (!/<w:(?:t|tab|br|fldChar|fldSimple|instrText)\b/i.test(prefix + suffix)) {
      if (field.caption && field.start >= offset) rows.captionStarts.set(paragraph, field.caption);
      if (field.toc && field.start >= offset) rows.tocStart ??= paragraph;
      markGenerated();
    }
  }
  // An unmatched tag or a paragraph-like string in a comment must not shift
  // correspondence between source positions and parser nodes.
  return count === paragraphs.length ? rows : new GeneratedWordRows<T>();
}
