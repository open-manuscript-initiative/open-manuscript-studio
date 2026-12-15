import type { Element as XmlElement } from '@xmldom/xmldom';
import { ImageEditingError } from '../model/imageEditing';
import { solidRgb } from '../model/publicationSwatches';
import type { VectorBounds } from './vectorDocumentEditing';

export const blendModes = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
  'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion',
  'hue', 'saturation', 'color', 'luminosity'] as const;
export type BlendMode = typeof blendModes[number];
export interface DropShadow { x: number; y: number; blur: number; color: string; opacity: number }
export interface FilterSettings { blur: number; shadow?: DropShadow }
export interface GraphicEffects {
  // A missing property leaves that part of the cascade untouched. An empty
  // filter stack explicitly detaches the filter from this element.
  filter?: FilterSettings;
  blend?: BlendMode;
  isolate?: boolean;
}

const SVG = 'http://www.w3.org/2000/svg';
const owned = 'data-omi-effects';
const between = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max;
const deviation = (n: number) => between(n, 0, 128);
function valid(settings: FilterSettings): boolean {
  const { blur, shadow } = settings;
  return deviation(blur) && (shadow === undefined || !!shadow && between(shadow.x, -10000, 10000) &&
    between(shadow.y, -10000, 10000) && deviation(shadow.blur) && between(shadow.opacity, 0, 1) &&
    typeof shadow.color === 'string' && /^#[\da-f]{6}$/i.test(shadow.color));
}

function numeric(element: XmlElement, name: string, fallback: number) {
  const raw = element.getAttribute(name);
  if (raw === null) return fallback;
  return /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(raw.trim()) ? Number(raw) : NaN;
}

/** Read the actual primitives, not cached settings. Arbitrary filter graphs,
 * anisotropic blur and inputs other than the preceding image stay opaque. */
export function readFilter(filter: XmlElement | undefined, css: boolean,
  presentations: Record<string, Record<string, string>>): FilterSettings | undefined {
  if (filter?.localName !== 'filter' || (filter.getAttribute('primitiveUnits') ?? 'userSpaceOnUse') !== 'userSpaceOnUse' ||
      Array.from(filter.attributes).some(a => a.localName === 'href')) return;
  const nodes = Array.from(filter.childNodes).filter(node => node.nodeType === 1) as XmlElement[];
  if (!nodes.length || nodes.length > 2) return;
  const settings: FilterSettings = { blur: 0 };
  for (const [i, node] of nodes.entries()) {
    if (node.childNodes.length || ['x', 'y', 'width', 'height', 'edgeMode'].some(a => node.hasAttribute(a)) ||
        (node.hasAttribute('in') && node.getAttribute('in') !== (i ? nodes[0]!.getAttribute('result') : 'SourceGraphic'))) return;
    if (i === 0 && node.localName === 'feGaussianBlur') settings.blur = numeric(node, 'stdDeviation', 0);
    else if (node.localName === 'feDropShadow' && i === nodes.length - 1) {
      const props = presentations[node.getAttribute('id') ?? ''];
      // Unidentified imported primitives can have their own CSS cascade.
      if (!props && (css || node.hasAttribute('style'))) return;
      const paint = props?.['flood-color'] ?? node.getAttribute('flood-color') ?? '#000000';
      const color = paint === 'black' ? '#000000' : solidRgb(paint);
      if (!color) return;
      settings.shadow = { x: numeric(node, 'dx', 2), y: numeric(node, 'dy', 2), blur: numeric(node, 'stdDeviation', 2),
        opacity: Number(props?.['flood-opacity'] ?? node.getAttribute('flood-opacity') ?? 1), color };
    } else return;
  }
  return valid(settings) ? settings : undefined;
}

// Use a relative region where possible so editing geometry keeps the effect
// attached. A horizontal or vertical line has no object bounding box in SVG.
// Use local coordinates for these and for halos larger than the allowed 4× box.
function region(box: VectorBounds, settings: FilterSettings, stroke: number) {
  const { blur, shadow } = settings;
  const margin = 1 + stroke + 3.5 * (blur + (shadow?.blur ?? 0));
  const padX = margin + Math.abs(shadow?.x ?? 0), padY = margin + Math.abs(shadow?.y ?? 0);
  const x = Math.max(.15, padX / box.width), y = Math.max(.15, padY / box.height);
  if (x <= 1.5 && y <= 1.5) return { filterUnits: 'objectBoundingBox', x: -x, y: -y, width: 1 + 2 * x, height: 1 + 2 * y };
  return { filterUnits: 'userSpaceOnUse', x: box.x - padX, y: box.y - padY,
    width: box.width + 2 * padX, height: box.height + 2 * padY };
}

/** Each replacement owns a new definition. A copied or locked object may
 * still be using the original, including through a stylesheet reference. */
export function effectProperties(root: XmlElement, settings: GraphicEffects, box: VectorBounds, stroke: number,
  allocate: (stem: string) => string) {
  const values: Record<string, string> = {};
  if (!settings || (settings.filter !== undefined && (!settings.filter || !valid(settings.filter))) ||
      (settings.blend !== undefined && !blendModes.includes(settings.blend)) ||
      (settings.isolate !== undefined && typeof settings.isolate !== 'boolean')) {
    throw new ImageEditingError('invalid-source', 'Invalid graphic effect.');
  }
  if (settings.blend !== undefined) values['mix-blend-mode'] = settings.blend;
  if (settings.isolate !== undefined) values.isolation = settings.isolate ? 'isolate' : 'auto';
  if (!settings.filter) return values;
  const { blur, shadow } = settings.filter;
  if (!blur && !shadow) return { ...values, filter: 'none' };
  const make = (name: string, attrs: Record<string, string | number>) => {
    const node = root.ownerDocument!.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  };
  let defs = Array.from(root.childNodes).find(node => node.nodeType === 1 && (node as XmlElement).localName === 'defs' &&
    (node as XmlElement).getAttribute(owned) === '1') as XmlElement | undefined;
  if (!defs) { defs = make('defs', { [owned]: '1' }); root.appendChild(defs); }
  const id = allocate('omi-fx');
  const filter = make('filter', { id, [owned]: '1', primitiveUnits: 'userSpaceOnUse', ...region(box, settings.filter, stroke) });
  defs.appendChild(filter);
  const rgb = 'color-interpolation-filters:sRGB !important';
  if (blur) filter.appendChild(make('feGaussianBlur', { stdDeviation: blur, style: rgb }));
  if (shadow) filter.appendChild(make('feDropShadow', {
    id: allocate('omi-shadow'), dx: shadow.x, dy: shadow.y, stdDeviation: shadow.blur,
    'flood-color': shadow.color, 'flood-opacity': shadow.opacity,
    style: rgb + ';flood-color:' + shadow.color + ' !important;flood-opacity:' + shadow.opacity + ' !important',
  }));
  return { ...values, filter: 'url(#' + id + ')' };
}

export function pruneEffects(root: XmlElement, referenced: Set<string>) {
  for (const node of Array.from(root.getElementsByTagNameNS(SVG, 'filter'))) {
    const definitions = node.parentNode as XmlElement;
    if (node.getAttribute(owned) !== '1' || definitions.localName !== 'defs' || definitions.parentNode !== root ||
        !/^omi-fx-\d+(?:-copy-\d+)*$/.test(node.getAttribute('id') ?? '') || referenced.has(node.getAttribute('id') ?? '') ||
        Array.from(node.childNodes).some(child => child.nodeType !== 1 ||
          !['feGaussianBlur', 'feDropShadow'].includes((child as XmlElement).localName ?? '') ||
          child.childNodes.length || referenced.has((child as XmlElement).getAttribute('id') ?? ''))) continue;
    definitions.removeChild(node);
    if (!definitions.childNodes.length && definitions.attributes.length === 1 && definitions.getAttribute(owned) === '1')
      root.removeChild(definitions);
  }
}
