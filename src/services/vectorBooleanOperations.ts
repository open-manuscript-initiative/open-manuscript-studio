import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { ImageEditingError } from '../model/imageEditing';
import { applyVectorDocumentEdit, inspectVectorDocument, invertVectorMatrix, multiplyVectorMatrices, readVectorPath } from './vectorDocumentEditing';
import { inspectSvgImage } from './svgImageEditing';
import { runBoundedLocalWorker, type LocalWorkerPort } from './boundedLocalWorker';
import { decodeVectorBooleanReply, validateVectorBooleanRequest, VECTOR_BOOLEAN_MAX_OUTPUT_SEGMENTS, VECTOR_BOOLEAN_TIMEOUT_MS,
  type VectorBooleanOperation, type VectorBooleanRequest } from './vectorBooleanProtocol';

export type { VectorBooleanOperation } from './vectorBooleanProtocol';
export interface VectorBooleanOptions {
  signal?: AbortSignal;
  workerFactory?: () => LocalWorkerPort<VectorBooleanRequest>;
}

export async function applyVectorBoolean(source: string, ids: string[], operation: VectorBooleanOperation,
  options: VectorBooleanOptions = {}): Promise<string> {
  if (options.signal?.aborted) throw new ImageEditingError('cancelled', 'The geometric operation was cancelled.');
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 32 || new Set(ids).size !== ids.length)
    throw new ImageEditingError('invalid-source', 'Select between 2 and 32 distinct filled shapes.');
  const converted = applyVectorDocumentEdit(source, { type: 'convert-to-path', ids });
  const view = inspectVectorDocument(converted), document = new DOMParser().parseFromString(view.svg, 'image/svg+xml');
  const all = Array.from(document.getElementsByTagName('*'));
  const elements = ids.map(id => all.find(element => element.getAttribute('id') === id)!).sort((a, b) => all.indexOf(a) - all.indexOf(b));
  const first = elements[0]!;
  if (elements.some(element => !element || element.localName !== 'path' || element.parentNode !== first.parentNode))
    throw new ImageEditingError('unsupported-source', 'Combine shapes in the same group. Ungroup their containers first if needed.');
  for (const element of elements) {
    const presentation = view.elements.find(item => item.id === element.getAttribute('id'))!.attributes;
    for (const name of ['filter', 'clip-path', 'mask', 'marker-start', 'marker-mid', 'marker-end']) {
      if ((presentation[name] ?? 'none') !== 'none')
        throw new ImageEditingError('unsupported-source', 'Remove clipping, masks, filters, and markers from the selected shapes before combining their filled area.');
    }
    if ((presentation['mix-blend-mode'] ?? 'normal') !== 'normal' || (presentation.isolation ?? 'auto') !== 'auto')
      throw new ImageEditingError('unsupported-source', 'Remove blending and isolation before combining shapes.');
    if (presentation.fill === 'none')
      throw new ImageEditingError('unsupported-source', 'Geometric operations combine filled areas. Give each closed shape a fill first.');
  }
  // Solve in the backmost object's own coordinate system. Baking its matrix
  // into d and removing it would change scaled strokes, dashes, and user-space
  // gradients. Keeping that frame preserves the base object's paint behavior.
  const firstInfo = view.elements.find(element => element.id === first.getAttribute('id'))!;
  const inverse = invertVectorMatrix(firstInfo.matrix);
  const request: VectorBooleanRequest = { kind: 'vector-boolean/1', operation,
    paths: elements.map(element => {
      const id = element.getAttribute('id')!;
      const info = view.elements.find(element => element.id === id)!;
      return { d: element.getAttribute('d') ?? '', matrix: multiplyVectorMatrices(inverse, info.matrix),
        fillRule: (info.attributes['fill-rule'] ?? 'nonzero') as 'nonzero' | 'evenodd' };
    }),
  };
  validateVectorBooleanRequest(request);
  let d: string;
  try {
    const reply = await runBoundedLocalWorker(options.workerFactory ?? (() => new Worker(new URL('./vectorBoolean.worker.ts', import.meta.url),
      { type: 'module', name: 'omi-vector-geometry' }) as unknown as LocalWorkerPort<VectorBooleanRequest>), request,
    decodeVectorBooleanReply, VECTOR_BOOLEAN_TIMEOUT_MS, options.signal);
    if (reply.status !== 'completed') throw new ImageEditingError(reply.reason === 'timeout' ? 'timeout' : 'unsupported-browser',
      reply.reason === 'timeout' ? 'The geometric operation exceeded its local processing deadline.' : 'The local geometry worker could not run. The objects have been retained.');
    if (reply.value.status === 'failed') throw new ImageEditingError(reply.value.code, reply.value.message);
    d = reply.value.d;
  } catch (error) {
    if (options.signal?.aborted) throw new ImageEditingError('cancelled', 'The geometric operation was cancelled.');
    throw error;
  }
  if (options.signal?.aborted) throw new ImageEditingError('cancelled', 'The geometric operation was cancelled.');
  if (readVectorPath(d).length > VECTOR_BOOLEAN_MAX_OUTPUT_SEGMENTS)
    throw new ImageEditingError('output-limit', 'The geometric result contains too many editable path nodes.');
  first.setAttribute('d', d);
  // The result's contour winding is normalized by Paper's boolean solver.
  first.setAttribute('fill-rule', 'nonzero');
  const style = (first.getAttribute('style') ?? '').split(';').filter(part => !/^\s*fill-rule\s*:/.test(part));
  style.push('fill-rule:nonzero !important'); first.setAttribute('style', style.join(';'));
  first.setAttribute('data-omi-boolean-operation', operation);
  for (const element of elements.slice(1)) element.parentNode!.removeChild(element);
  return inspectSvgImage(new TextEncoder().encode(new XMLSerializer().serializeToString(document))).svg;
}
