import { DOMParser as XmlParser } from '@xmldom/xmldom';
import type { CellObject, WordCellChart } from '../model/wordCellContent';
import type { OmiAnnotation } from '../types/omi';
import { nativeOmml } from './wordEquationExport';
import type { WordDrawingImage } from './docxDrawingImport';

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const limit = 16 * 1024 * 1024;
export type CellArchive = {
  has(name: string): boolean;
  bytes(name: string): Promise<Uint8Array>;
  size(name: string): number | undefined;
};
export type CellRelationship = { target: string; targetMode?: string; type?: string };
export function descendants(node: Element | undefined, name: string) {
  return node ? Array.from(node.getElementsByTagNameNS('*', name)) : [];
}
const first = (node: Element, name: string) => descendants(node, name)[0];
const rel = (node: Element | undefined, name: string) => node?.getAttributeNS(R, name) ?? '';
const bytes64 = (bytes: Uint8Array) => {
  let binary = '';
  for (let n = 0; n < bytes.length; n += 16384) binary += String.fromCharCode(...bytes.subarray(n, n + 16384));
  return btoa(binary);
};

function chartData(bytes: Uint8Array): WordCellChart | undefined {
  if (bytes.length > 2 * 1024 * 1024) return;
  const xml = new TextDecoder().decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return;
  const doc = new XmlParser({ onError: () => { throw new Error('Invalid Word chart.'); } }).parseFromString(xml, 'application/xml');
  const root = doc.documentElement as unknown as Element;
  const type = (['barChart', 'lineChart', 'pieChart', 'areaChart', 'scatterChart'] as const).find(t => first(root, t));
  if (!type) return;
  const series = descendants(first(root, type), 'ser').slice(0, 64).map(item => {
    const points = (key: string) => descendants(first(item, key), 'pt').slice(0, 4096)
      .map(p => (first(p, 'v')?.textContent ?? '').slice(0, 512));
    return {
      name: (descendants(first(item, 'tx'), 'v')[0]?.textContent ?? '').slice(0, 256),
      color: first(item, 'srgbClr')?.getAttribute('val') ?? undefined,
      labels: points(type === 'scatterChart' ? 'xVal' : 'cat'),
      values: points(type === 'scatterChart' ? 'yVal' : 'val').map(Number),
    };
  });
  return series.length && series.every(s => s.values.length && s.values.every(Number.isFinite)) ? { type, series } : undefined;
}

export function embeddingFormat(bytes: Uint8Array) {
  if (bytes.length >= 8 && [208,207,17,224,161,177,26,225].every((v,i) => bytes[i] === v)) return 'bin';
  if (bytes.length >= 4 && [80,75,3,4].every((v,i) => bytes[i] === v)) return 'xlsx';
  return undefined;
}

export interface CellMedia {
  object?: CellObject;
  attachment?: OmiAnnotation['wordCellAttachment'];
  label: string;
}

/** Read local package members only. Size limits apply across repeated references
 * as well as individual parts. OLE and workbook contents remain opaque. */
export function cellMediaReader(archive: CellArchive, relationships: Map<string, CellRelationship>,
  images: Map<string, WordDrawingImage>, warn: (code: string) => void) {
  let remaining = 40 * 1024 * 1024;
  async function local(id: string, folder: 'media' | 'charts' | 'embeddings') {
    const relation = relationships.get(id);
    if (!relation || (relation.targetMode && relation.targetMode.toLowerCase() !== 'internal')) return;
    const target = relation.target.replace(/^\/word\//, '');
    if (!target.startsWith(folder + '/') || !/^[\w-]+\/[\w .()-]+\.[a-z0-9]+$/i.test(target) || target.includes('..')) return;
    const path = 'word/' + target;
    const size = archive.size(path);
    if (!archive.has(path) || !size || size > Math.min(remaining, limit)) return;
    remaining -= size;
    const bytes = await archive.bytes(path);
    if (bytes.length === size) return bytes;
  }
  async function picture(element: Element) {
    const id = rel(first(element, 'blip'), 'embed') || rel(first(element, 'imagedata'), 'id');
    if (!id) return;
    const prepared = images.get(id)?.src;
    if (prepared && /^data:image\/(png|jpeg|gif);base64,/.test(prepared) && prepared.length < remaining) {
      remaining -= prepared.length;
      return prepared;
    }
    const bytes = await local(id, 'media');
    if (!bytes) return;
    const mime = bytes[0] === 137 && bytes[1] === 80 ? 'png' : bytes[0] === 255 && bytes[1] === 216 ? 'jpeg'
      : bytes[0] === 71 && bytes[1] === 73 ? 'gif' : undefined;
    if (mime) return 'data:image/' + mime + ';base64,' + bytes64(bytes);
  }
  return async (element: Element): Promise<CellMedia> => {
    if (element.localName === 'oMath') {
      const omml = nativeOmml(new XMLSerializer().serializeToString(element));
      const label = descendants(element, 't').map(t => t.textContent).join('') || '[∑]';
      if (!omml) warn('word-cell-math-text');
      return { label, ...(omml ? { object: { kind: 'math', omml } } : {}) };
    }
    const props = first(element, 'docPr');
    const alt = (props?.getAttribute('descr') || props?.getAttribute('name') || '').slice(0, 512);
    const extent = first(element, 'extent');
    const dimension = (key: string, fallback: number) => Math.min(2048, Math.max(1, Math.round(Number(extent?.getAttribute(key)) / 9525) || fallback));
    const width = dimension('cx', 160), height = dimension('cy', 90);
    const ole = first(element, 'OLEObject');
    const src = await picture(element);
    if (ole && ole.getAttribute('Type') !== 'Link') {
      const id = rel(ole, 'id');
      const bytes = await local(id, 'embeddings');
      const format = bytes && embeddingFormat(bytes);
      const program = (ole.getAttribute('ProgID') || 'Package').slice(0, 64);
      if (bytes && format) return {
        label: '[' + program + ']', object: { kind: 'embedding', id: crypto.randomUUID(), ...(src ? { preview: src } : {}) },
        attachment: { program, format, data: bytes64(bytes) },
      };
    }
    if (ole) warn('word-cell-embedding-unavailable');
    const chart = first(element, 'chart');
    if (chart) {
      const bytes = await local(rel(chart, 'id'), 'charts');
      let data: WordCellChart | undefined;
      try { data = bytes && chartData(bytes); } catch { /* keep the preview when a chart is damaged */ }
      if (data) return { object: { kind: 'chart', chart: data }, label: '[' + (alt || data.series[0]?.name || 'Chart') + ']' };
      warn('word-cell-chart-preview');
    }
    if (src) return { label: '[' + (alt || 'Image') + ']', object: { kind: 'picture', src, alt, width, height } };
    const shape = first(element, 'prstGeom')?.getAttribute('prst') || first(element, 'shape')?.getAttribute('type')
      || (first(element, 'oval') ? 'ellipse' : first(element, 'rect') || first(element, 'wsp') ? 'rect' : '');
    if (shape) {
      const label = descendants(element, 't').map(t => t.textContent).join('') || alt;
      const color = first(element, 'srgbClr')?.getAttribute('val') ?? undefined;
      return { label: label || '[Shape]', object: { kind: 'shape', label, shape, width, height, color } };
    }
    warn('word-cell-drawing-preview');
    return { label: '[' + (alt || (ole ? 'Object' : 'Drawing')) + ']' };
  };
}
