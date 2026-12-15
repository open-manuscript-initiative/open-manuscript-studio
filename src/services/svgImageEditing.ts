import {
  DOMParser, XMLSerializer, type Document as XmlDocument, type Element as XmlElement, type Node as XmlNode,
} from '@xmldom/xmldom';
import { assertSvgXml10, JatsSvgProfileError, svgMaskResourceWork } from '../../server/src/contracts/jatsImageTransfer';
import {
  ImageEditingError, IMAGE_EDIT_MAX_OUTPUT_EDGE, IMAGE_EDIT_MAX_OUTPUT_PIXELS,
  IMAGE_EDIT_MAX_PREVIEW_EDGE, hasImageEditTones, imageEditDimensions, normalizeImageEdits,
  normalizeVectorArtboard, validateImageEditSourceDimensions, type VectorArtboard, type ImageEditDimensions, type ImageEditRecipe,
} from '../model/imageEditing';

import { blendModes, type BlendMode } from './vectorEffects';
import { projectPdfMasks } from './pdfSvgMasks';

const SVG = 'http://www.w3.org/2000/svg';
const XML = 'http://www.w3.org/XML/1998/namespace';
const XMLNS = 'http://www.w3.org/2000/xmlns/';
const XLINK = 'http://www.w3.org/1999/xlink';
export const SVG_IMAGE_MAX_SOURCE_BYTES = 4 * 1024 * 1024;
const MAX_NODES = 16_384, MAX_DEPTH = 48, MAX_GEOMETRY_VALUES = 100_000;
const MAX_EXPANDED_COST = 100_000, MAX_REFERENCE_DEPTH = 64;
const MAX_TEXT = 65_536, MAX_CSS = 131_072, MAX_RULES = 256;
const MAX_STYLE_VALUE = 4096, MAX_STYLE_APPLICATION = 16_000_000, MAX_COMPUTED_STYLE = 32_000_000;
const MAX_FILTER_PRIMITIVES = 64, MAX_FILTER_WORK = 256_000_000;
const MAX_COORDINATE = 1_000_000;
const NUMBER = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/g;
const IDENTIFIER = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255}$/;
const CSS_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const SERIALIZER = new XMLSerializer();

const ELEMENTS = new Set([
  'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc', 'metadata', 'style', 'switch', 'a', 'view',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'image',
  'text', 'tspan', 'textPath', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'stop', 'pattern', 'marker',
  'filter', 'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feFuncR', 'feFuncG', 'feFuncB', 'feFuncA',
  'feComposite', 'feConvolveMatrix', 'feDiffuseLighting', 'feDisplacementMap', 'feDistantLight', 'fePointLight',
  'feSpotLight', 'feDropShadow', 'feFlood', 'feGaussianBlur', 'feImage', 'feMerge', 'feMergeNode',
  'feMorphology', 'feOffset', 'feSpecularLighting', 'feTile', 'feTurbulence',
]);
const PRESENTATION = new Set([
  'fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray',
  'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'paint-order', 'vector-effect',
  'color', 'color-interpolation', 'color-interpolation-filters', 'opacity', 'display', 'visibility', 'overflow',
  'clip-path', 'clip-rule', 'mask', 'mask-type', 'filter', 'marker-start', 'marker-mid', 'marker-end',
  'mix-blend-mode', 'isolation', 'stop-color', 'stop-opacity', 'flood-color', 'flood-opacity', 'lighting-color',
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'font-stretch', 'font-size-adjust',
  'kerning', 'letter-spacing', 'word-spacing', 'text-anchor', 'dominant-baseline', 'alignment-baseline',
  'baseline-shift', 'direction', 'unicode-bidi', 'writing-mode', 'text-decoration', 'text-rendering',
  'image-rendering', 'shape-rendering', 'transform', 'transform-origin', 'transform-box',
]);
const ATTRIBUTES = new Set([
  ...PRESENTATION, 'id', 'class', 'style', 'version', 'baseProfile', 'viewBox', 'preserveAspectRatio',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'dx', 'dy',
  'd', 'points', 'pathLength', 'href', 'textLength', 'lengthAdjust', 'rotate', 'startOffset', 'method', 'spacing', 'side',
  'gradientUnits', 'gradientTransform', 'spreadMethod', 'fx', 'fy', 'fr', 'offset',
  'patternUnits', 'patternContentUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits',
  'markerUnits', 'markerWidth', 'markerHeight', 'refX', 'refY', 'orient', 'filterUnits', 'primitiveUnits',
  'in', 'in2', 'result', 'type', 'values', 'operator', 'k1', 'k2', 'k3', 'k4', 'mode', 'tableValues',
  'slope', 'intercept', 'amplitude', 'exponent', 'order', 'kernelMatrix', 'divisor', 'bias', 'targetX', 'targetY',
  'edgeMode', 'kernelUnitLength', 'preserveAlpha', 'stdDeviation', 'diffuseConstant', 'surfaceScale',
  'specularConstant', 'specularExponent', 'scale', 'xChannelSelector', 'yChannelSelector', 'baseFrequency',
  'numOctaves', 'seed', 'stitchTiles', 'azimuth', 'elevation', 'limitingConeAngle', 'pointsAtX', 'pointsAtY',
  'pointsAtZ', 'z', 'radius', 'media', 'role', 'tabindex', 'focusable', 'systemLanguage', 'requiredFeatures',
]);
const LENGTHS = new Set([
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'dx', 'dy',
  'fx', 'fy', 'fr', 'textLength', 'pathLength', 'startOffset', 'stroke-width', 'stroke-dashoffset',
  'stroke-dasharray', 'font-size', 'letter-spacing', 'word-spacing', 'markerWidth', 'markerHeight', 'refX', 'refY',
]);
const NUMERIC = new Set([
  'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-miterlimit', 'stop-opacity', 'flood-opacity', 'offset',
  'rotate', 'values', 'k1', 'k2', 'k3', 'k4', 'tableValues', 'slope', 'intercept', 'amplitude', 'exponent',
  'order', 'kernelMatrix', 'divisor', 'bias', 'targetX', 'targetY', 'kernelUnitLength', 'stdDeviation',
  'diffuseConstant', 'surfaceScale', 'specularConstant', 'specularExponent', 'scale', 'baseFrequency',
  'numOctaves', 'seed', 'azimuth', 'elevation', 'limitingConeAngle', 'pointsAtX', 'pointsAtY', 'pointsAtZ', 'z', 'radius',
]);
const UNITS: Record<string, number> = { '': 1, px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, q: 96 / 101.6 };
const RENDER_TARGETS = new Set(['svg', 'g', 'symbol', 'use', 'switch', 'a', 'path', 'rect', 'circle', 'ellipse',
  'line', 'polyline', 'polygon', 'image', 'text', 'tspan', 'textPath']);
const FILTER_INPUTS = new Set(['SourceGraphic', 'SourceAlpha', 'BackgroundImage', 'BackgroundAlpha', 'FillPaint', 'StrokePaint']);

export interface SvgImageInfo {
  width: number;
  height: number;
  svg: string;
  viewBox: { x: number; y: number; width: number; height: number };
  preserveAspectRatio: string;
}
interface Reference { owner: XmlElement; id: string; property: string; navigation?: boolean }
interface Declaration { property: string; value: string; important: boolean }
interface CompoundSelector { tag?: string; root: boolean; id?: string; classes: string[] }
interface Selector { text: string; parts: CompoundSelector[]; relations: ('child' | 'descendant')[] }
interface Rule { selectors: Selector[]; declarations: Declaration[] }
interface StyleSheet { element: XmlElement; rules: Rule[] }
interface Budget { nodes: number; geometry: number; text: number; embeddedPixels: number; embeddedImages: number }
interface ParsedSvg extends Omit<SvgImageInfo, 'svg'> {
  document: XmlDocument;
  root: XmlElement;
  elements: XmlElement[];
  ids: Map<string, XmlElement>;
  styles: StyleSheet[];
  inlineRootStyle: Declaration[];
}

function invalid(message: string): never { throw new ImageEditingError('invalid-source', message); }
function unsupported(message: string): never { throw new ImageEditingError('unsupported-format', message); }
function limit(message: string): never { throw new ImageEditingError('source-limit', message); }
function number(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || Math.abs(parsed) > MAX_COORDINATE) invalid('SVG coordinates must be finite and bounded.');
  return Object.is(parsed, -0) ? 0 : parsed;
}
function values(value: string, budget?: Budget): number[] {
  const output: number[] = [];
  let end = 0;
  for (const match of value.matchAll(NUMBER)) {
    if (!/^[ \t\r\n,]*$/.test(value.slice(end, match.index))) invalid('The SVG contains an invalid numeric value.');
    output.push(number(match[0]));
    if (output.length > MAX_GEOMETRY_VALUES || (budget && ++budget.geometry > MAX_GEOMETRY_VALUES)) {
      limit('The SVG contains too many geometry values.');
    }
    end = match.index! + match[0].length;
  }
  if (!/^[ \t\r\n,]*$/.test(value.slice(end))) invalid('The SVG contains an invalid numeric value.');
  return output;
}
function length(value: string, relative?: number): number | undefined {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed === 'auto') return undefined;
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)([A-Za-z%]*)$/.exec(trimmed);
  if (!match) unsupported('The SVG uses an unsupported viewport length. Use absolute units or a viewBox.');
  const amount = number(match[1]!);
  const unit = match[2]!.toLowerCase();
  if (unit === '%') return relative === undefined ? undefined : amount * relative / 100;
  const factor = UNITS[unit];
  if (factor === undefined) unsupported('The SVG uses a relative font-dependent viewport size. Use absolute units or a viewBox.');
  return amount * factor;
}
function format(value: number): string {
  if (!Number.isFinite(value)) invalid('The SVG edit produced an invalid dimension.');
  return String(Object.is(value, -0) || Math.abs(value) < 1e-12 ? 0 : Number(value.toPrecision(14)));
}

/** Count markup and nesting before the DOM parser can allocate a deeply nested
 * or extremely broad document. Quoted attribute values, comments and CDATA are
 * scanned as one bounded token; the XML parser performs the exact syntax check. */
function preflightXml(source: string): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(source) || source.includes('\0')) unsupported('SVG declarations and external entities are not supported.');
  let cursor = 0, depth = 0, count = 0;
  while (true) {
    const start = source.indexOf('<', cursor);
    if (start < 0) break;
    if (++count > MAX_NODES * 2) limit('The SVG contains too many XML nodes.');
    let end: number;
    if (source.startsWith('<!--', start)) end = source.indexOf('-->', start + 4) + 2;
    else if (source.startsWith('<![CDATA[', start)) end = source.indexOf(']]>', start + 9) + 2;
    else if (source.startsWith('<?', start)) end = source.indexOf('?>', start + 2) + 1;
    else {
      let quote = '';
      end = start + 1;
      for (; end < source.length; end++) {
        const character = source[end]!;
        if (quote) { if (character === quote) quote = ''; }
        else if (character === '"' || character === "'") quote = character;
        else if (character === '>') break;
      }
      if (source[start + 1] === '/') depth--;
      else if (source.slice(start, end).trimEnd().at(-1) !== '/') depth++;
      if (depth < 0) invalid('The SVG XML nesting is invalid.');
      if (depth > MAX_DEPTH) limit('The SVG nesting exceeds the supported depth.');
    }
    if (end < start || end >= source.length || source[end] !== '>') invalid('The SVG contains incomplete XML.');
    cursor = end + 1;
  }
}

function inspectPath(value: string, budget: Budget): void {
  const tokens: (number | string)[] = [];
  let end = 0;
  for (const match of value.matchAll(/[AaCcHhLlMmQqSsTtVvZz]|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/g)) {
    if (!/^[\s,]*$/.test(value.slice(end, match.index))) invalid('The SVG path contains an unsupported command or invalid coordinate.');
    const token = match[0];
    tokens.push(/^[A-Za-z]$/.test(token) ? token : number(token));
    if (++budget.geometry > MAX_GEOMETRY_VALUES) limit('The SVG contains too much path geometry.');
    end = match.index! + token.length;
  }
  if (!/^[\s,]*$/.test(value.slice(end))) invalid('The SVG path data is invalid.');
  if (!tokens.length) return;
  if (typeof tokens[0] !== 'string' || tokens[0].toUpperCase() !== 'M') invalid('An SVG path must begin with a move command.');
  const arities: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  let cursor = 0;
  while (cursor < tokens.length) {
    const command = tokens[cursor++];
    if (typeof command !== 'string') invalid('The SVG path is missing a command.');
    const arity = arities[command.toUpperCase()]!;
    const first = cursor;
    while (cursor < tokens.length && typeof tokens[cursor] === 'number') cursor++;
    const count = cursor - first;
    if (arity === 0 ? count !== 0 : count < arity || count % arity !== 0) invalid('An SVG path command has an invalid number of coordinates.');
    if (command.toUpperCase() === 'A') for (let index = first; index < cursor; index += 7) {
      if ((tokens[index] as number) < 0 || (tokens[index + 1] as number) < 0 ||
          ![0, 1].includes(tokens[index + 3] as number) || ![0, 1].includes(tokens[index + 4] as number)) {
        invalid('An SVG arc has invalid radii or flags.');
      }
    }
  }
}

function inspectTransform(value: string, budget: Budget): void {
  let end = 0;
  for (const match of value.matchAll(/([A-Za-z]+)\s*\(([^()]*)\)/g)) {
    if (!/^[\s,]*$/.test(value.slice(end, match.index))) invalid('The SVG transform is invalid.');
    const allowed: Record<string, number[]> = { matrix: [6], translate: [1, 2], scale: [1, 2], rotate: [1, 3], skewX: [1], skewY: [1] };
    const dimensions = values(match[2]!, budget);
    if (!allowed[match[1]!]?.includes(dimensions.length)) unsupported('The SVG uses an unsupported transform.');
    end = match.index! + match[0].length;
  }
  if (!/^[\s,]*$/.test(value.slice(end))) invalid('The SVG transform is invalid.');
}

function inspectCssTransform(value: string): void {
  if (['none', 'inherit', 'initial', 'unset', 'revert', 'revert-layer'].includes(value.toLowerCase())) return;
  let end = 0, count = 0;
  for (const match of value.matchAll(/([A-Za-z]+)\s*\(([^()]*)\)/g)) {
    if (value.slice(end, match.index).trim()) invalid('The SVG CSS transform syntax is invalid.');
    if (++count > 128) limit('The SVG contains too many CSS transforms.');
    const name = match[1]!.toLowerCase();
    const allowed: Record<string, number[]> = { matrix: [6], translate: [1, 2], translatex: [1], translatey: [1],
      scale: [1, 2], scalex: [1], scaley: [1], rotate: [1], skew: [1, 2], skewx: [1], skewy: [1] };
    const arguments_ = match[2]!.split(',').map(argument => argument.trim());
    if (!allowed[name]) unsupported('Only two-dimensional static CSS transforms are supported.');
    if (!allowed[name]!.includes(arguments_.length)) invalid('The SVG CSS transform has an invalid number of arguments.');
    for (const argument of arguments_) {
      const token = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)([A-Za-z%]*)$/.exec(argument);
      if (!token) invalid('SVG CSS transform arguments must use commas and valid units.');
      const amount = number(token[1]!), unit = token[2]!.toLowerCase();
      if (name.startsWith('translate')) {
        if (!(unit in UNITS) && !['em', 'ex', 'ch', 'rem', '%'].includes(unit)) unsupported('The SVG CSS translation uses an unsupported length unit.');
        if (!unit && amount !== 0) invalid('Nonzero CSS translations require length units.');
        if (unit in UNITS) number(String(amount * UNITS[unit]!));
      } else if (name === 'rotate' || name.startsWith('skew')) {
        if (!['deg', 'grad', 'rad', 'turn'].includes(unit) && !(unit === '' && amount === 0)) invalid('CSS rotations require explicit angle units.');
      } else if (unit) invalid('CSS scale and matrix arguments must be unitless numbers.');
    }
    end = match.index! + match[0].length;
  }
  if (!count || value.slice(end).trim()) invalid('The SVG CSS transform syntax is invalid.');
}

function cssValue(property: string, value: string, owner: XmlElement, references: Reference[]): void {
  if (value.length > MAX_STYLE_VALUE) limit('An SVG style value exceeds the supported length.');
  if (!value || /[\\@{}]/.test(value) || [...value].some(character => {
    const code = character.charCodeAt(0);
    return (code < 32 && ![9, 10, 13].includes(code)) || code === 127;
  })) {
    unsupported('The SVG contains unsupported CSS escapes or directives.');
  }
  if (property === 'mix-blend-mode' || property === 'isolation') {
    if (['inherit', 'initial', 'unset', 'revert', 'revert-layer'].includes(value)) return;
    if (property === 'mix-blend-mode' ? !blendModes.includes(value as BlendMode) : !['auto', 'isolate'].includes(value))
      unsupported('The SVG uses an unsupported compositing mode.');
    return;
  }
  let rest = value;
  if (/url\s*\(/i.test(value)) {
    const allowed = ['fill', 'stroke', 'filter', 'clip-path', 'mask', 'marker-start', 'marker-mid', 'marker-end'];
    if (!allowed.includes(property)) unsupported('An SVG style contains an unsupported resource reference.');
    rest = value.replace(/url\(\s*(['"]?)(#[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255})\1\s*\)/gi, (_all, _quote, fragment: string) => {
      references.push({ owner, id: fragment.slice(1), property });
      return '';
    });
    if (/url\s*\(/i.test(rest)) unsupported('SVG images must contain only local fragment references.');
  }
  if (property === 'transform') { inspectCssTransform(value); return; }
  const functions = new Set(['rgb', 'rgba', 'hsl', 'hsla']);
  for (const match of rest.matchAll(/([A-Za-z_-][A-Za-z0-9_-]*)\s*\(/g)) {
    if (!functions.has(match[1]!) && !['rgb', 'rgba', 'hsl', 'hsla'].includes(match[1]!.toLowerCase())) unsupported('The SVG contains an unsupported CSS function.');
  }
  // CSS can carry the same unbounded geometry as XML attributes. Check every
  // numeric token in layout/paint properties, including transform functions,
  // rather than admitting astronomical values through an inline declaration.
  if (LENGTHS.has(property) || NUMERIC.has(property) || ['transform', 'transform-origin', 'font-size-adjust', 'kerning', 'baseline-shift'].includes(property)) {
    for (const token of rest.matchAll(NUMBER)) number(token[0]);
  }
}

function declarations(source: string, owner: XmlElement, references: Reference[], root = false): Declaration[] {
  if (source.length > MAX_CSS || /[\\@{}]/.test(source)) unsupported('The SVG contains unsupported CSS.');
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, ' ');
  if (clean.includes('/*') || clean.includes('*/')) invalid('The SVG stylesheet contains an incomplete comment.');
  const output: Declaration[] = [];
  for (const declaration of clean.split(';')) {
    if (!declaration.trim()) continue;
    const colon = declaration.indexOf(':');
    if (colon < 1) invalid('The SVG stylesheet contains an invalid declaration.');
    const property = declaration.slice(0, colon).trim().toLowerCase();
    let value = declaration.slice(colon + 1).trim();
    const important = /\s*!important\s*$/i.test(value);
    if (important) value = value.replace(/\s*!important\s*$/i, '').trim();
    if (!PRESENTATION.has(property) && !(root && (property === 'width' || property === 'height'))) {
      unsupported('The SVG uses an unsupported stylesheet property.');
    }
    cssValue(property, value, owner, references);
    output.push({ property, value, important });
    if (output.length > 128) limit('The SVG style contains too many declarations.');
  }
  return output;
}

function selector(source: string): Selector {
  const text = source.trim();
  if (!text || text.length > 1024 || /[\\@[\](){},+~]/.test(text)) unsupported('The SVG uses an unsupported stylesheet selector.');
  const tokens = text.replace(/>/g, ' > ').trim().split(/\s+/);
  const parts: CompoundSelector[] = [], relations: Selector['relations'] = [];
  let child = false;
  for (const token of tokens) {
    if (token === '>') {
      if (!parts.length || child) invalid('The SVG stylesheet selector is invalid.');
      child = true;
      continue;
    }
    const match = /^(\*|:root|[A-Za-z_][A-Za-z0-9_-]*)?((?:[.#][A-Za-z_][A-Za-z0-9_-]*)*)$/.exec(token);
    if (!match || (!match[1] && !match[2])) unsupported('Only static type, class, ID and descendant/child SVG selectors are supported.');
    const part: CompoundSelector = { root: match[1] === ':root', classes: [] };
    if (match[1] && match[1] !== '*' && !part.root) part.tag = match[1];
    for (const item of match[2]!.matchAll(/([.#])([A-Za-z_][A-Za-z0-9_-]*)/g)) {
      if (item[1] === '#') { if (part.id) unsupported('The SVG selector has multiple ID conditions.'); part.id = item[2]; }
      else part.classes.push(item[2]!);
    }
    if (part.root && parts.length) unsupported('The root selector must begin an SVG selector.');
    if (parts.length) relations.push(child ? 'child' : 'descendant');
    parts.push(part); child = false;
    if (parts.length > 16) limit('The SVG selector is too complex.');
  }
  if (child) invalid('The SVG selector is incomplete.');
  return { text, parts, relations };
}

function styleSheet(element: XmlElement): StyleSheet {
  const source = element.textContent ?? '';
  if (source.length > MAX_CSS || /[\\@]/.test(source)) unsupported('SVG stylesheets cannot load fonts, import styles or contain escaped directives.');
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const rules: Rule[] = [];
  let end = 0;
  for (const match of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (clean.slice(end, match.index).trim()) invalid('The SVG stylesheet contains invalid syntax.');
    const selectors = match[1]!.split(',').map(selector);
    if (selectors.length > 32 || rules.length >= MAX_RULES) limit('The SVG stylesheet has too many rules.');
    // References are assigned to matched elements below, not the inert style node.
    const local: Reference[] = [];
    const values = declarations(match[2]!, element, local);
    rules.push({ selectors, declarations: values });
    end = match.index! + match[0].length;
  }
  if (clean.slice(end).trim()) invalid('The SVG stylesheet contains invalid or unsupported syntax.');
  return { element, rules };
}

function parent(element: XmlElement): XmlElement | undefined {
  return element.parentNode?.nodeType === 1 ? element.parentNode as XmlElement : undefined;
}
function matches(element: XmlElement, compiled: Selector, root: XmlElement): boolean {
  const simple = (node: XmlElement, part: CompoundSelector) => (!part.tag || node.localName === part.tag) &&
    (!part.root || node === root) && (!part.id || node.getAttribute('id') === part.id) &&
    part.classes.every(value => (node.getAttribute('class') ?? '').split(/\s+/).includes(value));
  let index = compiled.parts.length - 1;
  if (!simple(element, compiled.parts[index]!)) return false;
  let current = element;
  while (index > 0) {
    let candidate = parent(current);
    if (compiled.relations[index - 1] === 'child') {
      if (!candidate || !simple(candidate, compiled.parts[index - 1]!)) return false;
    } else {
      while (candidate && !simple(candidate, compiled.parts[index - 1]!)) candidate = parent(candidate);
      if (!candidate) return false;
    }
    current = candidate; index--;
  }
  return true;
}

function embeddedRaster(value: string, budget: Budget): void {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[2]!.length % 4 !== 0) unsupported('SVG image references must be embedded PNG, JPEG or static WebP data.');
  if (++budget.embeddedImages > 32 || match[2]!.length > Math.ceil(SVG_IMAGE_MAX_SOURCE_BYTES / 3) * 4) {
    limit('The SVG contains too many or oversized embedded raster images.');
  }
  let binary: string;
  try { binary = atob(match[2]!); }
  catch { invalid('The SVG contains invalid embedded image data.'); }
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  const data = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => offset + text.length <= bytes.length &&
    [...text].every((letter, index) => bytes[offset + index] === letter.charCodeAt(0));
  let width = 0, height = 0;
  if (match[1] === 'image/png') {
    if (bytes.length < 45 || ![137, 80, 78, 71, 13, 10, 26, 10].every((entry, index) => bytes[index] === entry)) invalid('An embedded SVG image is not a PNG.');
    let cursor = 8, ended = false, imageData = false;
    while (cursor + 12 <= bytes.length) {
      const size = data.getUint32(cursor), next = cursor + size + 12;
      if (next > bytes.length) invalid('An embedded PNG is truncated.');
      if (cursor === 8) {
        if (!ascii(cursor + 4, 'IHDR') || size !== 13) invalid('An embedded PNG has an invalid header.');
        width = data.getUint32(cursor + 8); height = data.getUint32(cursor + 12);
      } else if (ascii(cursor + 4, 'IHDR')) invalid('An embedded PNG has duplicate image headers.');
      if (['acTL', 'fcTL', 'fdAT'].some(marker => ascii(cursor + 4, marker))) unsupported('Animated images cannot be used in static SVG editing.');
      if (ascii(cursor + 4, 'IDAT')) imageData = true;
      if (ascii(cursor + 4, 'IEND')) { ended = size === 0 && next === bytes.length; break; }
      cursor = next;
    }
    if (!ended || !imageData) invalid('An embedded PNG is incomplete.');
  } else if (match[1] === 'image/jpeg') {
    if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216) invalid('An embedded SVG image is not a JPEG.');
    let cursor = 2, scanned = false;
    const frames = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    while (cursor < bytes.length) {
      if (bytes[cursor] !== 255) invalid('An embedded JPEG has an invalid marker.');
      while (bytes[cursor] === 255) cursor++;
      const marker = bytes[cursor++];
      if (marker === undefined || [0, 0xd8, 0xd9].includes(marker)) invalid('An embedded JPEG is incomplete.');
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (cursor + 2 > bytes.length) invalid('An embedded JPEG is truncated.');
      const size = data.getUint16(cursor);
      if (size < 2 || cursor + size > bytes.length) invalid('An embedded JPEG is truncated.');
      if (marker === 0xda) { scanned = true; break; }
      if (frames.has(marker)) {
        if (size < 8) invalid('An embedded JPEG has an invalid frame.');
        const nextHeight = data.getUint16(cursor + 3), nextWidth = data.getUint16(cursor + 5);
        if ((width && width !== nextWidth) || (height && height !== nextHeight)) invalid('An embedded JPEG has contradictory dimensions.');
        width = nextWidth; height = nextHeight;
      }
      cursor += size;
    }
    if (!scanned) invalid('An embedded JPEG has no image scan.');
  } else {
    if (bytes.length < 20 || !ascii(0, 'RIFF') || !ascii(8, 'WEBP') || data.getUint32(4, true) + 8 !== bytes.length) invalid('An embedded SVG image is not a WebP.');
    let cursor = 12, bitstream = false, canvasWidth = 0, canvasHeight = 0;
    while (cursor + 8 <= bytes.length) {
      const size = data.getUint32(cursor + 4, true), payload = cursor + 8, next = payload + size + size % 2;
      if (next > bytes.length) invalid('An embedded WebP is truncated.');
      if (ascii(cursor, 'ANIM') || ascii(cursor, 'ANMF')) unsupported('Animated images cannot be used in static SVG editing.');
      if (ascii(cursor, 'VP8X')) {
        if (size !== 10 || canvasWidth) invalid('An embedded WebP has an invalid header.');
        if (bytes[payload]! & 2) unsupported('Animated images cannot be used in static SVG editing.');
        canvasWidth = 1 + bytes[payload + 4]! + (bytes[payload + 5]! << 8) + (bytes[payload + 6]! << 16);
        canvasHeight = 1 + bytes[payload + 7]! + (bytes[payload + 8]! << 8) + (bytes[payload + 9]! << 16);
      } else if (ascii(cursor, 'VP8 ')) {
        if (bitstream || size < 10 || ![0x9d, 0x01, 0x2a].every((entry, index) => bytes[payload + 3 + index] === entry)) invalid('An embedded WebP frame is invalid.');
        width = data.getUint16(payload + 6, true) & 0x3fff; height = data.getUint16(payload + 8, true) & 0x3fff; bitstream = true;
      } else if (ascii(cursor, 'VP8L')) {
        if (bitstream || size < 5 || bytes[payload] !== 0x2f) invalid('An embedded WebP frame is invalid.');
        width = 1 + bytes[payload + 1]! + ((bytes[payload + 2]! & 0x3f) << 8);
        height = 1 + (bytes[payload + 2]! >> 6) + (bytes[payload + 3]! << 2) + ((bytes[payload + 4]! & 15) << 10); bitstream = true;
      }
      cursor = next;
    }
    if (cursor !== bytes.length || !bitstream || (canvasWidth && (canvasWidth !== width || canvasHeight !== height))) invalid('An embedded WebP has inconsistent dimensions.');
  }
  validateImageEditSourceDimensions(width, height);
  budget.embeddedPixels += width * height;
  if (budget.embeddedPixels > 40_000_000) limit('The SVG embedded raster images exceed the total 40 megapixel limit.');
}

function reference(owner: XmlElement, property: string, value: string, references: Reference[], budget: Budget): void {
  if (['image', 'feImage'].includes(owner.localName!) && /^data:/i.test(value)) { embeddedRaster(value, budget); return; }
  if (!/^#[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255}$/.test(value)) unsupported('SVG resources must be embedded or use local fragment references.');
  if (owner.localName === 'image') unsupported('Nested SVG image resources are not supported. Embed a static raster or use a local SVG use element.');
  references.push({ owner, id: value.slice(1), property, navigation: owner.localName === 'a' });
}

function validateAttribute(element: XmlElement, name: string, value: string, references: Reference[], budget: Budget): void {
  if (name === 'd') inspectPath(value, budget);
  else if (name === 'points') {
    const coordinates = values(value, budget);
    if (coordinates.length % 2 !== 0) invalid('SVG points must contain coordinate pairs.');
  } else if (['transform', 'gradientTransform', 'patternTransform'].includes(name)) inspectTransform(value, budget);
  else if (name === 'viewBox') {
    const box = values(value, budget);
    if (box.length !== 4 || box[2]! < 1e-6 || box[3]! < 1e-6) invalid('SVG viewBoxes must have a positive, bounded width and height.');
  } else if (name === 'preserveAspectRatio' && !/^(?:defer\s+)?(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/.test(value.trim())) {
    invalid('The SVG aspect-ratio setting is invalid.');
  }
  else if (name === 'href') reference(element, name, value, references, budget);
  else if (name === 'style') return;
  else if (PRESENTATION.has(name)) cssValue(name, value, element, references);
  if (LENGTHS.has(name)) {
    // Geometry lengths can use absolute, percentage or font-relative units.
    // Root intrinsic sizes are resolved separately without relying on fonts.
    const stripped = value.replace(/([0-9.])(?:px|pt|pc|mm|cm|in|q|em|ex|ch|rem|%)/gi, '$1');
    if (!['none', 'normal', 'inherit', 'initial', 'unset', 'auto'].includes(value.trim())) values(stripped, budget);
  } else if (NUMERIC.has(name)) values(value.replace(/%/g, ''), budget);
}

function validateFilters(elements: XmlElement[], width: number, height: number): Map<XmlElement, number> {
  let primitives = 0, work = 0;
  const filterWork = new Map<XmlElement, number>();
  for (const filter of elements.filter(element => element.localName === 'filter')) {
    let ownWork = 0;
    const objectUnits = filter.getAttribute('filterUnits') !== 'userSpaceOnUse';
    let viewport = parent(filter);
    while (viewport && viewport.localName !== 'svg') viewport = parent(viewport);
    const box = viewport?.getAttribute('viewBox');
    const coordinates = box ? values(box) : [];
    const coordinateWidth = coordinates.length === 4 ? coordinates[2]! : length(viewport?.getAttribute('width') ?? '') ?? width;
    const coordinateHeight = coordinates.length === 4 ? coordinates[3]! : length(viewport?.getAttribute('height') ?? '') ?? height;
    const extent = (name: string, base: number) => {
      const raw = filter.getAttribute(name);
      const parsed = raw === null ? base * 1.2 : length(raw, base);
      if (parsed === undefined || parsed <= 0 || parsed > base * 4) limit('The SVG filter region exceeds the supported bounds.');
      return parsed;
    };
    const filterWidth = extent('width', objectUnits ? 1 : coordinateWidth);
    const filterHeight = extent('height', objectUnits ? 1 : coordinateHeight);
    const area = width * height * filterWidth * filterHeight / (objectUnits ? 1 : coordinateWidth * coordinateHeight);
    const results = new Set(FILTER_INPUTS);
    for (const child of Array.from(filter.childNodes)) {
      if (child.nodeType !== 1) continue;
      const primitive = child as XmlElement;
      if (!primitive.localName?.startsWith('fe')) invalid('An SVG filter contains an invalid primitive.');
      if (++primitives > MAX_FILTER_PRIMITIVES) limit('The SVG contains too many filter primitives.');
      const inputs = primitive.localName === 'feMerge'
        ? Array.from(primitive.childNodes).filter(node => node.nodeType === 1) as XmlElement[] : [primitive];
      for (const input of inputs) for (const key of ['in', 'in2']) {
        const name = input.getAttribute(key);
        if (name !== null && !results.has(name)) invalid('An SVG filter input must refer to an earlier filter result.');
      }
      let weight = 1;
      if (primitive.localName === 'feConvolveMatrix') {
        const order = values(primitive.getAttribute('order') ?? '3');
        if (order.length < 1 || order.length > 2 || order.some(value => !Number.isInteger(value) || value < 1 || value > 9)) limit('The SVG convolution kernel is too large.');
        weight = order[0]! * (order[1] ?? order[0]!);
        if (values(primitive.getAttribute('kernelMatrix') ?? '').length !== weight) invalid('The SVG convolution kernel does not match its order.');
      }
      for (const [attribute, maximum] of [['stdDeviation', 128], ['radius', 128], ['numOctaves', 4], ['specularExponent', 128]] as const) {
        const raw = primitive.getAttribute(attribute);
        if (raw !== null && values(raw).some(value => value < 0 || value > maximum)) limit('An SVG filter parameter exceeds its processing limit.');
      }
      if (primitive.localName === 'feTurbulence') weight = Math.max(1, Number(primitive.getAttribute('numOctaves') ?? 1)) * 4;
      work += area * weight; ownWork += area * weight;
      if (!Number.isFinite(work) || work > MAX_FILTER_WORK) limit('The SVG filters exceed the processing budget.');
      const result = primitive.getAttribute('result');
      if (result !== null) {
        if (!IDENTIFIER.test(result) || FILTER_INPUTS.has(result)) invalid('The SVG filter result name is invalid.');
        results.add(result);
      }
    }
    filterWork.set(filter, ownWork);
  }
  return filterWork;
}

function validateReferences(parsed: ParsedSvg, references: Reference[], weights: Map<XmlElement, number>, filterWork: Map<XmlElement, number>): void {
  const edges = new Map<XmlElement, Set<XmlElement>>();
  const maskRegions = new Map<XmlElement, number>(), maskReferences = new Map<XmlElement, Set<XmlElement>>();
  const maskViewport = { width: parsed.width, height: parsed.height };
  for (const element of parsed.elements) if (element.localName === 'svg') {
    const box = element.getAttribute('viewBox'), coordinates = box ? values(box) : [];
    maskViewport.width = Math.max(maskViewport.width, length(element.getAttribute('width') ?? '') ?? parsed.width, coordinates[2] ?? 0);
    maskViewport.height = Math.max(maskViewport.height, length(element.getAttribute('height') ?? '') ?? parsed.height, coordinates[3] ?? 0);
  }
  for (const element of parsed.elements) {
    edges.set(element, new Set(Array.from(element.childNodes).filter(child => child.nodeType === 1) as XmlElement[]));
    if (element.localName === 'mask') {
      try { maskRegions.set(element, svgMaskResourceWork(element, maskViewport.width, maskViewport.height)); }
      catch (error) {
        if (error instanceof JatsSvgProfileError) {
          if (error.reason === 'limit') limit(error.message);
          if (error.reason === 'unsupported') unsupported(error.message);
          invalid(error.message);
        }
        throw error;
      }
    }
  }
  for (const ref of references) {
    const target = parsed.ids.get(ref.id);
    if (!target) invalid('The SVG contains an unresolved local reference.');
    const targetName = target.localName!;
    const ownName = ref.owner.localName!;
    const allowed = ref.property === 'fill' || ref.property === 'stroke' ? ['linearGradient', 'radialGradient', 'pattern']
      : ref.property === 'clip-path' ? ['clipPath'] : ref.property === 'mask' ? ['mask'] : ref.property === 'filter' ? ['filter']
      : ref.property.startsWith('marker-') ? ['marker']
      : ownName === 'textPath' ? ['path'] : ownName === 'pattern' ? ['pattern']
      : ownName === 'linearGradient' || ownName === 'radialGradient' ? ['linearGradient', 'radialGradient'] : undefined;
    if (allowed ? !allowed.includes(targetName) : !ref.navigation && !RENDER_TARGETS.has(targetName)) invalid('An SVG reference targets an incompatible element.');
    if (!ref.navigation) edges.get(ref.owner)!.add(target);
    if (ref.property === 'mask') {
      if (!maskReferences.has(ref.owner)) maskReferences.set(ref.owner, new Set());
      maskReferences.get(ref.owner)!.add(target);
    }
  }
  const tiles = new Map<XmlElement, number>();
  for (const pattern of parsed.elements.filter(element => element.localName === 'pattern')) {
    const inherited = (name: string, current = pattern, seen = new Set<XmlElement>()): string | null => {
      if (seen.has(current)) invalid('Circular SVG pattern references are not supported.');
      seen.add(current);
      const own = current.getAttribute(name);
      if (own !== null) return own;
      const href = current.getAttribute('href') ?? current.getAttributeNS(XLINK, 'href');
      const target = href?.startsWith('#') ? parsed.ids.get(href.slice(1)) : undefined;
      return target ? inherited(name, target, seen) : null;
    };
    const objectUnits = inherited('patternUnits') !== 'userSpaceOnUse';
    let viewport = parent(pattern);
    while (viewport && viewport.localName !== 'svg') viewport = parent(viewport);
    const box = viewport?.getAttribute('viewBox');
    const coordinates = box ? values(box) : [];
    const baseWidth = objectUnits ? 1 : coordinates[2] ?? parsed.width;
    const baseHeight = objectUnits ? 1 : coordinates[3] ?? parsed.height;
    const width = length(inherited('width') ?? '0', baseWidth), height = length(inherited('height') ?? '0', baseHeight);
    if (!width || !height || width < 0 || height < 0) invalid('SVG patterns must have positive bounded tile dimensions.');
    let a = 1, b = 0, c = 0, d = 1;
    for (const operation of (inherited('patternTransform') ?? '').matchAll(/([A-Za-z]+)\s*\(([^()]*)\)/g)) {
      const parameters = values(operation[2]!);
      let na = 1, nb = 0, nc = 0, nd = 1;
      if (operation[1] === 'matrix') [na, nb, nc, nd] = parameters as [number, number, number, number];
      else if (operation[1] === 'scale') { na = parameters[0]!; nd = parameters[1] ?? na; }
      else if (operation[1] === 'rotate') {
        const angle = parameters[0]! * Math.PI / 180;
        na = nd = Math.cos(angle); nb = Math.sin(angle); nc = -nb;
      } else if (operation[1] === 'skewX') nc = Math.tan(parameters[0]! * Math.PI / 180);
      else if (operation[1] === 'skewY') nb = Math.tan(parameters[0]! * Math.PI / 180);
      [a, b, c, d] = [a * na + c * nb, b * na + d * nb, a * nc + c * nd, b * nc + d * nd];
    }
    const determinant = a * d - b * c;
    if (!Number.isFinite(determinant) || determinant === 0) limit('The SVG pattern transform is outside the supported bounds.');
    // Project the viewport onto the tile's coordinate axes. Small transforms,
    // rotations and shears must not hide an excessive repetition count.
    const projectedWidth = (Math.abs(d) * baseWidth + Math.abs(c) * baseHeight) / Math.abs(determinant);
    const projectedHeight = (Math.abs(b) * baseWidth + Math.abs(a) * baseHeight) / Math.abs(determinant);
    const repeats = Math.max(1, Math.ceil(projectedWidth / width) + 1) * Math.max(1, Math.ceil(projectedHeight / height) + 1);
    if (!Number.isFinite(repeats) || repeats > MAX_EXPANDED_COST) limit('The SVG pattern expands into too many repeated tiles.');
    tiles.set(pattern, repeats);
  }
  const pending = new Set<XmlElement>(), costs = new Map<XmlElement, number>(), expandedWork = new Map<XmlElement, number>(), heights = new Map<XmlElement, number>();
  const cost = (element: XmlElement, depth: number): number => {
    if (pending.has(element)) invalid('Circular SVG references are not supported.');
    if (depth > MAX_REFERENCE_DEPTH) limit('The SVG reference chain is too deep.');
    const cached = costs.get(element);
    if (cached !== undefined) {
      if (depth + (heights.get(element) ?? 0) > MAX_REFERENCE_DEPTH) limit('The SVG reference chain is too deep.');
      return cached;
    }
    pending.add(element);
    let total = weights.get(element) ?? 1;
    let height = 0;
    let work = (filterWork.get(element) ?? 0) + [...(maskReferences.get(element) ?? [])]
      .reduce((sum, mask) => sum + (maskRegions.get(mask) ?? 0), 0);
    for (const child of edges.get(element) ?? []) {
      total += cost(child, depth + 1);
      work += expandedWork.get(child) ?? 0;
      height = Math.max(height, (heights.get(child) ?? 0) + 1);
      if (total > MAX_EXPANDED_COST) limit('The SVG expands into too much referenced geometry.');
      if (work > MAX_FILTER_WORK) limit('Repeated SVG filters or masks exceed the processing budget.');
    }
    total *= tiles.get(element) ?? 1; work *= tiles.get(element) ?? 1;
    if (total > MAX_EXPANDED_COST) limit('The SVG pattern expands into too much repeated geometry.');
    if (work > MAX_FILTER_WORK) limit('Repeated SVG filters or masks exceed the processing budget.');
    if (depth + height > MAX_REFERENCE_DEPTH) limit('The SVG reference chain is too deep.');
    heights.set(element, height);
    expandedWork.set(element, work);
    pending.delete(element); costs.set(element, total);
    return total;
  };
  for (const element of parsed.elements) cost(element, 0);
}

function parseSvg(bytes: Uint8Array): ParsedSvg {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1) invalid('The SVG source is empty.');
  if (bytes.byteLength > SVG_IMAGE_MAX_SOURCE_BYTES) limit('SVG editing supports sources up to 4 MiB.');
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { invalid('The SVG must contain valid UTF-8 XML.'); }
  try { assertSvgXml10(source); }
  catch { invalid('The SVG must contain valid XML 1.0 characters.'); }
  preflightXml(source);
  let document: XmlDocument;
  try {
    // XML mode deliberately does not infer a missing SVG namespace. SVG image
    // mode in xmldom supplies one, which can accept files browsers cannot open.
    document = new DOMParser({ normalizeLineEndings: value => value.replace(/\r\n?/g, '\n'),
      onError: (level, message) => {
        if (level === 'warning' && message === 'Unicode replacement character detected, source encoding issues?') return;
        invalid('The SVG contains malformed XML.');
      } }).parseFromString(source, 'application/xml');
  } catch (error) {
    if (error instanceof ImageEditingError) throw error;
    throw new ImageEditingError('invalid-source', 'The SVG contains malformed XML.');
  }
  const root = document.documentElement;
  if (!root || root.localName !== 'svg' || root.namespaceURI !== SVG) invalid('The source must have an SVG root in the SVG namespace.');
  for (const child of Array.from(document.childNodes)) {
    if (child === root || child.nodeType === 8 || (child.nodeType === 3 && !child.nodeValue?.trim())) continue;
    if (child.nodeType === 7 && child.nodeName === 'xml') {
      if (/encoding\s*=\s*['"](?!utf-8['"])[^'"]+/i.test(child.nodeValue ?? '')) unsupported('The SVG XML declaration must use UTF-8.');
      continue;
    }
    unsupported('SVG processing instructions and document declarations are not supported.');
  }
  const elements: XmlElement[] = [], ids = new Map<string, XmlElement>(), styles: StyleSheet[] = [];
  const references: Reference[] = [], weights = new Map<XmlElement, number>();
  const budget: Budget = { nodes: 0, geometry: 0, text: 0, embeddedPixels: 0, embeddedImages: 0 };
  let inlineRootStyle: Declaration[] = [];
  const queue: { node: XmlNode; depth: number }[] = [{ node: root, depth: 0 }];
  while (queue.length) {
    const { node, depth } = queue.pop()!;
    if (++budget.nodes > MAX_NODES || depth > MAX_DEPTH) limit('The SVG contains too many or deeply nested nodes.');
    if (node.nodeType === 8) continue;
    if (node.nodeType === 3 || node.nodeType === 4) {
      const tag = node.parentNode?.nodeType === 1 ? (node.parentNode as XmlElement).localName : undefined;
      if (!['text', 'tspan', 'textPath', 'title', 'desc', 'style', 'metadata'].includes(tag ?? '') && node.nodeValue?.trim()) invalid('The SVG contains unexpected text content.');
      if (tag !== 'style' && tag !== 'metadata' && tag !== 'desc') budget.text += node.nodeValue?.length ?? 0;
      if (budget.text > MAX_TEXT) limit('The SVG contains too much text to edit locally.');
      continue;
    }
    if (node.nodeType !== 1) unsupported('The SVG contains an unsupported XML node.');
    const element = node as XmlElement, name = element.localName!;
    if (element.namespaceURI !== SVG || !ELEMENTS.has(name)) unsupported('The SVG contains an unsupported, active or foreign element.');
    if (element.attributes.length > 64) limit('An SVG element has too many attributes.');
    const startGeometry = budget.geometry;
    for (const attribute of Array.from(element.attributes)) {
      const key = attribute.localName ?? attribute.name, value = attribute.value;
      if (attribute.namespaceURI === XMLNS) continue;
      if (attribute.namespaceURI === XML && ['space', 'lang'].includes(key)) continue;
      if (attribute.namespaceURI === XLINK && key === 'href') {
        reference(element, 'href', value, references, budget); continue;
      }
      if (attribute.namespaceURI || /^on/i.test(key)) unsupported('SVG event handlers and foreign attributes are not supported.');
      if (/^(?:data|aria)-[a-z][a-z0-9-]*$/.test(key)) {
        if (value.length > 4096) limit('An SVG metadata attribute is too large.');
        continue;
      }
      if (!ATTRIBUTES.has(key)) unsupported('The SVG contains an unsupported attribute.');
      if (key !== 'd' && key !== 'points' && key !== 'href' && key !== 'style' && value.length > MAX_CSS) limit('An SVG attribute is too large.');
      if (key === 'id') {
        if (!IDENTIFIER.test(value) || ids.has(value)) invalid('SVG identifiers must be unique, bounded local identifiers.');
        ids.set(value, element);
      } else if (key === 'class' && value.split(/\s+/).filter(Boolean).some(value => !CSS_IDENTIFIER.test(value))) unsupported('The SVG contains an unsupported class name.');
      validateAttribute(element, key, value, references, budget);
    }
    const href = element.getAttribute('href'), linked = element.getAttributeNS(XLINK, 'href');
    if (href !== null && linked !== null && href !== linked) invalid('The SVG contains contradictory image references.');
    const inline = element.getAttribute('style');
    if (inline !== null) {
      const parsed = declarations(inline, element, references, element === root);
      if (element === root) inlineRootStyle = parsed;
    }
    if (name === 'style') {
      if (Array.from(element.childNodes).some(child => ![3, 4, 8].includes(child.nodeType))) unsupported('The SVG stylesheet contains unsupported XML.');
      if ((element.hasAttribute('type') && element.getAttribute('type') !== 'text/css') ||
          (element.hasAttribute('media') && !['', 'all'].includes(element.getAttribute('media')!.trim()))) {
        unsupported('SVG editing supports unconditional CSS stylesheets only.');
      }
      styles.push(styleSheet(element));
    }
    weights.set(element, 1 + budget.geometry - startGeometry);
    elements.push(element);
    for (const child of Array.from(element.childNodes).reverse()) queue.push({ node: child, depth: depth + 1 });
  }
  const rawBox = root.getAttribute('viewBox');
  const box = rawBox === null ? undefined : values(rawBox);
  if (box && (box.length !== 4 || box[2]! <= 0 || box[3]! <= 0)) invalid('The SVG viewBox must have a positive width and height.');
  const cssDimension = (name: string) => {
    const candidates = inlineRootStyle.filter(declaration => declaration.property === name);
    return (candidates.filter(declaration => declaration.important).at(-1) ?? candidates.at(-1))?.value ?? root.getAttribute(name) ?? '';
  };
  let width = length(cssDimension('width')), height = length(cssDimension('height'));
  if (width === undefined && height !== undefined && box) width = height * box[2]! / box[3]!;
  if (height === undefined && width !== undefined && box) height = width * box[3]! / box[2]!;
  width ??= box?.[2] ?? 300; height ??= box?.[3] ?? 150;
  if (width < 1e-6 || height < 1e-6 || width > MAX_COORDINATE || height > MAX_COORDINATE) invalid('The SVG intrinsic size is outside the supported bounds.');
  validateImageEditSourceDimensions(width, height, { vector: true });
  const viewBox = box ? { x: box[0]!, y: box[1]!, width: box[2]!, height: box[3]! } : { x: 0, y: 0, width, height };
  const preserveAspectRatio = root.getAttribute('preserveAspectRatio')?.trim() || 'xMidYMid meet';
  if (!/^(?:defer\s+)?(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/.test(preserveAspectRatio)) invalid('The SVG aspect-ratio setting is invalid.');
  const ruleCount = styles.reduce((sum, sheet) => sum + sheet.rules.reduce((sum, rule) => sum + rule.selectors.length, 0), 0);
  if (ruleCount > MAX_RULES || ruleCount * elements.length > 1_000_000) limit('The SVG stylesheet is too complex for bounded local editing.');
  let styleWork = 0;
  for (const sheet of styles) for (const rule of sheet.rules) for (const element of elements) {
    if (rule.selectors.some(compiled => matches(element, compiled, root))) {
      for (const declaration of rule.declarations) {
        styleWork += declaration.property.length + declaration.value.length;
        if (styleWork > MAX_STYLE_APPLICATION) limit('The SVG stylesheet applies too much styling to its objects.');
        cssValue(declaration.property, declaration.value, element, references);
      }
    }
  }
  const parsed = { document, root, elements, ids, styles, inlineRootStyle, width, height, viewBox, preserveAspectRatio };
  // Fill/stroke/markers can inherit into a paint server's own shapes. Checking
  // only the element carrying an authored declaration misses a pattern that
  // recursively paints itself through an inherited fill or marker.
  const presentations = resolvedPresentations(parsed);
  for (const element of elements) if (RENDER_TARGETS.has(element.localName!)) {
    const presentation = presentations.get(element)!;
    for (const property of ['fill', 'stroke', 'marker-start', 'marker-mid', 'marker-end', 'filter', 'clip-path', 'mask']) {
      const value = presentation[property];
      if (value && /url\s*\(/i.test(value)) cssValue(property, value, element, references);
    }
  }
  validateReferences(parsed, references, weights, validateFilters(elements, width, height));
  return parsed;
}

/** Admit only bounded, static, self-contained SVG. This is a validation boundary,
 * not a lossy sanitizer: unsupported source content is rejected, never stripped.
 * Callers retain the exact original bytes separately from the returned XML. */
export function inspectSvgImage(bytes: Uint8Array): SvgImageInfo {
  const { root, width, height, viewBox, preserveAspectRatio } = parseSvg(bytes);
  return { width, height, viewBox, preserveAspectRatio, svg: SERIALIZER.serializeToString(root) };
}

// The v1 profile owns source geometry. Like layer metadata, the optional
// page size lives on the editable SVG only, never on a published rendition.
export function inspectEditableSvg(svg: string, original: VectorArtboard): SvgImageInfo {
  const { root, width, height, viewBox, preserveAspectRatio } = parseSvg(new TextEncoder().encode(svg));
  const matches = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, b) * 1e-9;
  if (!matches(width, original.width) || !matches(height, original.height)) {
    if (root.getAttribute('data-omi-artboard') !== ['1', width, height].join(' ')) {
      throw new ImageEditingError('source-mismatch', 'The SVG viewport differs from the original without a matching artboard.');
    }
    normalizeVectorArtboard({ width, height });
  }
  return { width, height, viewBox, preserveAspectRatio, svg: SERIALIZER.serializeToString(root) };
}

export function pdfSvgProjection(bytes: Uint8Array): Uint8Array | undefined {
  const { root, elements, ids } = parseSvg(bytes);
  if (!projectPdfMasks(root, elements, ids)) return;
  const output = new TextEncoder().encode(SERIALIZER.serializeToString(root));
  try {
    parseSvg(output);
    return output;
  } catch (error) {
    // Additional clips may exceed a complexity budget. Keep the validated source.
    if (!(error instanceof ImageEditingError)) throw error;
    return;
  }
}

const INHERITED_DEFAULTS: Readonly<Record<string, string>> = {
  color: 'black', fill: 'black', 'fill-rule': 'nonzero', 'fill-opacity': '1',
  stroke: 'none', 'stroke-width': '1', 'stroke-opacity': '1', 'stroke-dasharray': 'none',
  'stroke-dashoffset': '0', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter', 'stroke-miterlimit': '4',
  'paint-order': 'normal', 'clip-rule': 'nonzero', 'color-interpolation': 'sRGB',
  'marker-start': 'none', 'marker-mid': 'none', 'marker-end': 'none',
  'color-interpolation-filters': 'linearRGB', visibility: 'visible',
  'font-family': 'serif', 'font-size': '16px', 'font-weight': 'normal', 'font-style': 'normal',
  'font-variant': 'normal', 'font-stretch': 'normal', 'font-size-adjust': 'none',
  kerning: 'auto', 'letter-spacing': 'normal', 'word-spacing': 'normal', 'text-anchor': 'start',
  'dominant-baseline': 'auto', direction: 'ltr', 'writing-mode': 'horizontal-tb',
  'text-rendering': 'auto', 'image-rendering': 'auto', 'shape-rendering': 'auto',
};
const OWN_DEFAULTS: Readonly<Record<string, string>> = {
  opacity: '1', display: 'inline', overflow: 'visible', filter: 'none', 'clip-path': 'none', mask: 'none',
  'mask-type': 'luminance', 'mix-blend-mode': 'normal', isolation: 'auto',
  'stop-color': 'black', 'stop-opacity': '1', 'flood-color': 'black', 'flood-opacity': '1',
  'lighting-color': 'white', transform: 'none', 'transform-origin': '0 0', 'transform-box': 'view-box',
  'vector-effect': 'none', 'alignment-baseline': 'baseline', 'baseline-shift': '0',
  'unicode-bidi': 'normal', 'text-decoration': 'none',
};

/** Resolve the bounded static cascade once for an admitted document. Inherited
 * paint/font values are included, while group opacity, transforms, filters and
 * clips are returned only when declared on the element (or explicitly inherited).
 * Font-dependent ex/ch lengths stay explicit so a caller can reject an operation
 * requiring actual font metrics instead of silently approximating them. */
function resolvedPresentations(parsed: ParsedSvg): Map<XmlElement, Record<string, string>> {
  type Winner = { value: string; rank: number[] };
  const resolved = new Map<XmlElement, Record<string, string>>();
  const inheritedValues = new Map<XmlElement, Record<string, string>>();
  let styleWork = 0;
  const rankGreater = (next: number[], before: number[]) => {
    for (let index = 0; index < next.length; index++) {
      if (next[index] !== before[index]) return next[index]! > before[index]!;
    }
    return true;
  };
  for (const element of parsed.elements) {
    const winners = new Map<string, Winner>();
    const put = (property: string, value: string, rank: number[]) => {
      const before = winners.get(property);
      if (!before || rankGreater(rank, before.rank)) winners.set(property, { value, rank });
    };
    for (const attribute of Array.from(element.attributes)) {
      if (!attribute.namespaceURI && PRESENTATION.has(attribute.name)) put(attribute.name, attribute.value, [0, 0, 0, 0, 0, -1]);
    }
    let order = 0;
    for (const sheet of parsed.styles) for (const rule of sheet.rules) {
      let specificity: number[] | undefined;
      for (const compiled of rule.selectors) if (matches(element, compiled, parsed.root)) {
        const rank = compiled.parts.reduce((sum, part) => [sum[0]! + (part.id ? 1 : 0),
          sum[1]! + part.classes.length + (part.root ? 1 : 0), sum[2]! + (part.tag ? 1 : 0)], [0, 0, 0]);
        if (!specificity || rankGreater(rank, specificity)) specificity = rank;
      }
      for (const declaration of rule.declarations) {
        if (specificity) put(declaration.property, declaration.value, [declaration.important ? 1 : 0, 0, ...specificity, order]);
        order++;
      }
    }
    const inline = element.getAttribute('style');
    if (inline !== null) for (const declaration of declarations(inline, element, [], element === parsed.root)) {
      if (PRESENTATION.has(declaration.property)) put(declaration.property, declaration.value,
        [declaration.important ? 1 : 0, 1, 0, 0, 0, order++]);
    }
    const inherited = inheritedValues.get(parent(element)!) ?? INHERITED_DEFAULTS;
    const result: Record<string, string> = {};
    for (const [property, fallback] of Object.entries(INHERITED_DEFAULTS)) result[property] = inherited[property] ?? fallback;
    for (const [property, winner] of winners) {
      const value = winner.value;
      result[property] = value === 'inherit' || (value === 'unset' && property in INHERITED_DEFAULTS)
        ? inherited[property] ?? INHERITED_DEFAULTS[property] ?? OWN_DEFAULTS[property] ?? value
        : ['initial', 'unset', 'revert', 'revert-layer'].includes(value)
          ? INHERITED_DEFAULTS[property] ?? OWN_DEFAULTS[property] ?? value : value;
    }
    styleWork += Object.values(result).reduce((sum, value) => sum + value.length, 0);
    if (styleWork > MAX_COMPUTED_STYLE) limit('The SVG inherits too much styling for bounded local editing.');
    const parentFontSize = Number.parseFloat(inherited['font-size'] ?? '16');
    const rootFontSize = Number.parseFloat(resolved.get(parsed.root)?.['font-size'] ?? '16');
    const relativeLength = (value: string, percentageBase: number): string => {
      const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)([A-Za-z%]*)$/.exec(value);
      if (!match) return value;
      const amount = number(match[1]!), unit = match[2]!.toLowerCase();
      const factor = unit === 'em' ? percentageBase : unit === 'rem' ? rootFontSize : unit === '%' ? percentageBase / 100 : UNITS[unit];
      return factor === undefined ? value : `${format(amount * factor)}px`;
    };
    if (winners.has('font-size')) {
      const fontSize = result['font-size']!;
      const absolute: Record<string, number> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32 };
      result['font-size'] = fontSize === 'larger' ? `${format(parentFontSize * 1.2)}px`
        : fontSize === 'smaller' ? `${format(parentFontSize / 1.2)}px`
          : fontSize in absolute ? `${absolute[fontSize]}px` : relativeLength(fontSize, parentFontSize);
    }
    const fontSize = Number.parseFloat(result['font-size']!);
    for (const property of ['letter-spacing', 'word-spacing', 'kerning', 'baseline-shift', 'stroke-width', 'stroke-dashoffset']) {
      if (winners.has(property) && /(?:em|rem|px|pt|pc|mm|cm|in|q)$/.test(result[property] ?? '')) {
        result[property] = relativeLength(result[property]!, fontSize);
      }
    }
    if (['bolder', 'lighter'].includes(result['font-weight']!)) {
      const weight = inherited['font-weight'] === 'bold' ? 700 : Number(inherited['font-weight']) || 400;
      result['font-weight'] = String(result['font-weight'] === 'bolder'
        ? weight < 350 ? 400 : weight < 550 ? 700 : 900
        : weight < 550 ? 100 : weight < 750 ? 400 : 700);
    }
    if (result.color?.toLowerCase() === 'currentcolor') result.color = inherited.color ?? 'black';
    // currentColor is inherited as a paint keyword, then resolved against each
    // descendant's own color. Resolving it on the parent would turn blue text
    // under a red group into red outlines or duplicated shapes.
    inheritedValues.set(element, { ...result });
    for (const property of ['fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color']) {
      if (result[property]?.toLowerCase() === 'currentcolor') result[property] = result.color!;
    }
    resolved.set(element, result);
  }
  return resolved;
}

export function resolveSvgPresentations(bytes: Uint8Array): Record<string, Record<string, string>> {
  const parsed = parseSvg(bytes), result: Record<string, Record<string, string>> = Object.create(null);
  const resolved = resolvedPresentations(parsed);
  for (const [id, element] of parsed.ids) result[id] = resolved.get(element)!;
  return result;
}

export function resolveSvgPresentation(bytes: Uint8Array, id: string): Record<string, string> {
  const parsed = parseSvg(bytes), element = parsed.ids.get(id);
  if (!element) invalid('The selected SVG element does not exist.');
  return resolvedPresentations(parsed).get(element)!;
}

export function svgImageEditDimensions(width: number, height: number, recipe: ImageEditRecipe): ImageEditDimensions {
  return imageEditDimensions(width, height, recipe, { vector: true });
}

function cancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ImageEditingError('cancelled', 'SVG editing was cancelled.');
}
function colorMatrix(recipe: ImageEditRecipe): string {
  const contrast = 1 + recipe.contrast / 100, saturation = recipe.grayscale ? 0 : 1 + recipe.saturation / 100;
  const offset = (1 - contrast) / 2 + recipe.brightness / 100;
  const weights = [0.2126, 0.7152, 0.0722];
  const matrix = weights.flatMap((_weight, row) => [
    ...weights.map((weight, column) => contrast * ((row === column ? saturation : 0) + (1 - saturation) * weight)), 0, offset,
  ]);
  matrix.push(0, 0, 0, 1, 0);
  return matrix.map(format).join(' ');
}

/** Crop, transform, resize and tone-correct an SVG while keeping its paths and
 * editable text. SVG viewports perform clipping; a single sRGB color matrix
 * matches the raster editor's unclamped tone order without flattening shapes. */
export function renderEditedSvg(bytes: Uint8Array, input: ImageEditRecipe,
  options: { previewMaxEdge?: number; signal?: AbortSignal } = {}) {
  cancelled(options.signal);
  const parsed = parseSvg(bytes), recipe = normalizeImageEdits(input);
  const plan = svgImageEditDimensions(parsed.width, parsed.height, recipe);
  let width = plan.width, height = plan.height;
  if (options.previewMaxEdge !== undefined) {
    const maximum = options.previewMaxEdge;
    if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > IMAGE_EDIT_MAX_PREVIEW_EDGE) {
      throw new ImageEditingError('invalid-recipe', `SVG preview size must be a whole number between 1 and ${IMAGE_EDIT_MAX_PREVIEW_EDGE}.`);
    }
    const scale = Math.min(1, maximum / Math.max(width, height));
    width *= scale; height *= scale;
  }
  if (![width, height].every(value => Number.isFinite(value) && value >= 1e-6) ||
      width > IMAGE_EDIT_MAX_OUTPUT_EDGE || height > IMAGE_EDIT_MAX_OUTPUT_EDGE || width * height > IMAGE_EDIT_MAX_OUTPUT_PIXELS) {
    throw new ImageEditingError('output-limit', 'The SVG output exceeds the supported viewport dimensions. Choose a smaller output width.');
  }
  cancelled(options.signal);
  const { document, root } = parsed;
  root.removeAttribute('data-omi-artboard');
  const create = (name: string, attributes: Record<string, string>) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  };
  const unique = (base: string) => {
    let value = base, index = 0;
    while (parsed.ids.has(value)) value = `${base}-${++index}`;
    parsed.ids.set(value, root);
    return value;
  };
  const scope = unique('omi-vector-source');
  const classes = new Set(parsed.elements.flatMap(element => (element.getAttribute('class') ?? '').split(/\s+/)));
  for (const sheet of parsed.styles) for (const rule of sheet.rules) for (const compiled of rule.selectors) {
    for (const part of compiled.parts) for (const name of part.classes) classes.add(name);
  }
  let rootClass = 'omi-vector-root';
  for (let index = 1; classes.has(rootClass); index++) rootClass = `omi-vector-root-${index}`;
  const output = create('svg', { xmlns: SVG, width: format(width), height: format(height),
    viewBox: `0 0 ${format(plan.rotatedWidth)} ${format(plan.rotatedHeight)}`, preserveAspectRatio: 'none' });
  const toneGroup = create('g', {});
  if (hasImageEditTones(recipe)) {
    const filterId = unique('omi-vector-tones'), definitions = create('defs', {});
    const filter = create('filter', { id: filterId, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse',
      x: '0', y: '0', width: format(plan.rotatedWidth), height: format(plan.rotatedHeight), 'color-interpolation-filters': 'sRGB' });
    filter.appendChild(create('feColorMatrix', { type: 'matrix', values: colorMatrix(recipe), 'color-interpolation-filters': 'sRGB' }));
    definitions.appendChild(filter); output.appendChild(definitions);
    toneGroup.setAttribute('filter', `url(#${filterId})`);
  }
  const transform = create('g', { transform: `translate(${format(plan.rotatedWidth / 2)} ${format(plan.rotatedHeight / 2)}) rotate(${format(recipe.rotation)}) scale(${recipe.flipX ? '-1' : '1'} ${recipe.flipY ? '-1' : '1'}) translate(${format(-plan.crop.width / 2)} ${format(-plan.crop.height / 2)})` });
  const crop = create('svg', { x: '0', y: '0', width: format(plan.crop.width), height: format(plan.crop.height),
    viewBox: `${format(plan.crop.x)} ${format(plan.crop.y)} ${format(plan.crop.width)} ${format(plan.crop.height)}`,
    preserveAspectRatio: 'none', overflow: 'hidden' });
  const scoped = create('g', { id: scope });
  // The original root keeps its viewBox, preserveAspectRatio and transform. Its
  // previously outermost x/y attributes must not acquire nested-SVG semantics.
  root.setAttribute('x', '0'); root.setAttribute('y', '0');
  root.setAttribute('width', format(parsed.width)); root.setAttribute('height', format(parsed.height));
  if (parsed.inlineRootStyle.some(declaration => ['width', 'height'].includes(declaration.property))) {
    root.setAttribute('style', parsed.inlineRootStyle.map(declaration =>
      `${declaration.property}:${declaration.property === 'width' ? format(parsed.width) + 'px' : declaration.property === 'height' ? format(parsed.height) + 'px' : declaration.value}${declaration.important ? '!important' : ''}`).join(';'));
  }
  // Static source rules must keep their original scope after wrapper SVG/group
  // elements are introduced. A source :root selector still names that source.
  // Use a class (the specificity of :root), not a type selector, so cascade
  // priority remains unchanged relative to svg/class/ID rules.
  if (parsed.styles.some(sheet => sheet.rules.some(rule => rule.selectors.some(compiled => compiled.parts[0]?.root)))) {
    root.setAttribute('class', [root.getAttribute('class'), rootClass].filter(Boolean).join(' '));
  }
  for (const sheet of parsed.styles) {
    const text = sheet.rules.map(rule => rule.selectors.map(compiled => compiled.text.startsWith(':root')
      ? `#${scope} > .${rootClass}${compiled.text.slice(5)}` : `#${scope} ${compiled.text}`).join(',') + '{' +
      rule.declarations.map(declaration => `${declaration.property}:${declaration.value}${declaration.important ? '!important' : ''}`).join(';') + '}').join('\n');
    while (sheet.element.firstChild) sheet.element.removeChild(sheet.element.firstChild);
    sheet.element.appendChild(document.createTextNode(text));
  }
  scoped.appendChild(root); crop.appendChild(scoped); transform.appendChild(crop); toneGroup.appendChild(transform); output.appendChild(toneGroup);
  const svg = SERIALIZER.serializeToString(output), outputBytes = new TextEncoder().encode(svg);
  if (outputBytes.byteLength > SVG_IMAGE_MAX_SOURCE_BYTES) throw new ImageEditingError('output-limit', 'The edited SVG exceeds the 4 MiB portable editing limit.');
  // Ensure the added wrappers/effects remain admissible when the derivative is
  // saved, exported, reopened or selected as another document's source.
  parseSvg(outputBytes);
  cancelled(options.signal);
  return { blob: new Blob([outputBytes], { type: 'image/svg+xml' }), width, height,
    sourceWidth: parsed.width, sourceHeight: parsed.height, backend: 'vector' as const };
}
