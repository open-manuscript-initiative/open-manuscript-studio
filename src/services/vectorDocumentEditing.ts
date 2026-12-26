import { DOMParser, XMLSerializer, type Document as XmlDocument, type Element as XmlElement } from '@xmldom/xmldom';
import { ImageEditingError, normalizeVectorArtboard, type VectorArtboard } from '../model/imageEditing';
import { arrowColor, arrowInfo, createArrow, markerId, pruneArrowheads, type ArrowEnd, type ArrowInfo, type ArrowSettings } from './vectorArrowheads';
import { effectProperties, pruneEffects, readFilter, type GraphicEffects, type FilterSettings } from './vectorEffects';
import { readShape, shapeBox, shapeMetadata, shapePathData, SHAPE_KEY, type ShapeSettings } from './vectorShapes';
import { editableLetters, letterBounds, restoreOutlinedText, setLetterPosition, type LetterLayout } from './vectorTypography';
import type { LetterPosition } from './vectorFontOutlineProtocol';
import {
  beforePattern, createTile, libraryDefs, localHref, pruneTiles, readLibrary, readTile, symbolKey, symbolUse,
  type ArtworkSymbol, type LibraryEdit, type TileSettings,
} from './vectorSymbols';
import { arrangeObjects, type Arrangement } from './vectorArrangement';
import { paperMapping } from './vectorMeasurements';
import { bezierJunction, canCreateHandles, createBezierHandles } from './vectorBezierHandles';
import { inspectSvgImage, resolveSvgPresentations } from './svgImageEditing';

const SVG = 'http://www.w3.org/2000/svg';
const LIMIT = 10_000_000;
const MAX_SEGMENTS = 20_000;
const drawable = new Set(['g', 'svg', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'image', 'use']);
const skipChildren = new Set(['defs', 'clipPath', 'mask', 'marker', 'pattern', 'filter', 'linearGradient', 'radialGradient', 'text']);
const writable = new Set(['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap',
  'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'transform',
  'x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'points', 'd',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'letter-spacing', 'word-spacing', 'visibility', 'display']);
const inherited = new Set(['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap',
  'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'font-family', 'font-size', 'font-weight',
  'font-style', 'text-anchor', 'letter-spacing', 'word-spacing', 'visibility', 'color', 'color-interpolation', 'paint-order']);

export type VectorMatrix = [number, number, number, number, number, number];
export interface VectorBounds { x: number; y: number; width: number; height: number }
export interface VectorPathSegment {
  command: 'M' | 'L' | 'C' | 'Q' | 'A' | 'Z';
  x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number;
  rx?: number; ry?: number; rotation?: number; largeArc?: 0 | 1; sweep?: 0 | 1;
}
export interface VectorElementInfo {
  id: string; tag: string; label: string; parentId?: string; depth: number;
  arrows?: Partial<Record<ArrowEnd, ArrowInfo>>;
  letters?: LetterLayout;
  effects?: FilterSettings;
  tile?: TileSettings;
  symbolId?: string;
  attributes: Record<string, string>; text?: string; path?: VectorPathSegment[];
  /** Editor metadata is stored in the SVG; effective flags include ancestors. */
  isLayer: boolean; ownLocked: boolean; locked: boolean; ownHidden: boolean; hidden: boolean;
  /** Element coordinates to the root viewBox. Text bounds are an estimate. */
  matrix: VectorMatrix; bounds: VectorBounds;
  /** Untransformed geometric box, without stroke, for objectBoundingBox effects. */
  geometryBox?: VectorBounds;
  /** Nearest SVG viewport in local units, including nested viewBoxes. */
  viewport?: VectorBounds;
}
export interface VectorDocumentView {
  svg: string; width: number; height: number; viewBox: VectorBounds;
  preserveAspectRatio: string;
  /** Outermost SVG transform, conjugated into overlay/root-viewBox units. */
  rootMatrix: VectorMatrix;
  elements: VectorElementInfo[];
  symbols: ArtworkSymbol[];
}
export type VectorDocumentEdit =
  | LibraryEdit
  | { type: 'layer-add'; name: string }
  | { type: 'layer-role'; id: string; enabled: boolean }
  | { type: 'rename'; id: string; name: string }
  | { type: 'lock'; id: string; locked: boolean }
  | { type: 'visibility'; id: string; visible: boolean }
  | { type: 'move-to-layer'; ids: string[]; layerId: string | null }
  | { type: 'add'; kind: 'rect' | 'ellipse' | 'line' | 'path' | 'text'; parentId?: string; attributes?: Record<string, string | number | null>; text?: string }
  | { type: 'add'; kind: 'shape'; parentId?: string; settings: ShapeSettings }
  | { type: 'letter'; id: string; index: number; position: LetterPosition | null }
  | { type: 'restore-text'; id: string }
  | { type: 'reshape'; id: string; settings: ShapeSettings }
  | { type: 'arrange'; ids: string[]; rule: Arrangement }
  | { type: 'effects'; id: string; settings: GraphicEffects }
  | { type: 'arrows'; id: string; settings: ArrowSettings }
  | { type: 'paint'; ids: string[]; channel: 'fill' | 'stroke'; rgb: string }
  | { type: 'attributes'; id: string; attributes: Record<string, string | number | null>; text?: string }
  | { type: 'delete' | 'duplicate' | 'group' | 'convert-to-path'; ids: string[] }
  | { type: 'reorder'; id: string; direction: 'front' | 'back' | 'forward' | 'backward' }
  | { type: 'ungroup'; id: string }
  | { type: 'transform'; ids: string[]; translateX?: number; translateY?: number; scaleX?: number; scaleY?: number; rotation?: number; skewX?: number; skewY?: number; centerX?: number; centerY?: number }
  | { type: 'path'; id: string; segments: VectorPathSegment[] }
  | { type: 'path-node'; id: string; index: number; point: 'end' | 'control1' | 'control2'; x: number; y: number }
  | { type: 'insert-node'; id: string; index: number; fraction?: number }
  | { type: 'delete-node' | 'smooth-node' | 'corner-node'; id: string; index: number };

function invalid(message: string): never { throw new ImageEditingError('invalid-source', message); }
function unsupported(message: string): never { throw new ImageEditingError('unsupported-source', message); }
function number(value: number, label = 'Vector coordinate'): number {
  if (!Number.isFinite(value) || Math.abs(value) > LIMIT) invalid(`${label} is outside the supported range.`);
  return Object.is(value, -0) ? 0 : value;
}
const format = (value: number) => String(Number(number(value).toPrecision(12)));
const identity = (): VectorMatrix => [1, 0, 0, 1, 0, 0];
export function multiplyVectorMatrices(a: VectorMatrix, b: VectorMatrix): VectorMatrix {
  return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]].map(value => number(value)) as VectorMatrix;
}
export function invertVectorMatrix(m: VectorMatrix): VectorMatrix {
  const determinant = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) unsupported('The element has a singular transform. Edit its transform before moving it.');
  return [m[3] / determinant, -m[1] / determinant, -m[2] / determinant, m[0] / determinant,
    (m[2] * m[5] - m[3] * m[4]) / determinant, (m[1] * m[4] - m[0] * m[5]) / determinant].map(value => number(value)) as VectorMatrix;
}
export function transformVectorPoint(m: VectorMatrix, x: number, y: number): { x: number; y: number } {
  return { x: number(m[0] * x + m[2] * y + m[4]), y: number(m[1] * x + m[3] * y + m[5]) };
}
const translation = (x: number, y: number): VectorMatrix => [1, 0, 0, 1, number(x), number(y)];
const matrixText = (m: VectorMatrix) => `matrix(${m.map(format).join(',')})`;

/** A scanner, rather than a split on commas, preserves compact arc flags and
 * adjacent signed coordinates from SVG's path grammar. */
class NumberScanner {
  index = 0;
  readonly source: string;
  constructor(source: string) { this.source = source; }
  skip(): void { while (/[\s,]/.test(this.source[this.index] ?? '') && this.index < this.source.length) this.index++; }
  value(): number {
    this.skip();
    const match = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(this.source.slice(this.index));
    if (!match) invalid('The vector path contains a missing or invalid coordinate.');
    this.index += match[0].length;
    return number(Number(match[0]));
  }
  flag(): 0 | 1 {
    this.skip();
    const value = this.source[this.index++];
    if (value !== '0' && value !== '1') invalid('SVG arc flags must be 0 or 1.');
    return value === '0' ? 0 : 1;
  }
  done(): boolean { this.skip(); return this.index >= this.source.length; }
}

export function readVectorPath(source: string): VectorPathSegment[] {
  if (typeof source !== 'string' || source.length > 2 * 1024 * 1024) invalid('The vector path is too large.');
  const scanner = new NumberScanner(source), result: VectorPathSegment[] = [];
  let command = '', x = 0, y = 0, startX = 0, startY = 0;
  while (!scanner.done()) {
    const token = scanner.source[scanner.index]!;
    if (/[A-Za-z]/.test(token)) { command = token; scanner.index++; }
    if (!/^[MmLlHhVvCcSsQqTtAaZz]$/.test(command)) invalid('The SVG path command is invalid.');
    if (!result.length && command.toUpperCase() !== 'M') invalid('An SVG path must begin with a move.');
    if (result.length >= MAX_SEGMENTS) throw new ImageEditingError('source-limit', 'The path contains too many editable nodes.');
    const relative = command === command.toLowerCase(), kind = command.toUpperCase();
    const coordinate = (axis: 'x' | 'y') => number(scanner.value() + (relative ? axis === 'x' ? x : y : 0));
    const previous = result.at(-1);
    let segment: VectorPathSegment;
    if (kind === 'Z') {
      segment = { command: 'Z' }; x = startX; y = startY; command = '';
    } else if (kind === 'H') segment = { command: 'L', x: coordinate('x'), y };
    else if (kind === 'V') segment = { command: 'L', x, y: coordinate('y') };
    else if (kind === 'M' || kind === 'L' || kind === 'T') {
      const endX = coordinate('x'), endY = coordinate('y');
      segment = kind === 'T' ? { command: 'Q',
        x1: previous?.command === 'Q' ? number(2 * x - previous.x1!) : x,
        y1: previous?.command === 'Q' ? number(2 * y - previous.y1!) : y, x: endX, y: endY }
        : { command: kind, x: endX, y: endY };
      if (kind === 'M') { startX = endX; startY = endY; command = relative ? 'l' : 'L'; }
    } else if (kind === 'C') {
      segment = { command: 'C', x1: coordinate('x'), y1: coordinate('y'), x2: coordinate('x'), y2: coordinate('y'), x: coordinate('x'), y: coordinate('y') };
    } else if (kind === 'S') {
      segment = { command: 'C', x1: previous?.command === 'C' ? number(2 * x - previous.x2!) : x,
        y1: previous?.command === 'C' ? number(2 * y - previous.y2!) : y,
        x2: coordinate('x'), y2: coordinate('y'), x: coordinate('x'), y: coordinate('y') };
    } else if (kind === 'Q') {
      segment = { command: 'Q', x1: coordinate('x'), y1: coordinate('y'), x: coordinate('x'), y: coordinate('y') };
    } else {
      const rx = scanner.value(), ry = scanner.value(), rotation = scanner.value();
      if (rx < 0 || ry < 0) invalid('SVG arc radii must be nonnegative.');
      segment = { command: 'A', rx, ry, rotation, largeArc: scanner.flag(), sweep: scanner.flag(), x: coordinate('x'), y: coordinate('y') };
    }
    if (segment.command !== 'Z') { x = segment.x!; y = segment.y!; }
    result.push(segment);
  }
  return result;
}

export function serializeVectorPath(segments: readonly VectorPathSegment[]): string {
  if (!Array.isArray(segments) || segments.length > MAX_SEGMENTS) invalid('The vector path has too many nodes.');
  const fields: Record<VectorPathSegment['command'], readonly (keyof VectorPathSegment)[]> = {
    M: ['x', 'y'], L: ['x', 'y'], C: ['x1', 'y1', 'x2', 'y2', 'x', 'y'], Q: ['x1', 'y1', 'x', 'y'],
    A: ['rx', 'ry', 'rotation', 'largeArc', 'sweep', 'x', 'y'], Z: [],
  };
  const output = (segments as readonly VectorPathSegment[]).map((segment: VectorPathSegment, index) => {
    if (!segment || !Object.hasOwn(fields, segment.command) || (index === 0 && segment.command !== 'M')) invalid('The vector path node is invalid.');
    if (segment.command === 'A' && ((segment.rx ?? -1) < 0 || (segment.ry ?? -1) < 0 ||
      ![0, 1].includes(segment.largeArc ?? -1) || ![0, 1].includes(segment.sweep ?? -1))) invalid('The vector arc node is invalid.');
    return segment.command + fields[segment.command].map(key => {
      const value = segment[key];
      if (typeof value !== 'number') invalid('The vector path node has missing coordinates.');
      return format(value);
    }).join(' ');
  }).join(' ');
  // The parser also rejects an implicit drawing command following a close.
  readVectorPath(output);
  return output;
}

/** Reverse every contour without flattening curves. A closed contour retains
 * its seam, which is also the origin of text offsets on a closed text path. */
export function reverseVectorPath(segments: readonly VectorPathSegment[]): VectorPathSegment[] {
  const result: VectorPathSegment[] = [];
  for (let begin = 0; begin < segments.length;) {
    const start = segments[begin]!;
    if (start.command !== 'M') unsupported('Begin each reversed contour with a move command.');
    let end = begin + 1;
    while (end < segments.length && segments[end]!.command !== 'M' && segments[end]!.command !== 'Z') end++;
    const closed = segments[end]?.command === 'Z', last = segments[end - 1]!;
    result.push(closed ? { ...start } : { command: 'M', x: last.x, y: last.y });
    if (closed && (start.x !== last.x || start.y !== last.y)) result.push({ command: 'L', x: last.x, y: last.y });
    for (let i = end - 1; i > begin; i--) {
      const segment = segments[i]!, previous = segments[i - 1]!;
      if (closed && i === begin + 1 && segment.command === 'L') break; // Z supplies this edge.
      const reversed = { ...segment, x: previous.x, y: previous.y };
      if (segment.command === 'C') {
        reversed.x1 = segment.x2; reversed.y1 = segment.y2;
        reversed.x2 = segment.x1; reversed.y2 = segment.y1;
      } else if (segment.command === 'A') reversed.sweep = segment.sweep ? 0 : 1;
      result.push(reversed);
    }
    if (closed) result.push({ command: 'Z' });
    begin = end + (closed ? 1 : 0);
  }
  return result;
}

export function parseVectorTransform(source: string): VectorMatrix {
  let matrix = identity(), index = 0;
  while (index < source.length) {
    while (/[\s,]/.test(source[index] ?? '') && index < source.length) index++;
    if (index >= source.length) break;
    const match = /^(matrix|translateX|translateY|translate|scaleX|scaleY|scale|rotate|skewX|skewY)\s*\(([^()]*)\)/.exec(source.slice(index));
    if (!match) invalid('The SVG transform is invalid.');
    const angle = ['rotate', 'skewX', 'skewY'].includes(match[1]!);
    const normalized = match[2]!.replace(/([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(deg|rad|grad|turn|px|pt|pc|mm|cm|in)\b/g, (_all, raw: string, unit: string) => {
      const degrees: Record<string, number> = { deg: 1, rad: 180 / Math.PI, grad: .9, turn: 360 };
      const lengths: Record<string, number> = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
      const factor = angle ? degrees[unit] : match[1]!.startsWith('translate') ? lengths[unit] : undefined;
      if (factor === undefined) unsupported('The CSS transform uses a unit that cannot be edited geometrically.');
      return format(Number(raw) * factor);
    });
    const scanner = new NumberScanner(normalized), values: number[] = [];
    while (!scanner.done()) { if (values.length >= 6) invalid('The SVG transform has too many coordinates.'); values.push(scanner.value()); }
    const [a = 0, b = 0, c = 0] = values;
    let next: VectorMatrix;
    switch (match[1]) {
      case 'matrix': if (values.length !== 6) invalid('A matrix needs six coordinates.'); next = values as VectorMatrix; break;
      case 'translate': if (![1, 2].includes(values.length)) invalid('Translation needs one or two coordinates.'); next = translation(a, b); break;
      case 'translateX': if (values.length !== 1) invalid('Translation needs one coordinate.'); next = translation(a, 0); break;
      case 'translateY': if (values.length !== 1) invalid('Translation needs one coordinate.'); next = translation(0, a); break;
      case 'scale': if (![1, 2].includes(values.length)) invalid('Scaling needs one or two coordinates.'); next = [a, 0, 0, values.length === 2 ? b : a, 0, 0]; break;
      case 'scaleX': if (values.length !== 1) invalid('Scaling needs one factor.'); next = [a, 0, 0, 1, 0, 0]; break;
      case 'scaleY': if (values.length !== 1) invalid('Scaling needs one factor.'); next = [1, 0, 0, a, 0, 0]; break;
      case 'rotate': {
        if (![1, 3].includes(values.length)) invalid('Rotation needs an angle and optional centre.');
        const radians = a * Math.PI / 180, cosine = Math.cos(radians), sine = Math.sin(radians);
        next = multiplyVectorMatrices(multiplyVectorMatrices(translation(b, c), [cosine, sine, -sine, cosine, 0, 0]), translation(-b, -c)); break;
      }
      case 'skewX': if (values.length !== 1) invalid('Skew needs one angle.'); next = [1, 0, Math.tan(a * Math.PI / 180), 1, 0, 0]; break;
      default: if (values.length !== 1) invalid('Skew needs one angle.'); next = [1, Math.tan(a * Math.PI / 180), 0, 1, 0, 0];
    }
    matrix = multiplyVectorMatrices(matrix, next); index += match[0].length;
  }
  return matrix;
}

function elements(element: XmlElement): XmlElement[] {
  return Array.from(element.childNodes).filter(node => node.nodeType === 1) as XmlElement[];
}
function allElements(root: XmlElement): XmlElement[] { return [root, ...Array.from(root.getElementsByTagName('*'))]; }
function attributes(element: XmlElement): Record<string, string> {
  return Object.fromEntries(Array.from(element.attributes).map(attribute => [attribute.name, attribute.value]));
}
function style(element: XmlElement): Record<string, string> {
  return Object.fromEntries((element.getAttribute('style') ?? '').split(';').map(entry => {
    const colon = entry.indexOf(':'); return colon < 0 ? [] : [entry.slice(0, colon).trim().toLowerCase(), entry.slice(colon + 1).trim()];
  }).filter(entry => entry.length === 2 && entry[0]));
}
function presentation(element: XmlElement, name: string, fallback: string): string {
  for (let current: XmlElement | null = element; current; current = current.parentNode?.nodeType === 1 ? current.parentNode as XmlElement : null) {
    const value = style(current)[name] ?? current.getAttribute(name);
    if (value !== null && value !== '' && value !== 'inherit') return value;
  }
  return fallback;
}
export function ownTransform(element: XmlElement, resolved?: Record<string, string>): VectorMatrix {
  const declarations = style(element), value = (resolved?.transform ?? declarations.transform ?? element.getAttribute('transform') ?? '').replace(/\s*!important\s*$/i, '').trim();
  if (value && value !== 'none') {
    const origin = (resolved?.['transform-origin'] ?? declarations['transform-origin'] ?? element.getAttribute('transform-origin') ?? '0 0').replace(/\s*!important\s*$/i, '').trim();
    if (!/^(?:0(?:px|%)?)(?:\s+0(?:px|%)?)?$/.test(origin))
      unsupported('This object uses a CSS transform origin. Convert its transform to a matrix in its source application before editing its nodes.');
  }
  return value === 'none' ? identity() : parseVectorTransform(value);
}
function writeTransform(element: XmlElement, matrix: VectorMatrix): void {
  const value = matrixText(matrix); element.setAttribute('transform', value);
  const previous = style(element);
  previous.transform = `${value} !important`;
  previous['transform-origin'] = '0 0 !important';
  element.setAttribute('style', Object.entries(previous).map(([name, item]) => `${name}:${item}`).join(';'));
}
function freezePresentation(element: XmlElement, resolved: Record<string, string> | undefined): void {
  if (!resolved) return;
  const declarations = style(element);
  const replacement = { opacity: '1', display: 'inline', filter: 'none', 'clip-path': 'none', mask: 'none', transform: 'none',
    'transform-origin': '0 0', 'transform-box': 'view-box', 'vector-effect': 'none', ...resolved };
  if (replacement.transform !== 'none') replacement.transform = matrixText(ownTransform(element, resolved));
  for (const [name, value] of Object.entries(replacement)) declarations[name] = `${value} !important`;
  element.setAttribute('style', Object.entries(declarations).map(([name, value]) => `${name}:${value}`).join(';'));
}
function uniqueId(document: XmlDocument, stem = 'omi-vector'): string {
  const used = new Set(allElements(document.documentElement!).map(element => element.getAttribute('id')));
  for (let index = 1; index <= 50_000; index++) { const id = `${stem}-${index}`; if (!used.has(id)) return id; }
  throw new ImageEditingError('source-limit', 'The vector document has too many identifiers.');
}
function parsedDocument(source: string, identifyStops = false): { document: XmlDocument; admitted: ReturnType<typeof inspectSvgImage> } {
  const admitted = inspectSvgImage(new TextEncoder().encode(source));
  const document = new DOMParser({ onError: () => { invalid('The SVG document is not well-formed XML.'); } }).parseFromString(admitted.svg, 'image/svg+xml');
  if (!document.documentElement) invalid('The SVG document has no root.');
  const tree = allElements(document.documentElement), used = new Set(tree.map(element => element.getAttribute('id')));
  let next = 1;
  for (const element of tree) {
    if ((drawable.has(element.localName ?? '') || identifyStops && element.localName === 'stop') && !element.getAttribute('id')) {
      while (used.has(`omi-vector-${next}`)) next++;
      const id = `omi-vector-${next++}`; used.add(id); element.setAttribute('id', id);
    }
  }
  return { document, admitted };
}
const serialized = (document: XmlDocument) => new XMLSerializer().serializeToString(document);
function length(value: string | null, fallback: number, reference = fallback): number {
  if (value === null || value.trim() === '') return fallback;
  const match = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(px|pt|pc|mm|cm|in|%)?\s*$/i.exec(value);
  if (!match) unsupported('This SVG uses a relative length that cannot be edited geometrically.');
  return number(Number(match[1]) * svgLengthFactor(match[2] ?? '', reference));
}
export function svgLengthFactor(unit: string, reference: number): number {
  const units: Record<string, number> = { '': 1, px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, '%': reference / 100 };
  return number(units[unit.toLowerCase()]!);
}
function values(source: string): number[] {
  const scanner = new NumberScanner(source), output: number[] = [];
  while (!scanner.done()) { if (output.length >= MAX_SEGMENTS * 2) invalid('The SVG point list is too large.'); output.push(scanner.value()); }
  return output;
}
function union(boxes: VectorBounds[]): VectorBounds {
  if (!boxes.length) return { x: 0, y: 0, width: 0, height: 0 };
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const box of boxes) { x = Math.min(x, box.x); y = Math.min(y, box.y); right = Math.max(right, box.x + box.width); bottom = Math.max(bottom, box.y + box.height); }
  return { x, y, width: right - x, height: bottom - y };
}
function fromPoints(points: { x: number; y: number }[]): VectorBounds {
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0 };
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const point of points) { x = Math.min(x, point.x); y = Math.min(y, point.y); right = Math.max(right, point.x); bottom = Math.max(bottom, point.y); }
  return { x, y, width: right - x, height: bottom - y };
}
function transformedBounds(bounds: VectorBounds, matrix: VectorMatrix): VectorBounds {
  return fromPoints([[bounds.x, bounds.y], [bounds.x + bounds.width, bounds.y],
    [bounds.x, bounds.y + bounds.height], [bounds.x + bounds.width, bounds.y + bounds.height]].map(([x, y]) => transformVectorPoint(matrix, x!, y!)));
}

export { arc as vectorArc, arcPoint as vectorArcPoint, shapePath as vectorShapePath };

interface Arc { cx: number; cy: number; rx: number; ry: number; phi: number; theta: number; delta: number }
function arc(x: number, y: number, segment: VectorPathSegment): Arc | null {
  if (!segment.rx || !segment.ry || (x === segment.x && y === segment.y)) return null;
  const phi = segment.rotation! * Math.PI / 180, cosine = Math.cos(phi), sine = Math.sin(phi);
  const xp = cosine * (x - segment.x!) / 2 + sine * (y - segment.y!) / 2;
  const yp = -sine * (x - segment.x!) / 2 + cosine * (y - segment.y!) / 2;
  let rx = segment.rx, ry = segment.ry;
  const correction = xp * xp / (rx * rx) + yp * yp / (ry * ry);
  if (correction > 1) { rx *= Math.sqrt(correction); ry *= Math.sqrt(correction); }
  const denominator = rx * rx * yp * yp + ry * ry * xp * xp;
  const factor = (segment.largeArc === segment.sweep ? -1 : 1) * Math.sqrt(Math.max(0,
    (rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp) / denominator));
  const cxp = factor * rx * yp / ry, cyp = -factor * ry * xp / rx;
  const cx = cosine * cxp - sine * cyp + (x + segment.x!) / 2;
  const cy = sine * cxp + cosine * cyp + (y + segment.y!) / 2;
  const theta = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx);
  let delta = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx) - theta;
  if (segment.sweep === 1 && delta < 0) delta += Math.PI * 2;
  if (segment.sweep === 0 && delta > 0) delta -= Math.PI * 2;
  return { cx, cy, rx, ry, phi, theta, delta };
}
function arcPoint(value: Arc, angle: number) {
  return { x: value.cx + value.rx * Math.cos(value.phi) * Math.cos(angle) - value.ry * Math.sin(value.phi) * Math.sin(angle),
    y: value.cy + value.rx * Math.sin(value.phi) * Math.cos(angle) + value.ry * Math.cos(value.phi) * Math.sin(angle) };
}
function segmentStart(segments: readonly VectorPathSegment[], index: number): { x: number; y: number } {
  let x = 0, y = 0, startX = 0, startY = 0;
  for (const segment of segments.slice(0, index)) {
    if (segment.command === 'M') { startX = segment.x!; startY = segment.y!; }
    if (segment.command === 'Z') { x = startX; y = startY; }
    else { x = segment.x!; y = segment.y!; }
  }
  return { x, y };
}
/** Local coordinates at parameter t. For Z the caller supplies the subpath origin as end. */
export function vectorSegmentEvaluator(start: { x: number; y: number }, segment: VectorPathSegment, end: { x: number; y: number }) {
  const quadratic = (a: number, b: number, c: number, t: number) => (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t * t * c;
  const cubic = (a: number, b: number, c: number, d: number, t: number) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d;
  const curve = segment.command === 'A' && arc(start.x, start.y, segment);
  return (t: number) => {
    if (t === 0) return start;
    if (t === 1) return end;
    if (curve) return arcPoint(curve, curve.theta + curve.delta * t);
    if (segment.command === 'Q') return { x: quadratic(start.x, segment.x1!, end.x, t), y: quadratic(start.y, segment.y1!, end.y, t) };
    if (segment.command === 'C') return { x: cubic(start.x, segment.x1!, segment.x2!, end.x, t), y: cubic(start.y, segment.y1!, segment.y2!, end.y, t) };
    return { x: start.x * (1 - t) + end.x * t, y: start.y * (1 - t) + end.y * t };
  };
}

function pathBounds(segments: VectorPathSegment[]): VectorBounds {
  const points: { x: number; y: number }[] = [];
  let current = { x: 0, y: 0 }, start = current;
  for (const segment of segments) {
    if (segment.command === 'Z') { points.push(start); current = start; continue; }
    const end = { x: segment.x!, y: segment.y! };
    points.push(end);
    if (segment.command === 'M') start = end;
    if (segment.command === 'Q' || segment.command === 'C') {
      const roots: number[] = [];
      for (const axis of ['x', 'y'] as const) {
        const a = current[axis], b = segment[axis === 'x' ? 'x1' : 'y1']!, d = end[axis];
        if (segment.command === 'Q') { if (a - 2 * b + d !== 0) roots.push((a - b) / (a - 2 * b + d)); }
        else {
          const c = segment[axis === 'x' ? 'x2' : 'y2']!;
          const aa = -a + 3 * b - 3 * c + d, bb = 2 * (a - 2 * b + c), cc = b - a;
          if (Math.abs(aa) < 1e-12) { if (Math.abs(bb) > 1e-12) roots.push(-cc / bb); }
          else if (bb * bb - 4 * aa * cc >= 0) { const root = Math.sqrt(bb * bb - 4 * aa * cc); roots.push((-bb + root) / (2 * aa), (-bb - root) / (2 * aa)); }
        }
      }
      const at = vectorSegmentEvaluator(current, segment, end);
      for (const t of roots.filter(value => value > 0 && value < 1)) points.push(at(t));
    } else if (segment.command === 'A') {
      const curve = arc(current.x, current.y, segment);
      if (curve) {
        const tx = Math.atan2(-curve.ry * Math.sin(curve.phi), curve.rx * Math.cos(curve.phi));
        const ty = Math.atan2(curve.ry * Math.cos(curve.phi), curve.rx * Math.sin(curve.phi));
        for (const theta of [tx, tx + Math.PI, ty, ty + Math.PI]) {
          const distance = ((curve.delta >= 0 ? theta - curve.theta : curve.theta - theta) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
          if (distance <= Math.abs(curve.delta) + 1e-10) points.push(arcPoint(curve, theta));
        }
      }
    }
    current = end;
  }
  return fromPoints(points);
}

export function localBounds(element: XmlElement, viewport: VectorBounds, resolved?: Record<string, string>, letters?: LetterLayout): VectorBounds | undefined {
  const n = (name: string, fallback = 0) => length(element.getAttribute(name), fallback,
    /^(?:y|y1|y2|cy|height|ry)$/.test(name) ? viewport.height : name === 'r' ? Math.hypot(viewport.width, viewport.height) / Math.SQRT2 : viewport.width);
  switch (element.localName) {
    case 'rect': case 'image': case 'use': return { x: n('x'), y: n('y'), width: Math.max(0, n('width')), height: Math.max(0, n('height')) };
    case 'circle': { const radius = Math.max(0, n('r')); return { x: n('cx') - radius, y: n('cy') - radius, width: radius * 2, height: radius * 2 }; }
    case 'ellipse': return { x: n('cx') - n('rx'), y: n('cy') - n('ry'), width: Math.max(0, n('rx') * 2), height: Math.max(0, n('ry') * 2) };
    case 'line': return fromPoints([{ x: n('x1'), y: n('y1') }, { x: n('x2'), y: n('y2') }]);
    case 'polyline': case 'polygon': {
      const coordinates = values(element.getAttribute('points') ?? '');
      if (coordinates.length % 2) invalid('An SVG point is missing its second coordinate.');
      return fromPoints(coordinates.filter((_, index) => index % 2 === 0).map((x, index) => ({ x, y: coordinates[index * 2 + 1]! })));
    }
    case 'path': return pathBounds(readVectorPath(element.getAttribute('d') ?? ''));
    case 'text': {
      const size = length(resolved?.['font-size'] ?? presentation(element, 'font-size', '16').replace(/\s*!important\s*$/i, ''), 16), text = renderedText(element);
      const width = Math.max(1, [...text].length * size * 0.6), anchor = resolved?.['text-anchor'] ?? presentation(element, 'text-anchor', 'start');
      // Exact font metrics are unavailable until a font is explicitly selected.
      const x = length((element.getAttribute('x') ?? '').split(/[\s,]+/)[0] ?? null, 0, viewport.width);
      const y = length((element.getAttribute('y') ?? '').split(/[\s,]+/)[0] ?? null, 0, viewport.height);
      if (letters) return letterBounds(letters, x, y, size, anchor, resolved ?? {});
      return { x: x - (anchor === 'middle' ? width / 2 : anchor === 'end' ? width : 0), y: y - size, width, height: size * 1.2 };
    }
    default: return undefined;
  }
}

function managedPathTextBounds(element: XmlElement, nodes: ReadonlyMap<string, XmlElement>,
  presentations: Record<string, Record<string, string>>): VectorBounds | undefined {
  if (element.localName !== 'text') return;
  const textPath = elements(element).find(child => child.localName === 'textPath' && child.getAttribute('data-omi-text-path') === '1');
  const href = textPath?.getAttribute('href') ?? textPath?.getAttribute('xlink:href');
  const path = href?.startsWith('#') ? nodes.get(href.slice(1)) : undefined;
  if (!path || path.localName !== 'path' || path.getAttribute('data-omi-definition') !== 'path') return;
  const curve = transformedBounds(pathBounds(readVectorPath(path.getAttribute('d') ?? '')), ownTransform(path, presentations[path.getAttribute('id')!]));
  const fontSize = length(presentations[element.getAttribute('id')!]?.['font-size'] ?? '16', 16);
  // A managed path is stored in this text object's coordinate frame. Without
  // selected font metrics, use a conservative curve envelope so canvas hit
  // testing and transform handles follow the visible path instead of (0, 0).
  const margin = Math.max(1, fontSize * 1.2);
  return { x: curve.x - margin, y: curve.y - margin, width: curve.width + margin * 2, height: curve.height + margin * 2 };
}

function nestedViewport(element: XmlElement, parent: VectorBounds): { matrix: VectorMatrix; viewBox: VectorBounds; bounds: VectorBounds } {
  const bounds = { x: length(element.getAttribute('x'), 0, parent.width), y: length(element.getAttribute('y'), 0, parent.height),
    width: length(element.getAttribute('width'), parent.width, parent.width), height: length(element.getAttribute('height'), parent.height, parent.height) };
  const box = values(element.getAttribute('viewBox') ?? `0 0 ${bounds.width} ${bounds.height}`);
  if (box.length !== 4 || box[2]! <= 0 || box[3]! <= 0 || bounds.width <= 0 || bounds.height <= 0) invalid('The nested SVG viewport is invalid.');
  const viewBox = { x: box[0]!, y: box[1]!, width: box[2]!, height: box[3]! };
  const alignment = (element.getAttribute('preserveAspectRatio') || 'xMidYMid meet').replace(/^defer\s+/, '').split(/\s+/);
  let sx = bounds.width / viewBox.width, sy = bounds.height / viewBox.height, dx = 0, dy = 0;
  if (alignment[0] !== 'none') {
    sx = sy = alignment[1] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
    dx = (bounds.width - viewBox.width * sx) * (/xMax/.test(alignment[0]!) ? 1 : /xMid/.test(alignment[0]!) ? .5 : 0);
    dy = (bounds.height - viewBox.height * sy) * (/YMax/.test(alignment[0]!) ? 1 : /YMid/.test(alignment[0]!) ? .5 : 0);
  }
  return { bounds, viewBox, matrix: multiplyVectorMatrices(translation(bounds.x + dx, bounds.y + dy), [sx, 0, 0, sy, -viewBox.x * sx, -viewBox.y * sy]) };
}

interface Inspected extends VectorDocumentView {
  document: XmlDocument; byId: Map<string, XmlElement>; parentMatrices: Map<string, VectorMatrix>; viewports: Map<string, VectorBounds>;
  presentations: Record<string, Record<string, string>>;
}
function renderedText(element: XmlElement): string {
  return Array.from(element.childNodes).filter(node => node.nodeType === 3 || node.nodeType === 4 ||
    node.nodeType === 1 && !['title', 'desc'].includes((node as XmlElement).localName ?? '')).map(node => node.textContent ?? '').join('');
}
function inspect(source: string, identifyStops = false): Inspected {
  const { document, admitted } = parsedDocument(source, identifyStops), root = document.documentElement!;
  const box = values(root.getAttribute('viewBox') || `0 0 ${admitted.width} ${admitted.height}`);
  const viewBox = { x: box[0]!, y: box[1]!, width: box[2]!, height: box[3]! };
  const list: VectorElementInfo[] = [], byId = new Map<string, XmlElement>(), parentMatrices = new Map<string, VectorMatrix>(), viewports = new Map<string, VectorBounds>();
  const allNodes = new Map(allElements(root).filter(element => element.hasAttribute('id')).map(element => [element.getAttribute('id')!, element]));
  const presentations = resolveSvgPresentations(new TextEncoder().encode(serialized(document)));
  const symbols = root.getElementsByTagNameNS(SVG, 'symbol').length ? readLibrary(root, referencesIn(root)) : [];
  const library = new Set(symbols.map(item => item.id));
  const hasStyles = !!root.getElementsByTagName('style').length;
  const outer = root.cloneNode(false) as XmlElement;
  outer.setAttribute('x', '0'); outer.setAttribute('y', '0'); outer.setAttribute('width', String(admitted.width)); outer.setAttribute('height', String(admitted.height));
  const rootViewport = nestedViewport(outer, { x: 0, y: 0, width: admitted.width, height: admitted.height }).matrix;
  let rootMatrix = identity();
  const visit = (element: XmlElement, parentMatrix: VectorMatrix, viewport: VectorBounds, depth: number, parentId?: string,
    ancestorLocked = false, ancestorDisplayNone = false): VectorBounds | undefined => {
    if (!drawable.has(element.localName ?? '')) return undefined;
    const id = element.getAttribute('id')!, tag = element.localName!;
    const local = ownTransform(element, presentations[id]);
    // The outermost transform is applied before its viewBox mapping. Overlay
    // coordinates live after that mapping, so conjugate instead of doubling
    // physical translations when intrinsic size and viewBox size differ.
    const adjusted = element === root ? multiplyVectorMatrices(multiplyVectorMatrices(invertVectorMatrix(rootViewport), local), rootViewport) : local;
    const ownMatrix = multiplyVectorMatrices(parentMatrix, adjusted);
    if (element === root) rootMatrix = ownMatrix;
    const nested = tag === 'svg' && element !== root ? nestedViewport(element, viewport) : undefined;
    const matrix = nested ? multiplyVectorMatrices(ownMatrix, nested.matrix) : ownMatrix;
    byId.set(id, element); parentMatrices.set(id, parentMatrix);
    viewports.set(id, nested?.viewBox ?? viewport);
    const resolved = { ...attributes(element), ...presentations[id] };
    const ownLocked = element.getAttribute('data-omi-vector-locked') === 'true';
    const displayNone = (resolved.display ?? '').replace(/\s*!important\s*$/i, '').trim() === 'none';
    const invisible = ['hidden', 'collapse'].includes((resolved.visibility ?? '').replace(/\s*!important\s*$/i, '').trim());
    const ownVisibility = style(element).visibility ?? element.getAttribute('visibility');
    const ownInvisible = invisible && (!!ownVisibility && ownVisibility !== 'inherit' ||
      !parentId || presentations[parentId]?.visibility !== resolved.visibility);
    const entry: VectorElementInfo = { id, tag, label: element.getAttribute('data-omi-vector-name') || `${tag}${tag === 'text' ? `: ${renderedText(element).slice(0, 80)}` : ` (${id})`}`,
      isLayer: tag === 'g' && element.getAttribute('data-omi-vector-layer') === 'true', ownLocked,
      locked: ancestorLocked || ownLocked, ownHidden: displayNone || ownInvisible, hidden: ancestorDisplayNone || displayNone || invisible,
      parentId, depth, attributes: resolved, matrix, viewport: nested?.viewBox ?? viewport, bounds: { x: 0, y: 0, width: 0, height: 0 } };
    for (const side of ['start', 'end'] as const) {
      const ref = markerId(resolved['marker-' + side]);
      const info = ref && arrowInfo(allNodes.get(ref), side);
      if (info) (entry.arrows ??= {})[side] = info;
    }
    const fillId = markerId(resolved.fill);
    if (fillId) entry.tile = readTile(allNodes.get(fillId));
    if (tag === 'use') {
      const symbol = localHref(element);
      if (symbol && library.has(symbol)) entry.symbolId = symbol;
    }
    const filter = markerId(resolved.filter);
    if (filter) entry.effects = readFilter(allNodes.get(filter), hasStyles, presentations);
    if (tag === 'text') {
      entry.text = renderedText(element);
      entry.letters = editableLetters(element, entry.text, resolved);
    }
    if (tag === 'path') entry.path = readVectorPath(element.getAttribute('d') ?? '');
    if (element !== root) list.push(entry);
    const children = skipChildren.has(tag) ? [] : elements(element).map(child => visit(child, matrix, nested?.viewBox ?? viewport, depth + 1, id,
      entry.locked, ancestorDisplayNone || displayNone)).filter((value): value is VectorBounds => !!value);
    const ownBounds = managedPathTextBounds(element, allNodes, presentations) ?? localBounds(element, nested?.viewBox ?? viewport, presentations[id], entry.letters);
    if (ownBounds && ['rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline', 'path'].includes(tag))
      entry.geometryBox = ownBounds;
    entry.bounds = nested ? transformedBounds(nested.bounds, ownMatrix) : ownBounds ? transformedBounds(ownBounds, matrix) : union(children);
    return entry.bounds;
  };
  visit(root, identity(), viewBox, -1);
  return { document, byId, parentMatrices, viewports, presentations, svg: serialized(document), width: admitted.width, height: admitted.height,
    viewBox, preserveAspectRatio: root.getAttribute('preserveAspectRatio') || 'xMidYMid meet', rootMatrix, elements: list, symbols };
}

export function inspectVectorDocument(source: string): VectorDocumentView {
  const { svg, width, height, viewBox, preserveAspectRatio, rootMatrix, elements: list, symbols } = inspect(source);
  return { svg, width, height, viewBox, preserveAspectRatio, rootMatrix, elements: list, symbols };
}
function selected(state: Inspected, ids: readonly string[]): XmlElement[] {
  if (!Array.isArray(ids) || !ids.length || ids.length > 1024 || new Set(ids).size !== ids.length) invalid('Select one or more distinct vector objects.');
  const result = ids.map(id => {
    const element = state.byId.get(id);
    if (!element || element === state.document.documentElement) invalid('The selected vector object is unavailable.');
    return element;
  });
  return result.filter(element => !result.some(other => other !== element && allElements(other).includes(element)));
}

function editable(state: Inspected, ids: readonly string[], descendants = true): XmlElement[] {
  const roots = selected(state, ids);
  for (const element of roots) {
    const info = state.elements.find(item => item.id === element.getAttribute('id'))!;
    if (info.locked || info.hidden) unsupported('Unlock and show the selected vector objects before editing them.');
    if (descendants && allElements(element).some(child => child !== element &&
      state.elements.find(item => item.id === child.getAttribute('id'))?.locked))
      unsupported('The selection contains a locked object. Unlock it before changing its container.');
  }
  checkLockedReferences(state, roots, descendants);
  return roots;
}

function checkLockedReferences(state: Inspected, roots: XmlElement[], descendants = true) {
  // A locked <use> or textPath must not be changed indirectly by editing its
  // unlocked source. Follow the already-admitted local reference graph once.
  const pending = state.elements.filter(item => item.locked).map(item => state.byId.get(item.id)!);
  if (!pending.length) return;
  // Container additions change the referenced container without modifying
  // its unrelated locked children. They still change a locked <use> of it.
  const changed = new Set(descendants ? roots.flatMap(element => allElements(element)) : roots);
  const all = new Map(allElements(state.document.documentElement!).map(element => [element.getAttribute('id'), element]));
  const visited = new Set<XmlElement>();
  while (pending.length) {
    const element = pending.pop()!;
    if (visited.has(element)) continue;
    visited.add(element);
    if (changed.has(element)) unsupported('This object is referenced by a locked object. Unlock that object before editing its source.');
    pending.push(...elements(element));
    for (const id of localReferences(element, state.presentations[element.getAttribute('id')!])) {
      const referenced = all.get(id); if (referenced) pending.push(referenced);
    }
  }
}

function referencesIn(root: XmlElement): Set<string> {
  return new Set(allElements(root).flatMap(node => localReferences(node)));
}

function localReferences(element: XmlElement, presentation?: Record<string, string>): string[] {
  const result: string[] = [];
  const values = Array.from(element.attributes).map(attribute => {
    if (attribute.localName === 'href' && attribute.value.startsWith('#')) result.push(attribute.value.slice(1));
    return attribute.value;
  });
  if (presentation) values.push(...Object.values(presentation));
  if (element.localName === 'style') values.push(element.textContent ?? '');
  for (const raw of values) for (const match of raw.replace(/\/\*[\s\S]*?\*\//g, ' ').matchAll(/url\(\s*['"]?#([A-Za-z0-9_.:-]+)['"]?\s*\)/gi)) result.push(match[1]!);
  return result;
}

/** All editor entry points, including disposable geometry workers and shared
 * definition controls, use the same effective lock and visibility boundary. */
export function assertVectorElementsEditable(source: string, ids: readonly string[]): void {
  editable(inspect(source), ids);
}

function editableContainer(state: Inspected, container: XmlElement): void {
  if (container !== state.document.documentElement) { editable(state, [container.getAttribute('id')!], false); return; }
  const presentation = state.presentations[container.getAttribute('id')!] ?? {};
  if (container.getAttribute('data-omi-vector-locked') === 'true' || presentation.display === 'none' ||
    ['hidden', 'collapse'].includes(presentation.visibility ?? '')) unsupported('Unlock and show the drawing before adding objects.');
}

function vectorName(value: string): string {
  if (typeof value !== 'string' || !value.trim() || [...value].length > 120 ||
    [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127))
    invalid('An object or layer name must contain between 1 and 120 printable characters.');
  return value.trim();
}

function ancestors(element: XmlElement): XmlElement[] {
  const result: XmlElement[] = [];
  for (let parent = element.parentNode; parent?.nodeType === 1; parent = parent.parentNode) result.push(parent as XmlElement);
  return result;
}

function reparentLayerObjects(state: Inspected, ids: string[], layerId: string | null): void {
  const root = state.document.documentElement!, items = editable(state, ids);
  const target = layerId === null ? root : state.byId.get(layerId);
  if (!target || (target !== root && (target.localName !== 'g' || target.getAttribute('data-omi-vector-layer') !== 'true')))
    invalid('Choose an existing layer or the drawing root.');
  editableContainer(state, target);
  if (items.some(element => allElements(element).includes(target))) invalid('A layer cannot be moved inside itself or one of its descendants.');
  const targetMatrix = target === root ? state.rootMatrix : state.elements.find(item => item.id === layerId)!.matrix;
  const inverse = invertVectorMatrix(targetMatrix), targetAncestors = [target, ...ancestors(target)];
  const targetViewport = state.viewports.get(target.getAttribute('id')!)!;
  for (const element of items) {
    if (element.parentNode === target) continue;
    const subtree = new Set(allElements(element)), identifiers = new Set([...subtree].map(child => child.getAttribute('id')));
    if (allElements(root).some(other => !subtree.has(other) && localReferences(other, state.presentations[other.getAttribute('id')!]).some(id => identifiers.has(id))))
      unsupported('Detach external uses of this object before moving it between layers.');
    const originalParent = element.parentNode as XmlElement;
    const sourceViewport = state.viewports.get(originalParent.getAttribute('id')!)!;
    const sourceAncestors = ancestors(element);
    if (sourceAncestors.find(item => item.localName === 'svg') !== targetAncestors.find(item => item.localName === 'svg') ||
      sourceViewport.width !== targetViewport.width || sourceViewport.height !== targetViewport.height)
      unsupported('Keep objects in the same SVG viewport when moving them between layers.');
    for (const parent of [...sourceAncestors.filter(item => !targetAncestors.includes(item)),
      ...targetAncestors.filter(item => !sourceAncestors.includes(item))]) {
      const presentation = state.presentations[parent.getAttribute('id')!] ?? {};
      if (['opacity', 'filter', 'clip-path', 'mask', 'mix-blend-mode', 'isolation'].some(name =>
        presentation[name] !== undefined && !['1', 'none', 'normal', 'auto'].includes(presentation[name]!)))
        unsupported('Moving across a compositing layer would change its appearance. Release that effect first.');
    }
    const info = state.elements.find(item => item.id === element.getAttribute('id'))!;
    for (const child of allElements(element)) freezePresentation(child, state.presentations[child.getAttribute('id')!]);
    writeTransform(element, multiplyVectorMatrices(inverse, info.matrix));
    target.appendChild(element);
  }
}
function writeAttributes(element: XmlElement, changes: Record<string, string | number | null>): void {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) invalid('The vector attributes are invalid.');
  for (const [name, raw] of Object.entries(changes)) {
    if (!writable.has(name)) unsupported(`The ${name} attribute is not editable through this control.`);
    if (name === 'fill') element.removeAttribute(beforePattern);
    const previous = style(element);
    if (raw === null) {
      element.removeAttribute(name); delete previous[name];
      if (Object.keys(previous).length) element.setAttribute('style', Object.entries(previous).map(([key, item]) => `${key}:${item}`).join(';'));
      else element.removeAttribute('style');
      continue;
    }
    if (typeof raw !== 'string' && typeof raw !== 'number') invalid('A vector attribute must contain text or a number.');
    const value = typeof raw === 'number' ? format(raw) : raw;
    if (value.length > (name === 'd' || name === 'points' ? 2 * 1024 * 1024 : 16384)) invalid('The vector attribute is too large.');
    if (value.includes(';')) invalid('Enter one attribute value, without additional style declarations.');
    element.setAttribute(name, value);
    // Explicit editor controls must win even over a stylesheet's !important
    // rule. Other authored declarations remain in place.
    if (inherited.has(name) || ['opacity', 'display', 'transform'].includes(name)) {
      previous[name] = `${value.replace(/\s*!important\s*$/i, '')} !important`;
      element.setAttribute('style', Object.entries(previous).map(([key, item]) => `${key}:${item}`).join(';'));
    }
  }
}
function writeArrow(state: Inspected, element: XmlElement, side: ArrowEnd, arrow?: ArrowInfo, rgb?: string, opacity = '1') {
  const name = 'marker-' + side;
  const ref = arrow && rgb && createArrow(state.document.documentElement!, side, arrow, rgb, opacity,
    stem => uniqueId(state.document, stem));
  const value = ref ? 'url(#' + ref + ')' : 'none';
  const declarations = style(element);
  declarations[name] = value + ' !important';
  element.setAttribute(name, value);
  element.setAttribute('style', Object.entries(declarations).map(([k, v]) => k + ':' + v).join(';'));
}

function refreshArrows(state: Inspected, element: XmlElement, changes: Record<string, string | number | null>) {
  if (changes.stroke === undefined && changes['stroke-opacity'] === undefined) return;
  const info = state.elements.find(item => item.id === element.getAttribute('id'));
  if (!info?.arrows) return;
  const rgb = arrowColor({ ...info.attributes, stroke: String(changes.stroke ?? info.attributes.stroke) });
  if (!rgb) return;
  const opacity = String(changes['stroke-opacity'] ?? info.attributes['stroke-opacity'] ?? 1);
  for (const side of ['start', 'end'] as const) {
    const arrow = info.arrows[side];
    if (arrow) writeArrow(state, element, side, arrow, rgb, opacity);
  }
}

function writeText(element: XmlElement, text: string): void {
  if (element.localName !== 'text') unsupported('Text content can only be changed on a text object.');
  if (typeof text !== 'string' || [...text].length > 4096 || [...text].some(character => character.charCodeAt(0) < 32 && !['\t', '\n', '\r'].includes(character))) invalid('The vector text is invalid or too long.');
  if (elements(element).some(child => !['title', 'desc'].includes(child.localName ?? ''))) unsupported('This text has separately formatted spans. Edit those spans in its source application before replacing the entire text.');
  for (const child of Array.from(element.childNodes)) if (child.nodeType === 3 || child.nodeType === 4) element.removeChild(child);
  element.appendChild(element.ownerDocument!.createTextNode(text));
}
function remapCloneIds(document: XmlDocument, clone: XmlElement): void {
  const mapping = new Map<string, string>();
  const occupied = new Set(allElements(document.documentElement!).map(element => element.getAttribute('id')));
  for (const element of allElements(clone)) {
    const old = element.getAttribute('id'); if (!old) continue;
    let index = 1, next = `${old.slice(0, 220)}-copy-${index}`;
    while (occupied.has(next)) next = `${old.slice(0, 220)}-copy-${++index}`;
    occupied.add(next); mapping.set(old, next); element.setAttribute('id', next);
  }
  const urls = (value: string) => value.replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/gi,
    (whole, _quote: string, id: string) => mapping.has(id) ? `url(#${mapping.get(id)})` : whole);
  for (const element of allElements(clone)) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name === 'id') continue;
      let value = urls(attribute.value);
      if (attribute.name === 'data-omi-source-id') value = mapping.get(value) ?? value;
      if ((attribute.localName === 'href') && value.startsWith('#') && mapping.has(value.slice(1))) value = '#' + mapping.get(value.slice(1));
      attribute.value = value;
    }
    if (element.localName === 'style') {
      const text = (element.textContent ?? '').replace(/([^{}]+)\{([^{}]*)\}/g, (_whole, selector: string, body: string) => {
        for (const [old, id] of mapping) selector = selector.replace(new RegExp('#' + old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w.-])', 'g'), '#' + id);
        return selector + '{' + urls(body) + '}';
      });
      element.textContent = text;
    }
  }
}

// Change the viewport, keeping one drawing unit at the same physical scale
// and anchoring absolute artwork to the top left of the original sheet.
export function resizeVectorArtboard(source: string, requested: VectorArtboard): string {
  const size = normalizeVectorArtboard(requested);
  const state = inspect(source), root = state.document.documentElement!;
  editableContainer(state, root);
  if (state.elements.some(item => item.locked)) unsupported('Unlock the drawing before changing the viewport.');
  const { sx, sy, x, y } = paperMapping(state);
  root.setAttribute('data-omi-artboard', ['1', size.width, size.height].join(' '));
  root.setAttribute('viewBox', [-x / sx, -y / sy, size.width / sx, size.height / sy].map(format).join(' '));
  const declarations = style(root);
  for (const axis of ['width', 'height'] as const) {
    root.setAttribute(axis, String(size[axis]));
    delete declarations[axis];
  }
  if (Object.keys(declarations).length) root.setAttribute('style', Object.entries(declarations).map(([k, v]) => k + ':' + v).join(';'));
  else root.removeAttribute('style');
  const next = inspect(serialized(state.document));
  if (next.width !== size.width || next.height !== size.height) unsupported('The SVG overrides its viewport dimensions.');
  return next.svg;
}

function viewportMatrix(state: Inspected): VectorMatrix {
  const { sx, sy, x, y } = paperMapping(state);
  return [sx, 0, 0, sy, x, y];
}

function checkTransferParents(state: Inspected, parents: XmlElement[]) {
  for (const parent of parents) {
    const props = state.presentations[parent.getAttribute('id')!] ?? {};
    if ((parent.localName === 'svg' && parent !== state.document.documentElement) ||
      ['opacity', 'filter', 'clip-path', 'mask', 'mix-blend-mode', 'isolation'].some(name =>
        props[name] !== undefined && !['1', 'none', 'normal', 'auto'].includes(props[name]!)))
      unsupported('Transfer the whole clipping or compositing group.');
  }
}

/** Only selected content and its local dependencies go to the in-memory
 * clipboard. No unrelated layers, source documents or global CSS rules. */
export function copyVectorObjects(source: string, ids: string[]): string {
  const state = inspect(source, true), root = state.document.documentElement!;
  const selectedRoots = new Set(editable(state, ids));
  const ordered = allElements(root).filter(node => selectedRoots.has(node));
  const byId = new Map(allElements(root).map(node => [node.getAttribute('id'), node]));
  const dependencies = new Set<XmlElement>(), included = new Set<XmlElement>();
  const pending = ordered.slice();
  while (pending.length) {
    const node = pending.pop()!;
    if (included.has(node)) continue;
    included.add(node);
    if (['style', 'svg', 'defs'].includes(node.localName ?? '')) unsupported('Nested styles and viewports cannot be transferred.');
    pending.push(...elements(node));
    for (const id of localReferences(node, state.presentations[node.getAttribute('id')!])) {
      const definition = byId.get(id);
      if (!definition) invalid('Missing local definition.');
      if (!included.has(definition)) {
        if (!selectedRoots.has(definition)) dependencies.add(definition);
        pending.push(definition);
      }
    }
  }
  const doc = new DOMParser().parseFromString('<svg xmlns="' + SVG + '"><defs/></svg>', 'image/svg+xml');
  const sheet = doc.documentElement!, defs = sheet.firstChild!;
  sheet.setAttribute('width', String(state.width)); sheet.setAttribute('height', String(state.height));
  const box = state.viewBox;
  sheet.setAttribute('viewBox', [box.x, box.y, box.width, box.height].join(' '));
  sheet.setAttribute('preserveAspectRatio', state.preserveAspectRatio);
  const matrices = new Map(state.elements.map(info => [info.id, info.matrix]));
  for (const item of [...dependencies, ...ordered]) {
    const visible = selectedRoots.has(item);
    const parents = ancestors(item);
    if (!visible && parents.some(parent => included.has(parent))) continue;
    if (!visible && !parents.some(parent => parent.localName === 'defs'))
      unsupported('Select the source of the clone too.');
    if (visible) checkTransferParents(state, parents);
    const clone = doc.importNode(item, true) as XmlElement;
    for (const child of allElements(clone)) {
      if (child.getAttribute('data-omi-vector-locked') === 'true') unsupported('A referenced element is locked.');
      const props = state.presentations[child.getAttribute('id')!];
      if (drawable.has(child.localName ?? '')) {
        freezePresentation(child, props);
        // Percentages on visible shapes would otherwise rescale when pasted
        // into a different viewport. Leave objectBoundingBox definitions alone.
        if (visible) for (const attr of Array.from(child.attributes)) {
          if (!attr.value.trim().endsWith('%') || !/^(?:x|y|x1|x2|y1|y2|cx|cy|rx|ry|r|width|height)$/.test(attr.name)) continue;
          const reference = attr.name === 'r' ? Math.hypot(box.width, box.height) / Math.SQRT2
            : /^(?:y|y1|y2|cy|ry|height)$/.test(attr.name) ? box.height : box.width;
          child.setAttribute(attr.name, format(length(attr.value, 0, reference)));
        }
      } else if (child.localName === 'stop') {
        // Stylesheets stay with the source, including selectors on gradient stops.
        const declarations = style(child);
        declarations['stop-color'] = (props?.['stop-color'] ?? 'black') + ' !important';
        declarations['stop-opacity'] = (props?.['stop-opacity'] ?? '1') + ' !important';
        child.setAttribute('style', Object.entries(declarations).map(([k, v]) => k + ':' + v).join(';'));
      }
      const origin = byId.get(child.getAttribute('data-omi-source-id'));
      if (!origin || !included.has(origin)) child.removeAttribute('data-omi-source-id');
    }
    if (visible) writeTransform(clone, matrices.get(item.getAttribute('id')!)!);
    (visible ? sheet : defs).appendChild(clone);
  }
  return inspect(serialized(doc)).svg;
}

export function pasteVectorObjects(source: string, fragment: string, layerId: string | null) {
  const state = inspect(source), transfer = inspect(fragment);
  const root = state.document.documentElement!, target = layerId === null ? root : state.byId.get(layerId);
  if (!target || target !== root && (target.localName !== 'g' || target.getAttribute('data-omi-vector-layer') !== 'true'))
    invalid('Unknown paste layer.');
  editableContainer(state, target);
  checkTransferParents(state, [target, ...ancestors(target)]);
  const layer = target === root ? state.rootMatrix : state.elements.find(item => item.id === layerId)!.matrix;
  const incoming = transfer.document.documentElement!, targets = elements(incoming).filter(node => drawable.has(node.localName ?? ''));
  if (!targets.length || targets.length > 1024 || allElements(incoming).some(node => node.localName === 'style' ||
    (node.localName === 'svg' && node !== incoming))) unsupported('Unsupported clipboard content.');
  // A single remapping covers dependencies shared by multiple selected roots.
  const part = state.document.importNode(incoming, true) as XmlElement;
  remapCloneIds(state.document, part);
  const paper = viewportMatrix(transfer);
  const roots = transfer.elements.filter(element => element.depth === 0);
  const box = transformedBounds(union(roots.map(item => item.bounds)), paper);
  // Keep the original position where possible. If the selection would miss
  // a smaller sheet, centre it as one group without changing physical size.
  const dx = box.x >= state.width || box.x + box.width < 0 ? (state.width - box.width) / 2 - box.x : 0;
  const dy = box.y >= state.height || box.y + box.height < 0 ? (state.height - box.height) / 2 - box.y : 0;
  const placement = multiplyVectorMatrices(invertVectorMatrix(multiplyVectorMatrices(viewportMatrix(state), layer)),
    multiplyVectorMatrices(translation(dx, dy), paper));
  const ids: string[] = [];
  for (const node of elements(part)) {
    if (node.localName === 'defs') {
      if (elements(node).length) root.appendChild(node);
    } else {
      if (!drawable.has(node.localName ?? '')) invalid('Unexpected clipboard element.');
      writeTransform(node, multiplyVectorMatrices(placement, roots[ids.length]!.matrix));
      ids.push(node.getAttribute('id')!);
      target.appendChild(node);
    }
  }
  const next = inspect(serialized(state.document));
  return { svg: next.svg, ids };
}

function shapePath(element: XmlElement, viewport: VectorBounds): VectorPathSegment[] {
  const n = (key: string, fallback = 0) => length(element.getAttribute(key), fallback,
    /^(?:y|y1|y2|cy|height|ry)$/.test(key) ? viewport.height : key === 'r' ? Math.hypot(viewport.width, viewport.height) / Math.SQRT2 : viewport.width);
  const move = (x: number, y: number): VectorPathSegment => ({ command: 'M', x, y });
  const line = (x: number, y: number): VectorPathSegment => ({ command: 'L', x, y });
  switch (element.localName) {
    case 'path': return readVectorPath(element.getAttribute('d') ?? '');
    case 'line': return [move(n('x1'), n('y1')), line(n('x2'), n('y2'))];
    case 'polyline': case 'polygon': {
      const points = values(element.getAttribute('points') ?? '');
      if (points.length % 2 || !points.length) invalid('The shape has no complete point list.');
      const result = points.filter((_, index) => index % 2 === 0).map((x, index) => index ? line(x, points[index * 2 + 1]!) : move(x, points[1]!));
      if (element.localName === 'polygon') result.push({ command: 'Z' });
      return result;
    }
    case 'circle': case 'ellipse': {
      const cx = n('cx'), cy = n('cy'), rx = element.localName === 'circle' ? n('r') : n('rx'), ry = element.localName === 'circle' ? n('r') : n('ry');
      return [move(cx + rx, cy), { command: 'A', rx, ry, rotation: 0, largeArc: 0, sweep: 1, x: cx - rx, y: cy },
        { command: 'A', rx, ry, rotation: 0, largeArc: 0, sweep: 1, x: cx + rx, y: cy }, { command: 'Z' }];
    }
    case 'rect': {
      const x = n('x'), y = n('y'), width = n('width'), height = n('height');
      const rx = Math.min(width / 2, n('rx', n('ry'))), ry = Math.min(height / 2, n('ry', rx));
      if (!rx || !ry) return [move(x, y), line(x + width, y), line(x + width, y + height), line(x, y + height), { command: 'Z' }];
      const corner = (px: number, py: number): VectorPathSegment => ({ command: 'A', rx, ry, rotation: 0, largeArc: 0, sweep: 1, x: px, y: py });
      return [move(x + rx, y), line(x + width - rx, y), corner(x + width, y + ry), line(x + width, y + height - ry),
        corner(x + width - rx, y + height), line(x + rx, y + height), corner(x, y + height - ry), line(x, y + ry), corner(x + rx, y), { command: 'Z' }];
    }
    default: return unsupported('Convert geometric shapes to paths, or select a font to outline text first.');
  }
}
function asPath(element: XmlElement, viewport: VectorBounds, presentation?: Record<string, string>): XmlElement {
  if (element.localName === 'path') return element;
  const geometry = new Set(['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'points']);
  const result = element.ownerDocument!.createElementNS(SVG, 'path');
  for (const attribute of Array.from(element.attributes)) if (!geometry.has(attribute.name)) result.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
  result.setAttribute('d', serializeVectorPath(shapePath(element, viewport)));
  for (const child of Array.from(element.childNodes)) result.appendChild(child.cloneNode(true));
  freezePresentation(result, presentation);
  element.parentNode!.replaceChild(result, element);
  return result;
}

export function editVectorPathNode(source: readonly VectorPathSegment[], index: number, point: 'end' | 'control1' | 'control2', x: number, y: number): VectorPathSegment[] {
  const segments = readVectorPath(serializeVectorPath(source)), selected = segments[index];
  if (!Number.isSafeInteger(index) || !selected || selected.command === 'Z') invalid('Select a path node.');
  if (!['end', 'control1', 'control2'].includes(point)) invalid('Select an endpoint or a Bézier control handle.');
  number(x); number(y);
  if (point === 'control1') { if (!['C', 'Q'].includes(selected.command)) invalid('This node has no first control handle.'); selected.x1 = x; selected.y1 = y; }
  else if (point === 'control2') { if (selected.command !== 'C') invalid('This node has no second control handle.'); selected.x2 = x; selected.y2 = y; }
  else {
    const dx = x - selected.x!, dy = y - selected.y!;
    let start = index;
    while (start > 0 && segments[start]!.command !== 'M') start--;
    let end = start + 1;
    while (end < segments.length && !['M', 'Z'].includes(segments[end]!.command)) end++;
    const closed = segments[end]?.command === 'Z', last = segments[end - 1], beginning = segments[start]!;
    const joined = closed && last && last !== beginning && last.x === beginning.x && last.y === beginning.y;
    selected.x = x; selected.y = y;
    if (selected.command === 'C') { selected.x2! += dx; selected.y2! += dy; }
    const next = segments[index + 1];
    if (next?.command === 'C') { next.x1! += dx; next.y1! += dy; }
    // Closed glyph contours often end in a curve whose endpoint duplicates
    // the initial M. They are one topological node, not an extra closing edge.
    if (joined && index === start) {
      last.x = x; last.y = y;
      if (last.command === 'C') { last.x2! += dx; last.y2! += dy; }
    } else if (joined && index === end - 1) {
      beginning.x = x; beginning.y = y;
      const outgoing = segments[start + 1];
      if (outgoing?.command === 'C') { outgoing.x1! += dx; outgoing.y1! += dy; }
    }
  }
  return readVectorPath(serializeVectorPath(segments));
}
/** Subdivide at the segment parameter, independent of screen zoom or
 * arclength. De Casteljau preserves the exact control polygons on both sides. */
export function insertVectorPathNode(source: readonly VectorPathSegment[], index: number, fraction = 0.5): VectorPathSegment[] {
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction >= 1) invalid('Choose a position inside a segment.');
  const mix = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    ({ x: a.x * (1 - fraction) + b.x * fraction, y: a.y * (1 - fraction) + b.y * fraction });
  const segments = readVectorPath(serializeVectorPath(source)), selected = segments[index];
  if (!Number.isSafeInteger(index) || !selected || selected.command === 'M') invalid('Select a drawing segment to split.');
  const start = segmentStart(segments, index);
  const end = selected.command === 'Z' ? segments.slice(0, index).reverse().find(segment => segment.command === 'M')! : selected;
  const endPoint = { x: end.x!, y: end.y! };
  if (selected.command === 'C') {
    const p = mix(start, { x: selected.x1!, y: selected.y1! });
    const q = mix({ x: selected.x1!, y: selected.y1! }, { x: selected.x2!, y: selected.y2! });
    const r = mix({ x: selected.x2!, y: selected.y2! }, endPoint), s = mix(p, q), t = mix(q, r), middle = mix(s, t);
    segments.splice(index, 1, { command: 'C', x1: p.x, y1: p.y, x2: s.x, y2: s.y, ...middle }, { command: 'C', x1: t.x, y1: t.y, x2: r.x, y2: r.y, ...endPoint });
  } else if (selected.command === 'Q') {
    const p = mix(start, { x: selected.x1!, y: selected.y1! }), q = mix({ x: selected.x1!, y: selected.y1! }, endPoint), middle = mix(p, q);
    segments.splice(index, 1, { command: 'Q', x1: p.x, y1: p.y, ...middle }, { command: 'Q', x1: q.x, y1: q.y, ...endPoint });
  } else if (selected.command === 'A') {
    const curve = arc(start.x, start.y, selected);
    if (curve) {
      const middle = arcPoint(curve, curve.theta + curve.delta * fraction);
      // SVG may scale both radii to reach the original endpoints. Keep those
      // corrected radii and choose each part's large-arc flag independently.
      const part = { ...selected, rx: curve.rx, ry: curve.ry };
      segments.splice(index, 1,
        { ...part, ...middle, largeArc: Math.abs(curve.delta * fraction) > Math.PI ? 1 : 0 },
        { ...part, ...endPoint, largeArc: Math.abs(curve.delta * (1 - fraction)) > Math.PI ? 1 : 0 });
    } else segments.splice(index, 0, { command: 'L', ...mix(start, endPoint) });
  } else segments.splice(index, 0, { command: 'L', ...mix(start, endPoint) });
  return readVectorPath(serializeVectorPath(segments));
}
export function deleteVectorPathNode(source: readonly VectorPathSegment[], index: number): VectorPathSegment[] {
  const segments = readVectorPath(serializeVectorPath(source)), selected = segments[index];
  if (!Number.isSafeInteger(index) || !selected || selected.command === 'Z') invalid('Select a path node to delete.');
  if (selected.command === 'M') {
    const next = segments[index + 1];
    if (!next || next.command === 'M' || next.command === 'Z') invalid('A subpath must retain its starting node.');
    segments[index + 1] = { command: 'M', x: next.x!, y: next.y! };
  }
  segments.splice(index, 1);
  return readVectorPath(serializeVectorPath(segments));
}
export function shapeVectorPathNode(source: readonly VectorPathSegment[], index: number, kind: 'smooth' | 'corner'): VectorPathSegment[] {
  const path = readVectorPath(serializeVectorPath(source)), node = bezierJunction(path, index);
  if (!node?.incoming || !node.outgoing || node.incoming.command === 'A' || node.outgoing.command === 'A')
    unsupported('Choose a node with an incoming and outgoing line or Bézier curve.');
  const segments = canCreateHandles(node) ? createBezierHandles(path, index) : path;
  const incoming = segments[node.incoming.index]!, outgoing = segments[node.outgoing.index]!;
  const start = node.incoming.start, end = node.anchor, after = node.outgoing.end;
  if (kind === 'corner') { incoming.x2 = end.x; incoming.y2 = end.y; outgoing.x1 = end.x; outgoing.y1 = end.y; }
  else {
    let dx = after.x - start.x, dy = after.y - start.y;
    // The neighbours of a two-curve lens coincide. Use an existing tangent.
    if (!dx && !dy && node.outgoing.control) {
      dx = outgoing.x1! - end.x; dy = outgoing.y1! - end.y;
    }
    if (!dx && !dy && node.incoming.control) {
      dx = end.x - incoming.x2!; dy = end.y - incoming.y2!;
    }
    const magnitude = Math.hypot(dx, dy);
    if (!magnitude || incoming === outgoing) unsupported('This node has no unique smoothing direction.');
    const left = Math.hypot(end.x - start.x, end.y - start.y) / 3, right = Math.hypot(after.x - end.x, after.y - end.y) / 3;
    incoming.x2 = end.x - dx / magnitude * left; incoming.y2 = end.y - dy / magnitude * left;
    outgoing.x1 = end.x + dx / magnitude * right; outgoing.y1 = end.y + dy / magnitude * right;
  }
  return readVectorPath(serializeVectorPath(segments));
}

/** Every operation owns a detached XML tree. Admission after serialization
 * means an invalid edit never replaces the caller's existing SVG draft. */
export function applyVectorDocumentEdit(source: string, command: VectorDocumentEdit): string {
  const state = inspect(source), root = state.document.documentElement!;
  if (!command || typeof command !== 'object') invalid('The vector operation is invalid.');
  const one = (id: string) => selected(state, [id])[0]!;
  if (command.type !== 'add' && command.type !== 'layer-add' && command.type !== 'lock' && command.type !== 'visibility') {
    if ('ids' in command) editable(state, command.ids);
    else if ('id' in command) editable(state, [command.id], command.type !== 'rename');
  }
  switch (command.type) {
    case 'layer-add': {
      editableContainer(state, root);
      const layer = state.document.createElementNS(SVG, 'g');
      layer.setAttribute('id', uniqueId(state.document, 'omi-layer'));
      layer.setAttribute('data-omi-vector-layer', 'true');
      layer.setAttribute('data-omi-vector-name', vectorName(command.name));
      // New editor structure must not accidentally acquire effects from a
      // broad imported `g` stylesheet selector.
      freezePresentation(layer, { opacity: '1', filter: 'none', 'clip-path': 'none', mask: 'none', transform: 'none', display: 'inline', visibility: 'visible' });
      root.appendChild(layer); break;
    }
    case 'layer-role': {
      const group = one(command.id);
      if (group.localName !== 'g' || typeof command.enabled !== 'boolean') invalid('Choose a group to change its layer role.');
      // Preserve the actual group and its inherited paint, clipping, and transforms.
      if (command.enabled) group.setAttribute('data-omi-vector-layer', 'true');
      else group.removeAttribute('data-omi-vector-layer');
      break;
    }
    case 'rename': one(command.id).setAttribute('data-omi-vector-name', vectorName(command.name)); break;
    case 'lock': {
      if (typeof command.locked !== 'boolean') invalid('The object lock state is invalid.');
      const element = one(command.id);
      if (command.locked) element.setAttribute('data-omi-vector-locked', 'true');
      else element.removeAttribute('data-omi-vector-locked');
      break;
    }
    case 'visibility': {
      if (typeof command.visible !== 'boolean') invalid('The object visibility is invalid.');
      writeAttributes(one(command.id), command.visible ? { display: 'inline', visibility: 'visible' } : { display: 'none' });
      break;
    }
    case 'move-to-layer': reparentLayerObjects(state, command.ids, command.layerId); break;
    case 'add': {
      if (!['rect', 'ellipse', 'line', 'path', 'text', 'shape'].includes(command.kind)) invalid('The new vector object type is invalid.');
      const parent = command.parentId ? state.byId.get(command.parentId) : root;
      if (!parent || !['g', 'svg'].includes(parent.localName ?? '')) invalid('Add objects to the canvas or a group.');
      editableContainer(state, parent);
      const object = state.document.createElementNS(SVG, command.kind === 'shape' ? 'path' : command.kind), box = state.viewBox;
      object.setAttribute('id', uniqueId(state.document));
      const x = box.x + box.width * .1, y = box.y + box.height * .1, width = box.width * .3, height = box.height * .3;
      const defaults: Record<string, string | number> = command.kind === 'rect' ? { x, y, width, height, fill: '#6d2130' }
        : command.kind === 'ellipse' ? { cx: x + width / 2, cy: y + height / 2, rx: width / 2, ry: height / 2, fill: '#6d2130' }
          : command.kind === 'line' ? { x1: x, y1: y, x2: x + width, y2: y + height, stroke: '#1e293b', 'stroke-width': 2 }
            : command.kind === 'path' ? { d: `M${format(x)} ${format(y)} L${format(x + width)} ${format(y)} L${format(x + width / 2)} ${format(y + height)} Z`, fill: '#6d2130' }
              : { x, y: y + 20, 'font-size': 20, 'font-family': 'sans-serif', fill: '#1e293b' };
      if (command.kind === 'shape') {
        const shape = { ...command.settings, box: shapeBox(state) };
        writeAttributes(object, { d: shapePathData(shape), fill: shape.kind === 'arc' ? 'none' : '#99b9e8',
          stroke: '#243c5a', 'stroke-width': 2 });
        object.setAttribute(SHAPE_KEY, shapeMetadata(shape));
      } else writeAttributes(object, { ...defaults, ...command.attributes });
      if (command.kind === 'shape' || command.attributes?.transform === undefined) {
        const parentMatrix = parent === root ? state.rootMatrix : state.elements.find(element => element.id === parent.getAttribute('id'))!.matrix;
        writeTransform(object, invertVectorMatrix(parentMatrix));
      }
      if (command.kind === 'text') writeText(object, command.text ?? 'Text');
      parent.appendChild(object); break;
    }
    case 'letter': {
      const layout = state.elements.find(item => item.id === command.id)?.letters;
      if (!layout) unsupported('The selected text has complex positioning or formatting.');
      setLetterPosition(one(command.id), layout, command.index, command.position);
      break;
    }
    case 'symbol-save': case 'symbol-place': case 'symbol-rename': case 'symbol-delete': case 'symbol-detach': case 'pattern':
      editLibrary(state, command); break;
    case 'arrange': {
      const ids = new Set(selected(state, command.ids).map(item => item.getAttribute('id')));
      const items = state.elements.filter(item => ids.has(item.id));
      const { x, y, sx, sy } = paperMapping(state);
      const sheet = { x: -x / sx, y: -y / sy, width: state.width / sx, height: state.height / sy };
      for (const { id, delta } of arrangeObjects(items, sheet, command.rule)) {
        if (Math.abs(delta) < 1e-9) continue;
        const el = one(id), parent = state.parentMatrices.get(id)!;
        const move = command.rule.axis === 'x' ? translation(delta, 0) : translation(0, delta);
        const local = multiplyVectorMatrices(multiplyVectorMatrices(invertVectorMatrix(parent), move), parent);
        writeTransform(el, multiplyVectorMatrices(local, ownTransform(el, state.presentations[id])));
      }
      break;
    }
    case 'effects': {
      const element = one(command.id);
      const item = state.elements.find(el => el.id === command.id)!;
      const box = item.geometryBox ?? transformedBounds(item.bounds, invertVectorMatrix(item.matrix));
      const stroke = item.attributes.stroke === 'none' ? 0 : Number.parseFloat(item.attributes['stroke-width'] ?? '1') || 0;
      const values = effectProperties(root, command.settings, box, Math.max(stroke, 0), stem => uniqueId(state.document, stem));
      const declarations = style(element);
      for (const [name, value] of Object.entries(values)) {
        if (name === 'filter') element.setAttribute(name, value);
        else element.removeAttribute(name);
        declarations[name] = value + ' !important';
      }
      element.setAttribute('style', Object.entries(declarations).map(([name, value]) => name + ':' + value).join(';'));
      break;
    }
    case 'restore-text': {
      if (state.elements.some(el => (el.id === command.id && el.isLayer) || (el.parentId === command.id && el.hidden)))
        unsupported('Restore a lettering group with visible glyphs.');
      restoreOutlinedText(one(command.id));
      break;
    }
    case 'reshape': {
      const element = one(command.id);
      const original = readShape(attributes(element));
      if (element.localName !== 'path' || !original || original.kind !== command.settings.kind)
        unsupported('Only an intact parametric shape can be adjusted.');
      const shape = { ...command.settings, box: original.box };
      element.setAttribute('d', shapePathData(shape));
      element.setAttribute(SHAPE_KEY, shapeMetadata(shape));
      break;
    }
    case 'arrows': {
      const element = one(command.id);
      if (!['line', 'path', 'polyline'].includes(element.localName ?? '')) unsupported('Select a line or an open path.');
      const info = state.elements.find(item => item.id === command.id)!;
      const { start, end, size } = command.settings;
      const rgb = arrowColor(info.attributes);
      for (const side of ['start', 'end'] as const) {
        const kind = side === 'start' ? start : end;
        if (kind === 'keep') continue;
        if (kind !== 'none' && !rgb) unsupported('Choose a solid RGB stroke before adding arrows.');
        writeArrow(state, element, side, kind === 'none' ? undefined : { kind, size }, rgb, info.attributes['stroke-opacity']);
      }
      break;
    }
    case 'paint': {
      if (!['fill', 'stroke'].includes(command.channel) || !/^#[0-9a-f]{6}$/i.test(command.rgb)) invalid('Invalid solid paint.');
      for (const element of selected(state, command.ids)) {
        const changes = { [command.channel]: command.rgb };
        writeAttributes(element, changes);
        refreshArrows(state, element, changes);
      }
      break;
    }
    case 'attributes': {
      const element = one(command.id); writeAttributes(element, command.attributes);
      refreshArrows(state, element, command.attributes);
      if (command.text !== undefined) writeText(element, command.text); break;
    }
    case 'delete': for (const element of selected(state, command.ids)) element.parentNode!.removeChild(element); break;
    case 'duplicate': for (const element of selected(state, command.ids)) {
      const clone = element.cloneNode(true) as XmlElement;
      for (const member of allElements(clone)) freezePresentation(member, state.presentations[member.getAttribute('id') ?? '']);
      remapCloneIds(state.document, clone);
      const parent = state.parentMatrices.get(element.getAttribute('id')!)!;
      const moved = multiplyVectorMatrices(multiplyVectorMatrices(multiplyVectorMatrices(invertVectorMatrix(parent), translation(10, 10)), parent), ownTransform(element, state.presentations[element.getAttribute('id')!]));
      writeTransform(clone, moved); element.parentNode!.insertBefore(clone, element.nextSibling);
    } break;
    case 'reorder': {
      const element = one(command.id), parent = element.parentNode!, siblings = elements(parent as XmlElement), index = siblings.indexOf(element);
      if (command.direction === 'front') parent.appendChild(element);
      else if (command.direction === 'back') parent.insertBefore(element, siblings[0]!);
      else if (command.direction === 'forward' && siblings[index + 1]) parent.insertBefore(element, siblings[index + 1]!.nextSibling);
      else if (command.direction === 'backward' && siblings[index - 1]) parent.insertBefore(element, siblings[index - 1]!);
      break;
    }
    case 'group': {
      const items = selected(state, command.ids), parent = items[0]!.parentNode;
      if (items.length < 2 || !parent || items.some(element => element.parentNode !== parent)) unsupported('Group objects that share the same parent.');
      const ordered = elements(parent as XmlElement).filter(element => items.includes(element)), group = state.document.createElementNS(SVG, 'g');
      group.setAttribute('id', uniqueId(state.document, 'omi-group')); parent.insertBefore(group, ordered[0]!);
      freezePresentation(group, { opacity: '1', filter: 'none', 'clip-path': 'none', mask: 'none', transform: 'none', display: 'inline' });
      for (const element of ordered) {
        for (const member of allElements(element)) freezePresentation(member, state.presentations[member.getAttribute('id') ?? '']);
        group.appendChild(element);
      } break;
    }
    case 'ungroup': {
      const group = one(command.id);
      if (group.localName !== 'g') unsupported('Select a group to ungroup.');
      const properties = { ...attributes(group), ...state.presentations[command.id] };
      if (['opacity', 'filter', 'clip-path', 'mask', 'mix-blend-mode', 'isolation'].some(name => properties[name] !== undefined &&
        !['1', 'none', 'normal', 'auto'].includes(properties[name]!))) unsupported('This group has a compositing effect. Ungrouping it would change its appearance.');
      if (root.getElementsByTagName('style').length && (group.getAttribute('class') || /[>+~]|#[\w-]/.test(Array.from(root.getElementsByTagName('style')).map(element => element.textContent).join(' '))))
        unsupported('This group participates in a stylesheet. Keep its structure to preserve the artwork.');
      if (elements(group).some(child => !drawable.has(child.localName ?? '') && !['title', 'desc'].includes(child.localName ?? '')))
        unsupported('This group contains shared definitions. Keep the group to preserve those references.');
      for (const child of elements(group)) {
        if (!drawable.has(child.localName ?? '')) continue;
        const transform = multiplyVectorMatrices(ownTransform(group, state.presentations[command.id]), ownTransform(child, state.presentations[child.getAttribute('id')!]));
        freezePresentation(child, state.presentations[child.getAttribute('id')!]);
        writeTransform(child, transform);
        const childStyle = style(child);
        for (const [name, value] of Object.entries(properties)) if ((inherited.has(name) || name === 'display' || name.startsWith('data-omi-')) &&
          !child.hasAttribute(name) && !Object.hasOwn(childStyle, name)) child.setAttribute(name, value);
        group.parentNode!.insertBefore(child, group);
      }
      group.parentNode!.removeChild(group); break;
    }
    case 'transform': {
      const dx = number(command.translateX ?? 0), dy = number(command.translateY ?? 0), sx = number(command.scaleX ?? 1), sy = number(command.scaleY ?? 1);
      if (!sx || !sy) invalid('Object scaling must not collapse a dimension to zero.');
      const cx = number(command.centerX ?? 0), cy = number(command.centerY ?? 0), degrees = number(command.rotation ?? 0);
      const rotation = parseVectorTransform(`rotate(${format(degrees)})`);
      const skewX = number(command.skewX ?? 0), skewY = number(command.skewY ?? 0);
      if (Math.max(Math.abs(skewX), Math.abs(skewY)) > 85) invalid('Skew must be between −85 and 85 degrees.');
      // Two successive shears preserve area even at 45° on both axes.
      const shear: VectorMatrix = skewX || skewY ? parseVectorTransform(`skewY(${format(skewY)}) skewX(${format(skewX)})`) : [1, 0, 0, 1, 0, 0];
      const linear = multiplyVectorMatrices(rotation, multiplyVectorMatrices(shear, [sx, 0, 0, sy, 0, 0]));
      const transformation = multiplyVectorMatrices(multiplyVectorMatrices(translation(dx + cx, dy + cy), linear), translation(-cx, -cy));
      for (const element of selected(state, command.ids)) {
        const parent = state.parentMatrices.get(element.getAttribute('id')!)!;
        const next = multiplyVectorMatrices(multiplyVectorMatrices(multiplyVectorMatrices(invertVectorMatrix(parent), transformation), parent), ownTransform(element, state.presentations[element.getAttribute('id')!]));
        writeTransform(element, next);
      } break;
    }
    case 'convert-to-path': for (const element of selected(state, command.ids)) asPath(element, state.viewports.get(element.getAttribute('id')!)!, state.presentations[element.getAttribute('id')!]); break;
    case 'path': asPath(one(command.id), state.viewports.get(command.id)!, state.presentations[command.id]).setAttribute('d', serializeVectorPath(command.segments)); break;
    case 'path-node': case 'insert-node': case 'delete-node': case 'smooth-node': case 'corner-node': {
      const element = asPath(one(command.id), state.viewports.get(command.id)!, state.presentations[command.id]), segments = readVectorPath(element.getAttribute('d') ?? '');
      const next = command.type === 'path-node' ? editVectorPathNode(segments, command.index, command.point, command.x, command.y)
        : command.type === 'insert-node' ? insertVectorPathNode(segments, command.index, command.fraction)
          : command.type === 'delete-node' ? deleteVectorPathNode(segments, command.index)
            : shapeVectorPathNode(segments, command.index, command.type === 'smooth-node' ? 'smooth' : 'corner');
      element.setAttribute('d', serializeVectorPath(next)); break;
    }
    default: invalid('The vector operation is unsupported.');
  }
  if (root.getElementsByTagNameNS(SVG, 'pattern').length &&
      ['pattern', 'delete', 'symbol-delete', 'symbol-save', 'attributes', 'paint', 'restore-text'].includes(command.type))
    pruneTiles(root, referencesIn(root));
  if ((command.type === 'effects' || command.type === 'delete' || command.type === 'restore-text') &&
      root.getElementsByTagNameNS(SVG, 'filter').length) {
    pruneEffects(root, referencesIn(root));
  }
  if (command.type === 'arrows' || command.type === 'delete' ||
      (command.type === 'paint' && command.channel === 'stroke') ||
      (command.type === 'attributes' && ('stroke' in command.attributes || 'stroke-opacity' in command.attributes))) {
    pruneArrowheads(root);
  }
  return inspectSvgImage(new TextEncoder().encode(serialized(state.document))).svg;
}

function editLibrary(state: Inspected, command: LibraryEdit) {
  const { document, symbols } = state, root = document.documentElement!;
  const symbol = (id: string) => {
    const entry = symbols.find(item => item.id === id);
    if (!entry) unsupported('Select a symbol in this drawing.');
    return entry;
  };
  const definition = (entry: ArtworkSymbol) => {
    const node = Array.from(root.getElementsByTagNameNS(SVG, 'symbol')).find(el => el.getAttribute('id') === entry.id);
    if (!entry.managed || !node || allElements(node).some(el => el.getAttribute('data-omi-vector-locked') === 'true'))
      unsupported('Choose an editable Studio symbol.');
    return node;
  };
  const editableDefinition = (id: string) => {
    editableContainer(state, root);
    const node = definition(symbol(id));
    checkLockedReferences(state, [node]);
    return node;
  };
  if (command.type === 'symbol-delete' || command.type === 'symbol-rename') {
    const node = editableDefinition(command.symbol);
    if (command.type === 'symbol-rename') node.setAttribute(symbolKey, vectorName(command.name));
    else {
      if (symbol(command.symbol).referenced) unsupported('Detach or remove all symbol instances first.');
      node.parentNode!.removeChild(node);
    }
    return;
  }
  if (command.type === 'symbol-save') {
    editableContainer(state, root);
    const old = command.replace === undefined ? undefined : editableDefinition(command.replace);
    if (!old && symbols.length >= 128) unsupported('The symbol library is full.');
    const roots = new Set(selected(state, command.ids).map(el => el.getAttribute('id')));
    const items = state.elements.filter(item => roots.has(item.id));
    if (items.some(item => item.isLayer)) unsupported('Select objects inside the layer.');
    const box = union(items.map(item => item.bounds));
    if (box.width < 1e-6 || box.height < 1e-6) unsupported('A symbol needs a positive width and height.');
    // The clipboard projection freezes the cascade, resolves percentages and
    // flattens ancestor transforms. Keep references to this drawing's defs.
    const snapshot = new DOMParser().parseFromString(copyVectorObjects(state.svg, command.ids), 'image/svg+xml');
    const master = document.createElementNS(SVG, 'symbol');
    for (const child of elements(snapshot.documentElement!)) if (drawable.has(child.localName ?? ''))
      master.appendChild(document.importNode(child, true));
    remapCloneIds(document, master);
    master.setAttribute('id', old?.getAttribute('id') ?? uniqueId(document, 'omi-symbol'));
    master.setAttribute(symbolKey, vectorName(command.name));
    master.setAttribute('viewBox', [box.x, box.y, box.width, box.height].map(format).join(' '));
    master.setAttribute('preserveAspectRatio', 'none');
    master.setAttribute('style', 'overflow:visible !important');
    if (old) old.parentNode!.replaceChild(master, old);
    else libraryDefs(root).appendChild(master);
    return;
  }
  if (command.type === 'symbol-place') {
    const entry = symbol(command.symbol);
    const parent = command.parentId ? state.byId.get(command.parentId) : root;
    if (!parent || (parent !== root && parent.getAttribute('data-omi-vector-layer') !== 'true'))
      unsupported('Select a drawing layer.');
    editableContainer(state, parent);
    const matrix = parent === root ? state.rootMatrix : state.elements.find(item => item.id === command.parentId)!.matrix;
    const { x, y, sx, sy } = paperMapping(state);
    const centre = translation((state.width / 2 - x) / sx - entry.width / 2, (state.height / 2 - y) / sy - entry.height / 2);
    const use = symbolUse(root, uniqueId(document, 'omi-instance'), entry.id, entry.width, entry.height);
    writeTransform(use, multiplyVectorMatrices(invertVectorMatrix(matrix), centre));
    parent.appendChild(use);
    return;
  }
  const item = state.elements.find(el => el.id === command.id)!;
  const target = state.byId.get(command.id)!;
  if (command.type === 'symbol-detach') {
    if (!item.symbolId) unsupported('Select a linked instance.');
    const entry = symbol(item.symbolId), source = definition(entry);
    const box = localBounds(target, state.viewports.get(item.id)!)!;
    if (!box.width || !box.height) unsupported('This instance has no visible size.');
    const group = document.createElementNS(SVG, 'g');
    for (const attr of Array.from(target.attributes)) {
      if (attr.localName === 'href' || ['x', 'y', 'width', 'height'].includes(attr.name)) continue;
      group.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
    }
    freezePresentation(group, state.presentations[item.id]);
    const sx = box.width / entry.width, sy = box.height / entry.height;
    const placement: VectorMatrix = [sx, 0, 0, sy, box.x - entry.x * sx, box.y - entry.y * sy];
    const children = document.createElementNS(SVG, 'g');
    for (const child of elements(source)) {
      if (!drawable.has(child.localName ?? '')) unsupported('This symbol has unsupported child content.');
      const clone = child.cloneNode(true) as XmlElement;
      writeTransform(clone, multiplyVectorMatrices(placement, ownTransform(child, state.presentations[child.getAttribute('id')!])));
      children.appendChild(clone);
    }
    remapCloneIds(document, children);
    for (const child of elements(children)) group.appendChild(child);
    for (const child of elements(target)) if (['title', 'desc'].includes(child.localName ?? '')) group.appendChild(child.cloneNode(true));
    target.parentNode!.replaceChild(group, target);
    return;
  }
  if (!['rect', 'circle', 'ellipse', 'polygon', 'polyline', 'path', 'text'].includes(item.tag))
    unsupported('Select a filled shape or text object.');
  if (command.tile === null) {
    if (!item.tile) unsupported('Choose an object with a Studio pattern.');
    const before = target.getAttribute(beforePattern) ?? 'none';
    if (!before || before.length > 4096 || /[;{}]/.test(before)) invalid('Invalid saved fill.');
    writeAttributes(target, { fill: before });
    return;
  }
  const fill = createTile(root, symbol(command.tile.symbol), command.tile, stem => uniqueId(document, stem));
  const saved = item.tile ? target.getAttribute(beforePattern) : item.attributes.fill;
  writeAttributes(target, { fill });
  target.setAttribute(beforePattern, saved ?? 'black');
}
