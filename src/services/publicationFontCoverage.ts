import type { OmiBlock, OmiManuscript, OmiSection } from '../types/omi';
import { extractOmiInlineRuns } from '../model/inlineSemantics';
import { isNoteAnnotation } from '../model/notes';
import type { PublicationLayoutIssue } from '../model/publicationLayoutDiagnostics';

import { getFrameLayout } from '../model/publicationFrames';
import { decodeTextBoxContent } from '../model/textBoxContent';
import type { OmiTextBox } from '../types/omi';

type Location = Pick<PublicationLayoutIssue, 'sectionId' | 'blockId' | 'storyId'>;
export interface CharacterOccurrence extends Location { codePoint: number; character: string }
export interface FontCoverageResult {
  status: 'complete' | 'partial' | 'unavailable';
  missing: CharacterOccurrence[];
  checked: number;
  unreadable: number;
  total: number;
}
export interface LocalFace { blob(): Promise<Blob> }
type FontWindow = Window & { queryLocalFonts?: () => Promise<LocalFace[]> };

export function collectPublicationCharacters(manuscript: OmiManuscript): CharacterOccurrence[] {
  const result: CharacterOccurrence[] = [];
  const seen = new Set<string>();
  const add = (text: string | undefined, location: Location) => {
    for (const character of text ?? '') {
      // Formatting controls and variation selectors need shaping, not standalone glyphs.
      if (/[\p{White_Space}\p{Cc}\p{Cf}]/u.test(character) || /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u.test(character)) continue;
      const codePoint = character.codePointAt(0)!;
      const key = JSON.stringify([location.blockId, location.sectionId, location.storyId, codePoint]);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ ...location, codePoint, character });
    }
  };
  const rich = (content: string, loc: Location) => {
    for (const run of extractOmiInlineRuns(content)) add(run.text, loc);
  };
  const box = (value: OmiTextBox, loc: Location) => {
    const decoded = decodeTextBoxContent(value.content, value.contentProfile);
    if (!decoded.diagnostics.length) rich(JSON.stringify(decoded.document), loc);
  };
  const block = (b: OmiBlock, sectionId: string) => {
    const loc = { blockId: b.id, sectionId };
    if (!b.visual) rich(b.content, loc);
    if (b.visual) add(b.visual.caption, loc);
    if (b.visual?.kind === 'image') for (const item of b.visual.textBoxes ?? []) box(item, loc);
    if (b.visual?.kind === 'text-box') box(b.visual.textBox, loc);
    if (b.visual?.kind === 'chart') {
      add(b.visual.title, loc);
      for (const row of b.visual.cells) for (const cell of row) add(cell, loc);
    }
    if (b.visual?.kind === 'music-score') { add(b.visual.title, loc); add(b.visual.composer, loc); }
    if (b.visual?.kind === 'table') {
      for (const row of b.visual.cells) for (const cell of row) add(cell, loc);
    }
    for (const child of b.children ?? []) block(child, sectionId);
  };
  const section = (s: OmiSection) => {
    add(s.title, { sectionId: s.id });
    for (const b of s.blocks) block(b, s.id);
    for (const child of s.children ?? []) section(child);
  };
  add(manuscript.title, {});
  add(manuscript.subtitle, {});
  add(manuscript.abstract, {});
  add(manuscript.motto, {});
  for (const keyword of manuscript.keywords ?? []) add(keyword, {});
  for (const s of manuscript.sections) section(s);
  for (const note of manuscript.annotations ?? []) {
    if (!isNoteAnnotation(note)) continue;
    const loc = { blockId: note.targetBlockId };
    if (note.bodyContent) rich(note.bodyContent, loc);
    else add(note.body, loc);
  }
  try {
    for (const story of getFrameLayout(manuscript)?.stories ?? []) add(story.text, { storyId: story.id });
  } catch { /* Invalid frame layout is handled by layout validation, not cmap. */ }
  return result;
}

const scriptGroups = [
  ['latin', /\p{Script=Latin}/u], ['greek', /\p{Script=Greek}/u],
  ['hebrew', /\p{Script=Hebrew}/u], ['cyrillic', /\p{Script=Cyrillic}/u],
  ['arabic', /\p{Script=Arabic}/u], ['historical', /[\p{Script=Coptic}\p{Script=Gothic}\p{Script=Old_Italic}\p{Script=Runic}\p{Script=Glagolitic}\p{Script=Old_Persian}\p{Script=Cuneiform}]/u],
  ['combining', /\p{Mark}/u], ['math', /\p{Math}/u],
] as const;
export type FontScriptGroup = typeof scriptGroups[number][0] | 'other';
export function fontScriptGroup(character: string): FontScriptGroup {
  return scriptGroups.find(([, pattern]) => pattern.test(character))?.[0] ?? 'other';
}
export function summarizeFontScripts(occurrences: readonly CharacterOccurrence[], result: FontCoverageResult) {
  const groups = new Map<FontScriptGroup, { points: Set<number>; missing: Set<number> }>();
  const missing = new Set(result.missing.map(item => item.codePoint));
  for (const item of occurrences) {
    const group = fontScriptGroup(item.character);
    const entry = groups.get(group) ?? { points: new Set<number>(), missing: new Set<number>() };
    entry.points.add(item.codePoint);
    if (missing.has(item.codePoint)) entry.missing.add(item.codePoint);
    groups.set(group, entry);
  }
  return [...groups].map(([group, value]) => ({ group, total: value.points.size,
    unmapped: result.status === 'unavailable' ? null : value.missing.size }));
}

/** Parse Unicode cmap mappings in SFNT (TrueType/OpenType), including TTC.
 * A mapping to glyph zero is explicitly not coverage. Unsupported/malformed
 * font data throws so callers never label an incomplete inventory definitive.
 */
export function mappedCodePoints(buffer: ArrayBuffer, wanted: ReadonlySet<number>): Set<number> {
  const d = new DataView(buffer);
  const out = new Set<number>();
  const u16 = (p: number) => d.getUint16(p);
  const u32 = (p: number) => d.getUint32(p);
  const bounds = (p: number, n: number, end = d.byteLength) => {
    if (p < 0 || n < 0 || p + n > end) throw new Error('Invalid font table');
  };
  const tag = (p: number) => u32(p);
  const sfnts: number[] = [];
  if (tag(0) === 0x74746366) {
    const n = u32(8);
    if (!n || n > 256) throw new Error('Unsupported font collection');
    bounds(12, n * 4);
    for (let i = 0; i < n; i++) sfnts.push(u32(12 + i * 4));
  } else sfnts.push(0);
  for (const base of sfnts) {
    const signature = tag(base);
    if (![0x00010000, 0x4f54544f, 0x74727565].includes(signature)) throw new Error('Unsupported font format');
    const count = u16(base + 4);
    bounds(base + 12, count * 16);
    let cmap = -1, end = 0;
    for (let i = 0; i < count; i++) {
      const p = base + 12 + i * 16;
      if (tag(p) !== 0x636d6170) continue;
      cmap = u32(p + 8); const length = u32(p + 12);
      bounds(cmap, length); end = cmap + length; break;
    }
    if (cmap < 0) throw new Error('Missing cmap');
    bounds(cmap, 4, end);
    const n = u16(cmap + 2);
    bounds(cmap + 4, n * 8, end);
    let supported = false;
    const visited = new Set<number>();
    for (let i = 0; i < n; i++) {
      const p = cmap + 4 + i * 8, platform = u16(p), encoding = u16(p + 2);
      if (platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) continue;
      const sub = cmap + u32(p + 4);
      bounds(sub, 2, end);
      if (visited.has(sub)) continue;
      visited.add(sub);
      const format = u16(sub);
      if (format === 14) continue; // variation sequences are not checked here
      if (format !== 4 && format !== 12 && format !== 13 && format !== 0 && format !== 6 && format !== 10) continue;
      supported = true;
      const wide = format >= 10;
      bounds(sub, wide ? 8 : 4, end);
      const length = wide ? u32(sub + 4) : u16(sub + 2);
      bounds(sub, length, end);
      const limit = sub + length;
      let has: (cp: number) => boolean;
      if (format === 4) {
        bounds(sub, 16, limit);
        const segments = u16(sub + 6) / 2;
        if (!Number.isInteger(segments) || !segments) throw new Error('Invalid cmap4');
        const ends = sub + 14, starts = ends + segments * 2 + 2;
        const deltas = starts + segments * 2, offsets = deltas + segments * 2;
        bounds(offsets, segments * 2, limit);
        has = cp => {
          if (cp > 0xffff) return false;
          let l = 0, h = segments;
          while (l < h) { const m = (l + h) >>> 1; if (u16(ends + m * 2) < cp) l = m + 1; else h = m; }
          if (l === segments || cp < u16(starts + l * 2)) return false;
          const delta = u16(deltas + l * 2), ptr = offsets + l * 2, offset = u16(ptr);
          if (!offset) return ((cp + delta) & 0xffff) !== 0;
          const glyphPtr = ptr + offset + (cp - u16(starts + l * 2)) * 2;
          bounds(glyphPtr, 2, limit);
          const glyph = u16(glyphPtr);
          return glyph !== 0 && ((glyph + delta) & 0xffff) !== 0;
        };
      } else if (format === 12 || format === 13) {
        bounds(sub, 16, limit);
        const groups = u32(sub + 12), first = sub + 16;
        bounds(first, groups * 12, limit);
        has = cp => {
          let l = 0, h = groups;
          while (l < h) { const m = (l + h) >>> 1; if (u32(first + m * 12 + 4) < cp) l = m + 1; else h = m; }
          if (l === groups) return false;
          const p = first + l * 12, start = u32(p);
          return cp >= start && (format === 13 ? u32(p + 8) : u32(p + 8) + cp - start) !== 0;
        };
      } else {
        const header = format === 0 ? 6 : format === 6 ? 10 : 20;
        bounds(sub, header, limit);
        const start = format === 0 ? 0 : format === 6 ? u16(sub + 6) : u32(sub + 12);
        const count = format === 0 ? 256 : format === 6 ? u16(sub + 8) : u32(sub + 16);
        const width = format === 0 ? 1 : 2;
        bounds(sub + header, count * width, limit);
        has = cp => cp >= start && cp - start < count && (width === 1 ? d.getUint8(sub + header + cp - start) : u16(sub + header + (cp - start) * 2)) !== 0;
      }
      for (const cp of wanted) if (!out.has(cp) && has(cp)) out.add(cp);
    }
    if (!supported) throw new Error('No supported Unicode cmap');
  }
  return out;
}

/** Local Font Access permission is requested only by an explicit UI action. */
export async function requestLocalFontInventory(): Promise<readonly LocalFace[]> {
  const query = typeof window !== 'undefined' ? (window as FontWindow).queryLocalFonts : undefined;
  if (!query) return [];
  try { return await query.call(window); } catch { return []; }
}
function assertScanActive(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

/** A session caches only code-point evidence, not font binaries. Unknown
 * mappings from an incomplete inventory stay uncertain. Refreshing the
 * inventory creates a new session. */
export function createLocalFontCoverageSession(faces: readonly LocalFace[]) {
  const mapped = new Set<number>(), absent = new Set<number>(), uncertain = new Set<number>();
  let checked = 0, unreadable = 0;
  return async (occurrences: readonly CharacterOccurrence[], signal?: AbortSignal): Promise<FontCoverageResult> => {
    assertScanActive(signal);
    const wanted = new Set(occurrences.map(o => o.codePoint));
    if (!wanted.size) return { status: 'complete', missing: [], checked: 0, unreadable: 0, total: 0 };
    if (!faces.length) return { status: 'unavailable', missing: [], checked: 0, unreadable: 0, total: wanted.size };
    const remaining = new Set([...wanted].filter(cp => !mapped.has(cp) && !absent.has(cp) && !uncertain.has(cp)));
    const newPoints = new Set(remaining);
    if (remaining.size) {
      let read = 0, failed = 0;
      for (const face of faces) {
        assertScanActive(signal);
        if (!remaining.size) break;
        try {
          const blob = await face.blob();
          assertScanActive(signal);
          if (blob.size > 64 * 1024 * 1024) throw new Error('Font exceeds scan budget');
          const buffer = await blob.arrayBuffer();
          assertScanActive(signal);
          for (const cp of mappedCodePoints(buffer, remaining)) remaining.delete(cp);
          read++;
        } catch { assertScanActive(signal); failed++; }
        await new Promise<void>(resolve => { setTimeout(resolve, 0); });
      }
      assertScanActive(signal);
      checked = read; unreadable = failed;
      for (const cp of newPoints) {
        if (!remaining.has(cp)) mapped.add(cp);
        else if (failed) uncertain.add(cp);
        else absent.add(cp);
      }
    }
    const incomplete = [...wanted].some(cp => uncertain.has(cp));
    return { status: incomplete ? 'partial' : 'complete',
      missing: occurrences.filter(o => !mapped.has(o.codePoint)), checked, unreadable, total: wanted.size };
  };
}

export async function checkLocalPublicationFontCoverage(occurrences: readonly CharacterOccurrence[], signal?: AbortSignal): Promise<FontCoverageResult> {
  const faces = occurrences.length ? await requestLocalFontInventory() : [];
  return createLocalFontCoverageSession(faces)(occurrences, signal);
}
