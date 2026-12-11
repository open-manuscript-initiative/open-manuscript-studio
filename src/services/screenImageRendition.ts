import { inspectRasterHeader, RASTER_HEADER_BUDGET } from './rasterHeaderEvidence';
import { renderScreenImageOffThread } from './screenImageWorkerClient';
import {
  SCREEN_IMAGE_MAX_PREVIEW_PIXELS as MAX_PREVIEW_PIXELS,
  SCREEN_IMAGE_MAX_SOURCE_PIXELS as MAX_SOURCE_PIXELS,
  SCREEN_IMAGE_MAX_SOURCE_BYTES as MAX_SOURCE_BYTES,
} from './screenImageWorkerProtocol';

/**
 * Screen-only raster rendition used by the publication presentation.
 * Keeps OMI assets untouched: printing and high-resolution export use their
 * original bytes, never the device-sized preview.
 */
export interface RasterSize { width: number; height: number }

export function imageSize(bytes: Uint8Array): RasterSize | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = bytes.length;
  // PNG IHDR: width and height are stored big-endian.
  if (len >= 24 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71
    && bytes[12] === 73 && bytes[13] === 72 && bytes[14] === 68 && bytes[15] === 82) {
    const width = view.getUint32(16), height = view.getUint32(20);
    return width && height ? { width, height } : undefined;
  }

  // JPEG: find a start-of-frame segment instead of decoding the entire file.
  if (len >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let offset = 2; offset + 9 < len;) {
      if (bytes[offset] !== 0xff) break;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > len) break;
      const segmentLength = view.getUint16(offset);
      if (segmentLength < 2 || offset + segmentLength > len) break;
      if (new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]).has(marker)
        && segmentLength >= 7) {
        const height = view.getUint16(offset + 3), width = view.getUint16(offset + 5);
        return width && height ? { width, height } : undefined;
      }
      offset += segmentLength;
    }
  }

  // WebP VP8X / VP8L / VP8 size headers.
  if (len >= 25 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') {
    const kind = String.fromCharCode(...bytes.subarray(12, 16));
    if (kind === 'VP8X' && len >= 30) {
      return { width: 1 + bytes[24]! + (bytes[25]! << 8) + (bytes[26]! << 16),
        height: 1 + bytes[27]! + (bytes[28]! << 8) + (bytes[29]! << 16) };
    }
    if (kind === 'VP8L' && len >= 25 && bytes[20] === 0x2f) {
      return { width: 1 + bytes[21]! + ((bytes[22]! & 0x3f) << 8),
        height: 1 + (bytes[22]! >> 6) + (bytes[23]! << 2) + ((bytes[24]! & 0x0f) << 10) };
    }
    if (kind === 'VP8 ' && len >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
  }
  return undefined;
}

export function screenImageBudget(viewportWidth: number, viewportHeight: number, pixelRatio: number): number {
  const cssEdge = Math.max(320, viewportWidth || 0, viewportHeight || 0);
  const density = Math.max(1, Math.min(2, pixelRatio || 1));
  return Math.max(640, Math.min(4096, Math.ceil(cssEdge * density)));
}

const MAX_PENDING_RENDITIONS = 12;
const MAX_PENDING_BYTES = 64 * 1024 * 1024;

export function screenRenditionSize(source: RasterSize, maxEdge: number): RasterSize {
  if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) ||
      source.width <= 0 || source.height <= 0) return source;
  const edge = Number.isFinite(maxEdge) ? Math.max(1, Math.min(4096, maxEdge)) : 640;
  const scale = Math.min(1, edge / Math.max(source.width, source.height),
    Math.sqrt(MAX_PREVIEW_PIXELS / (source.width * source.height)));
  return { width: Math.max(1, Math.floor(source.width * scale)),
    height: Math.max(1, Math.floor(source.height * scale)) };
}

type Release = () => void;
interface PendingRendition {
  bytes: number;
  signal?: AbortSignal;
  resolve: (release: Release) => void;
  reject: (reason: unknown) => void;
  abort: () => void;
}
let decoding = false;
let pendingBytes = 0;
const pending: PendingRendition[] = [];

// A bitmap decoder may allocate the original raster before downsampling.
// Serialize actual decode/encode work; bound queued compressed data as well.
function releaseDecode(): void {
  const next = pending.shift();
  if (!next) { decoding = false; return; }
  pendingBytes -= next.bytes;
  next.signal?.removeEventListener('abort', next.abort);
  next.resolve(releaseDecode);
}

function acquireDecode(bytes: number, signal?: AbortSignal): Promise<Release | undefined> {
  signal?.throwIfAborted();
  if (!decoding) {
    decoding = true;
    return Promise.resolve(releaseDecode);
  }
  if (pending.length >= MAX_PENDING_RENDITIONS || pendingBytes + bytes > MAX_PENDING_BYTES) {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve, reject) => {
    const job: PendingRendition = {
      bytes, signal, resolve, reject,
      abort() {
        const index = pending.indexOf(job);
        if (index < 0) return;
        pending.splice(index, 1);
        pendingBytes -= bytes;
        reject(signal?.reason);
      },
    };
    pending.push(job);
    pendingBytes += bytes;
    signal?.addEventListener('abort', job.abort, { once: true });
  });
}

export interface ScreenImageResult {
  blob: Blob;
  originalDimensions?: RasterSize;
  previewUnavailable?: 'source-limit' | 'rendition-unavailable';
  /** Transient diagnostic only; not part of portable or print metadata. */
  backend?: 'worker' | 'main-thread';
}

export async function screenImageRendition(
  bytes: Uint8Array,
  mediaType: string,
  maxEdge: number,
  fallbackDimensions?: RasterSize,
  signal?: AbortSignal,
): Promise<ScreenImageResult> {
  signal?.throwIfAborted();
  const header = bytes.subarray(0, RASTER_HEADER_BUDGET);
  const measured = imageSize(header);
  const originalDimensions = measured ?? fallbackDimensions;
  const mime = mediaType.toLowerCase();
  const original = () => ({
    blob: new Blob([bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : Uint8Array.from(bytes)], { type: mediaType }),
    originalDimensions,
  });
  const blocked = (reason: NonNullable<ScreenImageResult['previewUnavailable']>): ScreenImageResult =>
    ({ blob: new Blob(), originalDimensions, previewUnavailable: reason });
  // Unsupported formats (including vectors) keep their original bytes; these
  // are not part of the bounded PNG/JPEG/WebP resampling pipeline.
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) return original();
  const metadata = inspectRasterHeader(bytes);
  if (!measured || !metadata || metadata.mediaType !== mime ||
      !Number.isSafeInteger(measured.width) || !Number.isSafeInteger(measured.height) ||
      measured.width <= 0 || measured.height <= 0 ||
      measured.width * measured.height > MAX_SOURCE_PIXELS || bytes.byteLength > MAX_SOURCE_BYTES) {
    return blocked('source-limit');
  }
  const pixels = measured.width * measured.height;
  const fallback = () => pixels <= MAX_PREVIEW_PIXELS ? original() : blocked('rendition-unavailable');
  const target = screenRenditionSize(measured, maxEdge);
  if (target.width === measured.width && target.height === measured.height) return original();
  // Avoid flattening animations or changing the orientation of EXIF images.
  // PNG's EXIF presence is only evidence from its bounded initial metadata;
  // the original remains the authoritative artwork in all cases.
  if (metadata.animation !== 'not-detected' || metadata.exif === 'present' ||
      (mime !== 'image/png' && metadata.exif === 'unknown')) return fallback();

  const release = await acquireDecode(bytes.byteLength, signal);
  if (!release) return fallback();
  let bitmap: ImageBitmap | undefined;
  let canvas: HTMLCanvasElement | undefined;
  try {
    signal?.throwIfAborted();
    const source = original().blob;
    if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function') {
      const outcome = await renderScreenImageOffThread(source, target.width, target.height, signal);
      signal?.throwIfAborted();
      if (outcome.status !== 'completed') return fallback();
      const reply = outcome.value;
      if (reply.status === 'completed') {
        return await validRendition(reply.blob, target, signal)
          ? { blob: reply.blob, originalDimensions, backend: 'worker' } : fallback();
      }
      // Only a capability refusal before decoding permits the compatibility
      // path. Do not repeat timed-out or failed worker decoding on the UI thread.
      if (reply.status !== 'unsupported') return fallback();
    }
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return fallback();
    bitmap = await createImageBitmap(source, { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'medium' });
    signal?.throwIfAborted();
    canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const context = canvas.getContext('2d', { alpha: true });
    if (!context) return fallback();
    context.drawImage(bitmap, 0, 0, target.width, target.height);
    const screenBlob = await new Promise<Blob | null>((resolve) => {
      canvas!.toBlob(resolve, 'image/webp', 0.86);
    });
    signal?.throwIfAborted();
    return screenBlob && await validRendition(screenBlob, target, signal)
      ? { blob: screenBlob, originalDimensions, backend: 'main-thread' } : fallback();
  } catch {
    signal?.throwIfAborted();
    return fallback();
  } finally {
    bitmap?.close();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    release();
  }
}


/** Check actual output dimensions and its declared format without decoding again. */
async function validRendition(blob: Blob, target: RasterSize, signal?: AbortSignal): Promise<boolean> {
  if (!blob.size || blob.size > MAX_SOURCE_BYTES || !['image/png', 'image/webp'].includes(blob.type)) return false;
  const header = new Uint8Array(await blob.slice(0, 64 * 1024).arrayBuffer());
  signal?.throwIfAborted();
  const measured = imageSize(header);
  const detected = inspectRasterHeader(header);
  return detected?.mediaType === blob.type && measured?.width === target.width && measured.height === target.height;
}
