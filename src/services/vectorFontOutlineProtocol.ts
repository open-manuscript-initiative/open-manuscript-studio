import { ImageEditingError, type ImageEditingErrorCode } from '../model/imageEditing';

export const VECTOR_FONT_MAX_BYTES = 16 * 1024 * 1024;
export const VECTOR_FONT_MAX_GLYPHS = 256;
export const VECTOR_FONT_MAX_COMMANDS = 12_000;
export const VECTOR_FONT_TIMEOUT_MS = 8_000;

export interface LetterPosition { dx: number; rise: number; angle: number }
export interface VectorFontOutlineRequest {
  kind: 'vector-font-outline/1';
  fontBytes: Uint8Array;
  text: string;
  x: number; y: number; fontSize: number;
  letterSpacing: number; wordSpacing: number;
  positions?: LetterPosition[];
  anchor: 'start' | 'middle' | 'end';
}
export interface VectorOutlinedGlyph { d: string; glyphIndex: number }
export interface VectorFontOutlineResult { fontFamily: string; glyphs: VectorOutlinedGlyph[] }
export type VectorFontOutlineReply =
  | { kind: 'vector-font-outline/1'; status: 'completed'; result: VectorFontOutlineResult }
  | { kind: 'vector-font-outline/1'; status: 'failed'; code: ImageEditingErrorCode; message: string };

/** Cheap bounds checks run before a binary font reaches the isolated parser. */
export function validateVectorFontBytes(bytes: Uint8Array): Map<string, { offset: number; length: number }> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 12)
    throw new ImageEditingError('invalid-source', 'Choose a complete TrueType or OpenType font file.');
  if (bytes.byteLength > VECTOR_FONT_MAX_BYTES)
    throw new ImageEditingError('source-limit', 'The font file exceeds the 16 MiB limit.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = view.getUint32(0);
  if (signature !== 0x00010000 && signature !== 0x4f54544f)
    throw new ImageEditingError('unsupported-format', 'Choose a standalone TTF or OTF font; font collections and webfont containers are not supported.');
  const count = view.getUint16(4), directoryEnd = 12 + count * 16;
  if (count < 1 || count > 128 || directoryEnd > bytes.byteLength)
    throw new ImageEditingError('invalid-source', 'The font table directory is invalid.');
  const tables = new Map<string, { offset: number; length: number }>();
  for (let index = 0; index < count; index++) {
    const position = 12 + index * 16;
    const name = String.fromCharCode(...bytes.subarray(position, position + 4));
    const offset = view.getUint32(position + 8), length = view.getUint32(position + 12);
    if (!/^[\x20-\x7e]{4}$/.test(name) || tables.has(name) || offset < directoryEnd || offset % 4 ||
        offset > bytes.byteLength || length > bytes.byteLength - offset)
      throw new ImageEditingError('invalid-source', 'The font has invalid or duplicate table ranges.');
    tables.set(name, { offset, length });
  }
  const ranges = [...tables.values()].filter(table => table.length).sort((a, b) => a.offset - b.offset);
  if (ranges.some((table, index) => index > 0 && ranges[index - 1]!.offset + ranges[index - 1]!.length > table.offset))
    throw new ImageEditingError('invalid-source', 'The font has overlapping tables.');
  if (['fvar', 'gvar', 'CFF2', 'SVG ', 'COLR', 'CBDT', 'CBLC', 'sbix'].some(name => tables.has(name)))
    throw new ImageEditingError('unsupported-format', 'Choose a static outline font. Variable, color, bitmap, and SVG fonts need an explicit static outline export first.');
  for (const [name, minimum] of [['head', 54], ['maxp', 6], ['cmap', 4], ['hhea', 36], ['hmtx', 4]] as const) {
    if ((tables.get(name)?.length ?? 0) < minimum)
      throw new ImageEditingError('invalid-source', `The font is missing a complete ${name} table.`);
  }
  if (!tables.has('glyf') && !tables.has('CFF '))
    throw new ImageEditingError('unsupported-format', 'This font has no supported vector outlines.');
  const head = tables.get('head')!, maxp = tables.get('maxp')!;
  const units = view.getUint16(head.offset + 18), glyphCount = view.getUint16(maxp.offset + 4);
  if (units < 16 || units > 16384 || !glyphCount)
    throw new ImageEditingError('invalid-source', 'The font metrics are invalid.');
  return tables;
}

export function validateVectorFontRequest(request: VectorFontOutlineRequest): void {
  if (!request || request.kind !== 'vector-font-outline/1')
    throw new ImageEditingError('invalid-source', 'The font outline request is invalid.');
  validateVectorFontBytes(request.fontBytes);
  const text = request.text;
  if (typeof text !== 'string' || !text.length || [...text].length > VECTOR_FONT_MAX_GLYPHS ||
      [...text].some(character => character.charCodeAt(0) < 32) || /[\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(text))
    throw new ImageEditingError('source-limit', 'Outline at most 256 visible characters in one text object.');
  // OpenType.js supports Latin/Greek/Cyrillic outline shaping and kerning, but
  // does not provide a complete browser shaping engine for all scripts.
  if (/[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}\p{M}]/u.test(text.normalize('NFC')))
    throw new ImageEditingError('unsupported-source', 'This text needs a complex text shaping engine. Convert it to outlines in its source application to preserve the layout.');
  if (request.positions !== undefined && (!Array.isArray(request.positions) ||
      request.positions.length !== [...text.normalize('NFC')].length ||
      Array.from(request.positions).some(p => !p || ![p.dx, p.rise, p.angle].every(n => Number.isFinite(n) && Math.abs(n) <= 1_000_000)))) {
    throw new ImageEditingError('invalid-source', 'The character placement list is invalid.');
  }
  if (![request.x, request.y, request.fontSize, request.letterSpacing, request.wordSpacing].every(value => Number.isFinite(value) && Math.abs(value) <= 1_000_000) ||
      request.fontSize <= 0 || !['start', 'middle', 'end'].includes(request.anchor))
    throw new ImageEditingError('invalid-source', 'The text position, size, spacing, or anchor is invalid.');
}

export function decodeVectorFontReply(value: unknown): VectorFontOutlineReply | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const reply = value as VectorFontOutlineReply;
  if (reply.kind !== 'vector-font-outline/1') return undefined;
  if (reply.status === 'failed') return typeof reply.message === 'string' && reply.message.length <= 2048 &&
    ['invalid-source', 'unsupported-source', 'unsupported-format', 'source-limit', 'output-limit', 'decode-failed', 'render-failed'].includes(reply.code) ? reply : undefined;
  if (reply.status !== 'completed' || !reply.result || typeof reply.result.fontFamily !== 'string' ||
      !reply.result.fontFamily.length || reply.result.fontFamily.length > 256 || !Array.isArray(reply.result.glyphs) ||
      reply.result.glyphs.length > VECTOR_FONT_MAX_GLYPHS) return undefined;
  let bytes = 0;
  for (const glyph of reply.result.glyphs) {
    if (!glyph || typeof glyph.d !== 'string' || !Number.isSafeInteger(glyph.glyphIndex) || glyph.glyphIndex <= 0 || glyph.glyphIndex > 65535) return undefined;
    bytes += glyph.d.length;
  }
  return bytes <= 3 * 1024 * 1024 ? reply : undefined;
}
