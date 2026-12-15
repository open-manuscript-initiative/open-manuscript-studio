import type { Element as XmlElement } from '@xmldom/xmldom';
import { ImageEditingError } from '../model/imageEditing';
import type { VectorBounds } from './vectorDocumentEditing';

export interface ArtworkSymbol extends VectorBounds {
  id: string; name: string; managed: boolean; referenced: boolean;
}
export interface TileSettings {
  symbol: string; width: number; gapX: number; gapY: number; x: number; y: number; angle: number;
}
export type LibraryEdit =
  | { type: 'symbol-save'; ids: string[]; name: string; replace?: string }
  | { type: 'symbol-rename'; symbol: string; name: string }
  | { type: 'symbol-delete'; symbol: string }
  | { type: 'symbol-place'; symbol: string; parentId?: string }
  | { type: 'symbol-detach'; id: string }
  | { type: 'pattern'; id: string; tile: TileSettings | null };

const SVG = 'http://www.w3.org/2000/svg';
export const tileKey = 'data-omi-tile';
export const symbolKey = 'data-omi-symbol';
export const beforePattern = 'data-omi-before-pattern';
export const localHref = (node: XmlElement) =>
  (node.getAttribute('href') ?? node.getAttributeNS('http://www.w3.org/1999/xlink', 'href'))?.replace(/^#/, '');

export function readLibrary(root: XmlElement, references: Set<string>) {
  const library: ArtworkSymbol[] = [];
  for (const node of Array.from(root.getElementsByTagNameNS(SVG, 'symbol'))) {
    const id = node.getAttribute('id');
    if (!id || (node.parentNode as XmlElement)?.localName !== 'defs' || node.parentNode?.parentNode !== root) continue;
    const box = (node.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
    if (box.length !== 4 || !box.every(Number.isFinite)) continue;
    const [x, y, width, height] = box;
    if (width <= 0 || height <= 0) continue;
    const label = node.getAttribute(symbolKey);
    const managed = !!label && node.getAttribute('preserveAspectRatio') === 'none';
    library.push({ id, name: label?.slice(0, 120) || id, x, y, width, height, managed, referenced: references.has(id) });
  }
  return library;
}

export function libraryDefs(root: XmlElement): XmlElement {
  const existing = Array.from(root.childNodes).find(node => node.nodeType === 1 &&
    (node as XmlElement).localName === 'defs' && (node as XmlElement).getAttribute('data-omi-library') === '1');
  if (existing) return existing as XmlElement;
  const defs = root.ownerDocument!.createElementNS(SVG, 'defs');
  defs.setAttribute('data-omi-library', '1');
  root.appendChild(defs);
  return defs;
}

export function symbolUse(root: XmlElement, id: string, symbol: string, width: number, height: number) {
  const node = root.ownerDocument!.createElementNS(SVG, 'use');
  node.setAttribute('id', id);
  node.setAttribute('href', '#' + symbol);
  node.setAttribute('width', String(width));
  node.setAttribute('height', String(height));
  node.setAttribute('style', 'opacity:1 !important;display:inline !important;visibility:visible !important;' +
    'transform:none !important;filter:none !important;clip-path:none !important;mask:none !important;' +
    'mix-blend-mode:normal !important;isolation:auto !important');
  return node;
}

function validTile(tile: TileSettings) {
  return [tile.width, tile.gapX, tile.gapY, tile.x, tile.y, tile.angle].every(n => Number.isFinite(n) && Math.abs(n) <= 1_000_000) &&
    tile.width > 0 && tile.gapX >= 0 && tile.gapY >= 0 && Math.abs(tile.angle) <= 360;
}

export function createTile(root: XmlElement, symbol: ArtworkSymbol, tile: TileSettings, allocate: (stem: string) => string) {
  if (!validTile(tile)) throw new ImageEditingError('invalid-source', 'Check the pattern size, spacing and rotation.');
  const height = tile.width * symbol.height / symbol.width;
  const pattern = root.ownerDocument!.createElementNS(SVG, 'pattern'), id = allocate('omi-tile');
  pattern.setAttribute('id', id); pattern.setAttribute(tileKey, '1');
  pattern.setAttribute('patternUnits', 'userSpaceOnUse');
  pattern.setAttribute('patternContentUnits', 'userSpaceOnUse');
  pattern.setAttribute('width', String(tile.width + tile.gapX));
  pattern.setAttribute('height', String(height + tile.gapY));
  pattern.setAttribute('patternTransform', 'translate(' + tile.x + ' ' + tile.y + ') rotate(' + tile.angle + ')');
  pattern.appendChild(symbolUse(root, allocate('omi-motif'), symbol.id, tile.width, height));
  libraryDefs(root).appendChild(pattern);
  return 'url(#' + id + ')';
}

export function readTile(node?: XmlElement): TileSettings | undefined {
  if (node?.localName !== 'pattern' || node.getAttribute(tileKey) !== '1' || node.childNodes.length !== 1 ||
      node.getAttribute('patternUnits') !== 'userSpaceOnUse') return;
  const motif = node.firstChild as XmlElement;
  const symbol = motif.localName === 'use' && localHref(motif);
  const position = /^translate\((\S+) (\S+)\) rotate\((\S+)\)$/.exec(node.getAttribute('patternTransform') ?? '');
  if (!position || !symbol) return;
  const width = Number(motif.getAttribute('width')), height = Number(motif.getAttribute('height'));
  if (!(height > 0) || !Number.isFinite(height)) return;
  const gap = (n: number) => Number(n.toPrecision(12));
  const tile = { symbol, width, gapX: gap(Number(node.getAttribute('width')) - width),
    gapY: gap(Number(node.getAttribute('height')) - height), x: Number(position[1]), y: Number(position[2]), angle: Number(position[3]) };
  return validTile(tile) ? tile : undefined;
}

export function pruneTiles(root: XmlElement, references: Set<string>) {
  let removed = false;
  for (const node of Array.from(root.getElementsByTagNameNS(SVG, 'pattern'))) {
    const parent = node.parentNode as XmlElement;
    if (parent.localName !== 'defs' || parent.parentNode !== root || !readTile(node) ||
        !/^omi-tile-\d+(?:-copy-\d+)*$/.test(node.getAttribute('id') ?? '') ||
        references.has(node.getAttribute('id')!) || references.has((node.firstChild as XmlElement).getAttribute('id') ?? '')) continue;
    parent.removeChild(node);
    removed = true;
  }
  return removed;
}
