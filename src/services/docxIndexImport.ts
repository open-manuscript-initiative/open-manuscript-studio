import { outsideWordTables } from './wordTableRegions';
import { type OmiIndexDefinition, type OmiGeneratedIndex, type OmiIndexEntry } from '../model/indexing';
import type { WordNoteIndexField } from './docxNoteImport';
import type { DocxManuscriptImportPlan } from './docxManuscriptImport';

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export async function attachWordIndexData(
  file: File,
  plan: DocxManuscriptImportPlan,
): Promise<DocxManuscriptImportPlan> {
  const { entries, generatedIndexes, indexDefinitions } = await extractWordIndexData(file, plan.noteIndexFields);
  delete plan.noteIndexFields;
  if(indexDefinitions.length)plan.indexDefinitions=indexDefinitions;
  plan.indexEntries = entries;
  plan.generatedIndexes = generatedIndexes;
  return plan;
}

export async function extractWordIndexData(file: File, noteFields: readonly WordNoteIndexField[] = []): Promise<{
  entries: OmiIndexEntry[];
  generatedIndexes: OmiGeneratedIndex[];
  indexDefinitions: OmiIndexDefinition[];
}> {
  const archive = new DocxZipArchive(await file.arrayBuffer());
  if (!archive.has('word/document.xml')) {
    return { entries: [], generatedIndexes: [], indexDefinitions:[] };
  }

  const xml = await archive.text('word/document.xml');
  // Keep all XE entries in source order. Cell INDEX fields have a local
  // position and must not also generate a second index at document end.
  const { fields: allFields } = collectWordFields(xml);
  const instructions = /<w:tbl\b/i.test(xml)
    ? [...allFields.filter(f => !/^\s*INDEX\b/i.test(f.instruction)),
        ...collectWordFields(outsideWordTables(xml)).fields.filter(f => /^\s*INDEX\b/i.test(f.instruction))]
    : allFields;
  const entries: OmiIndexEntry[] = [];
  const generatedIndexes: OmiGeneratedIndex[] = [];

  const definitions=new Map<string,OmiIndexDefinition>();
  const identify=(instruction:string)=>{
    const type=/(?:^|\s)\\f\s+(?:"([A-Za-z])"|([A-Za-z]))(?=\s|$)/i.exec(instruction);
    const letter=(type?.[1]??type?.[2])?.toUpperCase();
    if(!letter||letter==='I')return undefined;
    const id='word-index-'+letter.toLowerCase();
    if(!definitions.has(id))definitions.set(id,{id,title:'Index '+letter,kind:'index',wordType:letter});
    return id;
  };
  // Keep the main-part ordinal sequence intact for paragraph binding. Notes
  // already know their owning annotation, even when Word reuses numeric ids.
  const fields: Array<(typeof instructions)[number] | WordNoteIndexField> = [...instructions, ...noteFields];
  for (const field of fields) {
    const { instruction, fieldForm } = field;
    const normalized = instruction.trim();
    if(!/^(?:XE|INDEX)\b/i.test(normalized))continue;
    const indexId=identify(normalized);
    if (/^XE\b/i.test(normalized)) {
      const parsed = parseXeInstruction(normalized);
      if (!parsed) continue;
      entries.push({
        id: crypto.randomUUID(),
        kind: indexId?'index':'name',
        ...(indexId?{indexId}:{}),
        ...('noteId' in field ? {
          targetBlockId: field.blockId,
          noteTarget: { noteId: field.noteId, paragraphIndex: field.paragraphIndex },
          anchorId: crypto.randomUUID(),
        } : {}),
        terms: parsed.terms,
        sortKey: parsed.sortKey,
        source: {
          format: 'docx-xe',
          instruction: normalized,
          fieldForm,
          ...('noteId' in field && field.wordMarker ? { wordMarker: field.wordMarker } : {}),
        },
      });
      continue;
    }

    if (/^INDEX\b/i.test(normalized)) {
      generatedIndexes.push({
        id: crypto.randomUUID(),
        kind: indexId?'index':'name',
        ...(indexId?{indexId,title:definitions.get(indexId)?.title}:{}),
        ...(()=>{const cols=Number(/(?:^|\s)\\c\s+"?([1-4])"?(?=\s|$)/i.exec(normalized)?.[1]);return cols>=1&&cols<=4?{wordColumns:cols}:{};})(),
        source: {
          format: 'docx-index',
          instruction: normalized,
          fieldForm,
        },
      });
    }
  }

  return { entries, generatedIndexes, indexDefinitions:[...definitions.values()] };
}

/** Keep the body inventory and the paragraph scan on the same field order.
 * Only the latter needs text. Avoid collecting the text of an entire book. */
export function collectWordFields(xml: string, withText = false) {
  const tokens = withText
    ? /<w:(t|instrText)\b(?![^>]*\/>)[^>]*>([\s\S]*?)<\/w:\1>|<w:(tab|br|cr|footnoteReference|endnoteReference|fldSimple|fldChar)\b[^>]*>|<\/w:fldSimple\s*>/gi
    : /<w:(instrText)\b(?![^>]*\/>)[^>]*>([\s\S]*?)<\/w:\1>|<w:(fldSimple|fldChar)\b[^>]*>/gi;
  const fields: Array<{ instruction: string; fieldForm: 'simple' | 'complex'; offset: number; endOffset?: number }> = [];
  const simple: Array<number | undefined> = [];
  const stack: Array<{ instruction: string; offset: number }> = [];
  let text = '';
  for (const [token, tag, content, emptyTag] of xml.matchAll(tokens)) {
    if (token.startsWith('</')) {
      const index = simple.pop();
      if (index !== undefined) fields[index]!.endOffset = text.length;
      continue;
    }
    const kind = (tag ?? emptyTag).toLowerCase();
    if (kind === 't') text += decodeXml(content);
    else if (kind === 'tab') text += '\t';
    else if (kind === 'br' || kind === 'cr') text += '\n';
    else if (kind === 'footnotereference' || kind === 'endnotereference') text += '\uFFFC';
    else if (kind === 'fldsimple') {
      const raw = /\bw:instr\s*=\s*(["'])(.*?)\1/i.exec(token)?.[2];
      const instruction = raw && decodeXml(raw);
      const sequence = withText && instruction && /^\s*SEQ\b/i.test(instruction);
      const empty = token.endsWith('/>');
      if (withText && !empty) simple.push(sequence ? fields.length : undefined);
      if (instruction) fields.push({ instruction, fieldForm: 'simple', offset: text.length,
        ...(sequence && empty ? { endOffset: text.length } : {}) });
    } else if (kind === 'fldchar') {
      const type = /\bw:fldCharType\s*=\s*["']([^"']+)["']/i.exec(token)?.[1]?.toLowerCase();
      if (type === 'begin') stack.push({ instruction: '', offset: text.length });
      if (type === 'end') {
        const field = stack.pop();
        if (field?.instruction.trim()) fields.push({ ...field, fieldForm: 'complex',
          ...(withText && /^\s*SEQ\b/i.test(field.instruction) ? { endOffset: text.length } : {}) });
      }
    } else if (kind === 'instrtext' && stack.length) {
      stack[stack.length - 1]!.instruction += decodeXml(content);
    }
  }
  return { fields, text };
}

/** Exclude generated rows before deciding which paragraphs need a full inline parse. */
export function hasWordReference(xml: string): boolean {
  return /<w:hyperlink\b[^>]*\bw:anchor\s*=/i.test(xml)
    || (/<w:(?:fldSimple|instrText)\b/i.test(xml)
      && collectWordFields(xml).fields.some(({ instruction }) => /^\s*(?:REF|PAGEREF|NOTEREF|SEQ)\b/i.test(instruction)));
}

export function hasWordIndexEntry(xml: string): boolean {
  return collectWordFields(xml).fields.some(({ instruction }) => {
    const field = instruction.trim();
    return /^XE\b/i.test(field) && Boolean(parseXeInstruction(field));
  });
}

export function parseXeInstruction(instruction: string): { terms: string[]; sortKey?: string } | null {
  const payload = instruction.replace(/^XE\b/i, '').trim();
  if (!payload) return null;

  const quoted = /^"((?:[^"\\]|\\.)*)"/.exec(payload);
  const rawTerm = quoted ? quoted[1] ?? '' : payload.split(/\s+\\/)[0] ?? '';
  const decodedTerm = rawTerm.trim();
  if (!decodedTerm) return null;

  const terms = splitIndexTerms(decodedTerm);
  if (!terms.length) return null;

  const sortMatch = /(?:^|\s)\\y\s+"((?:[^"\\]|\\.)*)"/i.exec(payload);
  const sortKey = sortMatch?.[1]?.replace(/\\"/g, '"').trim() || undefined;
  return { terms, sortKey };
}

function splitIndexTerms(value: string): string[] {
  const result: string[] = [];
  let current = '';
  let escaped = false;

  for (const character of value) {
    if (escaped) {
      current += character;
      escaped = false;
      continue;
    }
    if (character === '\\') {
      escaped = true;
      continue;
    }
    if (character === ':') {
      if (current.trim()) result.push(current.trim());
      current = '';
      continue;
    }
    current += character;
  }
  if (current.trim()) result.push(current.trim());
  return result;
}

function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

class DocxZipArchive {
  private readonly view: DataView;
  private readonly bytesView: Uint8Array;
  private readonly entries = new Map<string, ZipEntry>();

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
    this.bytesView = new Uint8Array(buffer);
    this.readCentralDirectory();
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  async text(name: string): Promise<string> {
    return new TextDecoder().decode(await this.bytes(name));
  }

  async bytes(name: string): Promise<Uint8Array> {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`DOCX part not found: ${name}`);
    const offset = entry.localHeaderOffset;
    if (this.view.getUint32(offset, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header for ${name}.`);
    }
    const fileNameLength = this.view.getUint16(offset + 26, true);
    const extraLength = this.view.getUint16(offset + 28, true);
    const dataOffset = offset + 30 + fileNameLength + extraLength;
    const compressed = this.bytesView.slice(dataOffset, dataOffset + entry.compressedSize);
    if (entry.method === 0) return compressed;
    if (entry.method !== 8) throw new Error(`Unsupported ZIP compression method ${entry.method}.`);
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot decompress DOCX files locally.');
    }
    const stream = new Blob([compressed as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  private readCentralDirectory(): void {
    const eocd = this.findEndOfCentralDirectory();
    const entryCount = this.view.getUint16(eocd + 10, true);
    let offset = this.view.getUint32(eocd + 16, true);
    const decoder = new TextDecoder();

    for (let index = 0; index < entryCount; index += 1) {
      if (this.view.getUint32(offset, true) !== 0x02014b50) {
        throw new Error('Invalid DOCX ZIP central directory.');
      }
      const method = this.view.getUint16(offset + 10, true);
      const compressedSize = this.view.getUint32(offset + 20, true);
      const uncompressedSize = this.view.getUint32(offset + 24, true);
      const fileNameLength = this.view.getUint16(offset + 28, true);
      const extraLength = this.view.getUint16(offset + 30, true);
      const commentLength = this.view.getUint16(offset + 32, true);
      const localHeaderOffset = this.view.getUint32(offset + 42, true);
      const name = decoder.decode(this.bytesView.slice(offset + 46, offset + 46 + fileNameLength));
      this.entries.set(name, {
        name,
        method,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
      offset += 46 + fileNameLength + extraLength + commentLength;
    }
  }

  private findEndOfCentralDirectory(): number {
    const minimum = Math.max(0, this.bytesView.length - 0xffff - 22);
    for (let offset = this.bytesView.length - 22; offset >= minimum; offset -= 1) {
      if (this.view.getUint32(offset, true) === 0x06054b50) return offset;
    }
    throw new Error('DOCX ZIP end-of-central-directory record is missing.');
  }
}

declare module './docxManuscriptImport' {
  interface DocxManuscriptImportPlan {
    indexEntries?: OmiIndexEntry[];
    generatedIndexes?: OmiGeneratedIndex[];
    indexDefinitions?: OmiIndexDefinition[];
  }
}
