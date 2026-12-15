import type { Element as SvgElement } from '@xmldom/xmldom';

const NS = 'http://www.w3.org/2000/svg';
const children = (node: SvgElement) => Array.from(node.childNodes).filter((child): child is SvgElement => child.nodeType === 1);
const only = (node: SvgElement, names: string[]) => Array.from(node.attributes).every(a => names.includes(a.name));

// For an opaque neutral sRGB colour all three components equal its luminance.
function gray(value: string | null): number | undefined {
  if (value === 'white') return 1;
  if (value === 'black') return 0;
  const hex = /^#([\da-f])\1\1$/i.exec(value ?? '')?.[1]?.repeat(2)
    ?? /^#([\da-f]{2})\1\1$/i.exec(value ?? '')?.[1];
  return hex ? parseInt(hex, 16) / 255 : undefined;
}

// To subtract an opaque foreground shape from earlier layers, its nonzero
// and even-odd interiors must agree. Admit explicit even-odd paths, rectangles
// and ellipses drawn as two half-arcs. Never guess for self-crossing paths.
function canInvert(path: SvgElement, d: string): boolean {
  if (!d.startsWith('M')) return false;
  if (path.getAttribute('fill-rule') === 'evenodd') return true;
  const tokens = d.match(/[a-z]|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/gi) ?? [];
  const shape = tokens.map(t => Number.isFinite(Number(t)) ? '#' : t).join('');
  const n = tokens.map(Number);
  if (shape === 'M##H#V#H#Z') return n[1] === n[8];
  if (shape !== 'M##A#######A#######Z') return false;
  return n[4]! > 0 && n[5]! > 0 && n[6] === 0 && n[2] === n[10] && Math.abs(n[1]! - n[9]!) === 2 * n[4]!
    && n[17] === n[1] && n[18] === n[2] && n.slice(4, 9).every((v, i) => v === n[i + 12]);
}

function outline(shape: SvgElement): string | undefined {
  const num = (key: string) => Number(shape.getAttribute(key) ?? 0);
  const base = ['id', 'fill'];
  if (shape.localName === 'path' && only(shape, [...base, 'd', 'fill-rule'])) return shape.getAttribute('d')?.trim();
  if (shape.localName === 'rect' && only(shape, [...base, 'x', 'y', 'width', 'height'])) {
    const x = num('x'), y = num('y'), w = num('width'), h = num('height');
    if ([x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
  }
  if (shape.localName === 'circle' && only(shape, [...base, 'cx', 'cy', 'r'])) {
    const x = num('cx'), y = num('cy'), r = num('r');
    if ([x, y, r].every(Number.isFinite) && r > 0) return `M${x + r} ${y}A${r} ${r} 0 1 0 ${x - r} ${y}A${r} ${r} 0 1 0 ${x + r} ${y}Z`;
  }
  return;
}

// Called only on an isolated, validated copy destined for PDF. Chromium flattens
// luminance masks to images, but retains equivalent alpha masks as PDF forms.
export function projectPdfMasks(root: SvgElement, elements: SvgElement[], ids: Map<string, SvgElement>): boolean {
  const masks = elements.filter(el => el.localName === 'mask' && el.getAttribute('mask-type') !== 'alpha');
  if (!masks.length || masks.length > 16 || elements.some(el => ['style', 'use'].includes(el.localName ?? ''))
      || !only(root, ['xmlns', 'xmlns:xlink', 'x', 'y', 'width', 'height', 'viewBox', 'id', 'preserveAspectRatio'])) return false;
  const doc = root.ownerDocument;
  if (!doc) return false;
  let next = 0;
  const fresh = () => {
    let id: string;
    do { id = 'omi-pdf-' + (++next); } while (ids.has(id));
    return id;
  };
  const ramps = new Map<string, string>();
  function alphaRamp(id: string, defs: SvgElement): string | undefined {
    if (ramps.has(id)) return ramps.get(id);
    const original = ids.get(id);
    if (!original || original.parentNode !== defs || !['linearGradient', 'radialGradient'].includes(original.localName ?? '')
        || !only(original, ['id', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'color-interpolation',
          'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'fx', 'fy', 'fr'])
        || (original.getAttribute('color-interpolation') || 'sRGB') !== 'sRGB') return;
    const gradient = original.cloneNode(true) as SvgElement;
    const stops = children(gradient);
    if (!stops.length) return;
    for (const stop of stops) {
      const alpha = gray(stop.getAttribute('stop-color'));
      if (stop.localName !== 'stop' || alpha === undefined || !only(stop, ['offset', 'stop-color']) || children(stop).length) return;
      stop.setAttribute('stop-color', '#ffffff');
      stop.setAttribute('stop-opacity', String(alpha));
    }
    const name = fresh();
    gradient.setAttribute('id', name);
    defs.appendChild(gradient);
    ramps.set(id, name);
    return name;
  }
  for (const mask of masks) {
    const defs = mask.parentNode as SvgElement;
    if (defs.localName !== 'defs' || defs.parentNode !== root || !only(defs, ['id'])
        || !only(mask, ['id', 'mask-type', 'maskUnits', 'maskContentUnits', 'color-interpolation', 'x', 'y', 'width', 'height'])
        || (mask.getAttribute('mask-type') || 'luminance') !== 'luminance'
        || (mask.getAttribute('color-interpolation') || 'sRGB') !== 'sRGB'
        || mask.getAttribute('maskUnits') !== 'userSpaceOnUse'
        || (mask.getAttribute('maskContentUnits') || 'userSpaceOnUse') !== 'userSpaceOnUse') return false;
    const bounds = ['x', 'y', 'width', 'height'].map(k => Number(mask.getAttribute(k)));
    if (!bounds.every(Number.isFinite) || !(bounds[2]! > 0 && bounds[3]! > 0) || !mask.hasAttribute('x') || !mask.hasAttribute('y')) return false;
    const [x,y,w,h] = bounds;
    const outer = 'M' + x + ' ' + y + 'h' + w + 'v' + h + 'h-' + w + 'Z ';
    const layers = children(mask);
    if (!layers.length || layers.length > 16) return false;
    let previous: SvgElement | undefined;
    for (const path of layers) {
      const d = outline(path), fill = path.getAttribute('fill');
      if (children(path).length || !d || !fill) return false;
      const grayLevel = gray(fill);
      if (grayLevel === undefined) {
        const ref = /^url\(#([^)]+)\)$/.exec(fill)?.[1];
        const ramp = ref && alphaRamp(ref, defs);
        if (!ramp) return false;
        path.setAttribute('fill', 'url(#' + ramp + ')');
      } else {
        path.setAttribute('fill', '#ffffff');
        path.setAttribute('fill-opacity', String(grayLevel));
      }
      if (!previous) { previous = path; continue; }

      // Source-over with an opaque black paint erases the previous luminance.
      // An alpha=0 paint alone would leave it unchanged. Clip the accumulated
      // lower layers before painting the next one, including transparent holes.
      if (path.localName === 'path' && !canInvert(path, d)) return false;
      const clip = doc.createElementNS(NS, 'clipPath'), inverse = doc.createElementNS(NS, 'path');
      const name = fresh();
      clip.setAttribute('id', name);
      inverse.setAttribute('clip-rule', 'evenodd');
      inverse.setAttribute('d', outer + d);
      clip.appendChild(inverse);
      defs.appendChild(clip);
      const group = doc.createElementNS(NS, 'g');
      mask.insertBefore(group, previous);
      previous.setAttribute('clip-path', 'url(#' + name + ')');
      group.appendChild(previous);
      group.appendChild(path);
      previous = group;
    }
    mask.setAttribute('mask-type', 'alpha');
  }
  return true;
}
