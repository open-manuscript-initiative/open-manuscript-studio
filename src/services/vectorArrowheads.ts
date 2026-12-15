import type { Element as XmlElement } from '@xmldom/xmldom';
import { ImageEditingError } from '../model/imageEditing';
import { solidRgb } from '../model/publicationSwatches';

export const arrowKinds = ['triangle', 'open', 'diamond', 'dot'] as const;
export type ArrowKind = typeof arrowKinds[number];
export type ArrowEnd = 'start' | 'end';
export type ArrowChoice = ArrowKind | 'none' | 'keep';
export interface ArrowSettings { start: ArrowChoice; end: ArrowChoice; size: number }
export interface ArrowInfo { kind: ArrowKind; size: number }
const SVG = 'http://www.w3.org/2000/svg';
const key = 'data-omi-arrow';
const paths: Record<ArrowKind, string> = {
  triangle: 'M1 1 L9 5 L1 9 Z',
  open: 'M1 1 L9 5 L1 9',
  diamond: 'M1 5 L5 1 L9 5 L5 9 Z',
  dot: 'M1 5 A4 4 0 1 0 9 5 A4 4 0 1 0 1 5 Z',
};
const validSize = (size: number) => Number.isFinite(size) && size >= 1 && size <= 30;

export function markerId(value?: string) {
  return value && /^url\(\s*['"]?#([\w.:-]+)['"]?\s*\)$/.exec(value)?.[1];
}

export function arrowInfo(marker: XmlElement | undefined, side: ArrowEnd): ArrowInfo | undefined {
  if (marker?.localName !== 'marker') return;
  const [end, kind, width] = (marker.getAttribute(key) ?? '').split(' ');
  const size = Number(width);
  if (side === end && arrowKinds.includes(kind as ArrowKind) && validSize(size)) return { kind: kind as ArrowKind, size };
}

export function arrowColor(attributes: Record<string, string>) {
  return solidRgb(attributes.stroke?.toLowerCase() === 'currentcolor' ? attributes.color : attributes.stroke);
}

/** Definitions are immutable. Reuse an identical editor marker or allocate a
 * fresh one, so colouring a copy can never change another object's arrow. */
export function createArrow(root: XmlElement, side: ArrowEnd, { kind, size }: ArrowInfo,
  rgb: string, alpha: string, allocate: (stem: string) => string): string {
  if (!arrowKinds.includes(kind) || !validSize(size) || !/^#[a-f0-9]{6}$/i.test(rgb)) {
    throw new ImageEditingError('invalid-source', 'Invalid arrowhead.');
  }
  const opacity = alpha.endsWith('%') ? Number(alpha.slice(0, -1)) / 100 : Number(alpha);
  if (!Number.isFinite(opacity)) throw new ImageEditingError('unsupported-source', 'Choose a numeric stroke opacity.');
  const document = root.ownerDocument!;
  const descriptor = [side, kind, size, rgb, opacity].join(' ');
  const marker = document.createElementNS(SVG, 'marker');
  const shape = document.createElementNS(SVG, 'path');
  // Cover round and square stroke caps. An arrow tip exactly at the end of
  // a thick line would leave a rounded stub sticking out through the point.
  const anchor = kind === 'triangle' ? 9 - Math.min(4, 12 / size) : kind === 'open' ? 9 : 5;
  const properties = { [key]: descriptor, markerUnits: 'strokeWidth', markerWidth: String(size), markerHeight: String(size),
    viewBox: '0 0 10 10', refX: String(side === 'start' ? 10 - anchor : anchor), refY: '5', orient: 'auto' };
  const paint = {
    fill: kind === 'open' ? 'none' : rgb, stroke: kind === 'open' ? rgb : 'none',
    'stroke-width': '1.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': 'none',
    opacity: String(Math.max(0, Math.min(1, opacity))), 'fill-opacity': '1', 'stroke-opacity': '1',
    'marker-start': 'none', 'marker-mid': 'none', 'marker-end': 'none',
    transform: side === 'start' ? 'matrix(-1,0,0,1,10,0)' : 'matrix(1,0,0,1,0,0)',
  };
  const path = { d: paths[kind], ...paint, style: Object.entries(paint).map(([k, v]) => k + ':' + v + ' !important').join(';') };
  const matches = (node: XmlElement, expected: Record<string, string>) =>
    Array.from(node.attributes).every(a => a.name === 'id' || expected[a.name] === a.value) &&
    Object.entries(expected).every(([name, value]) => node.getAttribute(name) === value);
  let defs = Array.from(root.childNodes).find(node => node.nodeType === 1 && (node as XmlElement).localName === 'defs'
    && (node as XmlElement).getAttribute('data-omi-arrows') === '1') as XmlElement | undefined;
  if (!defs) {
    defs = document.createElementNS(SVG, 'defs');
    defs.setAttribute('data-omi-arrows', '1');
    root.appendChild(defs);
  }
  for (const child of Array.from(defs.childNodes)) {
    const item = child as XmlElement;
    if (item.localName !== 'marker' || !item.getAttribute('id') || item.getAttribute(key) !== descriptor ||
        !matches(item, properties) || item.childNodes.length !== 1) continue;
    const glyph = item.firstChild as XmlElement;
    if (glyph?.localName === 'path' && matches(glyph, path) && !glyph.childNodes.length) return item.getAttribute('id')!;
  }
  const id = allocate('omi-arrow');
  marker.setAttribute('id', id);
  // Give the glyph its editing identity up front. Inspection would otherwise
  // synthesize one only in the isolated preview, after the draft was recorded.
  shape.setAttribute('id', allocate('omi-arrow-glyph'));
  for (const [name, value] of Object.entries(properties)) marker.setAttribute(name, value);
  for (const [name, value] of Object.entries(path)) shape.setAttribute(name, value);
  marker.appendChild(shape);
  defs.appendChild(marker);
  return id;
}

/** A colour change may supersede a marker many times. Keep referenced glyphs
 * (including links in CSS and retained metadata), even when their parent is
 * no longer used directly by the edited line. Never prune imported defs. */
export function pruneArrowheads(root: XmlElement) {
  const groups = Array.from(root.getElementsByTagNameNS(SVG, 'defs')).filter(node =>
    node.parentNode === root && node.getAttribute('data-omi-arrows') === '1');
  if (!groups.length) return;
  const used = new Set<string>();
  const collect = (value: string) => {
    for (const match of value.matchAll(/#([\w.:-]+)/g)) used.add(match[1]!);
  };
  for (const node of [root, ...Array.from(root.getElementsByTagName('*'))]) {
    if (node.localName === 'style') collect(node.textContent ?? '');
    for (const attr of Array.from(node.attributes)) if (attr.value.includes('#')) collect(attr.value);
  }
  for (const defs of groups) {
    for (const marker of Array.from(defs.getElementsByTagNameNS(SVG, 'marker'))) {
      const id = marker.getAttribute('id') ?? '';
      if (marker.parentNode !== defs || !marker.hasAttribute(key) || !/^omi-arrow-\d+$/.test(id) || used.has(id) ||
          marker.childNodes.length !== 1 || (marker.firstChild as XmlElement)?.localName !== 'path' ||
          used.has((marker.firstChild as XmlElement).getAttribute('id') ?? '')) continue;
      defs.removeChild(marker);
    }
    if (!defs.childNodes.length && defs.attributes.length === 1) root.removeChild(defs);
  }
}
