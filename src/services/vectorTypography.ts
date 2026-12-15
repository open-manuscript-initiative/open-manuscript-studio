import type { Element as XmlElement } from '@xmldom/xmldom';
import { ImageEditingError } from '../model/imageEditing';
import { VECTOR_FONT_MAX_GLYPHS, type LetterPosition } from './vectorFontOutlineProtocol';

export interface LetterLayout {
  characters: string[];
  positions: LetterPosition[];
}
export const OUTLINE_LAYOUT = 'data-omi-outline-layout';
const fields = ['x', 'y', 'dx', 'dy', 'rotate'] as const;
const factors: Record<string, number> = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
const finite = (value: number) => Number.isFinite(value) && Math.abs(value) <= 1_000_000;
const clean = (value: number) => String(Number(value.toPrecision(12)));

function unsupported(): never {
  throw new ImageEditingError('unsupported-source', 'Use a single horizontal text run with absolute character positions.');
}

export function textLengthInUnits(value: string, fallback = 0): number {
  if (value === 'normal' || value === '') return fallback;
  const match = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(px|pt|pc|mm|cm|in)?$/i.exec(value.trim());
  if (!match) unsupported();
  const amount = Number(match[1]) * (match[2] ? factors[match[2].toLowerCase()]! : 1);
  if (!finite(amount)) unsupported();
  return amount;
}

function numbers(value: string | null, angle = false): number[] {
  if (value === null) return [];
  if (!value.trim() || value.length > 4096) unsupported();
  const tokens = value.trim().split(/\s*,\s*|\s+/);
  if (tokens.length > VECTOR_FONT_MAX_GLYPHS) unsupported();
  return tokens.map(token => {
    if (!token || token === 'normal' || (angle && !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(token))) unsupported();
    return textLengthInUnits(token);
  });
}

export function visibleText(element: XmlElement, text: string) {
  const normalized = text.replace(/[\t\r\n]/g, ' ');
  for (let ancestor: XmlElement | null = element; ancestor; ancestor = ancestor.parentNode?.nodeType === 1 ? ancestor.parentNode as XmlElement : null) {
    const space = ancestor.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'space');
    if (space !== null) {
      if (space === 'preserve') return normalized;
      break;
    }
  }
  return normalized.replace(/^ +| +$/g, '').replace(/ +/g, ' ');
}

/** SVG dy is cumulative, while the inspector edits one baseline at a time.
 * An omitted rotation repeats the final angle, unlike omitted dx and dy. */
export function readLetterLayout(element: XmlElement, text: string): LetterLayout {
  const characters = [...text.normalize('NFC')];
  if (!characters.length || characters.length > VECTOR_FONT_MAX_GLYPHS) unsupported();
  const dx = numbers(element.getAttribute('dx')), dy = numbers(element.getAttribute('dy'));
  const rotate = numbers(element.getAttribute('rotate'), true);
  if (Math.max(dx.length, dy.length, rotate.length) > 1 && text.normalize('NFC') !== text) unsupported();
  let rise = 0;
  const positions = characters.map((_, i) => {
    rise -= dy[i] ?? 0;
    if (!finite(rise)) unsupported();
    return { dx: dx[i] ?? 0, rise, angle: rotate[i] ?? rotate.at(-1) ?? 0 };
  });
  return { characters, positions };
}

export function editableLetters(element: XmlElement, text: string, resolved: Record<string, string>): LetterLayout | undefined {
  if (element.localName !== 'text' || !text || text.length > 1024 ||
      !['horizontal-tb', 'lr', 'lr-tb'].includes(resolved['writing-mode'] ?? 'horizontal-tb') ||
      (resolved.direction ?? 'ltr') !== 'ltr' || element.hasAttribute('textLength') || element.hasAttribute('lengthAdjust') ||
      Array.from(element.childNodes).some(node => node.nodeType === 1 && !['title', 'desc'].includes((node as XmlElement).localName ?? ''))) return;
  const run = visibleText(element, text);
  // Do not assign arbitrary offsets inside joined scripts, surrogate pairs or combining sequences.
  if (!/^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}\p{P}\p{Zs}\p{Sc}\p{Sm}]+$/u.test(run) ||
      run.length !== [...run].length || run !== run.normalize('NFC')) return;
  try {
    if (numbers(element.getAttribute('x')).length > 1 || numbers(element.getAttribute('y')).length > 1) return;
    return readLetterLayout(element, run);
  } catch { return; }
}

export function setLetterPosition(element: XmlElement, layout: LetterLayout, index: number, position: LetterPosition | null) {
  if (!Number.isInteger(index) || !layout.positions[index]) unsupported();
  const { positions } = layout;
  if (position === null) {
    for (const name of ['dx', 'dy', 'rotate']) element.removeAttribute(name);
    return;
  }
  if (![position.dx, position.rise, position.angle].every(finite)) unsupported();
  const next = positions.map((p, i) => i === index ? position : p);
  const write = (key: string, values: number[]) => {
    if (values.every(value => value === 0)) { element.removeAttribute(key); return; }
    // A final zero angle must be written, even when later angles are zero.
    while (values.length > 1 && values.at(-1) === (key === 'rotate' ? values.at(-2) : 0)) values.pop();
    const raw = values.map(clean).join(' ');
    if (raw.length > 4096 || !values.every(finite)) unsupported();
    element.setAttribute(key, raw);
  };
  write('dx', next.map(p => p.dx));
  write('dy', next.map((p, i) => (next[i - 1]?.rise ?? 0) - p.rise));
  write('rotate', next.map(p => p.angle));
}

export function saveOutlineLayout(element: XmlElement, group: XmlElement) {
  group.setAttribute(OUTLINE_LAYOUT, '1');
  for (const key of fields) {
    const value = element.getAttribute(key);
    if (value !== null) group.setAttribute('data-omi-outline-' + key, value);
  }
}

/** Rebuild only text, numeric coordinates and accessible labels. Never
 * deserialize markup or declarations from editor metadata. */
export function restoreOutlinedText(group: XmlElement) {
  const source = group.getAttribute('data-omi-source-text');
  if (group.localName !== 'g' || group.getAttribute(OUTLINE_LAYOUT) !== '1' || !source || source.length > 4096) unsupported();
  const document = group.ownerDocument!;
  const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  let count = 0;
  for (const child of Array.from(group.childNodes)) {
    if (child.nodeType === 3 && !child.textContent?.trim()) continue;
    if (child.nodeType !== 1) unsupported();
    const node = child as XmlElement;
    if (node.localName === 'title' && node.getAttribute('data-omi-outline-title') === '1' && node.textContent === source) continue;
    if (node.localName === 'title' || node.localName === 'desc') text.appendChild(node.cloneNode(true));
    else if (node.localName === 'path' && node.hasAttribute('data-omi-glyph-index') && !node.childNodes.length) count++;
    else unsupported();
  }
  if (!count || count > VECTOR_FONT_MAX_GLYPHS) unsupported();
  for (const attr of Array.from(group.attributes)) {
    if (attr.name.startsWith('data-omi-outline-') || ['data-omi-source-text', 'data-omi-font-family', 'data-omi-font-file',
      'data-omi-vector-layer', ...fields].includes(attr.name)) continue;
    text.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
  }
  for (const key of fields) {
    const value = group.getAttribute('data-omi-outline-' + key);
    if (value === null) continue;
    const values = numbers(value, key === 'rotate');
    if ((key === 'x' || key === 'y') && values.length !== 1) unsupported();
    text.setAttribute(key, value);
  }
  text.appendChild(document.createTextNode(source));
  group.parentNode!.replaceChild(text, group);
}

/** Estimate the selection bounds before a local font has been supplied.
 * Rotate each box around the same baseline origin used by the outline worker. */
export function letterBounds(layout: LetterLayout, x: number, y: number, size: number, anchor: string,
  attributes: Record<string, string>) {
  let tracking = 0, word = 0;
  try {
    tracking = textLengthInUnits(attributes['letter-spacing'] ?? '');
    word = textLengthInUnits(attributes['word-spacing'] ?? '');
  } catch { /* Relative spacing still uses the default selection estimate. */ }
  const glyph = size * .6;
  const advance = layout.characters.reduce((sum, character, i) => sum + glyph +
    (i ? tracking + layout.positions[i]!.dx : 0) + (character === ' ' || character === '\u00a0' ? word : 0), 0);
  let pen = x - (anchor === 'middle' ? advance / 2 : anchor === 'end' ? advance : 0);
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [i, position] of layout.positions.entries()) {
    pen += position.dx;
    const r = position.angle * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
    for (const a of [0, glyph]) for (const b of [-size, size * .2]) {
      const px = pen + a * cos - b * sin, py = y - position.rise + a * sin + b * cos;
      left = Math.min(left, px); top = Math.min(top, py);
      right = Math.max(right, px); bottom = Math.max(bottom, py);
    }
    const character = layout.characters[i];
    pen += glyph + tracking + (character === ' ' || character === '\u00a0' ? word : 0);
  }
  return { x: left, y: top, width: Math.max(1, right - left), height: bottom - top };
}
