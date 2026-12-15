import type { Element as SvgElement } from '@xmldom/xmldom';
import type { parseSvgForPrint } from './svgImageEditing';
import { localBounds, type VectorBounds } from './vectorDocumentEditing';
import { beforePattern, readTile, symbolKey, tileKey, type TileSettings } from './vectorSymbols';

const NS = 'http://www.w3.org/2000/svg';
const geometry = new Set(['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'd']);
const shapes = new Set(['rect', 'circle', 'ellipse', 'polygon', 'polyline', 'path']);
const only = (node: SvgElement, names: string[]) => Array.from(node.attributes).every(a => names.includes(a.name));

// Rotate the four bounds corners back into tile space before choosing rows
// and columns. Large offsets must not cause iterations from the origin.
function grid(box: VectorBounds, tile: TileSettings, width: number, height: number) {
  const rad = tile.angle * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const corners = [box.x, box.x + box.width].flatMap(x => [box.y, box.y + box.height].map(y => ({
    u: ((x - tile.x) * cos + (y - tile.y) * sin) / width,
    v: ((y - tile.y) * cos - (x - tile.x) * sin) / height,
  })));
  const left = Math.floor(Math.min(...corners.map(p => p.u))), top = Math.floor(Math.min(...corners.map(p => p.v)));
  const right = Math.ceil(Math.max(...corners.map(p => p.u))), bottom = Math.ceil(Math.max(...corners.map(p => p.v)));
  if (![left, top, right, bottom].every(Number.isSafeInteger) || left >= right || top >= bottom) return;
  return { left, top, right, bottom, count: (right - left) * (bottom - top) };
}

// Chromium can flatten an entire pattern paint into a low resolution image.
// In the print copy only, repeat a clipped vector cell under a shape clip.
// Leave imported paint servers, CSS-dependent drawings and compositing alone.
export function projectPdfPatterns({ root, elements, ids, presentations, viewBox }: ReturnType<typeof parseSvgForPrint>): boolean {
  if (!elements.some(node => node.localName === 'pattern' && node.getAttribute(tileKey) === '1') ||
      elements.some(node => node.localName === 'style' || node.localName === 'mask')) return false;
  const create = (tag: string) => root.ownerDocument!.createElementNS(NS, tag);
  const referenced = new Set(elements.map(el => el.getAttribute('href') ?? el.getAttributeNS('http://www.w3.org/1999/xlink', 'href')));
  const defs = create('defs');
  let serial = 0, remaining = 2048;
  function define(node: SvgElement) {
    let id: string;
    do { id = 'omi-pdf-tile-' + ++serial; } while (ids.has(id));
    node.setAttribute('id', id);
    defs.appendChild(node);
    return '#' + id;
  }
  function clip(node: SvgElement) {
    const path = create('clipPath');
    path.appendChild(node);
    return 'url(' + define(path) + ')';
  }
  function composited(paint: Record<string, string>) {
    return ['filter', 'clip-path', 'mask'].some(name => (paint[name] ?? 'none') !== 'none');
  }
  function plainParents(node: SvgElement) {
    for (let p = node.parentNode as SvgElement; p !== root; p = p.parentNode as SvgElement) {
      if (p.localName !== 'g' || composited(presentations.get(p)!)) return false;
    }
    return true;
  }
  if (composited(presentations.get(root)!)) return false;
  for (const shape of elements) {
    if (!shapes.has(shape.localName!) || !shape.hasAttribute(beforePattern) || !plainParents(shape) ||
        referenced.has('#' + shape.getAttribute('id'))) continue;
    const paint = presentations.get(shape)!;
    const ref = /^url\(#([^)]+)\)$/.exec(paint.fill)?.[1];
    const pattern = ref && ids.get(ref);
    if (!pattern || !only(pattern, ['id', tileKey, 'patternUnits', 'patternContentUnits', 'width', 'height', 'patternTransform']) ||
        pattern.getAttribute('patternContentUnits') !== 'userSpaceOnUse') continue;
    const tile = readTile(pattern);
    if (!tile) continue;
    const symbol = ids.get(tile.symbol);
    if (symbol?.localName !== 'symbol' || !symbol.hasAttribute(symbolKey)) continue;
    const motif = pattern.firstChild as SvgElement;
    if (motif.childNodes.length || !only(motif, ['id', 'href', 'width', 'height', 'style']) ||
        paint.visibility !== 'visible' || paint.display === 'none' || composited(paint) ||
        (paint['mix-blend-mode'] ?? 'normal') !== 'normal' || paint['paint-order'] !== 'normal' ||
        (paint.opacity ?? '1') !== '1' || (paint['transform-origin'] ?? '0 0') !== '0 0' || (paint['transform-box'] ?? 'view-box') !== 'view-box') continue;
    const box = localBounds(shape, viewBox);
    if (!box || !box.width || !box.height) continue;
    const width = Number(pattern.getAttribute('width')), height = Number(pattern.getAttribute('height'));
    const range = grid(box, tile, width, height);
    if (!range || range.count > remaining) continue;
    remaining -= range.count;

    const outline = create(shape.localName!);
    for (const a of Array.from(shape.attributes)) if (geometry.has(a.name)) outline.setAttribute(a.name, a.value);
    outline.setAttribute('clip-rule', paint['fill-rule']);
    const layer = create('g');
    if (paint.transform && paint.transform !== 'none') layer.setAttribute('transform', paint.transform);
    layer.setAttribute('clip-path', clip(outline));
    layer.setAttribute('opacity', paint['fill-opacity']);
    const lattice = create('g');
    lattice.setAttribute('transform', pattern.getAttribute('patternTransform')!);
    layer.appendChild(lattice);

    // Clip the cell as well: strokes and objects outside the symbol viewBox
    // must not bleed across the repetition boundary or into adjacent cells.
    const rect = create('rect');
    rect.setAttribute('width', String(width));
    rect.setAttribute('height', String(height));
    const cell = create('g'), instance = motif.cloneNode(false) as SvgElement;
    instance.removeAttribute('id');
    cell.setAttribute('clip-path', clip(rect));
    cell.appendChild(instance);
    const href = define(cell);
    for (let row = range.top; row < range.bottom; row++) for (let col = range.left; col < range.right; col++) {
      const use = create('use');
      use.setAttribute('href', href);
      use.setAttribute('x', String(col * width));
      use.setAttribute('y', String(row * height));
      lattice.appendChild(use);
    }
    // Preserve the stroke, markers, and original stacking order.
    shape.parentNode!.insertBefore(layer, shape);
    shape.setAttribute('fill', 'none');
    const style = (shape.getAttribute('style') ?? '').split(';').filter(part => !/^\s*fill\s*:/i.test(part));
    shape.setAttribute('style', [...style, 'fill:none !important'].join(';'));
    shape.removeAttribute(beforePattern);
  }
  if (!defs.firstChild) return false;
  root.appendChild(defs);
  return true;
}
