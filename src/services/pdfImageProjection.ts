import { decodeDataUrl } from '../model/assets';
import { utf8ByteLength } from './publicationProvenanceBudget';
import { XMLSerializer, type Element as SvgElement } from '@xmldom/xmldom';
import { ImageEditingError } from '../model/imageEditing';
import { inspectSvgImage, parseSvgForPrint, SVG_IMAGE_MAX_SOURCE_BYTES } from './svgImageEditing';
import { projectPdfMasks } from './pdfSvgMasks';
import { projectPdfPatterns } from './pdfSvgPatterns';

// renderEditedSvg places the original SVG inside a crop viewport. Use its
// local viewBox for pattern geometry and definitions, retaining the outer
// page transform and document-wide ID set. Leave filtered/styled wrappers
// to the renderer rather than interpreting an arbitrary embedded SVG.
function artworkScope(parsed: ReturnType<typeof parseSvgForPrint>) {
  let node: SvgElement = parsed.root;
  for (const tag of ['g', 'g', 'svg', 'g', 'svg']) {
    if (node.childNodes.length !== 1 || node.firstChild?.nodeType !== 1) return parsed;
    if (Array.from(node.attributes).some(a => !['xmlns', 'id', 'width', 'height', 'x', 'y', 'viewBox',
      'preserveAspectRatio', 'transform', 'overflow'].includes(a.name))) return parsed;
    node = node.firstChild as SvgElement;
    if (node.localName !== tag) return parsed;
  }
  if (!/^omi-vector-source(?:-\d+)?$/.test((node.parentNode as SvgElement).getAttribute('id') ?? '') ||
    node.getAttribute('x') !== '0' || node.getAttribute('y') !== '0') return parsed;
  const bytes = new TextEncoder().encode(new XMLSerializer().serializeToString(node));
  return { ...parsed, root: node, viewBox: inspectSvgImage(bytes).viewBox };
}

export function pdfSvgProjection(bytes: Uint8Array): Uint8Array | undefined {
  const parsed = parseSvgForPrint(bytes);
  const { root, elements, ids } = parsed;
  if (!elements.some(node => node.localName === 'mask' || node.localName === 'pattern')) return;
  try {
    const scope = artworkScope(parsed);
    if (!projectPdfMasks(scope.root, elements, ids) && !projectPdfPatterns(scope)) return;
    const output = new TextEncoder().encode(new XMLSerializer().serializeToString(root));
    inspectSvgImage(output);
    return output;
  } catch (error) {
    // Additional geometry can exceed a work or size budget. Keep the validated source.
    if (!(error instanceof ImageEditingError)) throw error;
    return;
  }
}

/** Only the final self-contained print document receives derived SVG. */
export function projectPdfImages(html: string): string {
  if (!html.includes('data:image/svg+xml')) return html;
  const replacements = new Map<string, string>();
  let remaining = 48 * 1024 * 1024 - utf8ByteLength(html);
  return html.replace(/(<(?:img\b[^<>]*?\ssrc|image\b[^<>]*?\s(?:xlink:)?href)=")(data:image\/svg\+xml[^"]*)"/g,
    (match, prefix: string, url: string) => {
      if (url.length > SVG_IMAGE_MAX_SOURCE_BYTES * 3 + 128) return match;
      let projected = replacements.get(url);
      if (projected === undefined) {
        const image = decodeDataUrl(url);
        if (image?.mediaType !== 'image/svg+xml') return match;
        const bytes = pdfSvgProjection(image.bytes);
        projected = bytes ? 'data:image/svg+xml;base64,' + bytesToBase64(bytes) : url;
        replacements.set(url, projected);
      }
      const growth = projected.length - url.length;
      if (growth > remaining) return match;
      remaining -= growth;
      return prefix + projected + '"';
    });
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return globalThis.btoa(binary);
}
