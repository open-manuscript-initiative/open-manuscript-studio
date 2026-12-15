import { DOMParser, XMLSerializer, type Element as XmlElement } from '@xmldom/xmldom';
import { ImageEditingError } from '../model/imageEditing';
import { assertVectorElementsEditable, inspectVectorDocument, parseVectorTransform, readVectorPath } from './vectorDocumentEditing';
import { inspectSvgImage } from './svgImageEditing';
import { runBoundedLocalWorker, type LocalWorkerPort } from './boundedLocalWorker';
import { decodeVectorFontReply, validateVectorFontRequest, VECTOR_FONT_MAX_COMMANDS, VECTOR_FONT_TIMEOUT_MS,
  type VectorFontOutlineRequest, type VectorFontOutlineResult } from './vectorFontOutlineProtocol';

const SVG = 'http://www.w3.org/2000/svg';
function properties(element: XmlElement): Record<string, string> {
  return Object.fromEntries((element.getAttribute('style') ?? '').split(';').map(part => {
    const index = part.indexOf(':'); return [part.slice(0, index).trim().toLowerCase(), part.slice(index + 1).replace(/\s*!important\s*$/i, '').trim()];
  }).filter(([name]) => !!name));
}
function inherited(element: XmlElement, name: string, fallback: string): string {
  for (let current: XmlElement | null = element; current; current = current.parentNode?.nodeType === 1 ? current.parentNode as XmlElement : null) {
    const value = properties(current)[name] ?? current.getAttribute(name);
    if (value && value !== 'inherit') return value;
  }
  return fallback;
}
function numericLength(value: string, fallback = 0): number {
  if (value === 'normal' || value === '') return fallback;
  const match = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(px|pt|pc|mm|cm|in)?$/i.exec(value.trim());
  if (!match) throw new ImageEditingError('unsupported-source', 'Outline text with a single absolute position and font size; separately positioned characters require an explicit conversion in their source application.');
  const units: Record<string, number> = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
  return Number(match[1]) * (match[2] ? units[match[2].toLowerCase()]! : 1);
}
function prepared(source: string, id: string, bytes: Uint8Array) {
  assertVectorElementsEditable(source, [id]);
  const view = inspectVectorDocument(source), info = view.elements.find(element => element.id === id);
  if (!info || info.tag !== 'text') throw new ImageEditingError('unsupported-source', 'Select a text object to convert its letters to paths.');
  const document = new DOMParser().parseFromString(view.svg, 'image/svg+xml');
  const text = Array.from(document.getElementsByTagName('*')).find(element => element.getAttribute('id') === id)!;
  if (Array.from(text.childNodes).some(node => node.nodeType === 1 && !['title', 'desc'].includes((node as XmlElement).localName ?? '')))
    throw new ImageEditingError('unsupported-source', 'This text has separately formatted spans or a text path. Convert it in its source application to preserve its layout.');
  for (const name of ['rotate', 'textLength', 'lengthAdjust']) if (text.hasAttribute(name))
    throw new ImageEditingError('unsupported-source', 'This text uses per-character rotation or fitted text length. Convert it in its source application to preserve that layout.');
  for (const [name, defaults] of [['writing-mode', ['horizontal-tb', 'lr', 'lr-tb']], ['direction', ['ltr']],
    ['dominant-baseline', ['auto', 'alphabetic']], ['alignment-baseline', ['auto', 'baseline', 'alphabetic']],
    ['baseline-shift', ['0', 'baseline']], ['text-decoration', ['none']]] as const) {
    const value = info.attributes[name] ?? inherited(text, name, defaults[0]);
    if (!(defaults as readonly string[]).includes(value))
      throw new ImageEditingError('unsupported-source', `The text's ${name} needs an explicit outline conversion in its source application.`);
  }
  for (const paint of ['fill', 'stroke']) {
    const match = /url\(\s*['"]?#([^)'"\s]+)['"]?\s*\)/i.exec(info.attributes[paint] ?? '');
    if (!match) continue;
    let server = Array.from(document.getElementsByTagName('*')).find(element => element.getAttribute('id') === match[1]);
    let units: string | null = null;
    for (let depth = 0; server && depth < 64; depth++) {
      // patternContentUnits and inherited pattern attributes can still depend
      // on the whole text bounds even when patternUnits uses user space.
      if (server.localName === 'pattern') throw new ImageEditingError('unsupported-source',
        'Pattern-painted text must retain its whole text bounds. Choose a solid color or a user-space gradient before outlining individual letters.');
      units = server.getAttribute('gradientUnits');
      if (units) break;
      const href = server.getAttribute('href') ?? server.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      server = href?.startsWith('#') ? Array.from(document.getElementsByTagName('*')).find(element => element.getAttribute('id') === href.slice(1)) : undefined;
    }
    if (units !== 'userSpaceOnUse') throw new ImageEditingError('unsupported-source',
      'The text uses a gradient or pattern relative to its whole bounding box. Change that paint to user-space coordinates or a solid color before outlining individual letters.');
  }
  const sourceText = info.text ?? '';
  let preserveSpace = false;
  for (let ancestor: XmlElement | null = text; ancestor; ancestor = ancestor.parentNode?.nodeType === 1 ? ancestor.parentNode as XmlElement : null) {
    const space = ancestor.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'space');
    if (space !== null) { preserveSpace = space === 'preserve'; break; }
  }
  const normalizedWhitespace = sourceText.replace(/[\t\r\n]/g, ' ');
  const displayText = preserveSpace ? normalizedWhitespace : normalizedWhitespace.trim().replace(/ +/g, ' ');
  const request: VectorFontOutlineRequest = { kind: 'vector-font-outline/1', fontBytes: bytes,
    text: displayText, x: numericLength(text.getAttribute('x') ?? '') + numericLength(text.getAttribute('dx') ?? ''),
    y: numericLength(text.getAttribute('y') ?? '') + numericLength(text.getAttribute('dy') ?? ''),
    fontSize: numericLength(info.attributes['font-size'] ?? '16'),
    letterSpacing: numericLength(info.attributes['letter-spacing'] ?? 'normal'),
    wordSpacing: numericLength(info.attributes['word-spacing'] ?? 'normal'),
    anchor: (info.attributes['text-anchor'] ?? 'start') as VectorFontOutlineRequest['anchor'],
  };
  validateVectorFontRequest(request);
  return { document, text, request, sourceText, presentation: info.attributes };
}

export interface VectorFontOutlineOptions {
  fileName?: string; signal?: AbortSignal;
  /** Injectable transport for deterministic worker-lifetime verification. */
  workerFactory?: () => LocalWorkerPort<VectorFontOutlineRequest>;
}

export async function outlineVectorText(source: string, id: string, fontBytes: Uint8Array,
  options: VectorFontOutlineOptions = {}): Promise<{ svg: string; glyphs: number; fontFamily: string }> {
  if (options.signal?.aborted) throw new ImageEditingError('cancelled', 'Font outlining was cancelled.');
  const { document, text, request, sourceText, presentation } = prepared(source, id, fontBytes);
  let result: VectorFontOutlineResult;
  try {
    const response = await runBoundedLocalWorker(options.workerFactory ?? (() => new Worker(new URL('./vectorFontOutlines.worker.ts', import.meta.url),
      { type: 'module', name: 'omi-vector-font-outlines' }) as unknown as LocalWorkerPort<VectorFontOutlineRequest>), request, decodeVectorFontReply, VECTOR_FONT_TIMEOUT_MS, options.signal);
    if (response.status !== 'completed') throw new ImageEditingError(response.reason === 'timeout' ? 'timeout' : 'unsupported-browser',
      response.reason === 'timeout' ? 'Font outlining exceeded its local processing deadline.' : 'The local font worker could not run. The text has been retained.');
    if (response.value.status === 'failed') throw new ImageEditingError(response.value.code, response.value.message);
    result = response.value.result;
  } catch (error) {
    if (options.signal?.aborted) throw new ImageEditingError('cancelled', 'Font outlining was cancelled.');
    throw error;
  }
  if (options.signal?.aborted) throw new ImageEditingError('cancelled', 'Font outlining was cancelled.');
  const group = document.createElementNS(SVG, 'g');
  const layout = new Set(['x', 'y', 'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust']);
  for (const attribute of Array.from(text.attributes)) if (!layout.has(attribute.name)) group.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
  const inheritedPaint = ['color', 'fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray',
    'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'paint-order', 'clip-rule', 'color-interpolation',
    'color-interpolation-filters', 'visibility', 'shape-rendering'];
  const ownPaint: Record<string, string> = { opacity: '1', filter: 'none', 'clip-path': 'none', mask: 'none', transform: 'none',
    'transform-origin': '0 0', 'transform-box': 'view-box', 'vector-effect': 'none', display: 'inline',
    'marker-start': 'none', 'marker-mid': 'none', 'marker-end': 'none' };
  const glyphPaint = { ...ownPaint, ...Object.fromEntries(inheritedPaint.filter(name => presentation[name] !== undefined).map(name => [name, presentation[name]!])) };
  glyphPaint['vector-effect'] = presentation['vector-effect'] ?? 'none';
  const groupPaint = { ...glyphPaint, ...Object.fromEntries(Object.keys(ownPaint).filter(name => presentation[name] !== undefined).map(name => [name, presentation[name]!])) };
  if (groupPaint.transform !== 'none') groupPaint.transform = `matrix(${parseVectorTransform(groupPaint.transform).join(',')})`;
  const styleText = (values: Record<string, string>) => Object.entries(values).map(([name, value]) => `${name}:${value} !important`).join(';');
  group.setAttribute('style', styleText(groupPaint));
  group.setAttribute('data-omi-source-text', sourceText);
  group.setAttribute('data-omi-font-family', result.fontFamily);
  if (options.fileName) group.setAttribute('data-omi-font-file', [...options.fileName.slice(0, 256)]
    .filter(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127).join(''));
  const metadata = Array.from(text.childNodes).filter(node => node.nodeType === 1 && ['title', 'desc'].includes((node as XmlElement).localName ?? ''));
  for (const node of metadata) group.appendChild(node.cloneNode(true));
  if (!metadata.some(node => (node as XmlElement).localName === 'title')) {
    const title = document.createElementNS(SVG, 'title'); title.textContent = sourceText; group.appendChild(title);
  }
  const ids = new Set(Array.from(document.getElementsByTagName('*')).map(element => element.getAttribute('id')));
  let count = 0, commands = 0;
  for (const [index, glyph] of result.glyphs.entries()) {
    const segments = readVectorPath(glyph.d); commands += segments.length;
    if (commands > VECTOR_FONT_MAX_COMMANDS) throw new ImageEditingError('output-limit', 'The outlined text has too many editable nodes.');
    // Whitespace has advance width but no visible outline; no artificial shape
    // or fallback glyph is invented for it.
    if (!segments.length) continue;
    const path = document.createElementNS(SVG, 'path');
    let pathId = `${id.slice(0, 220)}-glyph-${index + 1}`, suffix = 1;
    while (ids.has(pathId)) pathId = `${id.slice(0, 220)}-glyph-${index + 1}-${suffix++}`;
    ids.add(pathId); path.setAttribute('id', pathId); path.setAttribute('d', glyph.d);
    path.setAttribute('style', styleText(glyphPaint));
    path.setAttribute('data-omi-glyph-index', String(glyph.glyphIndex));
    group.appendChild(path); count++;
  }
  if (!count) throw new ImageEditingError('unsupported-source', 'The selected text contains no visible letter outlines.');
  text.parentNode!.replaceChild(group, text);
  const svg = inspectSvgImage(new TextEncoder().encode(new XMLSerializer().serializeToString(document))).svg;
  return { svg, glyphs: count, fontFamily: result.fontFamily };
}
