import { DOMParser, type Element as XmlElement, type Node as XmlNode } from '@xmldom/xmldom';
import profile from './omi-svg-static-v1.json' with { type: 'json' };

/** Shared browser/server contract. Native SVG is opt-in per inspected publication;
 * absent, malformed or unknown capabilities retain the legacy raster path. */
export const JATS_IMAGE_TRANSFER_PROTOCOL = 'omi-jats-images/1';
export const JATS_SVG_PROFILE = 'omi-svg-static/1';
export const JATS_IMAGE_MAX_BYTES = 24 * 1024 * 1024;
export const JATS_IMAGE_MAX_COUNT = 100;
export const JATS_SVG_MAX_BYTES = 4 * 1024 * 1024;
export const JATS_RASTER_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/tiff', 'image/bmp'] as const;

export interface JatsImageTransferCapability {
  protocol: typeof JATS_IMAGE_TRANSFER_PROTOCOL;
  mediaTypes: string[];
  maxBytes: number;
  maxImages: number;
  svg?: { profile: string; maxBytes: number };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}
function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function readJatsImageTransferCapability(value: unknown): JatsImageTransferCapability | undefined {
  const capability = record(value);
  if (!capability || capability.protocol !== JATS_IMAGE_TRANSFER_PROTOCOL ||
      !positiveInteger(capability.maxBytes) || !positiveInteger(capability.maxImages) ||
      !Array.isArray(capability.mediaTypes) || !capability.mediaTypes.length || capability.mediaTypes.length > 32 ||
      new Set(capability.mediaTypes).size !== capability.mediaTypes.length ||
      !capability.mediaTypes.every(type => typeof type === 'string' && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(type) && type.length <= 128)) {
    return undefined;
  }
  const svg = record(capability.svg);
  if (capability.svg !== undefined && (!svg || typeof svg.profile !== 'string' ||
      svg.profile.length > 128 || !positiveInteger(svg.maxBytes))) return undefined;
  return {
    protocol: JATS_IMAGE_TRANSFER_PROTOCOL,
    mediaTypes: [...capability.mediaTypes] as string[],
    maxBytes: Math.min(capability.maxBytes, JATS_IMAGE_MAX_BYTES),
    maxImages: Math.min(capability.maxImages, JATS_IMAGE_MAX_COUNT),
    ...(svg ? { svg: { profile: svg.profile as string, maxBytes: Math.min(svg.maxBytes as number, JATS_SVG_MAX_BYTES) } } : {}),
  };
}

export function isJatsSvgTransferSupported(value: unknown, byteLength?: number): boolean {
  const capability = readJatsImageTransferCapability(value);
  return capability?.svg?.profile === JATS_SVG_PROFILE && capability.mediaTypes.includes('image/svg+xml') &&
    (byteLength === undefined || (positiveInteger(byteLength) && byteLength <= Math.min(capability.maxBytes, capability.svg.maxBytes)));
}

/** Enforce advertised and local media/count/decoded-size bounds. This function
 * does not decode payloads or verify digests; callers perform those operations
 * before forwarding or storing bytes. Unknown capabilities permit raster only. */
export function assertJatsImageTransfer(
  images: readonly { mediaType: string; byteLength: number }[], value: unknown,
): void {
  const capability = readJatsImageTransferCapability(value);
  if (images.length > (capability?.maxImages ?? JATS_IMAGE_MAX_COUNT)) {
    throw new Error('JATS images exceed the inspected article image count.');
  }
  let total = 0;
  for (const image of images) {
    if (!positiveInteger(image.byteLength)) throw new Error('Invalid JATS image size.');
    total += image.byteLength;
    if (total > (capability?.maxBytes ?? JATS_IMAGE_MAX_BYTES)) throw new Error('JATS images exceed the inspected article size limit.');
    if (image.mediaType === 'image/svg+xml') {
      if (!isJatsSvgTransferSupported(capability, image.byteLength)) {
        throw new Error('OJS native SVG capability changed or is unavailable. Prepare the article again.');
      }
    } else if (!(JATS_RASTER_MEDIA_TYPES as readonly string[]).includes(image.mediaType) ||
        (capability && !capability.mediaTypes.includes(image.mediaType))) {
      throw new Error('The inspected OJS target does not accept this image media type.');
    }
  }
}

export class JatsSvgProfileError extends Error {
  readonly reason: 'unsupported' | 'invalid' | 'limit';
  constructor(reason: 'unsupported' | 'invalid' | 'limit', detail: string) {
    super('SVG does not satisfy ' + JATS_SVG_PROFILE + ': ' + detail);
    this.name = 'JatsSvgProfileError';
    this.reason = reason;
  }
}
function svgFailure(reason: JatsSvgProfileError['reason'], detail: string): never {
  throw new JatsSvgProfileError(reason, detail);
}
const XML = 'http://www.w3.org/XML/1998/namespace';
const XMLNS = 'http://www.w3.org/2000/xmlns/';
const XLINK = 'http://www.w3.org/1999/xlink';
const NUMBER = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const IDENTIFIER = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255}$/;
const units: Record<string, number> = { '': 1, px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 };
const encoder = new TextEncoder();
const byteLength = (value: string) => encoder.encode(value).byteLength;
const blank = (value: string) => /^[ \t\r\n,]*$/.test(value);
const xmlTrim = (value: string) => value.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');

/** xmldom is deliberately cross-version. Restrict its input to XML 1.0 like
 * the receiving libxml parser before any SVG reaches a browser renderer. */
export function assertSvgXml10(source: string): void {
  const valid = (point: number) => point === 9 || point === 10 || point === 13 ||
    (point >= 0x20 && point <= 0xd7ff) || (point >= 0xe000 && point <= 0xfffd) || (point >= 0x10000 && point <= 0x10ffff);
  for (const character of source) if (!valid(character.codePointAt(0)!)) svgFailure('invalid', 'XML 1.0 contains an invalid character.');
  // Numeric-reference syntax is inert inside comments and CDATA. Preserve such
  // literal text while rejecting invalid decoded characters in real references.
  for (const match of source.matchAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|&#([^;]*);/g)) {
    if (!match[0].startsWith('&#')) continue;
    const raw = match[1]!;
    if (!/^(?:x[0-9a-fA-F]+|[0-9]+)$/.test(raw)) svgFailure('invalid', 'invalid XML character reference.');
    const point = raw.startsWith('x') ? Number.parseInt(raw.slice(1), 16) : Number(raw);
    if (!Number.isSafeInteger(point) || !valid(point)) svgFailure('invalid', 'invalid XML character reference.');
  }
  // xmldom repairs a few malformed XML constructs. Scan quoted attributes,
  // comments and CDATA as complete tokens so legal literal content is retained.
  let cursor = 0;
  while (true) {
    const start = source.indexOf('<', cursor);
    if (source.slice(cursor, start < 0 ? undefined : start).includes(']]>')) svgFailure('invalid', 'CDATA delimiter outside CDATA.');
    if (start < 0) break;
    let end: number;
    if (source.startsWith('<!--', start)) end = source.indexOf('-->', start + 4) + 2;
    else if (source.startsWith('<![CDATA[', start)) end = source.indexOf(']]>', start + 9) + 2;
    else if (source.startsWith('<?', start)) end = source.indexOf('?>', start + 2) + 1;
    else {
      let quote = '';
      for (end = start + 1; end < source.length; end++) {
        const character = source[end]!;
        if (quote) { if (character === quote) quote = ''; }
        else if (character === '"' || character === "'") quote = character;
        else if (character === '>') break;
      }
      if (/\/[ \t\r\n]+$/.test(source.slice(start, end))) svgFailure('invalid', 'malformed empty-element tag.');
    }
    if (end < start || end >= source.length || source[end] !== '>') svgFailure('invalid', 'incomplete XML.');
    cursor = end + 1;
  }
}

/** Bound mask regions before either native transport or the compatibility
 * renderer can process them. Also used by Studio's broader SVG inspector. */
export function svgMaskResourceWork(node: Pick<XmlElement, 'getAttribute'>, width: number, height: number): number {
  const maskUnits = node.getAttribute('maskUnits') || 'objectBoundingBox';
  if (!['objectBoundingBox', 'userSpaceOnUse'].includes(maskUnits)) svgFailure('invalid', 'unsupported mask units.');
  const objectBox = maskUnits === 'objectBoundingBox';
  const values = ['x', 'y', 'width', 'height'].map((name, index) => {
    const raw = node.getAttribute(name) || (index < 2 ? '-10%' : '120%');
    const match = new RegExp('^(' + NUMBER + ')(px|pt|pc|in|cm|mm|q|%)?$', 'i').exec(xmlTrim(raw));
    if (!match) svgFailure('invalid', 'unsupported mask region.');
    const amount = Number(match[1]), unit = (match[2] ?? '').toLowerCase();
    if (!Number.isFinite(amount) || Math.abs(amount) > profile.limits.maxCoordinate) svgFailure('limit', 'mask coordinates exceed the limit.');
    const dimension = index % 2 === 0 ? width : height;
    if (objectBox) {
      if (unit !== '' && unit !== '%') svgFailure('unsupported', 'object-bounding-box mask lengths require fractions or percentages.');
      const fraction = unit === '%' ? amount / 100 : amount;
      if (Math.abs(fraction) > profile.limits.maxMaskFraction || (index >= 2 && fraction <= 0)) svgFailure('limit', 'mask fraction exceeds the limit.');
      return fraction * dimension;
    }
    const result = unit === '%' ? amount * dimension / 100 : amount * units[unit]!;
    if (!Number.isFinite(result) || (index < 2 && Math.abs(result) > profile.limits.maxMaskFraction * dimension) || (index >= 2 && result <= 0)) {
      svgFailure('limit', 'mask region exceeds the limit.');
    }
    return result;
  });
  const area = values[2]! * values[3]!;
  if (values[2]! > profile.limits.maxMaskEdge || values[3]! > profile.limits.maxMaskEdge || area > profile.limits.maxMaskPixels) {
    svgFailure('limit', 'mask region exceeds the rendering budget.');
  }
  return area;
}

/** A strict common PHP/TypeScript profile. Returns dimensions only; callers
 * retain the exact original bytes, including whitespace and glyph metadata.
 * Only unsupported profile features may fall back after the broader Studio
 * inspector succeeds. Invalid data and resource-limit errors must abort. */
export function inspectJatsSvg(bytes: Uint8Array): { width: number; height: number } {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1) svgFailure('invalid', 'empty SVG source.');
  if (bytes.byteLength > profile.limits.maxBytes) svgFailure('limit', 'SVG bytes exceed the limit.');
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { svgFailure('invalid', 'UTF-8 XML is required.'); }
  assertSvgXml10(source);
  if (source.includes('\0') || /<!DOCTYPE|<!ENTITY/i.test(source)) svgFailure('invalid', 'XML declarations and entities are forbidden.');
  let cursor = 0, depth = 0, count = 0;
  while (true) {
    const start = source.indexOf('<', cursor);
    if (start < 0) break;
    if (++count > profile.limits.maxNodes * 2) svgFailure('limit', 'too many XML nodes.');
    let end: number;
    if (source.startsWith('<!--', start)) end = source.indexOf('-->', start + 4) + 2;
    else if (source.startsWith('<![CDATA[', start)) end = source.indexOf(']]>', start + 9) + 2;
    else if (source.startsWith('<?', start)) {
      end = source.indexOf('?>', start + 2) + 1;
      if (start !== 0 || !/^<\?xml[ \t\r\n]+version=["']1\.0["'](?:[ \t\r\n]+encoding=["']UTF-8["'])?(?:[ \t\r\n]+standalone=["'](?:yes|no)["'])?[ \t\r\n]*\?>$/i.test(source.slice(start, end + 1))) {
        svgFailure('invalid', 'processing instructions and non-UTF-8 declarations are forbidden.');
      }
    } else {
      let quote = '';
      for (end = start + 1; end < source.length; end++) {
        const character = source[end]!;
        if (quote) { if (character === quote) quote = ''; }
        else if (character === '"' || character === "'") quote = character;
        else if (character === '>') break;
      }
      if (source[start + 1] === '/') depth--;
      else if (source.slice(start, end).replace(/[ \t\r\n]+$/, '').at(-1) !== '/') depth++;
      if (depth < 0) svgFailure('invalid', 'invalid XML nesting.');
      if (depth > profile.limits.maxDepth) svgFailure('limit', 'XML nesting exceeds the limit.');
    }
    if (end < start || end >= source.length || source[end] !== '>') svgFailure('invalid', 'incomplete XML.');
    cursor = end + 1;
  }
  let dom;
  try {
    dom = new DOMParser({ normalizeLineEndings: value => value.replace(/\r\n?/g, '\n'),
      onError: (level, message) => {
        // Fatal UTF-8 decoding already proved that a literal U+FFFD was authored,
        // not introduced by a decoder. It is a legal XML 1.0 character.
        if (level === 'warning' && message === 'Unicode replacement character detected, source encoding issues?') return;
        svgFailure('invalid', 'malformed XML.');
      } }).parseFromString(source, 'application/xml');
  } catch (error) {
    if (error instanceof JatsSvgProfileError) throw error;
    svgFailure('invalid', 'malformed XML.');
  }
  const root = dom.documentElement;
  if (!root || root.localName !== 'svg' || root.namespaceURI !== profile.namespace) svgFailure('invalid', 'an SVG namespace root is required.');
  for (const node of Array.from(dom.childNodes)) {
    if (node === root || node.nodeType === 8 || (node.nodeType === 3 && !xmlTrim(node.nodeValue ?? '')) ||
        (node.nodeType === 7 && node.nodeName === 'xml')) continue;
    svgFailure('invalid', 'unexpected document node.');
  }

  let geometry = 0;
  const ids = new Map<string, XmlElement>();
  const elements: XmlElement[] = [], edges = new Map<XmlElement, XmlElement[]>(), weights = new Map<XmlElement, number>();
  const references: { source: XmlElement; target: string; types: string[] }[] = [];
  const attributes: Record<string, string> = profile.attributes;
  const numeric = (value: string, charge = true): number => {
    const number = Number(value);
    if (!Number.isFinite(number) || Math.abs(number) > profile.limits.maxCoordinate) svgFailure('limit', 'coordinates must be finite and bounded.');
    if (charge && ++geometry > profile.limits.maxGeometryValues) svgFailure('limit', 'geometry exceeds the limit.');
    return number;
  };
  const numbers = (value: string, charge = true): number[] => {
    const values: number[] = [];
    let end = 0;
    for (const match of value.matchAll(new RegExp(NUMBER, 'g'))) {
      if (!blank(value.slice(end, match.index))) svgFailure('invalid', 'invalid numeric value.');
      values.push(numeric(match[0], charge)); end = match.index! + match[0].length;
    }
    if (!blank(value.slice(end))) svgFailure('invalid', 'invalid numeric value.');
    return values;
  };
  const lengths = (value: string, charge = true): [number, string][] => {
    const values: [number, string][] = [];
    let end = 0;
    for (const match of value.matchAll(new RegExp('(' + NUMBER + ')(px|pt|pc|in|cm|mm|q|%)?', 'gi'))) {
      if (!blank(value.slice(end, match.index))) svgFailure('unsupported', 'unsupported length.');
      values.push([numeric(match[1]!, charge), (match[2] ?? '').toLowerCase()]); end = match.index! + match[0].length;
    }
    if (!blank(value.slice(end))) svgFailure('unsupported', 'unsupported length.');
    return values;
  };
  const reference = (element: XmlElement, value: string, types: string[], url: boolean) => {
    const match = (url ? /^url\([ \t\r\n]*(["']?)(#[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255})\1[ \t\r\n]*\)$/i
      : /^(#[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255})$/).exec(xmlTrim(value));
    if (!match) svgFailure('invalid', 'only exact local references are allowed.');
    references.push({ source: element, target: match[url ? 2 : 1]!.slice(1), types });
  };
  const color = (value: string) => {
    if (/^(?:[A-Za-z]{1,64}|#[a-fA-F0-9]{3}(?:[a-fA-F0-9]{1}|[a-fA-F0-9]{3}|[a-fA-F0-9]{5})?)$/.test(value)) return;
    const match = /^(rgb|rgba|hsl|hsla)\(([0-9.,%+ \t\r\n-]+)\)$/i.exec(value);
    if (!match) svgFailure('unsupported', 'unsupported color.');
    const values = numbers(match[2]!.replaceAll('%', ''));
    if (values.length !== (match[1]!.toLowerCase().endsWith('a') ? 4 : 3)) svgFailure('invalid', 'invalid color channels.');
  };
  const path = (value: string) => {
    const tokens: (number | string)[] = [];
    let end = 0;
    for (const match of value.matchAll(new RegExp('[AaCcHhLlMmQqSsTtVvZz]|' + NUMBER, 'g'))) {
      if (!blank(value.slice(end, match.index))) svgFailure('invalid', 'unsupported path command.');
      if (/^[A-Za-z]$/.test(match[0])) {
        if (++geometry > profile.limits.maxGeometryValues) svgFailure('limit', 'path command limit.');
        tokens.push(match[0]);
      } else tokens.push(numeric(match[0]));
      end = match.index! + match[0].length;
    }
    if (!blank(value.slice(end))) svgFailure('invalid', 'invalid path.');
    if (!tokens.length) return;
    if (typeof tokens[0] !== 'string' || tokens[0].toUpperCase() !== 'M') svgFailure('invalid', 'path must begin with a move.');
    const arities: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
    let offset = 0;
    while (offset < tokens.length) {
      const command = tokens[offset++];
      if (typeof command !== 'string') svgFailure('invalid', 'path is missing a command.');
      const arity = arities[command.toUpperCase()]!, first = offset;
      while (offset < tokens.length && typeof tokens[offset] === 'number') offset++;
      const amount = offset - first;
      if (arity === 0 ? amount !== 0 : amount < arity || amount % arity !== 0) svgFailure('invalid', 'path command arity is invalid.');
      if (command.toUpperCase() === 'A') for (let i = first; i < offset; i += 7) {
        if ((tokens[i] as number) < 0 || (tokens[i + 1] as number) < 0 || ![0, 1].includes(tokens[i + 3] as number) || ![0, 1].includes(tokens[i + 4] as number)) {
          svgFailure('invalid', 'invalid arc flags/radii.');
        }
      }
    }
  };
  const transform = (value: string) => {
    const arities: Record<string, number[]> = { matrix: [6], translate: [1, 2], scale: [1, 2], rotate: [1, 3], skewX: [1], skewY: [1] };
    let end = 0;
    for (const match of value.matchAll(/([A-Za-z]+)[ \t\r\n]*\(([^()]*)\)/g)) {
      if (!blank(value.slice(end, match.index)) || !arities[match[1]!]?.includes(numbers(match[2]!).length)) svgFailure('unsupported', 'unsupported transform.');
      end = match.index! + match[0].length;
    }
    if (!blank(value.slice(end))) svgFailure('invalid', 'invalid transform.');
  };
  const attribute = (element: XmlElement, name: string, rawValue: string): void => {
    const rule = attributes[name];
    if (!rule) svgFailure('unsupported', 'unsupported attribute.');
    if (byteLength(rawValue) > profile.limits.maxAttributeBytes) svgFailure('limit', 'oversized attribute.');
    const value = xmlTrim(rawValue);
    if (rule === 'style') {
      if (byteLength(value) > profile.limits.maxStyleBytes) svgFailure('limit', 'inline style exceeds the limit.');
      if (/[\\@{}]|\/\*|\*\//.test(value)) svgFailure('invalid', 'unsafe inline style.');
      if (value.includes('!')) svgFailure('unsupported', 'important declarations require compatibility rendering.');
      const seen = new Set<string>(), parts = value.split(';');
      if (parts.at(-1) === '') parts.pop();
      for (const part of parts) {
        const match = /^[ \t\r\n]*([a-z-]+)[ \t\r\n]*:[ \t\r\n]*([^\n]+?)[ \t\r\n]*$/.exec(part);
        if (!match || seen.has(match[1]!)) svgFailure('invalid', 'invalid or duplicate style property.');
        if (!profile.presentation.includes(match[1]!)) svgFailure('unsupported', 'unsupported style property.');
        seen.add(match[1]!); attribute(element, match[1]!, match[2]!);
      }
    } else if (rule === 'id') {
      if (!IDENTIFIER.test(rawValue) || ids.has(value)) svgFailure('invalid', 'invalid or duplicate ID.');
      ids.set(value, element);
    } else if (rule === 'class') {
      if (!/^[A-Za-z0-9_ \t\r\n-]{0,4096}$/.test(value)) svgFailure('unsupported', 'invalid class.');
    } else if (rule === 'href') {
      if (!['linearGradient', 'radialGradient'].includes(element.localName!)) svgFailure('unsupported', 'href is limited to gradients.');
      reference(element, value, ['linearGradient', 'radialGradient'], false);
    } else if (rule.startsWith('reference:')) {
      if (value !== 'none') reference(element, value, [rule.slice(10)], true);
    } else if (rule === 'paint') {
      if (/^url\(/i.test(value)) reference(element, value, ['linearGradient', 'radialGradient'], true);
      else color(value);
    } else if (rule === 'color') color(value);
    else if (rule.startsWith('enum:')) {
      if (!rule.slice(5).split(',').includes(value)) svgFailure('unsupported', 'unsupported attribute value.');
    } else if (rule.startsWith('tokens:')) {
      const allowed = rule.slice(7).split(','), tokens = value.split(/[ \t\r\n]+/);
      if (!tokens.length || tokens.length > allowed.length || new Set(tokens).size !== tokens.length || tokens.some(token => !allowed.includes(token))) {
        svgFailure('unsupported', 'unsupported token list.');
      }
    } else if (rule === 'opacity') {
      const values = lengths(value), first = values[0];
      if (values.length !== 1 || !first || !['', '%'].includes(first[1]) || first[0] < 0 || first[0] > (first[1] === '%' ? 100 : 1)) {
        svgFailure('invalid', 'opacity/offset is outside its range.');
      }
    } else if (['length', 'lengths', 'lengths-or-none', 'length-or-normal', 'length-or-baseline'].includes(rule)) {
      if ((rule === 'lengths-or-none' && value === 'none') || (rule === 'length-or-normal' && value === 'normal') ||
          (rule === 'length-or-baseline' && ['baseline', 'sub', 'super'].includes(value))) return;
      const values = lengths(value);
      if (!values.length || (!['lengths', 'lengths-or-none'].includes(rule) && values.length !== 1)) svgFailure('invalid', 'unsupported length count.');
      if (['r', 'rx', 'ry', 'width', 'height', 'stroke-width', 'font-size', 'textLength', 'fr'].includes(name) && values[0]![0] < 0) svgFailure('invalid', 'negative size.');
    } else if (['number', 'numbers', 'points', 'viewBox'].includes(rule)) {
      const values = numbers(value);
      if (!values.length || (rule === 'number' && values.length !== 1) || (rule === 'points' && values.length % 2 !== 0) ||
          (rule === 'viewBox' && (values.length !== 4 || values[2]! <= 0 || values[3]! <= 0))) svgFailure('invalid', 'invalid numeric geometry.');
    } else if (rule === 'path') path(value);
    else if (rule === 'transform') transform(value);
    else if (rule === 'aspect') {
      if (!/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:[ \t\r\n]+(?:meet|slice))?)$/.test(value)) svgFailure('unsupported', 'unsupported aspect ratio.');
    } else if (rule === 'font-family') {
      if (!/^[A-Za-z0-9 ,"'_-]{1,256}$/.test(value)) svgFailure('unsupported', 'unsupported font family.');
    } else if (rule === 'font-weight') {
      if (!/^(?:normal|bold|bolder|lighter|inherit|[1-9][0-9]{0,3})$/.test(value)) svgFailure('unsupported', 'unsupported font weight.');
    } else svgFailure('invalid', 'unknown profile rule.');
  };
  const viewport = (element: XmlElement) => {
    const box = element.hasAttribute('viewBox') ? numbers(element.getAttribute('viewBox')!, false) : undefined;
    const dimensions = ['width', 'height'].map((name, index) => {
      const value = element.getAttribute(name) ?? '', parsed = value === '' ? undefined : lengths(value, false)[0];
      const amount = parsed && parsed[1] !== '%' ? parsed[0] * units[parsed[1]]! : box?.[index + 2];
      if (amount === undefined) svgFailure('unsupported', 'explicit viewport dimensions or viewBox are required.');
      if (!Number.isFinite(amount) || amount <= 0 || amount > profile.limits.maxViewportEdge) svgFailure('limit', 'viewport dimensions exceed the limit.');
      return amount;
    });
    if (dimensions[0]! * dimensions[1]! > profile.limits.maxViewportPixels) svgFailure('limit', 'viewport area exceeds the limit.');
    return { width: dimensions[0]!, height: dimensions[1]! };
  };

  const queue: { node: XmlNode; depth: number }[] = [{ node: root, depth: 0 }];
  let nodes = 0, text = 0;
  const maskViewport = { width: 0, height: 0 };
  while (queue.length) {
    const { node, depth: nodeDepth } = queue.pop()!;
    if (++nodes > profile.limits.maxNodes || nodeDepth >= profile.limits.maxDepth) svgFailure('limit', 'too many or deeply nested nodes.');
    if (node.nodeType === 8) continue;
    if (node.nodeType === 3 || node.nodeType === 4) {
      const parentName = (node.parentNode as XmlElement | null)?.localName ?? '';
      if (xmlTrim(node.nodeValue ?? '') && !profile.textElements.includes(parentName)) svgFailure('invalid', 'unexpected text content.');
      text += byteLength(node.nodeValue ?? '');
      if (text > profile.limits.maxTextBytes) svgFailure('limit', 'text exceeds the limit.');
      continue;
    }
    if (node.nodeType !== 1) svgFailure('invalid', 'unexpected XML node.');
    const element = node as XmlElement;
    if (element.namespaceURI !== profile.namespace) svgFailure('invalid', 'foreign element namespace.');
    if (!profile.elements.includes(element.localName!)) {
      if (['script', 'foreignObject', 'animate', 'animateMotion', 'animateTransform', 'set', 'discard'].includes(element.localName!)) {
        svgFailure('invalid', 'active element.');
      }
      svgFailure('unsupported', 'unsupported element.');
    }
    const attrs = Array.from(element.attributes);
    if (attrs.filter(attr => attr.namespaceURI !== XMLNS).length > profile.limits.maxAttributes) svgFailure('limit', 'too many attributes.');
    elements.push(element); edges.set(element, []);
    const before = geometry;
    let href: string | undefined;
    for (const attr of attrs) {
      const name = attr.localName ?? attr.name, value = attr.value;
      if (attr.namespaceURI === XMLNS) {
        if (![profile.namespace, XML, XLINK].includes(value)) svgFailure('invalid', 'foreign namespace declaration.');
        if ((value === XML && attr.name !== 'xmlns:xml') || (attr.name === 'xmlns:xml' && value !== XML) || attr.name === 'xmlns:xmlns') {
          svgFailure('invalid', 'reserved XML namespace declaration.');
        }
        continue;
      }
      if (attr.namespaceURI === XML) {
        if (name === 'space' && ['default', 'preserve'].includes(value)) continue;
        if (name === 'lang' && /^[A-Za-z0-9-]{1,64}$/.test(value)) continue;
        svgFailure('invalid', 'unsupported XML attribute.');
      }
      if (attr.namespaceURI === XLINK && name === 'href') {
        if (href !== undefined && href !== value) svgFailure('invalid', 'conflicting gradient references.');
        href = value; attribute(element, 'href', value); continue;
      }
      if (attr.namespaceURI || /^on/i.test(name)) svgFailure('invalid', 'active or foreign attribute.');
      if (name === 'href') {
        if (href !== undefined && href !== value) svgFailure('invalid', 'conflicting gradient references.');
        href = value;
      }
      if (/^(?:data|aria)-[a-z][a-z0-9-]*$/.test(name)) {
        if (byteLength(value) > profile.limits.maxStyleBytes) svgFailure('limit', 'metadata attribute is too large.');
        continue;
      }
      attribute(element, name, value);
    }
    weights.set(element, Math.max(1, geometry - before));
    for (const child of Array.from(element.childNodes)) {
      queue.push({ node: child, depth: nodeDepth + 1 });
      if (child.nodeType === 1) edges.get(element)!.push(child as XmlElement);
    }
    if (element.localName === 'svg') {
      const dimensions = viewport(element);
      const box = element.getAttribute('viewBox'), coordinates = box ? numbers(box, false) : [];
      maskViewport.width = Math.max(maskViewport.width, dimensions.width, coordinates[2] ?? 0);
      maskViewport.height = Math.max(maskViewport.height, dimensions.height, coordinates[3] ?? 0);
    }
  }
  const dimensions = viewport(root), maskWork = new Map<XmlElement, number>(), maskRegions = new Map<XmlElement, number>();
  for (const element of elements) if (element.localName === 'mask') maskRegions.set(element, svgMaskResourceWork(element, maskViewport.width, maskViewport.height));
  for (const ref of references) {
    const target = ids.get(ref.target);
    if (!target || !ref.types.includes(target.localName!)) svgFailure('invalid', 'missing or incompatible local reference.');
    edges.get(ref.source)!.push(target);
    if (ref.types.length === 1 && ref.types[0] === 'mask') maskWork.set(ref.source, (maskWork.get(ref.source) ?? 0) + maskRegions.get(target)!);
  }
  const active = new Set<XmlElement>(), costs = new Map<XmlElement, { geometry: number; work: number; height: number }>();
  const cost = (element: XmlElement, nodeDepth: number): { geometry: number; work: number; height: number } => {
    if (active.has(element)) svgFailure('invalid', 'cyclic references.');
    if (nodeDepth > profile.limits.maxReferenceDepth) svgFailure('limit', 'reference graph is too deep.');
    const cached = costs.get(element);
    if (cached) {
      if (nodeDepth + cached.height > profile.limits.maxReferenceDepth) svgFailure('limit', 'reference graph is too deep.');
      return cached;
    }
    active.add(element);
    const result = { geometry: weights.get(element) ?? 1, work: maskWork.get(element) ?? 0, height: 0 };
    for (const child of edges.get(element) ?? []) {
      const childCost = cost(child, nodeDepth + 1);
      result.geometry += childCost.geometry; result.work += childCost.work;
      result.height = Math.max(result.height, childCost.height + 1);
      if (result.geometry > profile.limits.maxExpandedCost) svgFailure('limit', 'referenced geometry exceeds the limit.');
      if (result.work > profile.limits.maxMaskWork) svgFailure('limit', 'referenced masks exceed the rendering budget.');
    }
    if (result.work > profile.limits.maxMaskWork) svgFailure('limit', 'referenced masks exceed the rendering budget.');
    if (nodeDepth + result.height > profile.limits.maxReferenceDepth) svgFailure('limit', 'reference graph is too deep.');
    active.delete(element); costs.set(element, result); return result;
  };
  for (const element of elements) cost(element, 0);
  return dimensions;
}
