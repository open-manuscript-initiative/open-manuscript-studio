import { assetPath, decodeDataUrl, sha256Hex } from '../model/assets';
import type { OmiManuscript } from '../types/omi';
import { getAssetPayload } from './assetRepository';
import { utf8ByteLength } from './publicationProvenanceBudget';
import { screenImageBudget, screenImageRendition } from './screenImageRendition';

const PREVIEW_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']);
const EMBEDDED = /^data:(image\/(?:png|jpeg|webp|gif|svg\+xml));base64,[A-Za-z0-9+/]+={0,2}$/i;

function readDataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const abort = () => reader.abort();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => reject(signal.reason);
    reader.onloadend = () => signal.removeEventListener('abort', abort);
    reader.readAsDataURL(blob);
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** One reader generation owns its source budget and its temporary renditions.
 * Read each registered image at most once. Never fetch an unresolved URL. */
function previewImages(source: Pick<OmiManuscript, 'id' | 'assets'>, signal: AbortSignal) {
  const assets = new Map((source.assets ?? []).map(asset => [assetPath(asset), asset]));
  const cache = new Map<string, string | undefined>();
  const edge = screenImageBudget(window.innerWidth, window.innerHeight, window.devicePixelRatio);
  let remainingInput = PREVIEW_BYTES;

  async function resolve(src: string, capacity: number): Promise<string | undefined> {
    const asset = assets.get(src);
    let bytes: Uint8Array | undefined;
    let type: string;
    if (asset) {
      type = asset.mediaType;
      if (!IMAGE_TYPES.has(type) || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
          asset.size > remainingInput) return;
      bytes = await getAssetPayload(source.id, asset.id);
      signal.throwIfAborted();
      if (!bytes || bytes.byteLength !== asset.size) return;
      remainingInput -= bytes.length;
      if (asset.checksum?.algorithm !== 'sha256' ||
          asset.checksum.scope !== 'raw-bytes' || await sha256Hex(bytes) !== asset.checksum.value.toLowerCase()) return;
    } else {
      if (src.length > PREVIEW_BYTES) return;
      const match = EMBEDDED.exec(src);
      if (!match) return;
      type = match[1]!.toLowerCase();
      if (type === 'image/svg+xml' || type === 'image/gif') return src.length <= capacity ? src : undefined;
      const encodedLength = src.length - src.indexOf(',') - 1;
      if (encodedLength > 4 * Math.ceil(remainingInput / 3)) return;
      const decoded = decodeDataUrl(src);
      if (!decoded || decoded.bytes.length > remainingInput) return;
      bytes = decoded.bytes;
      remainingInput -= bytes.length;
    }
    signal.throwIfAborted();
    const result = await screenImageRendition(bytes, type, edge, undefined, signal);
    signal.throwIfAborted();
    const { blob } = result;
    if (result.previewUnavailable || !blob.size || !IMAGE_TYPES.has(blob.type)) return;
    // Include base64 padding and the data URL header before allocating either.
    if (4 * Math.ceil(blob.size / 3) + `data:${blob.type};base64,`.length > capacity) return;
    return readDataUrl(blob, signal);
  }

  return async (src: string, capacity: number) => {
    signal.throwIfAborted();
    if (!src || capacity <= 0) return;
    if (!cache.has(src)) {
      try {
        cache.set(src, await resolve(src, capacity));
      } catch {
        signal.throwIfAborted();
        cache.set(src, undefined);
      }
    }
    signal.throwIfAborted();
    const url = cache.get(src);
    return url && url.length <= capacity ? url : undefined;
  };
}

/** Keep the text, captions and graphical labels even if individual illustrations
 * are unavailable. The sandboxed reader never writes a rendition to the source. */
export async function prepareMobilePublicationPreview(
  markup: string,
  source: Pick<OmiManuscript, 'id' | 'assets'>,
  signal: AbortSignal,
): Promise<{ html: string; imageWarning: boolean }> {
  signal.throwIfAborted();
  const doc = new DOMParser().parseFromString(markup, 'text/html');
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'";
  doc.head.prepend(policy);
  doc.querySelectorAll('script, iframe, object, embed, base, form, meta[http-equiv="refresh"]').forEach(node => node.remove());
  doc.querySelectorAll('a[href]').forEach(node => {
    if (!node.getAttribute('href')?.startsWith('#')) node.removeAttribute('href');
    node.removeAttribute('target');
  });
  doc.querySelectorAll('[srcset]').forEach(node => node.removeAttribute('srcset'));
  const images = Array.from(doc.querySelectorAll('img, svg image'), node => {
    const attr = node.localName === 'img' ? 'src' : 'href';
    const src = node.getAttribute(attr) ?? '';
    node.removeAttribute(attr);
    node.removeAttribute('xlink:href');
    if (attr === 'src') {
      node.setAttribute('loading', 'lazy');
      node.setAttribute('decoding', 'async');
    }
    return { node, attr, src };
  });
  const serialize = () => '<!DOCTYPE html>' + doc.documentElement.outerHTML;
  if (!images.length) return { html: serialize(), imageWarning: false };
  // Each occurrence occupies space in srcdoc, even when it shares a rendition.
  let remaining = PREVIEW_BYTES - utf8ByteLength(serialize());
  const resolve = previewImages(source, signal);
  let imageWarning = false;
  for (const { node, attr, src } of images) {
    const overhead = ` ${attr}=""`.length;
    const url = await resolve(src, remaining - overhead);
    if (!url) { imageWarning = true; continue; }
    node.setAttribute(attr, url);
    remaining -= overhead + url.length;
  }
  signal.throwIfAborted();
  return { html: serialize(), imageWarning };
}
