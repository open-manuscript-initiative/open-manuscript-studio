import * as OpenType from 'opentype.js';
import type { RenderOptions, Font } from 'opentype.js';
import { ImageEditingError } from '../model/imageEditing';
import { serializeVectorPath, type VectorPathSegment } from './vectorDocumentEditing';
import { validateVectorFontRequest, VECTOR_FONT_MAX_COMMANDS, VECTOR_FONT_MAX_GLYPHS,
  type VectorFontOutlineRequest, type VectorFontOutlineResult } from './vectorFontOutlineProtocol';

/** Called only in the disposable worker (and with synthetic fonts in tests). */
export function buildVectorFontOutlines(request: VectorFontOutlineRequest): VectorFontOutlineResult {
  validateVectorFontRequest(request);
  const buffer = request.fontBytes.slice().buffer;
  let font: Font;
  // The upstream browser build is ESM; its Node build uses a default CJS
  // export. Keep the same parser in both environments without a second copy.
  const parser: typeof OpenType.parse = OpenType.parse ?? Reflect.get(OpenType, 'default').parse;
  try { font = parser(buffer, { lowMemory: true }); }
  catch { throw new ImageEditingError('decode-failed', 'The selected font could not be decoded. Choose a valid static TTF or OTF font.'); }
  const text = request.text.normalize('NFC');
  for (const character of text) if (!font.hasChar(character))
    throw new ImageEditingError('unsupported-source', `The selected font has no outline for U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}. Choose a font containing every character.`);
  const fontFamily = [...(font.getEnglishName('fullName') || font.getEnglishName('fontFamily') || '').slice(0, 256)]
    .filter(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127).join('');
  if (!fontFamily) throw new ImageEditingError('invalid-source', 'The selected font has no readable family name.');
  if (!Number.isFinite(font.unitsPerEm) || font.unitsPerEm < 16 || font.unitsPerEm > 16384)
    throw new ImageEditingError('invalid-source', 'The font has invalid outline units.');
  // Disable optional ligatures so each letter remains individually editable.
  // Required complex shaping is rejected above rather than approximated.
  const render: RenderOptions & { hinting: boolean; drawLayers: boolean; drawSVG: boolean } = {
    kerning: true, features: { liga: false, rlig: false }, hinting: false, drawLayers: false, drawSVG: false,
    letterSpacing: request.letterSpacing / request.fontSize,
  };
  const glyphs: { glyphIndex: number; segments: VectorPathSegment[] }[] = [];
  const characters = [...text];
  let commands = 0, words = 0, displacement = 0;
  let advance = font.forEachGlyph(text, 0, request.y, request.fontSize, render, (glyph, x, y, size) => {
    if (!glyph.index || glyphs.length >= VECTOR_FONT_MAX_GLYPHS)
      throw new ImageEditingError('source-limit', 'The selected text has too many glyphs or an unavailable glyph.');
    const position = request.positions?.[glyphs.length];
    displacement += position?.dx ?? 0;
    const originX = x + words * request.wordSpacing + displacement;
    const originY = y - (position?.rise ?? 0);
    const angle = (position?.angle ?? 0) * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const path = glyph.getPath(originX, originY, size, render, font);
    commands += path.commands.length;
    if (commands > VECTOR_FONT_MAX_COMMANDS)
      throw new ImageEditingError('output-limit', 'These letters produce too many editable path nodes. Outline a shorter text selection.');
    const segments: VectorPathSegment[] = [];
    for (const command of path.commands) {
      if (command.type === 'M' && segments.length && segments.at(-1)!.command !== 'Z') segments.push({ command: 'Z' });
      const { type, ...coordinates } = command;
      const segment = { command: type, ...coordinates } as VectorPathSegment;
      if (angle) for (const [kx, ky] of [['x', 'y'], ['x1', 'y1'], ['x2', 'y2']] as const) {
        if (segment[kx] === undefined || segment[ky] === undefined) continue;
        const a = segment[kx]! - originX, b = segment[ky]! - originY;
        segment[kx] = originX + cos * a - sin * b;
        segment[ky] = originY + sin * a + cos * b;
      }
      segments.push(segment);
    }
    if (segments.length && segments.at(-1)!.command !== 'Z') segments.push({ command: 'Z' });
    const character = characters[glyphs.length];
    glyphs.push({ glyphIndex: glyph.index, segments });
    if (character === ' ' || character === '\u00a0') words++;
  });
  if (request.positions && glyphs.length !== characters.length)
    throw new ImageEditingError('unsupported-source', 'Character positions require one glyph per character.');
  // The first dx moves the entire anchored run. Later dx values change its advance.
  advance += words * request.wordSpacing + displacement - (request.positions?.[0]?.dx ?? 0);
  // forEachGlyph includes trailing letter spacing; SVG anchoring does not.
  if (glyphs.length) advance -= request.letterSpacing;
  if (!Number.isFinite(advance)) throw new ImageEditingError('invalid-source', 'The font contains invalid spacing metrics.');
  const shift = request.x - (request.anchor === 'middle' ? advance / 2 : request.anchor === 'end' ? advance : 0);
  return { fontFamily, glyphs: glyphs.map(glyph => ({ glyphIndex: glyph.glyphIndex,
    d: serializeVectorPath(glyph.segments.map(segment => {
      const next = { ...segment };
      for (const key of ['x', 'x1', 'x2'] as const) if (next[key] !== undefined) next[key] += shift;
      return next;
    })),
  })) };
}
