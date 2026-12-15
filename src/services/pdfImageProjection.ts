import { decodeDataUrl } from '../model/assets';
import { utf8ByteLength } from './publicationProvenanceBudget';
import { pdfSvgProjection, SVG_IMAGE_MAX_SOURCE_BYTES } from './svgImageEditing';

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
