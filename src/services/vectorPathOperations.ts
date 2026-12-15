import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { ImageEditingError } from '../model/imageEditing';
import { applyVectorDocumentEdit, assertVectorElementsEditable, inspectVectorDocument, invertVectorMatrix, multiplyVectorMatrices, parseVectorTransform,
  type VectorElementInfo, type VectorMatrix } from './vectorDocumentEditing';
import { inspectSvgImage, resolveSvgPresentations } from './svgImageEditing';
import { runBoundedLocalWorker, type LocalWorkerPort } from './boundedLocalWorker';
import { decodeVectorPathOperationReply, validateVectorPathOperation, validateVectorPathOperationRequest, VECTOR_PATH_OPERATION_TIMEOUT_MS,
  type VectorPathOperation, type VectorPathOperationRequest, type VectorStrokeGeometry } from './vectorPathOperationsProtocol';

export type { VectorPathOperation, VectorPathEndpoint, VectorStrokeJoin } from './vectorPathOperationsProtocol';
export interface VectorPathOperationOptions {
  signal?: AbortSignal;
  workerFactory?: () => LocalWorkerPort<VectorPathOperationRequest>;
}
type XmlDocument = ReturnType<DOMParser['parseFromString']>;
type XmlElement = NonNullable<XmlDocument['documentElement']>;
const NS = 'http://www.w3.org/2000/svg';
const OWN_DEFAULTS: Readonly<Record<string, string>> = { opacity: '1', display: 'inline', visibility: 'visible', overflow: 'visible',
  filter: 'none', 'clip-path': 'none', mask: 'none', transform: 'none', 'transform-origin': '0 0', 'transform-box': 'view-box', 'vector-effect': 'none' };
const IDENTITY: VectorMatrix = [1, 0, 0, 1, 0, 0];
function unsupported(message: string): never { throw new ImageEditingError('unsupported-source', message); }
function aborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ImageEditingError('cancelled', 'The local path operation was cancelled.');
}

function absoluteLength(value: string, label: string): number {
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)(px|pt|pc|mm|cm|in|q)?$/i.exec(value.trim());
  if (!match) unsupported(`Use absolute lengths for ${label}. Percentage, font-dependent, and calculated lengths cannot be outlined safely.`);
  const factors: Record<string, number> = { '': 1, px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, q: 96 / 101.6 };
  const amount = Number(match[1]) * factors[(match[2] ?? '').toLowerCase()]!;
  if (!Number.isFinite(amount)) unsupported(`The ${label} value is not a finite length.`);
  return amount;
}
function strokeGeometry(presentation: Record<string, string>): VectorStrokeGeometry {
  const dashText = presentation['stroke-dasharray'] ?? 'none';
  const tokens = dashText === 'none' ? [] : dashText.trim().split(/[\s,]+/);
  if (tokens.length > 64) unsupported('Use at most 64 dash lengths before outlining this stroke.');
  return { width: absoluteLength(presentation['stroke-width'] ?? '1', 'stroke width'),
    cap: (presentation['stroke-linecap'] ?? 'butt') as VectorStrokeGeometry['cap'],
    join: (presentation['stroke-linejoin'] ?? 'miter') as VectorStrokeGeometry['join'],
    miterLimit: Number(presentation['stroke-miterlimit'] ?? '4'),
    dashArray: tokens.map(value => absoluteLength(value, 'stroke dashes')),
    dashOffset: absoluteLength(presentation['stroke-dashoffset'] ?? '0', 'dash offset') };
}
function assertUnreferenced(all: XmlElement[], elements: XmlElement[]): void {
  const targets = new Set<string>();
  for (const element of elements) for (const child of [element, ...Array.from(element.getElementsByTagName('*'))])
    if (child.getAttribute('id')) targets.add(child.getAttribute('id')!);
  const check = (text: string, href = false) => {
    if (href && text.startsWith('#') && targets.has(text.slice(1))) unsupported('This object is referenced by another SVG element. Detach the reference before changing its path structure.');
    for (const match of text.matchAll(/url\(\s*['"]?#([^\s)'"\\]+)['"]?\s*\)/gi))
      if (targets.has(match[1]!)) unsupported('This object is referenced by another SVG element. Detach the reference before changing its path structure.');
  };
  for (const element of all) {
    for (const attribute of Array.from(element.attributes)) check(attribute.value, attribute.localName === 'href');
    if (element.localName === 'style') check(element.textContent ?? '');
  }
}
function assertStablePaint(value: string, all: XmlElement[]): void {
  const match = /url\(\s*['"]?#([^\s)'"\\]+)['"]?\s*\)/i.exec(value);
  if (!match) return;
  let id = match[1]!, units: string | null = null;
  const seen = new Set<string>();
  for (let count = 0; count < 64; count++) {
    if (seen.has(id)) unsupported('The paint server has a cyclic reference.');
    seen.add(id);
    const definition = all.find(element => element.getAttribute('id') === id);
    if (!definition || !['linearGradient', 'radialGradient'].includes(definition.localName ?? ''))
      unsupported('Use a solid paint or a gradient in user-space coordinates for this operation. Patterns cannot be remapped safely.');
    units ??= definition.getAttribute('gradientUnits');
    const href = definition.getAttribute('href') ?? definition.getAttribute('xlink:href');
    if (!href) {
      if (units !== 'userSpaceOnUse') unsupported('This paint uses the object bounding box. Change the gradient to user-space coordinates before changing the path bounds.');
      return;
    }
    id = href.slice(1);
  }
  unsupported('The paint server reference chain is too deep.');
}
function assertSupportedStyles(info: VectorElementInfo, element: XmlElement, operation: VectorPathOperation, all: XmlElement[]): void {
  const attributes = info.attributes;
  if ((attributes['mix-blend-mode'] ?? 'normal') !== 'normal' || (attributes.isolation ?? 'auto') !== 'auto')
    unsupported('Remove blending and isolation before changing path structure.');
  for (const name of ['filter', 'clip-path', 'mask', 'marker-start', 'marker-mid', 'marker-end'])
    if ((attributes[name] ?? 'none') !== 'none') unsupported('Remove object filters, clips, masks, and markers before changing this path structure.');
  if ((attributes['vector-effect'] ?? 'none') !== 'none') unsupported('Convert the non-scaling stroke to an ordinary stroke before this operation.');
  if (element.hasAttribute('pathLength')) unsupported('Remove the calibrated pathLength attribute before changing or outlining this path.');
  if (Array.from(element.childNodes).some(child => child.nodeType === 1 && !['title', 'desc'].includes((child as XmlElement).localName ?? '')))
    unsupported('This path has unsupported child content.');
  if (operation.type === 'stroke-to-path') {
    if ((attributes.stroke ?? 'none') === 'none') unsupported('Give the selected path a visible stroke before outlining it.');
    assertStablePaint(attributes.stroke!, all);
  } else {
    const dashes = strokeGeometry(attributes).dashArray;
    if (dashes.some(value => value > 0) && (attributes.stroke ?? 'none') !== 'none')
      unsupported('Outline the dashed stroke first. Joining, splitting, or offsetting it would change its dash phase.');
    assertStablePaint(attributes.fill ?? 'black', all);
    assertStablePaint(attributes.stroke ?? 'none', all);
    if (operation.type === 'offset' && attributes.fill === 'none') unsupported('Offset and inset operate on filled closed paths. Give the shape a fill first.');
  }
}

function freeze(element: XmlElement, presentation: Record<string, string>, overrides: Record<string, string> = {}): void {
  const properties = { ...OWN_DEFAULTS, ...presentation, ...overrides };
  if (properties.transform !== 'none') properties.transform = `matrix(${parseVectorTransform(properties.transform!).map(value => Number(value.toPrecision(12))).join(',')})`;
  element.setAttribute('style', Object.entries(properties).map(([name, value]) => `${name}:${value} !important`).join(';'));
  if (properties.transform !== 'none') element.setAttribute('transform', properties.transform!);
  else element.removeAttribute('transform');
  for (const name of ['fill', 'stroke', 'fill-rule', 'fill-opacity', 'stroke-opacity', 'opacity'])
    if (properties[name] !== undefined) element.setAttribute(name, properties[name]!);
}
function replaceWithParts(document: XmlDocument, element: XmlElement, presentation: Record<string, string>, parts: { d: string; paint?: Record<string, string> }[], operation: VectorPathOperation): void {
  const group = document.createElementNS(NS, 'g');
  for (const attribute of Array.from(element.attributes)) if (attribute.name === 'id' || attribute.name.startsWith('data-') || attribute.name === 'aria-label')
    group.setAttribute(attribute.name, attribute.value);
  freeze(group, presentation);
  group.setAttribute('data-omi-path-operation', operation.type);
  if ('tolerance' in operation) group.setAttribute('data-omi-path-tolerance', String(operation.tolerance));
  for (const child of Array.from(element.childNodes)) if (child.nodeType === 1) group.appendChild(child.cloneNode(true));
  const used = new Set(Array.from(document.getElementsByTagName('*')).map(node => node.getAttribute('id')));
  let serial = 1;
  for (const [index, part] of parts.entries()) {
    const child = document.createElementNS(NS, 'path');
    let id: string;
    do { id = `omi-path-part-${serial++}`; } while (used.has(id));
    used.add(id); child.setAttribute('id', id); child.setAttribute('d', part.d);
    child.setAttribute('data-omi-vector-name', `${element.getAttribute('data-omi-vector-name') || element.getAttribute('id') || 'Path'} · ${index + 1}`);
    freeze(child, presentation, { opacity: '1', transform: 'none', 'transform-origin': '0 0', 'transform-box': 'view-box',
      filter: 'none', 'clip-path': 'none', mask: 'none', ...part.paint });
    group.appendChild(child);
  }
  element.parentNode!.replaceChild(group, element);
}
function strokeFirst(presentation: Record<string, string>): boolean {
  const authored = (presentation['paint-order'] ?? 'normal').split(/\s+/).filter(item => item !== 'normal');
  const order = [...authored, ...['fill', 'stroke', 'markers'].filter(item => !authored.includes(item))];
  return order.indexOf('stroke') < order.indexOf('fill');
}

/** Prepare and apply one worker result to the exact supplied SVG snapshot.
 * A caller owning a mutable draft must also compare that snapshot before
 * publishing it; VectorPathOperationControls performs that final check. */
export async function applyVectorPathOperation(source: string, ids: readonly string[], operation: VectorPathOperation,
  options: VectorPathOperationOptions = {}): Promise<string> {
  aborted(options.signal);
  validateVectorPathOperation(operation);
  if (!Array.isArray(ids) || ids.length !== (operation.type === 'join' ? 2 : 1) || new Set(ids).size !== ids.length)
    throw new ImageEditingError('invalid-source', operation.type === 'join' ? 'Select two distinct paths to join.' : 'Select one path for this operation.');
  assertVectorElementsEditable(source, ids);
  const converted = applyVectorDocumentEdit(source, { type: 'convert-to-path', ids: [...ids] });
  const view = inspectVectorDocument(converted), document = new DOMParser().parseFromString(view.svg, 'image/svg+xml');
  const all = Array.from(document.getElementsByTagName('*'));
  const elements = ids.map(id => all.find(element => element.getAttribute('id') === id));
  const infos = ids.map(id => view.elements.find(info => info.id === id));
  if (elements.some(element => !element || element.localName !== 'path') || infos.some(info => !info)) unsupported('Select geometric paths or shapes for this operation.');
  const paths = elements as XmlElement[], selected = infos as VectorElementInfo[], first = paths[0]!, base = selected[0]!;
  assertUnreferenced(all, paths);
  selected.forEach((info, index) => assertSupportedStyles(info, paths[index]!, operation, all));
  const inverse = invertVectorMatrix(base.matrix);
  const matrices = selected.map(info => multiplyVectorMatrices(inverse, info.matrix));
  // The base frame is retained on the surviving element/group. Avoid numerical
  // drift from inverse(M)·M when the source has large affine translations.
  matrices[0] = [...IDENTITY];
  if (operation.type === 'join') {
    if (paths[1]!.parentNode !== first.parentNode) unsupported('Join paths in the same group. Move them into one layer first.');
    const siblings = Array.from(first.parentNode!.childNodes).filter(node => node.nodeType === 1);
    if (Math.abs(siblings.indexOf(first) - siblings.indexOf(paths[1]!)) !== 1) unsupported('Move the paths next to each other in their stacking order before joining them.');
    const paints = ['fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
      'stroke-miterlimit', 'opacity', 'paint-order', 'color-interpolation', 'shape-rendering'];
    if (paints.some(name => (base.attributes[name] ?? OWN_DEFAULTS[name]) !== (selected[1]!.attributes[name] ?? OWN_DEFAULTS[name])))
      unsupported('Give both paths matching fill, stroke, opacity, and paint order before joining them.');
    const relative = matrices[1]!, hasStroke = (base.attributes.stroke ?? 'none') !== 'none';
    if (hasStroke && (Math.abs(relative[0] ** 2 + relative[1] ** 2 - 1) > 1e-8 || Math.abs(relative[2] ** 2 + relative[3] ** 2 - 1) > 1e-8 ||
        Math.abs(relative[0] * relative[2] + relative[1] * relative[3]) > 1e-8))
      unsupported('The paths scale their strokes differently. Outline their strokes before joining them, or use matching transforms.');
    if ((base.attributes.fill?.includes('url(') || base.attributes.stroke?.includes('url(')) && relative.some((value, index) => Math.abs(value - IDENTITY[index]!) > 1e-9))
      unsupported('Painted paths with different coordinate transforms cannot share one gradient after joining. Use solid paints or matching transforms.');
  }
  const request: VectorPathOperationRequest = { kind: 'vector-path-operation/1', operation: { ...operation }, paths: selected.map((info, index) => ({
    d: paths[index]!.getAttribute('d') ?? '', matrix: matrices[index]!, fillRule: (info.attributes['fill-rule'] ?? 'nonzero') as 'nonzero' | 'evenodd',
    ...(operation.type === 'stroke-to-path' ? { stroke: strokeGeometry(info.attributes) } : {}),
  })) };
  validateVectorPathOperationRequest(request);
  aborted(options.signal);
  let reply;
  try {
    reply = await runBoundedLocalWorker(options.workerFactory ?? (() => new Worker(new URL('./vectorPathOperations.worker.ts', import.meta.url),
      { type: 'module', name: 'omi-vector-path-operation' }) as unknown as LocalWorkerPort<VectorPathOperationRequest>), request,
    value => decodeVectorPathOperationReply(value, request), VECTOR_PATH_OPERATION_TIMEOUT_MS, options.signal);
  } catch (error) { aborted(options.signal); throw error; }
  aborted(options.signal);
  if (reply.status !== 'completed') throw new ImageEditingError(reply.reason === 'timeout' ? 'timeout' : reply.reason === 'invalid-response' ? 'render-failed' : 'unsupported-browser',
    reply.reason === 'timeout' ? 'The local path operation exceeded its processing deadline.' : 'The local path worker could not return a valid result. The previous draft has been retained.');
  const result = reply.value;
  if (result.status === 'failed') throw new ImageEditingError(result.code, result.message);
  const presentation = resolveSvgPresentations(new TextEncoder().encode(view.svg))[base.id]!;
  if (operation.type === 'split' || operation.type === 'break-apart') {
    replaceWithParts(document, first, presentation, result.paths.map(d => ({ d })), operation);
  } else if (operation.type === 'stroke-to-path') {
    const fill = { d: first.getAttribute('d') ?? '', paint: { stroke: 'none' } };
    const stroke = { d: result.paths[0]!, paint: { fill: presentation.stroke!, 'fill-opacity': presentation['stroke-opacity'] ?? '1',
      'fill-rule': 'nonzero', stroke: 'none', 'stroke-dasharray': 'none', 'stroke-dashoffset': '0' } };
    const parts = presentation.fill === 'none' ? [stroke] : strokeFirst(presentation) ? [stroke, fill] : [fill, stroke];
    replaceWithParts(document, first, presentation, parts, operation);
  } else {
    first.setAttribute('d', result.paths[0]!);
    freeze(first, presentation, operation.type === 'offset' ? { 'fill-rule': 'nonzero' } : {});
    first.setAttribute('data-omi-path-operation', operation.type);
    if (operation.type === 'offset') first.setAttribute('data-omi-path-tolerance', String(operation.tolerance));
    if (operation.type === 'join') paths[1]!.parentNode!.removeChild(paths[1]!);
  }
  aborted(options.signal);
  return inspectSvgImage(new TextEncoder().encode(new XMLSerializer().serializeToString(document))).svg;
}
