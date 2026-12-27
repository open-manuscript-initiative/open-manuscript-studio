import { wordIndexMarker, type OmiIndexEntry } from '../model/indexing';
import { collectWordFields, parseXeInstruction } from './docxIndexImport';
import type { OmiBlock } from '../types/omi';
import type { DocxManuscriptImportPlan } from './docxManuscriptImport';

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface WordIndexMarkerLocation {
  cell?: { blockId: string; path: string };
  entryOrdinal: number;
  paragraphOrdinal: number;
  paragraphText: string;
  offset?: number;
  /** Zero-based occurrence among equal paragraphs, including those without an XE. */
  occurrence?: number;
}

/**
 * Binds imported Word XE fields to stable OMI block ids.
 *
 * Word stores an XE marker in the source paragraph, while the generated INDEX
 * field is only a cached/paginated rendering. The semantic marker location is
 * therefore the paragraph containing XE, not the generated index row.
 */
export async function attachWordIndexLocations(
  file: File,
  plan: DocxManuscriptImportPlan,
): Promise<DocxManuscriptImportPlan> {
  const cells = plan.wordTableParagraphs;
  const indexOnly = plan.wordIndexOnlyParagraphs;
  delete plan.wordIndexOnlyParagraphs;
  delete plan.wordTableParagraphs;
  if (!plan.indexEntries?.length) return plan;

  const archive = new DocxZipArchive(await file.arrayBuffer());
  if (!archive.has('word/document.xml')) return plan;

  const locations = extractWordIndexMarkerLocations(await archive.text('word/document.xml'), cells);
  plan.indexEntries = bindWordIndexEntriesToBlocks(plan.indexEntries, locations, plan.sections, indexOnly);
  return plan;
}

export function extractWordIndexMarkerLocations(
  xml: string,
  cells?: DocxManuscriptImportPlan['wordTableParagraphs'],
): WordIndexMarkerLocation[] {
  // Empty paragraphs count towards the DOM ordinal too.
  const paragraphs = xml.match(/<w:p\b[^>]*?(?:\/>|>[\s\S]*?<\/w:p>)/gi) ?? [];
  const result: WordIndexMarkerLocation[] = [];
  const occurrences = new Map<string, number>();
  let entryOrdinal = 0;

  paragraphs.forEach((paragraph, paragraphOrdinal) => {
    const { fields, text } = collectWordFields(paragraph, true);
    const cell = cells?.get(paragraphOrdinal);
    const key = normalizeMatchingText(text);
    const occurrence = occurrences.get(key) ?? 0;
    if (!cell) occurrences.set(key, occurrence + 1);
    for (const { instruction, offset } of fields) {
      // Ignore the same malformed XE fields as the inventory, or the next
      // well-formed occurrence would inherit the wrong position.
      const field = instruction.trim();
      if (!/^XE\b/i.test(field) || !parseXeInstruction(field)) continue;
      result.push({ entryOrdinal: entryOrdinal++, paragraphOrdinal, paragraphText: text, offset,
        ...(cell ? { cell } : occurrence ? { occurrence } : {}) });
    }
  });

  return result;
}

export function bindWordIndexEntriesToBlocks(
  entries: readonly OmiIndexEntry[],
  locations: readonly WordIndexMarkerLocation[],
  sections: DocxManuscriptImportPlan['sections'],
  indexOnly?: ReadonlyMap<number, string>,
): OmiIndexEntry[] {
  const blocks = sections
    .flatMap((section) => flattenBlocks(section.blocks))
    .map(block => {
      const text = blockPlainText(block);
      return { block, text, normalized: normalizeMatchingText(text) };
    });
  const byText = new Map<string, number[]>();
  blocks.forEach(({ normalized }, index) => {
    const group = byText.get(normalized) ?? [];
    group.push(index);
    byText.set(normalized, group);
  });
  const locationByEntry = new Map(locations.map((location) => [location.entryOrdinal, location]));
  const paragraphTargets = new Map<number, { block: OmiBlock; text: string }>();
  let blockCursor = 0;

  return entries.map((entry, entryOrdinal) => {
    if (entry.targetBlockId || entry.source?.format !== 'docx-xe') return { ...entry };
    const location = locationByEntry.get(entryOrdinal);
    if (!location) return { ...entry };

    if (location.cell) {
      const marker = wordIndexMarker(location.paragraphText, location.offset ?? 0);
      return {
        ...entry,
        targetBlockId: location.cell.blockId,
        anchorId: entry.anchorId ?? crypto.randomUUID(),
        source: { ...entry.source, wordMarker: { ...marker, tableParagraph: location.cell.path } },
      };
    }

    let target = paragraphTargets.get(location.paragraphOrdinal);
    if (!target) {
      const paragraph = normalizeMatchingText(location.paragraphText);
      if (!paragraph) {
        const targetBlockId = indexOnly?.get(location.paragraphOrdinal);
        if (!targetBlockId) return { ...entry };
        return {
          ...entry, targetBlockId, anchorId: entry.anchorId ?? crypto.randomUUID(),
          source: { ...entry.source, wordMarker: wordIndexMarker(location.paragraphText, location.offset ?? 0) },
        };
      }
      const exact = byText.get(paragraph);
      const occurrence = location.occurrence === undefined ? undefined : exact?.[location.occurrence];
      const matchIndex = occurrence ?? exact?.find(i => i >= blockCursor) ?? exact?.[0]
        ?? findContainingBlock(blocks, paragraph, blockCursor);
      if (matchIndex < 0) return { ...entry };
      const match = blocks[matchIndex]!;
      target = { block: match.block, text: match.text };
      paragraphTargets.set(location.paragraphOrdinal, target);
      blockCursor = Math.max(blockCursor, matchIndex + 1);
    }

    const term = entry.terms.at(-1)?.trim() ?? '';
    const marker = location.offset === undefined ? undefined : wordIndexMarker(location.paragraphText, location.offset);
    const targetTextOffset = term ? findTextOffset(target.text, term, location.offset) : -1;
    return {
      ...entry,
      targetBlockId: target.block.id,
      ...(marker ? { source: { ...entry.source, wordMarker: marker } } : {}),
      anchorId: entry.anchorId ?? crypto.randomUUID(),
      ...(targetTextOffset >= 0 ? { targetText: term, targetTextOffset } : {}),
    };
  });
}

function findContainingBlock(
  blocks: Array<{ normalized: string }>,
  paragraph: string,
  cursor: number,
): number {
  // Importers may normalize a small amount of punctuation/whitespace or split
  // a paragraph around structured inline content. Only use a containment
  // fallback for substantial text so short/repeated paragraphs cannot be
  // accidentally bound to the wrong index marker.
  if (paragraph.length < 24) return -1;
  for (let index = cursor; index < blocks.length; index += 1) {
    const candidate = blocks[index]!.normalized;
    if (candidate.length >= 24 && (candidate.includes(paragraph) || paragraph.includes(candidate))) return index;
  }
  return -1;
}

function findTextOffset(text: string, term: string, offset?: number): number {
  const lower = text.toLocaleLowerCase();
  const needle = term.toLocaleLowerCase();
  if (offset !== undefined) {
    const start = offset - term.length;
    if (start >= 0 && lower.startsWith(needle, start)) return start;
    if (lower.startsWith(needle, offset)) return offset;
  }
  return lower.indexOf(needle);
}

function normalizeMatchingText(value: string): string {
  return value
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase();
}

function blockPlainText(block: OmiBlock): string {
  if (typeof block.content !== 'string') return '';
  try { return collectJsonText(JSON.parse(block.content) as unknown); }
  catch { return block.content.replace(/<[^>]+>/g, ' '); }
}

function collectJsonText(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const node = value as { type?: string; text?: unknown; attrs?: { label?: unknown }; content?: unknown[] };
  if (node.type === 'omiCrossReference' && typeof node.attrs?.label === 'string') return node.attrs.label;
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'omiTab') return '\t';
  if (node.type === 'omiNote') return '\uFFFC';
  const own = typeof node.text === 'string' ? node.text : '';
  return own + (node.content ?? []).map(collectJsonText).join('');
}

function flattenBlocks(blocks: OmiBlock[]): OmiBlock[] {
  const result: OmiBlock[] = [];
  for (const block of blocks) {
    result.push(block);
    if (block.children?.length) result.push(...flattenBlocks(block.children));
  }
  return result;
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

  has(name: string): boolean { return this.entries.has(name); }
  async text(name: string): Promise<string> { return new TextDecoder().decode(await this.bytes(name)); }

  async bytes(name: string): Promise<Uint8Array> {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`DOCX part not found: ${name}`);
    const offset = entry.localHeaderOffset;
    if (this.view.getUint32(offset, true) !== 0x04034b50) throw new Error(`Invalid ZIP local header for ${name}.`);
    const fileNameLength = this.view.getUint16(offset + 26, true);
    const extraLength = this.view.getUint16(offset + 28, true);
    const dataOffset = offset + 30 + fileNameLength + extraLength;
    const compressed = this.bytesView.slice(dataOffset, dataOffset + entry.compressedSize);
    if (entry.method === 0) return compressed;
    if (entry.method !== 8) throw new Error(`Unsupported ZIP compression method ${entry.method}.`);
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot decompress DOCX files locally.');
    const stream = new Blob([compressed as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  private readCentralDirectory(): void {
    const eocd = this.findEndOfCentralDirectory();
    const entryCount = this.view.getUint16(eocd + 10, true);
    let offset = this.view.getUint32(eocd + 16, true);
    const decoder = new TextDecoder();
    for (let index = 0; index < entryCount; index += 1) {
      if (this.view.getUint32(offset, true) !== 0x02014b50) throw new Error('Invalid DOCX ZIP central directory.');
      const method = this.view.getUint16(offset + 10, true);
      const compressedSize = this.view.getUint32(offset + 20, true);
      const uncompressedSize = this.view.getUint32(offset + 24, true);
      const fileNameLength = this.view.getUint16(offset + 28, true);
      const extraLength = this.view.getUint16(offset + 30, true);
      const commentLength = this.view.getUint16(offset + 32, true);
      const localHeaderOffset = this.view.getUint32(offset + 42, true);
      const name = decoder.decode(this.bytesView.slice(offset + 46, offset + 46 + fileNameLength));
      this.entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset });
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
