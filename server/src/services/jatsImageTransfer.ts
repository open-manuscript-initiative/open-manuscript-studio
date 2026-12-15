import { createHash } from 'node:crypto';
import { DOMParser } from '@xmldom/xmldom';
import { assertJatsImageTransfer, inspectJatsSvg, isJatsSvgTransferSupported } from '../contracts/jatsImageTransfer.js';

const MAX_BYTES = 24 * 1024 * 1024;
const MAX_IMAGES = 100;
const XLINK = 'http://www.w3.org/1999/xlink';
const PLACEHOLDER = 'OMI_IMAGE_SHA256';

export interface NativeJatsImage {
  sha256: string;
  fileName: string;
  mediaType: string;
  contentBase64: string;
}

export class JatsImageTransferError extends Error {
  readonly status: 409 | 422;
  constructor(message: string, status: 409 | 422 = 422) {
    super(message);
    this.status = status;
  }
}

function invalid(message: string): never { throw new JatsImageTransferError(message); }
function hasControlCharacters(value: string): boolean {
  return Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}

/** Image URLs are never fetched here. The exact template comes from a fresh,
 * authenticated inspection of the same publication, including query-style PKP
 * routing. Do not let a response move manuscript image references off-origin. */
export function assertJatsImageUrlTemplate(template: unknown, baseUrl: string): asserts template is string {
  if (typeof template !== 'string' || template.length > 4096 ||
      template.split(PLACEHOLDER).length !== 2 || /[\s\\#]/.test(template) || hasControlCharacters(template)) {
    throw new JatsImageTransferError('The inspected JATS image destination is invalid. Inspect again.', 409);
  }
  let url: URL;
  try { url = new URL(template); } catch {
    throw new JatsImageTransferError('The inspected JATS image destination is invalid. Inspect again.', 409);
  }
  const base = new URL(baseUrl);
  if (!['https:', 'http:'].includes(url.protocol) || url.origin !== base.origin || url.username || url.password || url.hash ||
      !(url.pathname + url.search).includes(PLACEHOLDER)) {
    throw new JatsImageTransferError('The inspected JATS image destination does not belong to this publishing installation.', 409);
  }
}

function declaredRaster(bytes: Buffer, mediaType: string): boolean {
  switch (mediaType) {
    case 'image/png': return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case 'image/jpeg': return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    case 'image/gif': return ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'));
    case 'image/webp': return bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'image/tiff': return bytes.subarray(0, 4).equals(Buffer.from([73, 73, 42, 0])) || bytes.subarray(0, 4).equals(Buffer.from([77, 77, 0, 42]));
    case 'image/bmp': return bytes.subarray(0, 2).toString('ascii') === 'BM';
    default: return false;
  }
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Recheck untrusted client payloads before forwarding any binary to OJS/OMP. The receiving plugin
 * repeats validation, checks real raster decodability, and owns authorization. */
export function verifyNativeJatsImageTransfer(
  images: readonly NativeJatsImage[], xml: string, template: unknown, baseUrl: string, capability: unknown,
): void {
  assertJatsImageUrlTemplate(template, baseUrl);
  const advertised = record(capability);
  const limit = (key: string, maximum: number) => advertised.protocol === 'omi-jats-images/1' &&
    Number.isSafeInteger(advertised[key]) && Number(advertised[key]) > 0 ? Math.min(Number(advertised[key]), maximum) : maximum;
  const maxBytes = limit('maxBytes', MAX_BYTES);
  if (images.length > limit('maxImages', MAX_IMAGES)) invalid('Too many JATS images.');
  const digests = new Set<string>();
  const mediaTypes = new Map<string, string>();
  const sizes: { mediaType: string; byteLength: number }[] = [];
  let total = 0;
  for (const image of images) {
    if (!/^[a-f0-9]{64}$/.test(image.sha256) || digests.has(image.sha256) ||
        !image.fileName || Buffer.byteLength(image.fileName, 'utf8') > 180 || /[/\\]/.test(image.fileName) || hasControlCharacters(image.fileName)) {
      invalid('Invalid or duplicate JATS image identity.');
    }
    const encoded = image.contentBase64;
    if (!encoded || encoded.length > 4 * Math.ceil((maxBytes - total) / 3) ||
        encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) invalid('Invalid or oversized JATS image encoding.');
    const bytes = Buffer.from(encoded, 'base64');
    total += bytes.byteLength;
    if (!bytes.length || total > maxBytes || bytes.toString('base64') !== encoded ||
        createHash('sha256').update(bytes).digest('hex') !== image.sha256) invalid('JATS image integrity mismatch.');
    if (image.mediaType === 'image/svg+xml') {
      if (!isJatsSvgTransferSupported(capability, bytes.length)) {
        throw new JatsImageTransferError('SVG capability changed or is unavailable. Prepare the JATS proof again using PNG compatibility images.', 409);
      }
      try { inspectJatsSvg(bytes); } catch {
        invalid('The JATS SVG does not satisfy the advertised static SVG profile.');
      }
    } else if (!declaredRaster(bytes, image.mediaType)) {
      invalid('JATS image media type does not match its bytes.');
    }
    digests.add(image.sha256);
    mediaTypes.set(image.sha256, image.mediaType);
    sizes.push({ mediaType: image.mediaType, byteLength: bytes.byteLength });
  }
  try { assertJatsImageTransfer(sizes, capability); } catch {
    throw new JatsImageTransferError('The JATS image types or limits no longer match the inspected destination capability. Prepare the JATS proof again.', 409);
  }

  // The caller has already run the isolated JATS schema validator. The XML DOM
  // parser here only reads attributes; it neither resolves URLs nor expands DTDs.
  if (/<!ENTITY\b/i.test(xml) || xml.includes('\0')) invalid('Unsafe JATS image references.');
  const fail = () => invalid('Invalid JATS image references.');
  const dom = new DOMParser({ onError: fail }).parseFromString(xml, 'application/xml');
  const matched = new Set<string>();
  const [prefix, suffix] = template.split(PLACEHOLDER) as [string, string];
  for (const node of Array.from(dom.getElementsByTagName('*'))) {
    if (!['graphic', 'inline-graphic', 'media'].includes(node.localName ?? '')) continue;
    if (!node.hasAttributeNS(XLINK, 'href')) continue;
    const href = node.getAttributeNS(XLINK, 'href')!;
    const candidate = href.slice(prefix.length, suffix ? -suffix.length : undefined);
    if (href.startsWith(prefix) && href.endsWith(suffix) && /^[a-f0-9]{64}$/.test(candidate)) {
      if (!digests.has(candidate)) invalid('A referenced JATS image is missing from this publication.');
      const mediaType = mediaTypes.get(candidate)!;
      if ((node.hasAttribute('mimetype') && node.getAttribute('mimetype') !== 'image') ||
          (node.hasAttribute('mime-subtype') && node.getAttribute('mime-subtype') !== mediaType.slice(6))) {
        invalid('The JATS image MIME declaration does not match its bytes.');
      }
      matched.add(candidate);
    } else {
      let decoded = href;
      try { decoded = decodeURIComponent(href); } catch { invalid('Malformed JATS image URL.'); }
      if (!/^(https?:\/\/|mailto:|#)/i.test(href) || /jatsImage/i.test(decoded)) {
        invalid('A JATS image reference is not bound to this publication.');
      }
    }
  }
  if (matched.size !== digests.size) invalid('Unreferenced JATS images were supplied.');
}
