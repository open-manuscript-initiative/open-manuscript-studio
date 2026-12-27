import { isWordBookmarkName, normalizeWordBookmarkRange, type WordNoteBookmark } from '../model/namedAnchors';
import { wordIndexMarker, type WordIndexMarker } from '../model/indexing';
import { wordBreakNode } from './docxBreaks';
import { readWordParagraphFormatting, readWordParagraphDecoration } from '../model/directParagraphFormatting';
import { wordDirectFormatting, mergeWordDirectFormatting } from './docxDirectFormatting';
import { DOMParser, type Element } from '@xmldom/xmldom';
import { type DocxImportWarning, parseWordHyperlinkInstruction, wordCharacterStyleSemantics } from '../model/docxImport';
import { noteBodyPlainText, type NoteJsonNode } from '../model/noteRichText';
import { normalizeExternalHref, normalizeInlineLanguageTag } from '../model/richText';

interface NoteIndexMarker {
  instruction: string;
  fieldForm: 'simple' | 'complex';
  paragraphIndex: number;
  wordMarker?: WordIndexMarker;
}

export interface WordNoteIndexField extends NoteIndexMarker {
  noteId: string;
  blockId: string;
}

export interface ImportedNoteBody {
  wordNoteBookmarks?: WordNoteBookmark[];
  indexMarkers?: NoteIndexMarker[];
  body: string;
  bodyContent: string;
}

interface WordNoteArchive {
  has(path: string): boolean;
  text(path: string): Promise<string>;
}

type Mark = NonNullable<NoteJsonNode['marks']>[number];

/** Shared by the full and large-document importers: never flatten note runs. */
export async function readDocxNotes(archive: WordNoteArchive, warnings?: DocxImportWarning[]): Promise<{
  footnotes: Map<string, ImportedNoteBody>;
  endnotes: Map<string, ImportedNoteBody>;
}> {
  const styles = new Map<string, Element>();
  let defaults: Element | undefined;
  if (archive.has('word/styles.xml')) {
    const root = parseXml(await archive.text('word/styles.xml'));
    for (const style of descendants(root, 'style')) {
      const id = attr(style, 'styleId');
      if (id) styles.set(id, style);
    }
    defaults = descendants(root, 'rPrDefault')[0];
  }

  function styleMarks(id: string | undefined, inherited: Mark[], seen = new Set<string>()): Mark[] {
    if (!id || seen.has(id)) return inherited;
    seen.add(id);
    const style = styles.get(id);
    const marks = styleMarks(attr(child(style, 'basedOn'), 'val'), inherited, seen);
    const names: Record<string, string> = {
      strong: 'bold', emphasis: 'italic', underline: 'omiUnderline',
      'small-caps': 'omiSmallCaps', superscript: 'omiSuperscript',
      subscript: 'omiSubscript', strike: 'strike', code: 'code',
    };
    const semanticMarks = wordCharacterStyleSemantics(id, attr(child(style, 'name'), 'val'))
      .map((semantic) => ({ type: names[semantic] })).filter((mark) => Boolean(mark.type));
    return applyProperties(child(style, 'rPr'), mergeMarks(marks, semanticMarks));
  }

  async function read(kind: 'footnote' | 'endnote'): Promise<Map<string, ImportedNoteBody>> {
    const part = `word/${kind}s.xml`;
    const result = new Map<string, ImportedNoteBody>();
    if (!archive.has(part)) return result;
    const relationships = new Map<string, string>();
    const relsPart = `word/_rels/${kind}s.xml.rels`;
    if (archive.has(relsPart)) {
      for (const relationship of descendants(parseXml(await archive.text(relsPart)), 'Relationship')) {
        const id = attr(relationship, 'Id');
        const target=attr(relationship,'Target');
        const type=attr(relationship,'Type');
        const href=target&&/^(https?:|mailto:)/i.test(target.trim())&&(attr(relationship,'TargetMode')?.toLowerCase()==='external'||(!type&&!attr(relationship,'TargetMode')))&&(!type||type.endsWith('/hyperlink'))?normalizeExternalHref(target):undefined;
        if (id && href) relationships.set(id, href);
      }
    }

    let incompleteBookmark = false;
    for (const note of descendants(parseXml(await archive.text(part)), kind)) {
      const id = attr(note, 'id');
      if (!id || Number(id) < 1) continue;
      const indexMarkers: NoteIndexMarker[] = [];
      const bookmarks: WordNoteBookmark[] = [];
      const content = descendants(note, 'p').map((paragraph, paragraphIndex): NoteJsonNode => {
        let text = '';
        const starts = new Map<string, { name: string; start: number }>();
        const ranges: Array<{ name: string; start: number; end: number }> = [];
        const positions: Array<{ instruction: string; fieldForm: NoteIndexMarker['fieldForm']; offset: number }> = [];
        const captureIndex = (instruction: string, fieldForm: NoteIndexMarker['fieldForm'], offset: number) => {
          if (/^\s*XE\b/i.test(instruction)) positions.push({ instruction, fieldForm, offset });
        };
        const base = styleMarks(attr(child(child(paragraph, 'pPr'), 'pStyle'), 'val'),
          applyProperties(child(defaults, 'rPr'), []));
        const inline: NoteJsonNode[] = [];
        const fields: Array<{ instruction: string; result: boolean; offset: number }> = [];
        const visit = (element: Element, inherited: Mark[]): void => {
          // Keep cached field results, not instructions, deleted revisions or
          // Word's automatic note-number run (footnoteRef/endnoteRef).
          if (['del', 'moveFrom', 'rPr', 'pPr', 'footnoteRef', 'endnoteRef'].includes(element.localName ?? '')) return;
          if (element.localName === 'bookmarkStart') {
            const id = attr(element, 'id'), name = attr(element, 'name');
            if (id && isWordBookmarkName(name)) starts.set(id, { name, start: text.length });
            return;
          }
          if (element.localName === 'bookmarkEnd') {
            const id = attr(element, 'id');
            const start = id && starts.get(id);
            if (id && start) {
              ranges.push({ ...start, end: text.length });
              starts.delete(id);
            }
            return;
          }
          if (element.localName === 'fldChar') {
            const kind = attr(element, 'fldCharType');
            if (kind === 'begin') fields.push({ instruction: '', result: false, offset: text.length });
            else if (kind === 'separate' && fields.length) fields.at(-1)!.result = true;
            else if (kind === 'end') {
              const field = fields.pop();
              if (field) captureIndex(field.instruction, 'complex', field.offset);
            }
            return;
          }
          if (element.localName === 'fldSimple') captureIndex(attr(element, 'instr') ?? '', 'simple', text.length);
          if (element.localName === 'instrText') {
            if (fields.length && !fields.at(-1)!.result) fields.at(-1)!.instruction += element.textContent ?? '';
            return;
          }
          let marks = inherited;
          if (element.localName === 'r') {
            const properties = child(element, 'rPr');
            marks = applyProperties(properties, styleMarks(attr(child(properties, 'rStyle'), 'val'), inherited));
          }
          if (element.localName === 'hyperlink') {
            const href = relationships.get(attr(element, 'id') ?? '');
            if (href) marks = mergeMarks(marks, [{ type: 'omiLink', attrs: { href,...(attr(element,'tooltip')?{title:attr(element,'tooltip')}:{}) } }]);
          }
          const instruction = element.localName === 'fldSimple'
            ? attr(element, 'instr')
            : [...fields].reverse().find((field) => field.result)?.instruction;
          const fieldTarget=instruction?parseWordHyperlinkInstruction(instruction):undefined;
          const fieldHref=fieldTarget&&/^(https?:|mailto:)/i.test(fieldTarget.trim())?normalizeExternalHref(fieldTarget):undefined;
          if (fieldHref) marks = mergeMarks(marks, [{ type: 'omiLink', attrs: { href: fieldHref } }]);
          if (element.localName === 't') {
            if (fields.some((field) => !field.result)) return;
            const value = element.textContent ?? '';
            text += value;
            if (value) inline.push({ type: 'text', text: value, ...(marks.length ? { marks } : {}) });
            return;
          }
          if (element.localName === 'tab') { text += '\t'; inline.push({ type: 'text', text: '\t', ...(marks.length ? { marks } : {}) }); return; }
          if (element.localName === 'br' || element.localName === 'cr') { text += '\n'; inline.push(wordBreakNode(element.localName === 'br' ? attr(element, 'type') : undefined)); return; }
          for (const item of elements(element)) visit(item, marks);
        };
        for (const item of elements(paragraph)) visit(item, base);
        if (starts.size) incompleteBookmark = true;
        for (const { name, start, end } of ranges) {
          const range = normalizeWordBookmarkRange({ text, start, end });
          if (range) bookmarks.push({ name, paragraphIndex, range });
          else incompleteBookmark = true;
        }
        for (const { instruction, fieldForm, offset } of positions) {
          indexMarkers.push({ instruction, fieldForm, paragraphIndex, wordMarker: wordIndexMarker(text, offset) });
        }
        const pPr=child(paragraph,'pPr');
        const attrs=readWordParagraphFormatting((property,attribute)=>attr(child(pPr,property),attribute),property=>Boolean(child(pPr,property)));
        Object.assign(attrs,readWordParagraphDecoration((parent,name)=>{
          const container=child(pPr,parent);
          return container?elements(container).filter(item=>item.localName===name).map(item=>Object.fromEntries(Array.from(item.attributes).map(a=>[a.localName,a.value]))):[];
        }));
        return { type: 'paragraph', ...(Object.keys(attrs).length?{attrs}:{}), content: inline };
      });
      const document: NoteJsonNode = { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
      result.set(id, { ...(bookmarks.length ? { wordNoteBookmarks: bookmarks } : {}),
        ...(indexMarkers.length ? { indexMarkers } : {}), body: noteBodyPlainText(document), bodyContent: JSON.stringify(document) });
    }
    if (incompleteBookmark) warnings?.push({
      code: 'word-note-bookmark-unsupported', sourcePart: part, severity: 'warning',
      message: 'A note bookmark could not be preserved. Select a non-empty range within a single note paragraph.',
    });
    return result;
  }

  return { footnotes: await read('footnote'), endnotes: await read('endnote') };
}

function applyProperties(properties: Element | undefined, inherited: Mark[]): Mark[] {
  let marks = [...inherited];
  for (const [property, type] of [
    ['b', 'bold'], ['i', 'italic'], ['u', 'omiUnderline'],
    ['strike', 'strike'], ['smallCaps', 'omiSmallCaps'],
  ]) {
    const item = child(properties, property!);
    if (!item) continue;
    marks = marks.filter((mark) => mark.type !== type);
    if (!/^(?:0|false|off|none)$/i.test(attr(item, 'val') ?? 'true')) marks.push({ type });
  }
  const vertical = child(properties, 'vertAlign');
  if (vertical) {
    marks = marks.filter((mark) => !['omiSuperscript', 'omiSubscript'].includes(mark.type ?? ''));
    const value = attr(vertical, 'val');
    if (value === 'superscript' || value === 'subscript') marks.push({ type: value === 'superscript' ? 'omiSuperscript' : 'omiSubscript' });
  }
  const lang = normalizeInlineLanguageTag(attr(child(properties, 'lang'), 'val'));
  if (lang) marks = mergeMarks(marks, [{ type: 'omiLanguage', attrs: { lang } }]);
  const fonts = child(properties, 'rFonts');
  const family = attr(fonts, 'ascii') ?? attr(fonts, 'hAnsi');
  if (family) marks = mergeMarks(marks, [{ type: 'omiSourceFont', attrs: { family } }]);
  return mergeWordDirectFormatting(marks, wordDirectFormatting(
    (property, attribute = 'val') => attr(child(properties, property), attribute),
    (property) => Boolean(child(properties, property)),
  ));
}

function mergeMarks(left: Mark[], right: Mark[]): Mark[] {
  const byType = new Map(left.map((mark) => [mark.type, mark]));
  right.forEach((mark) => byType.set(mark.type, mark));
  return [...byType.values()];
}

function parseXml(xml: string): Element {
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(xml)) throw new Error('DOCX note XML declarations and entities are not supported.');
  const root = new DOMParser({ onError: () => { throw new Error('Invalid DOCX note XML.'); } }).parseFromString(xml, 'application/xml').documentElement;
  if (!root) throw new Error('Invalid DOCX note XML.');
  return root;
}

function elements(element: Element): Element[] {
  return Array.from(element.childNodes).filter((node): node is Element => node.nodeType === 1);
}

function descendants(root: Element, name: string): Element[] {
  return Array.from(root.getElementsByTagNameNS('*', name));
}

function child(element: Element | undefined, name: string): Element | undefined {
  return element ? elements(element).find((item) => item.localName === name) : undefined;
}

function attr(element: Element | undefined, name: string): string | undefined {
  return element ? Array.from(element.attributes).find((item) => item.localName === name)?.value : undefined;
}
