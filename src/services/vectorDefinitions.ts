import { DOMParser, XMLSerializer, type Document as XmlDocument, type Element as XmlElement } from '@xmldom/xmldom';
import { MAX_EFFECT_CANVAS_SEGMENTS, translatedEffectPath } from './vectorEffectGeometry';
import { ImageEditingError } from '../model/imageEditing';
import {
  applyVectorDocumentEdit, assertVectorElementsEditable, inspectVectorDocument, invertVectorMatrix,
  multiplyVectorMatrices, ownTransform, parseVectorTransform, readVectorPath, reverseVectorPath, serializeVectorPath, type VectorElementInfo, type VectorMatrix,
} from './vectorDocumentEditing';
import { beforePattern, pruneTiles } from './vectorSymbols';
import { inspectSvgImage, resolveSvgPresentations, SVG_IMAGE_MAX_SOURCE_BYTES } from './svgImageEditing';

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const serializer = new XMLSerializer();
const MAX_STOPS = 32, MAX_TARGETS = 32, MAX_DEFINITIONS = 256;
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline']);
const LAYOUT = ['x', 'y', 'dx', 'dy'] as const;
const PAINT = ['color', 'fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'paint-order', 'clip-rule', 'color-interpolation', 'color-interpolation-filters', 'visibility',
  'shape-rendering', 'vector-effect'];
const TEXT_PAINT = [...PAINT, 'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant',
  'font-stretch', 'font-size-adjust', 'kerning', 'letter-spacing', 'word-spacing', 'text-anchor',
  'dominant-baseline', 'alignment-baseline', 'baseline-shift', 'direction', 'unicode-bidi', 'writing-mode',
  'text-decoration', 'text-rendering'];
const COLORS = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgrey darkgreen darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray grey green greenyellow honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgrey lightgreen lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato transparent turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '));

export type VectorGradientCoordinate = number | string;
export interface VectorGradientStop { offset: number; color: string; opacity: number }
interface GradientBase {
  units: 'objectBoundingBox' | 'userSpaceOnUse';
  spread: 'pad' | 'reflect' | 'repeat';
  transform: string;
  stops: VectorGradientStop[];
}
export type VectorGradient =
  | (GradientBase & { kind: 'linear'; x1: VectorGradientCoordinate; y1: VectorGradientCoordinate; x2: VectorGradientCoordinate; y2: VectorGradientCoordinate })
  | (GradientBase & { kind: 'radial'; cx: VectorGradientCoordinate; cy: VectorGradientCoordinate; r: VectorGradientCoordinate; fx: VectorGradientCoordinate; fy: VectorGradientCoordinate; fr: VectorGradientCoordinate });
export interface VectorMaskSettings { mode: 'alpha' | 'luminance'; x: number; y: number; width: number; height: number }
export interface VectorTextPathSettings { startOffset: number; offsetUnit: 'percent' | 'distance'; anchor: 'start' | 'middle' | 'end' }
export type VectorDefinitionEdit =
  | { type: 'gradient'; ids: readonly string[]; paint: 'fill' | 'stroke'; gradient: VectorGradient }
  | { type: 'clip' | 'mask'; ids: readonly string[]; sourceId: string; settings?: VectorMaskSettings }
  | { type: 'effect-path'; id: string; effect: 'clip' | 'mask'; pathIndex?: number; d: string; dx: number; dy: number }
  | { type: 'release-clip' | 'release-mask'; ids: readonly string[] }
  | ({ type: 'text-path'; id: string; pathId: string; text?: string; reverse?: boolean } & VectorTextPathSettings)
  | ({ type: 'update-text-path'; id: string; text: string } & VectorTextPathSettings)
  | { type: 'text-baseline'; id: string; d: string }
  | { type: 'release-text-path'; id: string; position?: { x: number; y: number } };
export interface VectorGradientDefinition { id: string; gradient: VectorGradient | null }
export interface VectorEffectPath { index: number; d: string; matrix: VectorMatrix }
export interface VectorClipDefinition {
  id: string; sourceId?: string; managed: boolean; pathData?: string; canvasPaths?: VectorEffectPath[];
}
export interface VectorMaskDefinition extends VectorClipDefinition { settings: VectorMaskSettings | null }
export interface VectorTextPathDefinition extends VectorTextPathSettings {
  pathId: string; sourceId?: string; canvasPath?: VectorEffectPath; text: string; supported: boolean; restorable: boolean;
}
export interface VectorObjectDefinitions {
  fillGradient?: string; strokeGradient?: string;
  clip?: VectorClipDefinition; mask?: VectorMaskDefinition; textPath?: VectorTextPathDefinition;
}
export interface VectorDefinitionsView {
  elements: VectorElementInfo[]; gradients: VectorGradientDefinition[]; objects: Record<string, VectorObjectDefinitions>;
}
interface State {
  document: XmlDocument; root: XmlElement; view: ReturnType<typeof inspectVectorDocument>;
  nodes: Map<string, XmlElement>;
}

function invalid(message: string): never { throw new ImageEditingError('invalid-source', message); }
function unsupported(message: string): never { throw new ImageEditingError('unsupported-source', message); }
function finite(value: number, label: string, maximum = 1_000_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > maximum) invalid(label + ' must be a finite value within the supported range.');
  return Object.is(value, -0) ? 0 : value;
}
const format = (value: number) => String(Number(finite(value, 'Coordinate').toPrecision(12)));
const matrixText = (matrix: VectorMatrix) => 'matrix(' + matrix.map(format).join(',') + ')';
const all = (root: XmlElement): XmlElement[] => [root, ...Array.from(root.getElementsByTagName('*'))];
const children = (element: XmlElement): XmlElement[] => Array.from(element.childNodes).filter(node => node.nodeType === 1) as XmlElement[];
const serialize = (state: State) => serializer.serializeToString(state.document);
function style(element: XmlElement): Record<string, string> {
  return Object.fromEntries((element.getAttribute('style') ?? '').split(';').map(part => {
    const index = part.indexOf(':'); return index < 0 ? [] : [part.slice(0, index).trim().toLowerCase(), part.slice(index + 1).trim()];
  }).filter(part => part.length === 2 && part[0]));
}
function setStyle(element: XmlElement, values: Record<string, string>) {
  if (Object.keys(values).length) element.setAttribute('style', Object.entries(values).map(([name, value]) => name + ':' + value).join(';'));
  else element.removeAttribute('style');
}
function property(element: XmlElement, name: string, value: string) {
  element.setAttribute(name, value);
  setStyle(element, { ...style(element), [name]: value + ' !important' });
}
function parse(source: string): State {
  const view = inspectVectorDocument(source);
  const document = new DOMParser({ onError: () => invalid('The vector document is not valid XML.') }).parseFromString(view.svg, 'image/svg+xml');
  const root = document.documentElement!;
  return { document, root, view, nodes: new Map(all(root).filter(node => node.getAttribute('id')).map(node => [node.getAttribute('id')!, node])) };
}
function unique(state: State, stem: string): string {
  for (let index = 1; index <= 50_000; index++) {
    const id = 'omi-' + stem + '-' + index;
    if (!state.nodes.has(id) && !state.view.svg.includes('#' + id)) return id;
  }
  throw new ImageEditingError('source-limit', 'The vector document has too many identifiers.');
}
function create(state: State, tag: string, attributes: Record<string, string> = {}): XmlElement {
  const element = state.document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (attributes.id) state.nodes.set(attributes.id, element);
  return element;
}
function definitions(state: State): XmlElement {
  let defs = children(state.root).find(node => node.localName === 'defs' && node.getAttribute('data-omi-definitions') === '1');
  if (!defs) {
    defs = create(state, 'defs', { 'data-omi-definitions': '1' });
    neutralDefinition(defs);
    state.root.insertBefore(defs, state.root.firstChild);
  }
  return defs;
}
function managedDefinition(state: State, tag: string, template?: XmlElement): XmlElement {
  if (all(state.root).filter(node => node.hasAttribute('data-omi-definition')).length >= MAX_DEFINITIONS)
    throw new ImageEditingError('source-limit', 'The graphic has too many private definitions. Undo an earlier definition edit before adding another.');
  const id = unique(state, tag.toLowerCase());
  const node = template ? template.cloneNode(false) as XmlElement : create(state, tag);
  node.setAttribute('id', id);
  node.setAttribute('data-omi-definition', tag);
  state.nodes.set(id, node);
  if (template) template.parentNode!.appendChild(node);
  else {
    neutralDefinition(node);
    definitions(state).appendChild(node);
  }
  return node;
}
function neutralDefinition(element: XmlElement) {
  const values = { opacity: '1', display: 'inline', visibility: 'visible', filter: 'none', 'clip-path': 'none',
    mask: 'none', transform: 'none', 'transform-origin': '0 0', 'transform-box': 'view-box' };
  setStyle(element, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value + ' !important'])));
}
function referencedId(value: string | undefined | null): string | undefined {
  return /^\s*url\(\s*['"]?#([A-Za-z0-9_][A-Za-z0-9_.:-]{0,255})['"]?\s*\)\s*$/i.exec(value ?? '')?.[1];
}
function href(element: XmlElement): string | null { return element.getAttribute('href') ?? element.getAttributeNS(XLINK, 'href'); }
function pruneDefinitions(state: State) {
  // Only definitions made by these tools are candidates. Backed-up paint
  // declarations also count as references so releasing an effect remains safe.
  for (let pass = 0; pass < 16; pass++) {
    const nodes = all(state.root), used = new Set<string>();
    const references = (value: string) => {
      for (const match of value.matchAll(/url\(\s*['"]?#([A-Za-z0-9_][A-Za-z0-9_.:-]*)['"]?\s*\)/g)) used.add(match[1]!);
    };
    for (const element of nodes) {
      if (element.localName === 'style') references(element.textContent ?? '');
      for (const attribute of Array.from(element.attributes)) {
        if (['href', 'xlink:href'].includes(attribute.name) && attribute.value.startsWith('#')) used.add(attribute.value.slice(1));
        references(attribute.value);
        // JSON quoting in retained metadata must not hide an old url("#id")
        // or plain href="#id". Over-retention is safer than losing recovery.
        if (attribute.name.startsWith('data-')) for (const match of attribute.value.matchAll(/#([A-Za-z0-9_][A-Za-z0-9_.:-]*)/g)) used.add(match[1]!);
      }
    }
    let removed = pruneTiles(state.root, used);
    for (const element of nodes) if (element.hasAttribute('data-omi-definition') && !used.has(element.getAttribute('id') ?? '')
        && !children(element).some(child => used.has(child.getAttribute('id') ?? ''))) {
      element.parentNode?.removeChild(element); removed = true;
    }
    if (!removed) break;
  }
}
function finish(state: State): string {
  pruneDefinitions(state);
  const svg = inspectSvgImage(new TextEncoder().encode(serialize(state))).svg;
  inspectVectorDocument(svg);
  return svg;
}
function info(state: State, id: string): VectorElementInfo {
  const entry = state.view.elements.find(element => element.id === id);
  if (!entry || !state.nodes.has(id)) invalid('Select an available vector object.');
  return entry;
}
function targets(state: State, ids: readonly string[]): VectorElementInfo[] {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_TARGETS || new Set(ids).size !== ids.length) invalid('Select between 1 and 32 distinct objects.');
  assertVectorElementsEditable(state.view.svg, ids);
  const selected = ids.map(id => info(state, id)), chosen = new Set(ids);
  return selected.filter(item => {
    for (let parent = item.parentId; parent;) {
      if (chosen.has(parent)) return false;
      parent = state.view.elements.find(entry => entry.id === parent)?.parentId;
    }
    return true;
  });
}

function coordinate(value: VectorGradientCoordinate, units: VectorGradient['units']): string {
  const source = typeof value === 'number' ? format(value) : typeof value === 'string' ? value.trim() : '';
  const match = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(%|px|pt|pc|mm|cm|in)?$/i.exec(source);
  if (!match || (units === 'objectBoundingBox' && match[2] && match[2] !== '%')) invalid('Use finite numbers or percentages for gradient coordinates.');
  finite(Number(match[1]), 'Gradient coordinate');
  return source;
}
function color(value: string): string {
  if (typeof value !== 'string' || value.length > 128) invalid('Choose a bounded SVG color.');
  const normalized = value.trim().toLowerCase();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(normalized) || COLORS.has(normalized)) return normalized;
  const match = /^(rgb|rgba|hsl|hsla)\(\s*([0-9.+%eE,\s-]+)\s*\)$/.exec(normalized);
  if (match) {
    const parts = match[2]!.split(',').map(part => part.trim());
    if (parts.length === (match[1]!.endsWith('a') ? 4 : 3) && parts.every((part, index) => {
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?%?$/.test(part)) return false;
      const amount = Number.parseFloat(part);
      if (!Number.isFinite(amount)) return false;
      if (index === 3) return amount >= 0 && amount <= (part.endsWith('%') ? 100 : 1);
      if (match[1]!.startsWith('hsl')) return index === 0 ? Math.abs(amount) <= 360000 && !part.endsWith('%') : part.endsWith('%') && amount >= 0 && amount <= 100;
      return amount >= 0 && amount <= (part.endsWith('%') ? 100 : 255);
    })) return normalized;
  }
  invalid('Choose a hexadecimal, named, RGB or HSL color.');
}
export function checkedGradient(value: VectorGradient): VectorGradient {
  if (!value || !['linear', 'radial'].includes(value.kind) || !['objectBoundingBox', 'userSpaceOnUse'].includes(value.units) ||
      !['pad', 'reflect', 'repeat'].includes(value.spread) || typeof value.transform !== 'string' || value.transform.length > 1024 ||
      !Array.isArray(value.stops) || value.stops.length < 2 || value.stops.length > MAX_STOPS) invalid('Choose a complete gradient with 2 to 32 stops.');
  const transform = value.transform.trim() && value.transform.trim() !== 'none' ? matrixText(parseVectorTransform(value.transform)) : '';
  const stops = value.stops.map((stop, index) => {
    if (!stop || finite(stop.offset, 'Stop position', 1) < 0 || finite(stop.opacity, 'Stop opacity', 1) < 0 ||
      (index > 0 && stop.offset < value.stops[index - 1]!.offset)) invalid('Gradient stops must be ordered from 0 to 1, with opacity from 0 to 1.');
    return { offset: stop.offset, color: color(stop.color), opacity: stop.opacity };
  });
  const base = { ...value, transform, stops };
  if (value.kind === 'linear') return { ...base, kind: 'linear', x1: coordinate(value.x1, value.units), y1: coordinate(value.y1, value.units),
    x2: coordinate(value.x2, value.units), y2: coordinate(value.y2, value.units) };
  const radial = { ...base, kind: 'radial' as const, cx: coordinate(value.cx, value.units), cy: coordinate(value.cy, value.units),
    r: coordinate(value.r, value.units), fx: coordinate(value.fx, value.units), fy: coordinate(value.fy, value.units), fr: coordinate(value.fr, value.units) };
  if (Number.parseFloat(radial.r) <= 0 || Number.parseFloat(radial.fr) < 0) invalid('A radial gradient needs a positive radius and a nonnegative inner radius.');
  return radial;
}
export function defaultVectorGradient(kind: 'linear' | 'radial' = 'linear'): VectorGradient {
  const base = { units: 'objectBoundingBox' as const, spread: 'pad' as const, transform: '',
    stops: [{ offset: 0, color: '#2563eb', opacity: 1 }, { offset: 1, color: '#ffffff', opacity: 1 }] };
  return kind === 'linear' ? { ...base, kind, x1: '0%', y1: '0%', x2: '100%', y2: '0%' }
    : { ...base, kind, cx: '50%', cy: '50%', r: '50%', fx: '50%', fy: '50%', fr: '0%' };
}
export function reverseVectorGradient(gradient: VectorGradient): VectorGradient {
  // Reverse tied offsets too, otherwise a sharp color boundary flips incorrectly.
  const stops = gradient.stops.slice().reverse().map(stop =>
    ({ ...stop, offset: Number((1 - stop.offset).toPrecision(12)) }));
  return { ...gradient, stops };
}

function writeGradient(state: State, gradient: VectorGradient): XmlElement {
  const checked = checkedGradient(gradient), node = managedDefinition(state, checked.kind === 'linear' ? 'linearGradient' : 'radialGradient');
  node.setAttribute('gradientUnits', checked.units); node.setAttribute('spreadMethod', checked.spread);
  if (checked.transform) {
    // Browsers treat gradientTransform as a presentation alias of transform.
    // The neutral definition's inline reset would override the SVG attribute.
    node.setAttribute('gradientTransform', checked.transform);
    setStyle(node, { ...style(node), transform: checked.transform + ' !important' });
  }
  const geometry = checked.kind === 'linear' ? { x1: checked.x1, y1: checked.y1, x2: checked.x2, y2: checked.y2 }
    : { cx: checked.cx, cy: checked.cy, r: checked.r, fx: checked.fx, fy: checked.fy, fr: checked.fr };
  for (const [name, value] of Object.entries(geometry)) node.setAttribute(name, String(value));
  for (const stop of checked.stops) {
    const child = create(state, 'stop', { offset: format(stop.offset) });
    property(child, 'stop-color', stop.color); property(child, 'stop-opacity', format(stop.opacity)); node.appendChild(child);
  }
  return node;
}

function saveProperty(element: XmlElement, name: 'clip-path' | 'mask') {
  const key = name === 'clip-path' ? 'data-omi-clip-before' : 'data-omi-mask-before';
  const existing = element.getAttribute(key);
  if (existing !== null) { propertyBackup(existing); return; }
  const backup = JSON.stringify({ attribute: element.getAttribute(name), inline: style(element)[name] ?? null });
  if (backup.length > 4096) unsupported('The existing effect declaration is too large to retain safely.');
  element.setAttribute(key, backup);
}
function propertyBackup(raw: string): { attribute: string | null; inline: string | null } {
  let backup: { attribute: string | null; inline: string | null };
  try { backup = JSON.parse(raw); } catch { invalid('The retained effect declaration is invalid.'); }
  if (!backup || Object.keys(backup).length !== 2 || !Object.hasOwn(backup, 'attribute') || !Object.hasOwn(backup, 'inline') ||
      [backup.attribute, backup.inline].some(value => value !== null && (typeof value !== 'string' || /[;{}]/.test(value))))
    invalid('The retained effect declaration is invalid.');
  return backup;
}
function releaseProperty(element: XmlElement, name: 'clip-path' | 'mask') {
  const key = name === 'clip-path' ? 'data-omi-clip-before' : 'data-omi-mask-before', raw = element.getAttribute(key);
  if (raw === null) { property(element, name, 'none'); return; }
  const backup = propertyBackup(raw);
  if (backup.attribute === null) element.removeAttribute(name); else element.setAttribute(name, backup.attribute);
  const declarations = style(element);
  if (backup.inline === null) delete declarations[name]; else declarations[name] = backup.inline;
  setStyle(element, declarations); element.removeAttribute(key);
}
export const DEFAULT_VECTOR_MASK: Readonly<VectorMaskSettings> = Object.freeze({ mode: 'luminance', x: -0.1, y: -0.1, width: 1.2, height: 1.2 });
function checkedMask(value: VectorMaskSettings): VectorMaskSettings {
  if (!value || !['alpha', 'luminance'].includes(value.mode)) invalid('Choose an alpha or luminance mask.');
  for (const name of ['x', 'y', 'width', 'height'] as const) finite(value[name], 'Mask region', 100);
  if (value.width <= 0 || value.height <= 0) invalid('The mask region must have a positive width and height.');
  return value;
}
function simpleShape(state: State, id: string): { element: XmlElement; entry: VectorElementInfo } {
  assertVectorElementsEditable(state.view.svg, [id]);
  const original = info(state, id), source = state.nodes.get(id)!;
  if (!SHAPES.has(original.tag) || children(source).some(child => !['title', 'desc'].includes(child.localName ?? '')))
    unsupported('Use a geometric shape or path as the source. Convert compound or text artwork explicitly first.');
  for (let entry: VectorElementInfo | undefined = original; entry; entry = state.view.elements.find(item => item.id === entry!.parentId)) {
    if (['filter', 'clip-path', 'mask', 'marker-start', 'marker-mid', 'marker-end'].some(name => (entry!.attributes[name] ?? 'none') !== 'none') ||
        (entry.attributes['mix-blend-mode'] ?? 'normal') !== 'normal' || (entry.attributes.isolation ?? 'auto') !== 'auto' ||
        (entry !== original && Number(entry.attributes.opacity ?? 1) !== 1))
      unsupported('The source has a compositing effect. Use an independent shape without inherited opacity, masks, clipping, filters or markers.');
  }
  const converted = parse(applyVectorDocumentEdit(state.view.svg, { type: 'convert-to-path', ids: [id] }));
  return { element: converted.nodes.get(id)!, entry: info(converted, id) };
}
function nearestViewport(element: XmlElement): XmlElement | null {
  for (let current: XmlElement | null = element; current; current = current.parentNode?.nodeType === 1 ? current.parentNode as XmlElement : null)
    if (current.localName === 'svg') return current;
  return null;
}
function copiedPath(state: State, shape: ReturnType<typeof simpleShape>, target: VectorElementInfo, clip: boolean): XmlElement {
  const targetElement = state.nodes.get(target.id)!;
  const sourceOriginal = state.nodes.get(shape.entry.id)!;
  if (!clip && ['fill', 'stroke'].some(name => referencedId(shape.entry.attributes[name])) &&
      nearestViewport(sourceOriginal) !== nearestViewport(targetElement))
    unsupported('A mask source with referenced paint must share the target viewport. Its paint is retained unchanged.');
  const relative = multiplyVectorMatrices(invertVectorMatrix(target.matrix), shape.entry.matrix);
  const path = create(state, 'path', { id: unique(state, 'definition-shape'), d: shape.element.getAttribute('d')!,
    transform: matrixText(relative) });
  const preserved = Object.fromEntries(PAINT.filter(name => shape.entry.attributes[name] !== undefined).map(name => [name, shape.entry.attributes[name]!]));
  const values = { ...preserved, opacity: shape.entry.attributes.opacity ?? '1', display: 'inline',
    filter: 'none', 'clip-path': 'none', mask: 'none', 'marker-start': 'none', 'marker-mid': 'none', 'marker-end': 'none',
    transform: matrixText(relative), 'transform-origin': '0 0', 'transform-box': 'view-box',
    ...(clip ? { fill: '#000000', stroke: 'none', opacity: '1', 'clip-rule': shape.entry.attributes['fill-rule'] ?? 'nonzero' } : {}) };
  setStyle(path, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value + ' !important'])));
  if (shape.element.hasAttribute('pathLength')) path.setAttribute('pathLength', shape.element.getAttribute('pathLength')!);
  return path;
}
function applyClip(state: State, command: Extract<VectorDefinitionEdit, { type: 'clip' | 'mask' }>) {
  const selected = targets(state, command.ids);
  if (selected.some(entry => entry.id === command.sourceId)) invalid('Choose a separate source shape and target object.');
  const shape = simpleShape(state, command.sourceId);
  const copyBytes = new TextEncoder().encode((shape.element.getAttribute('d') ?? '') +
    PAINT.map(name => shape.entry.attributes[name] ?? '').join('')).byteLength + 2048;
  if (copyBytes * selected.length > SVG_IMAGE_MAX_SOURCE_BYTES)
    throw new ImageEditingError('output-limit', 'The copied source exceeds the definition byte budget. Select fewer target objects or simplify the source path.');
  const settings = command.type === 'mask' ? checkedMask(command.settings ?? { ...DEFAULT_VECTOR_MASK }) : undefined;
  for (const target of selected) {
    const node = managedDefinition(state, command.type === 'clip' ? 'clipPath' : 'mask');
    node.setAttribute('data-omi-source-id', command.sourceId);
    if (settings) {
      node.setAttribute('maskUnits', 'objectBoundingBox'); node.setAttribute('maskContentUnits', 'userSpaceOnUse');
      property(node, 'mask-type', settings.mode);
      for (const name of ['x', 'y', 'width', 'height'] as const) node.setAttribute(name, format(settings[name]));
    } else node.setAttribute('clipPathUnits', 'userSpaceOnUse');
    node.appendChild(copiedPath(state, shape, target, command.type === 'clip'));
    const propertyName = command.type === 'clip' ? 'clip-path' : 'mask', element = state.nodes.get(target.id)!;
    saveProperty(element, propertyName); property(element, propertyName, 'url(#' + node.getAttribute('id') + ')');
  }
}

// Fork all siblings together so the target retains paint order. Never guess a
// path index for a compound definition or rewrite selectors under a stylesheet.
function effectShapes(node: XmlElement): XmlElement[] | undefined {
  const parent = node.parentNode as XmlElement | null;
  if (parent?.localName !== 'defs' || parent.getAttribute('data-omi-vector-locked') === 'true'
      || node.getAttribute('data-omi-vector-locked') === 'true') return;
  const paths = children(node);
  if (!paths.length || paths.length > 32 || paths.some(path => path.localName !== 'path' || children(path).length
      || path.getAttribute('data-omi-vector-locked') === 'true' || path.hasAttribute('data-omi-definition')
      || !path.getAttribute('d') || style(path).d)) return;
  return paths;
}

function localEffectPaths(node: XmlElement, shapes: XmlElement[]): VectorEffectPath[] {
  try {
    const parent = ownTransform(node);
    // mask transforms are not consistently rendered across SVG engines.
    if (node.localName === 'mask' && parent.some((n, i) => n !== (i === 0 || i === 3 ? 1 : 0))) return [];
    return shapes.flatMap((shape, index) => {
      const d = shape.getAttribute('d')!;
      const segments = readVectorPath(d);
      if (segments.length > MAX_EFFECT_CANVAS_SEGMENTS || !segments.some(part => part.command !== 'M' && part.command !== 'Z')) return [];
      const matrix = multiplyVectorMatrices(parent, ownTransform(shape));
      invertVectorMatrix(matrix);
      return [{ index, d, matrix }];
    });
  } catch { return []; }
}

function canvasEffectPaths(target: VectorElementInfo, node: XmlElement, paths: VectorEffectPath[]): VectorEffectPath[] {
  const units = node.getAttribute(node.localName === 'clipPath' ? 'clipPathUnits' : 'maskContentUnits') ?? 'userSpaceOnUse';
  if (!paths.length) return [];
  try {
    let space = target.matrix;
    if (units === 'objectBoundingBox') {
      // A rotated object's world-aligned selection box cannot be used here.
      const box = target.geometryBox;
      if (!box || !box.width || !box.height) return [];
      space = multiplyVectorMatrices(space, [box.width, 0, 0, box.height, box.x, box.y]);
    } else if (units !== 'userSpaceOnUse') return [];
    return paths.map(path => {
      const matrix = multiplyVectorMatrices(space, path.matrix);
      invertVectorMatrix(matrix);
      return { ...path, matrix };
    });
  } catch { return []; }
}

function editEffectPath(state: State, command: Extract<VectorDefinitionEdit, { type: 'effect-path' }>) {
  const target = targets(state, [command.id])[0]!;
  if (command.effect !== 'clip' && command.effect !== 'mask') invalid('Choose a clipping path or mask.');
  const name = command.effect === 'clip' ? 'clip-path' : 'mask';
  const tag = command.effect === 'clip' ? 'clipPath' : 'mask';
  const id = referencedId(target.attributes[name]), original = id ? state.nodes.get(id) : undefined;
  const shapes = original && effectShapes(original);
  if (!original || original.localName !== tag || !shapes || state.root.getElementsByTagNameNS(SVG, 'style').length)
    unsupported('Choose a definition with simple editable paths.');
  const index = command.pathIndex === undefined && shapes.length === 1 ? 0 : command.pathIndex;
  if (index === undefined || !Number.isSafeInteger(index) || !shapes[index]) invalid('Select an existing effect path.');
  const dx = finite(command.dx, 'Horizontal displacement'), dy = finite(command.dy, 'Vertical displacement');
  const segments = readVectorPath(command.d);
  if (!segments.some(segment => segment.command !== 'M' && segment.command !== 'Z')) invalid('Enter a nonempty path.');
  // Keep the same defs parent for inherited paint and viewport units. The
  // original may still be shared, or needed by release after multiple edits.
  const copy = managedDefinition(state, tag, original);
  shapes.forEach((shape, i) => {
    const path = shape.cloneNode(true) as XmlElement;
    const id = unique(state, 'definition-shape');
    path.setAttribute('id', id);
    state.nodes.set(id, path);
    if (i === index) path.setAttribute('d', translatedEffectPath(segments, dx, dy));
    copy.appendChild(path);
  });
  const object = state.nodes.get(command.id)!;
  saveProperty(object, name);
  property(object, name, 'url(#' + copy.getAttribute('id') + ')');
}

function text(value: string): string {
  if (typeof value !== 'string' || !value.length || [...value].length > 4096 ||
    [...value].some(character => character.charCodeAt(0) < 32 && !['\t', '\n', '\r'].includes(character))) invalid('Enter between 1 and 4096 printable text characters.');
  return value;
}
function checkedTextSettings(value: VectorTextPathSettings) {
  finite(value.startOffset, 'Text offset');
  if (!['percent', 'distance'].includes(value.offsetUnit) || !['start', 'middle', 'end'].includes(value.anchor)) invalid('Choose valid text alignment and offset units.');
}
function content(element: XmlElement): string {
  return Array.from(element.childNodes).filter(node => node.nodeType === 3 || node.nodeType === 4).map(node => node.nodeValue ?? '').join('');
}
function replaceText(state: State, element: XmlElement, value: string) {
  text(value);
  for (const node of Array.from(element.childNodes)) if (node.nodeType === 3 || node.nodeType === 4) element.removeChild(node);
  element.appendChild(state.document.createTextNode(value));
}
function textNode(state: State, id: string): { element: XmlElement; path?: XmlElement; entry: VectorElementInfo } {
  assertVectorElementsEditable(state.view.svg, [id]);
  const entry = info(state, id), element = state.nodes.get(id)!;
  if (entry.tag !== 'text') unsupported('Select a text object.');
  const parts = children(element).filter(child => !['title', 'desc'].includes(child.localName ?? ''));
  if (parts.length > 1 || (parts.length === 1 && parts[0]!.localName !== 'textPath') ||
      (parts.length && (content(element).trim() || children(parts[0]!).some(child => !['title', 'desc'].includes(child.localName ?? '')))))
    unsupported('This text has separately formatted spans. Keep its rich layout or convert it explicitly in its source application.');
  return { element, path: parts[0], entry };
}
// A text path can be shared with another label. Copy the geometry only,
// retaining the original text run, its spacing and its saved flat layout.
function baselineSource(state: State, textPath: XmlElement): XmlElement | undefined {
  const ref = href(textPath);
  const source = ref?.startsWith('#') ? state.nodes.get(ref.slice(1)) : undefined;
  const parent = source?.parentNode as XmlElement | undefined;
  if (!source || source.localName !== 'path' || !source.getAttribute('d') || children(source).length ||
      parent?.localName !== 'defs' || style(source).d || state.root.getElementsByTagNameNS(SVG, 'style').length ||
      [textPath, source, parent].some(node => node.getAttribute('data-omi-vector-locked') === 'true')) return;
  return source;
}
function baselineGeometry(state: State, target: VectorElementInfo, path: XmlElement): VectorEffectPath | undefined {
  const source = baselineSource(state, path);
  if (!source) return;
  try {
    const d = source.getAttribute('d')!, segments = readVectorPath(d);
    if (segments.length > MAX_EFFECT_CANVAS_SEGMENTS || !segments.some(segment => !['M', 'Z'].includes(segment.command))) return;
    const matrix = multiplyVectorMatrices(target.matrix, ownTransform(source));
    invertVectorMatrix(matrix);
    return { d, matrix, index: 0 };
  } catch { return; }
}
function editTextBaseline(state: State, id: string, d: string) {
  const target = textNode(state, id);
  const original = target.path && baselineSource(state, target.path);
  if (!target.path || !original || !baselineGeometry(state, target.entry, target.path))
    unsupported('Select simple path text with a local baseline.');
  const segments = readVectorPath(d);
  if (segments.length > MAX_EFFECT_CANVAS_SEGMENTS || !segments.some(segment => !['M', 'Z'].includes(segment.command)))
    invalid('Select a nonempty baseline within the canvas limit.');
  const copy = managedDefinition(state, 'path', original);
  copy.setAttribute('d', serializeVectorPath(segments));
  const ref = '#' + copy.getAttribute('id');
  if (target.path.hasAttribute('href')) target.path.setAttribute('href', ref);
  if (target.path.hasAttributeNS(XLINK, 'href')) target.path.setAttributeNS(XLINK, 'xlink:href', ref);
}
function saveTextLayout(element: XmlElement) {
  if (element.hasAttribute('data-omi-text-layout')) return;
  if (['rotate', 'textLength', 'lengthAdjust'].some(name => element.hasAttribute(name))) unsupported('Per-character rotation and fitted text length need an explicit conversion before attaching a path.');
  const original = Object.fromEntries(LAYOUT.map(name => {
    const value = element.getAttribute(name);
    if (value !== null && (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:%|px|pt|pc|mm|cm|in)?$/i.test(value.trim()) || value.length > 128))
      unsupported('Per-character positions cannot be attached to a path as a single text run.');
    return [name, value];
  }));
  element.setAttribute('data-omi-text-layout', JSON.stringify(original));
}
function styleTextPath(path: XmlElement, entry: VectorElementInfo, settings: VectorTextPathSettings) {
  // Override broad imported textPath rules, while keeping the parent text's
  // normal font/paint controls live after attaching the path.
  const values = Object.fromEntries(TEXT_PAINT.filter(name => entry.attributes[name] !== undefined).map(name => [name, 'inherit']));
  setStyle(path, Object.fromEntries(Object.entries({ ...values, opacity: '1', filter: 'none', 'clip-path': 'none', mask: 'none',
    transform: 'none', display: 'inline', 'text-anchor': settings.anchor }).map(([name, value]) => [name, value + ' !important'])));
}
function managedTextPathStyle(path: XmlElement): boolean {
  return path.getAttribute('data-omi-text-path') === '1' && Object.entries(style(path)).every(([name, rawValue]) => {
    const value = rawValue.replace(/\s*!important\s*$/i, '').trim();
    return name === 'text-anchor' || (TEXT_PAINT.includes(name) && value === 'inherit') ||
      (name === 'opacity' && value === '1') || (name === 'display' && value === 'inline') ||
      (['filter', 'clip-path', 'mask', 'transform'].includes(name) && value === 'none');
  });
}
function updateTextPath(state: State, path: XmlElement, command: VectorTextPathSettings & { text?: string }) {
  checkedTextSettings(command);
  path.setAttribute('startOffset', format(command.startOffset) + (command.offsetUnit === 'percent' ? '%' : ''));
  property(path, 'text-anchor', command.anchor);
  if (command.text !== undefined) replaceText(state, path, command.text);
}
function attachTextPath(state: State, command: Extract<VectorDefinitionEdit, { type: 'text-path' }>) {
  checkedTextSettings(command);
  const target = textNode(state, command.id), shape = simpleShape(state, command.pathId);
  const value = text(command.text ?? (target.path ? content(target.path) : content(target.element)));
  if (!target.path) saveTextLayout(target.element);
  else if ((target.path.hasAttribute('style') && !managedTextPathStyle(target.path)) || target.path.hasAttribute('class') ||
      Array.from(target.path.attributes).some(attribute =>
        !['href', 'xlink:href', 'startOffset', 'text-anchor', 'id', 'style', 'xml:space', 'xml:lang'].includes(attribute.name) &&
        !/^(?:data|aria)-[a-z][a-z0-9-]*$/.test(attribute.name)))
    unsupported('This imported path text has additional formatting. Edit its existing offset, or simplify it explicitly before changing its source path.');
  const definition = managedDefinition(state, 'path');
  const path = copiedPath(state, shape, target.entry, true);
  const geometry = path.getAttribute('d')!;
  definition.setAttribute('d', command.reverse ? serializeVectorPath(reverseVectorPath(readVectorPath(geometry))) : geometry);
  definition.setAttribute('transform', path.getAttribute('transform')!);
  definition.setAttribute('style', path.getAttribute('style')!);
  definition.setAttribute('data-omi-source-id', command.pathId);
  if (shape.element.hasAttribute('pathLength')) definition.setAttribute('pathLength', shape.element.getAttribute('pathLength')!);
  const child = create(state, 'textPath', { href: '#' + definition.getAttribute('id'), 'data-omi-text-path': '1' });
  if (target.path) {
    for (const attribute of Array.from(target.path.attributes)) if (['id', 'xml:space', 'xml:lang'].includes(attribute.name) ||
      /^(?:data|aria)-[a-z][a-z0-9-]*$/.test(attribute.name)) child.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
    for (const metadata of children(target.path)) child.appendChild(metadata.cloneNode(true));
  }
  styleTextPath(child, target.entry, command); updateTextPath(state, child, { ...command, text: value });
  for (const name of LAYOUT) target.element.removeAttribute(name);
  if (target.path) target.element.removeChild(target.path);
  for (const node of Array.from(target.element.childNodes)) if (node.nodeType === 3 || node.nodeType === 4) target.element.removeChild(node);
  target.element.appendChild(child);
}
function detachTextPath(state: State, command: Extract<VectorDefinitionEdit, { type: 'release-text-path' }>) {
  const target = textNode(state, command.id);
  if (!target.path) unsupported('The selected text is not attached to a path.');
  const value = text(content(target.path)), raw = target.element.getAttribute('data-omi-text-layout');
  if (raw !== null) {
    let layout: Record<string, string | null>;
    try { layout = JSON.parse(raw); } catch { invalid('The retained text position is invalid.'); }
    if (!layout || Object.keys(layout).length !== LAYOUT.length || LAYOUT.some(name => !Object.hasOwn(layout, name) ||
      (layout[name] !== null && typeof layout[name] !== 'string'))) invalid('The retained text position is invalid.');
    for (const name of LAYOUT) if (layout[name] === null) target.element.removeAttribute(name); else target.element.setAttribute(name, layout[name]!);
  } else {
    const ownStyle = style(target.path);
    const plainStyle = Object.keys(ownStyle).every(name => name === 'text-anchor');
    const managedStyle = managedTextPathStyle(target.path);
    if (!command.position || (!plainStyle && !managedStyle) || target.path.hasAttribute('class')) unsupported('Choose a position for simple imported path text before releasing it.');
    target.element.setAttribute('x', format(finite(command.position.x, 'Text X')));
    target.element.setAttribute('y', format(finite(command.position.y, 'Text Y')));
    const anchor = ownStyle['text-anchor']?.replace(/\s*!important\s*$/i, '').trim() ?? target.path.getAttribute('text-anchor');
    if (anchor) property(target.element, 'text-anchor', anchor);
  }
  if (command.position) {
    target.element.setAttribute('x', format(finite(command.position.x, 'Text X')));
    target.element.setAttribute('y', format(finite(command.position.y, 'Text Y')));
    target.element.removeAttribute('dx'); target.element.removeAttribute('dy');
  }
  for (const metadata of children(target.path)) target.element.appendChild(metadata);
  target.element.removeChild(target.path); target.element.removeAttribute('data-omi-text-layout');
  replaceText(state, target.element, value);
}

/** Every operation builds detached XML, forks definitions on assignment, and
 * admits the complete resulting reference graph before publishing one undo step. */
export function applyVectorDefinitionEdit(source: string, command: VectorDefinitionEdit): string {
  const state = parse(source);
  if (!command || typeof command !== 'object') invalid('The definition edit is invalid.');
  switch (command.type) {
    case 'gradient': {
      const selected = targets(state, command.ids);
      if (!['fill', 'stroke'].includes(command.paint)) invalid('Assign a gradient to fill or stroke.');
      const node = writeGradient(state, command.gradient);
      for (const target of selected) {
        const element = state.nodes.get(target.id)!;
        if (command.paint === 'fill') element.removeAttribute(beforePattern);
        property(element, command.paint, 'url(#' + node.getAttribute('id') + ')');
      }
      break;
    }
    case 'clip': case 'mask': applyClip(state, command); break;
    case 'effect-path': editEffectPath(state, command); break;
    case 'release-clip': case 'release-mask':
      for (const target of targets(state, command.ids)) releaseProperty(state.nodes.get(target.id)!, command.type === 'release-clip' ? 'clip-path' : 'mask');
      break;
    case 'text-path': attachTextPath(state, command); break;
    case 'update-text-path': {
      const target = textNode(state, command.id);
      if (!target.path) unsupported('The selected text is not attached to a path.');
      updateTextPath(state, target.path, command); break;
    }
    case 'text-baseline': editTextBaseline(state, command.id, command.d); break;
    case 'release-text-path': detachTextPath(state, command); break;
    default: invalid('The definition operation is unsupported.');
  }
  return finish(state);
}

function gradientFrom(state: State, element: XmlElement, presentations: Record<string, Record<string, string>>): VectorGradient {
  const chain: XmlElement[] = [], seen = new Set<string>();
  for (let node: XmlElement | undefined = element; node;) {
    if (!['linearGradient', 'radialGradient'].includes(node.localName ?? '') || chain.length >= 16 || seen.has(node.getAttribute('id')!))
      unsupported('This gradient inheritance cannot be edited safely.');
    seen.add(node.getAttribute('id')!); chain.push(node);
    const next = href(node); node = next?.startsWith('#') ? state.nodes.get(next.slice(1)) : undefined;
  }
  const inherited = (name: string, fallback: string) => chain.map(node => node.getAttribute(name)).find(value => value !== null) ?? fallback;
  const stopOwner = chain.find(node => children(node).some(child => child.localName === 'stop'));
  if (!stopOwner) unsupported('This gradient has no editable stops.');
  const stops = children(stopOwner).filter(node => node.localName === 'stop').map(node => {
    const offset = node.getAttribute('offset') ?? '0', raw = Number.parseFloat(offset);
    const resolved = presentations[node.getAttribute('id')!] ?? {};
    return { offset: raw / (offset.endsWith('%') ? 100 : 1),
      color: resolved['stop-color'] ?? 'black', opacity: Number(resolved['stop-opacity'] ?? 1) };
  });
  const base = { units: inherited('gradientUnits', 'objectBoundingBox') as VectorGradient['units'],
    spread: inherited('spreadMethod', 'pad') as VectorGradient['spread'], transform: inherited('gradientTransform', ''), stops };
  if (element.localName === 'linearGradient') return checkedGradient({ ...base, kind: 'linear',
    x1: inherited('x1', '0%'), y1: inherited('y1', '0%'), x2: inherited('x2', '100%'), y2: inherited('y2', '0%') });
  const cx = inherited('cx', '50%'), cy = inherited('cy', '50%');
  return checkedGradient({ ...base, kind: 'radial', cx, cy, r: inherited('r', '50%'),
    fx: inherited('fx', cx), fy: inherited('fy', cy), fr: inherited('fr', '0%') });
}
/** Read-only inspection resolves static CSS stops without changing user IDs.
 * Unrepresentable imported definitions remain in the document and are marked
 * unavailable for editing instead of being silently simplified. */
export function inspectVectorDefinitions(source: string): VectorDefinitionsView {
  const state = parse(source);
  for (const node of all(state.root)) if (node.localName === 'stop' && !node.hasAttribute('id')) {
    const id = unique(state, 'inspection-stop'); node.setAttribute('id', id); state.nodes.set(id, node);
  }
  const presentations = resolveSvgPresentations(new TextEncoder().encode(serialize(state)));
  const gradients = all(state.root).filter(node => ['linearGradient', 'radialGradient'].includes(node.localName ?? '')).map(node => {
    let gradient: VectorGradient | null = null;
    try { gradient = gradientFrom(state, node, presentations); } catch { /* Preserve unsupported imported paint without changing it. */ }
    return { id: node.getAttribute('id') ?? '', gradient };
  }).filter(node => node.id);
  const objects: Record<string, VectorObjectDefinitions> = Object.create(null);
  const effectPaths = new Map<string, { d?: string; local: VectorEffectPath[] }>();
  if (!state.root.getElementsByTagNameNS(SVG, 'style').length) {
    for (const [id, node] of state.nodes) if (node.localName === 'mask' || node.localName === 'clipPath') {
      const shapes = effectShapes(node);
      if (shapes) effectPaths.set(id, { d: shapes.length === 1 ? shapes[0]!.getAttribute('d')! : undefined,
        local: localEffectPaths(node, shapes) });
    }
  }
  for (const entry of state.view.elements) {
    const result: VectorObjectDefinitions = {};
    for (const paint of ['fill', 'stroke'] as const) {
      const id = referencedId(entry.attributes[paint]);
      if (id && gradients.some(item => item.id === id)) result[paint === 'fill' ? 'fillGradient' : 'strokeGradient'] = id;
    }
    for (const name of ['clip-path', 'mask'] as const) {
      const id = referencedId(entry.attributes[name]), node = id ? state.nodes.get(id) : undefined;
      if (!id || !node || node.localName !== (name === 'clip-path' ? 'clipPath' : 'mask')) continue;
      const geometry = effectPaths.get(id);
      const base = { id, pathData: geometry?.d, canvasPaths: geometry && canvasEffectPaths(entry, node, geometry.local),
        sourceId: node.getAttribute('data-omi-source-id') ?? undefined, managed: node.hasAttribute('data-omi-definition') };
      if (name === 'clip-path') result.clip = base;
      else {
        let settings: VectorMaskSettings | null = null;
        if ((node.getAttribute('maskUnits') ?? 'objectBoundingBox') === 'objectBoundingBox') {
          try { settings = checkedMask({ mode: (presentations[id]?.['mask-type'] ?? 'luminance') as VectorMaskSettings['mode'],
            ...Object.fromEntries((['x', 'y', 'width', 'height'] as const).map(key => {
              const raw = node.getAttribute(key);
              return [key, raw === null ? DEFAULT_VECTOR_MASK[key] : Number.parseFloat(raw) / (raw.endsWith('%') ? 100 : 1)];
            })) } as VectorMaskSettings); } catch { /* Imported region remains unchanged. */ }
        }
        result.mask = { ...base, settings };
      }
    }
    if (entry.tag === 'text') {
      const element = state.nodes.get(entry.id)!, paths = children(element).filter(node => node.localName === 'textPath');
      if (paths.length) {
        const path = paths[0]!, raw = path.getAttribute('startOffset') ?? '0', pathId = href(path)?.slice(1) ?? '';
        const own = style(path), anchor = (own['text-anchor']?.replace(/\s*!important\s*$/i, '') ??
          path.getAttribute('text-anchor') ?? entry.attributes['text-anchor'] ?? 'start') as VectorTextPathSettings['anchor'];
        const startOffset = Number.parseFloat(raw), offsetUnit = raw.endsWith('%') ? 'percent' as const : 'distance' as const;
        const supported = paths.length === 1 && children(element).every(child => ['textPath', 'title', 'desc'].includes(child.localName ?? '')) &&
          !content(element).trim() && children(path).every(child => ['title', 'desc'].includes(child.localName ?? '')) &&
          /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?%?$/i.test(raw) && Number.isFinite(startOffset) && ['start', 'middle', 'end'].includes(anchor);
        result.textPath = { pathId, sourceId: state.nodes.get(pathId)?.getAttribute('data-omi-source-id') ?? undefined,
          canvasPath: supported ? baselineGeometry(state, entry, path) : undefined,
          text: content(path), startOffset, offsetUnit, anchor, supported, restorable: element.hasAttribute('data-omi-text-layout') };
      }
    }
    objects[entry.id] = result;
  }
  return { elements: state.view.elements, gradients, objects };
}
