import type { ScanCorners } from '../model/scanCorrection';
import {
  ImageEditingError, IMAGE_EDIT_MAX_SOURCE_BYTES, normalizeImageEdits,
  validateImageEditSourceDimensions, type ImageEditRecipe,
} from '../model/imageEditing';
import { runBoundedLocalWorker, type LocalWorkerPort } from './boundedLocalWorker';
import {
  decodeImageEditingWorkerReply, imageEditingRenderPlan, IMAGE_EDIT_WORKER_TIMEOUT_MS,
  paintImageEditingCanvas, validateImageEditingOutput, type ImageEditingWorkerRequest,
} from './imageEditingWorkerProtocol';

export { ImageEditingError } from '../model/imageEditing';

export interface EditedImageResult {
  blob: Blob;
  width: number;
  height: number;
  /** Original natural dimensions after EXIF orientation, independent of preview size. */
  sourceWidth: number;
  sourceHeight: number;
  backend: 'worker' | 'main-thread' | 'vector';
}

export interface ImageEditSourceInfo {
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
  encodedWidth: number;
  encodedHeight: number;
  orientation: number;
}

function invalid(message: string): never { throw new ImageEditingError('invalid-source', message); }
function animated(): never { throw new ImageEditingError('unsupported-source', 'Animated images cannot be edited without losing their animation.'); }
function ascii(bytes: Uint8Array, offset: number, expected: string): boolean {
  return offset >= 0 && offset + expected.length <= bytes.length &&
    [...expected].every((letter, i) => bytes[offset + i] === letter.charCodeAt(0));
}

/** Read only the first TIFF IFD; no recursive offsets or embedded thumbnails.
 * Both standard TIFF EXIF and the JPEG Exif\0\0 prefix are accepted. */
function exifOrientation(bytes: Uint8Array, start: number, length: number): number | undefined {
  let offset = start;
  const end = start + length;
  if (ascii(bytes, offset, 'Exif\0\0')) offset += 6;
  if (offset + 8 > end) invalid('The image EXIF header is truncated.');
  const little = ascii(bytes, offset, 'II');
  if (!little && !ascii(bytes, offset, 'MM')) invalid('The image EXIF byte order is invalid.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(offset + 2, little) !== 42) invalid('The image EXIF TIFF header is invalid.');
  const directory = offset + view.getUint32(offset + 4, little);
  if (directory < offset + 8 || directory + 2 > end) invalid('The image EXIF directory is invalid.');
  const entries = view.getUint16(directory, little);
  if (entries > 4096 || directory + 2 + entries * 12 + 4 > end) invalid('The image EXIF directory is truncated or too large.');
  let result: number | undefined;
  for (let i = 0; i < entries; i++) {
    const entry = directory + 2 + i * 12;
    if (view.getUint16(entry, little) !== 0x0112) continue;
    if (view.getUint16(entry + 2, little) !== 3 || view.getUint32(entry + 4, little) !== 1) {
      invalid('The image EXIF orientation has an unsupported representation.');
    }
    const orientation = view.getUint16(entry + 8, little);
    if (orientation < 1 || orientation > 8 || (result !== undefined && result !== orientation)) {
      invalid('The image EXIF orientation is invalid or contradictory.');
    }
    result = orientation;
  }
  return result;
}

/** Full bounded chunk/segment inspection happens before decoding. It rejects
 * APNG/WebP animation even when its marker lies beyond the screen-header budget.
 * Pixel CRC/entropy validity remains the browser decoder's responsibility. */
export function inspectImageEditSource(bytes: Uint8Array, declaredMediaType: string): ImageEditSourceInfo {
  if (!bytes.byteLength) invalid('The source image is empty.');
  if (bytes.byteLength > IMAGE_EDIT_MAX_SOURCE_BYTES) {
    throw new ImageEditingError('source-limit', 'Image editing supports source files up to 32 MiB.');
  }
  const mime = declaredMediaType.trim().toLowerCase();
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
    throw new ImageEditingError('unsupported-source', 'Local image editing supports static PNG, JPEG and WebP files.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let mediaType: ImageEditSourceInfo['mediaType'];
  let width = 0, height = 0, orientation = 1, hasOrientation = false;
  let chunks = 0;
  const countChunk = () => {
    if (++chunks > 65_536) invalid('The image contains too many metadata chunks or segments.');
  };
  const noteOrientation = (start: number, length: number) => {
    const found = exifOrientation(bytes, start, length);
    if (found === undefined) return;
    if (hasOrientation && orientation !== found) invalid('The image has contradictory EXIF orientations.');
    orientation = found;
    hasOrientation = true;
  };

  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)) {
    mediaType = 'image/png';
    let hasImageData = false, complete = false;
    for (let offset = 8; offset + 12 <= bytes.length;) {
      countChunk();
      const length = view.getUint32(offset);
      const end = offset + 12 + length;
      if (end > bytes.length) invalid('The PNG contains a truncated chunk.');
      if (offset === 8 && (!ascii(bytes, offset + 4, 'IHDR') || length !== 13)) invalid('The PNG image header is invalid.');
      if (ascii(bytes, offset + 4, 'IHDR')) {
        if (offset !== 8 || length !== 13) invalid('The PNG contains an invalid duplicate image header.');
        width = view.getUint32(offset + 8);
        height = view.getUint32(offset + 12);
        validateImageEditSourceDimensions(width, height);
      }
      if (ascii(bytes, offset + 4, 'acTL') || ascii(bytes, offset + 4, 'fcTL') || ascii(bytes, offset + 4, 'fdAT')) animated();
      if (ascii(bytes, offset + 4, 'eXIf')) noteOrientation(offset + 8, length);
      if (ascii(bytes, offset + 4, 'IDAT')) hasImageData = true;
      if (ascii(bytes, offset + 4, 'IEND')) {
        if (length !== 0 || end !== bytes.length) invalid('The PNG end marker is invalid.');
        complete = true;
        break;
      }
      offset = end;
    }
    if (!complete || !hasImageData) invalid('The PNG is incomplete.');
  } else if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216) {
    mediaType = 'image/jpeg';
    const frameMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    let hasScan = false;
    for (let offset = 2; offset < bytes.length;) {
      countChunk();
      if (bytes[offset] !== 255) invalid('The JPEG segment header is invalid.');
      while (offset < bytes.length && bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === undefined || marker === 0 || marker === 0xd8 || marker === 0xd9) invalid('The JPEG is missing image data.');
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) invalid('The JPEG contains a truncated segment.');
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) invalid('The JPEG contains a truncated segment.');
      if (marker === 0xda) { hasScan = true; break; }
      if (frameMarkers.has(marker)) {
        if (length < 8) invalid('The JPEG frame header is invalid.');
        const nextHeight = view.getUint16(offset + 3), nextWidth = view.getUint16(offset + 5);
        if ((width && width !== nextWidth) || (height && height !== nextHeight)) invalid('The JPEG contains contradictory dimensions.');
        width = nextWidth;
        height = nextHeight;
        validateImageEditSourceDimensions(width, height);
      }
      if (marker === 0xe1 && ascii(bytes, offset + 2, 'Exif\0\0')) noteOrientation(offset + 2, length - 2);
      offset += length;
    }
    if (!hasScan || !width || !height) invalid('The JPEG image header is incomplete.');
  } else if (bytes.length >= 20 && ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) {
    mediaType = 'image/webp';
    if (view.getUint32(4, true) + 8 !== bytes.length) invalid('The WebP RIFF length is invalid.');
    let hasBitstream = false, canvasWidth = 0, canvasHeight = 0;
    let offset = 12;
    for (; offset + 8 <= bytes.length;) {
      countChunk();
      const length = view.getUint32(offset + 4, true), payload = offset + 8;
      const end = payload + length + (length % 2);
      if (end > bytes.length) invalid('The WebP contains a truncated chunk.');
      if (ascii(bytes, offset, 'ANIM') || ascii(bytes, offset, 'ANMF')) animated();
      if (ascii(bytes, offset, 'VP8X')) {
        if (length !== 10 || canvasWidth) invalid('The WebP extended header is invalid.');
        if (bytes[payload]! & 0x02) animated();
        canvasWidth = 1 + bytes[payload + 4]! + (bytes[payload + 5]! << 8) + (bytes[payload + 6]! << 16);
        canvasHeight = 1 + bytes[payload + 7]! + (bytes[payload + 8]! << 8) + (bytes[payload + 9]! << 16);
        validateImageEditSourceDimensions(canvasWidth, canvasHeight);
      } else if (ascii(bytes, offset, 'VP8 ')) {
        if (hasBitstream || length < 10 || bytes[payload + 3] !== 0x9d || bytes[payload + 4] !== 0x01 || bytes[payload + 5] !== 0x2a) {
          invalid('The WebP lossy image header is invalid.');
        }
        width = view.getUint16(payload + 6, true) & 0x3fff;
        height = view.getUint16(payload + 8, true) & 0x3fff;
        hasBitstream = true;
      } else if (ascii(bytes, offset, 'VP8L')) {
        if (hasBitstream || length < 5 || bytes[payload] !== 0x2f) invalid('The WebP lossless image header is invalid.');
        width = 1 + bytes[payload + 1]! + ((bytes[payload + 2]! & 0x3f) << 8);
        height = 1 + (bytes[payload + 2]! >> 6) + (bytes[payload + 3]! << 2) + ((bytes[payload + 4]! & 0x0f) << 10);
        hasBitstream = true;
      } else if (ascii(bytes, offset, 'EXIF')) noteOrientation(payload, length);
      offset = end;
    }
    if (offset !== bytes.length || !hasBitstream || (canvasWidth && (canvasWidth !== width || canvasHeight !== height))) {
      invalid('The WebP dimensions or chunk layout are invalid.');
    }
  } else {
    invalid('The source bytes do not contain a supported image header.');
  }
  if (mediaType !== mime) invalid('The source image header does not match its declared media type.');
  validateImageEditSourceDimensions(width, height);
  return { mediaType, encodedWidth: width, encodedHeight: height, orientation,
    width: orientation >= 5 ? height : width, height: orientation >= 5 ? width : height };
}

function checkCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason instanceof ImageEditingError ? signal.reason
    : new ImageEditingError('cancelled', 'Image editing was cancelled.');
}

type Release = () => void;
interface PendingEdit {
  bytes: number;
  signal?: AbortSignal;
  resolve: (release: Release) => void;
  reject: (error: ImageEditingError) => void;
  abort: () => void;
  deadline?: ReturnType<typeof setTimeout>;
}
const MAX_PENDING_EDITS = 4;
const MAX_PENDING_BYTES = 64 * 1024 * 1024;
let active = false, pendingBytes = 0;
const pending: PendingEdit[] = [];
let nativeCompatibilityOperations = 0, releaseWhenNativeIdle = false;

function releaseEdit(): void {
  // createImageBitmap/toBlob cannot be terminated on the compatibility path.
  // A cancelled caller returns promptly, but a second decoder waits until any
  // native operation left behind has actually settled and released ownership.
  if (nativeCompatibilityOperations > 0) { releaseWhenNativeIdle = true; return; }
  const next = pending.shift();
  if (!next) { active = false; return; }
  pendingBytes -= next.bytes;
  clearTimeout(next.deadline);
  next.signal?.removeEventListener('abort', next.abort);
  next.resolve(releaseEdit);
}

function trackCompatibilityOperation<T>(operation: Promise<T>): Promise<T> {
  nativeCompatibilityOperations++;
  return operation.finally(() => {
    nativeCompatibilityOperations--;
    if (nativeCompatibilityOperations === 0 && releaseWhenNativeIdle) {
      releaseWhenNativeIdle = false;
      releaseEdit();
    }
  });
}

function cancelPendingEdit(job: PendingEdit, error: ImageEditingError): void {
  const index = pending.indexOf(job);
  if (index < 0) return;
  pending.splice(index, 1);
  pendingBytes -= job.bytes;
  clearTimeout(job.deadline);
  job.signal?.removeEventListener('abort', job.abort);
  job.reject(error);
}

function acquireEdit(bytes: number, signal?: AbortSignal): Promise<Release> {
  checkCancelled(signal);
  if (!active) { active = true; return Promise.resolve(releaseEdit); }
  if (pending.length >= MAX_PENDING_EDITS || pendingBytes + bytes > MAX_PENDING_BYTES) {
    throw new ImageEditingError('busy', 'The local image editor is busy. Wait for the current edit or cancel it.');
  }
  return new Promise((resolve, reject) => {
    const job: PendingEdit = {
      bytes, signal, resolve, reject,
      abort() {
        cancelPendingEdit(job, new ImageEditingError('cancelled', 'Image editing was cancelled.'));
      },
    };
    job.deadline = setTimeout(() => cancelPendingEdit(job,
      new ImageEditingError('timeout', 'The local image editor did not become available within 30 seconds.')), IMAGE_EDIT_WORKER_TIMEOUT_MS);
    pending.push(job);
    pendingBytes += bytes;
    signal?.addEventListener('abort', job.abort, { once: true });
    if (signal?.aborted) job.abort();
  });
}

/** Race a native browser operation with cancellation, cleaning up any bitmap
 * that finishes after its owner has been cancelled. */
function cancellable<T>(operation: Promise<T>, signal: AbortSignal, disposeLate?: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const abort = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      reject(signal.reason instanceof ImageEditingError ? signal.reason : new ImageEditingError('cancelled', 'Image editing was cancelled.'));
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    operation.then(value => {
      if (settled) { disposeLate?.(value); return; }
      settled = true;
      signal.removeEventListener('abort', abort);
      resolve(value);
    }, error => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      reject(error);
    });
  });
}

async function decodeOrientedRaster(source: Blob, info: ImageEditSourceInfo, localSignal: AbortSignal) {
  let bitmap: ImageBitmap | undefined, image: HTMLImageElement | undefined, imageUrl: string | undefined;
  function dispose() {
    bitmap?.close();
    if (image) image.removeAttribute('src');
    if (imageUrl) URL.revokeObjectURL(imageUrl);
  }
  try {
    checkCancelled(localSignal);
    let decoded: CanvasImageSource;
    let sourceWidth: number, sourceHeight: number;
    try {
      if (typeof createImageBitmap === 'function') {
        bitmap = await cancellable(trackCompatibilityOperation(createImageBitmap(source, { imageOrientation: 'from-image' })), localSignal, value => value.close());
        decoded = bitmap;
        sourceWidth = bitmap.width;
        sourceHeight = bitmap.height;
      } else {
        image = document.createElement('img');
        imageUrl = URL.createObjectURL(source);
        image.src = imageUrl;
        await cancellable(trackCompatibilityOperation(image.decode()), localSignal);
        decoded = image;
        sourceWidth = image.naturalWidth;
        sourceHeight = image.naturalHeight;
      }
    } catch (error) {
      checkCancelled(localSignal);
      if (error instanceof ImageEditingError) throw error;
      throw new ImageEditingError('decode-failed', 'The browser could not decode this image.');
    }
    checkCancelled(localSignal);
    if (sourceWidth !== info.width || sourceHeight !== info.height) {
      throw new ImageEditingError('decode-failed', 'The decoded image dimensions or EXIF orientation differ from the source header.');
    }
    return { decoded, sourceWidth, sourceHeight, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** Decode the admitted original once for a cancellable, local inspection.
 * The caller owns the decoded source until the inspection closes. */
export async function openRasterDetail(bytes: Uint8Array, mediaType: string, signal: AbortSignal) {
  checkCancelled(signal);
  const info = inspectImageEditSource(bytes, mediaType);
  const source = new Blob([Uint8Array.from(bytes)], { type: info.mediaType });
  const release = await acquireEdit(source.size, signal);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, IMAGE_EDIT_WORKER_TIMEOUT_MS);
  try {
    checkCancelled(signal);
    return await decodeOrientedRaster(source, info, controller.signal);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    release();
  }
}

async function renderOnMainThread(source: Blob, info: ImageEditSourceInfo, recipe: ImageEditRecipe,
  previewMaxEdge: number | undefined, signal?: AbortSignal, perspective?: ScanCorners): Promise<EditedImageResult> {
  if (typeof document === 'undefined') throw new ImageEditingError('unsupported-browser', 'This browser cannot run the local image editor.');
  const controller = new AbortController();
  const abort = () => controller.abort(new ImageEditingError('cancelled', 'Image editing was cancelled.'));
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const deadline = setTimeout(() => controller.abort(new ImageEditingError('timeout', 'Local image editing exceeded its 30-second limit.')),
    IMAGE_EDIT_WORKER_TIMEOUT_MS);
  const localSignal = controller.signal;
  let raster: Awaited<ReturnType<typeof decodeOrientedRaster>> | undefined;
  let canvas: HTMLCanvasElement | undefined;
  try {
    checkCancelled(localSignal);
    const plan = imageEditingRenderPlan(info.width, info.height, recipe, previewMaxEdge, perspective);
    canvas = document.createElement('canvas');
    canvas.width = plan.width;
    canvas.height = plan.height;
    const context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
    if (!context) throw new ImageEditingError('unsupported-browser', 'This browser cannot create a local image canvas.');
    raster = await decodeOrientedRaster(source, info, localSignal);
    const { decoded, sourceWidth, sourceHeight } = raster;
    await paintImageEditingCanvas(context, decoded, recipe, plan, async () => {
      checkCancelled(localSignal);
      await new Promise<void>(resolve => { setTimeout(resolve, 0); });
      checkCancelled(localSignal);
    });
    checkCancelled(localSignal);
    const blob = await cancellable(trackCompatibilityOperation(new Promise<Blob>((resolve, reject) => {
      canvas!.toBlob(value => value ? resolve(value) : reject(new ImageEditingError('render-failed', 'The browser could not encode the edited PNG.')), 'image/png');
    })), localSignal);
    await cancellable(validateImageEditingOutput(blob, plan.width, plan.height), localSignal);
    checkCancelled(localSignal);
    return { blob, width: plan.width, height: plan.height, sourceWidth, sourceHeight, backend: 'main-thread' };
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener('abort', abort);
    raster?.dispose();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}

/** Immutable original bytes in, a separate local PNG or SVG out. No asset mutation or
 * network access. Preview sizing is explicit and never used implicitly on Apply. */
export async function renderEditedImage(bytes: Uint8Array, mediaType: string, edits: ImageEditRecipe,
  options: { previewMaxEdge?: number; signal?: AbortSignal; perspective?: ScanCorners } = {}): Promise<EditedImageResult> {
  const { signal, previewMaxEdge } = options;
  const perspective = options.perspective === undefined ? undefined : structuredClone(options.perspective);
  checkCancelled(signal);
  const recipe = normalizeImageEdits(edits);
  if (mediaType.trim().toLowerCase() === 'image/svg+xml') {
    if (perspective) throw new ImageEditingError('invalid-recipe', 'Only raster originals can be rectified.');
    // Keep an immutable local vector source. The SVG renderer admits the full
    // document before constructing an image Blob; no vector is rasterized here.
    const snapshot = Uint8Array.from(bytes);
    const { renderEditedSvg } = await import('./svgImageEditing');
    checkCancelled(signal);
    return renderEditedSvg(snapshot, recipe, options);
  }
  const info = inspectImageEditSource(bytes, mediaType);
  const plan = imageEditingRenderPlan(info.width, info.height, recipe, previewMaxEdge, perspective);
  // Blob snapshots the bytes before waiting for a decode slot; callers cannot
  // change a queued original by modifying their Uint8Array later.
  const source = new Blob([Uint8Array.from(bytes)], { type: info.mediaType });
  const release = await acquireEdit(source.size, signal);
  try {
    checkCancelled(signal);
    if (typeof Worker === 'function' && typeof OffscreenCanvas === 'function') {
      const outcome = await runBoundedLocalWorker(
        () => new Worker(new URL('./imageEditing.worker.ts', import.meta.url), { type: 'module' }) as unknown as LocalWorkerPort<ImageEditingWorkerRequest>,
        { kind: 'image-edit/1', source, sourceWidth: info.width, sourceHeight: info.height, recipe, previewMaxEdge, perspective },
        decodeImageEditingWorkerReply, IMAGE_EDIT_WORKER_TIMEOUT_MS, signal,
      );
      checkCancelled(signal);
      if (outcome.status === 'completed') {
        const reply = outcome.value;
        if (reply.status === 'failed') throw new ImageEditingError(reply.code, reply.message);
        if (reply.status === 'completed') {
          if (reply.width !== plan.width || reply.height !== plan.height || reply.sourceWidth !== info.width || reply.sourceHeight !== info.height) {
            throw new ImageEditingError('render-failed', 'The local image worker returned inconsistent dimensions.');
          }
          await validateImageEditingOutput(reply.blob, plan.width, plan.height);
          checkCancelled(signal);
          return { blob: reply.blob, width: reply.width, height: reply.height,
            sourceWidth: reply.sourceWidth, sourceHeight: reply.sourceHeight, backend: 'worker' };
        }
        // A capability refusal happens before decode and may use compatibility.
      } else if (outcome.reason !== 'startup') {
        throw new ImageEditingError(outcome.reason === 'timeout' ? 'timeout' : 'render-failed',
          outcome.reason === 'timeout' ? 'Local image editing exceeded its 30-second limit.' : 'The local image worker could not complete the edit.');
      }
    }
    return await renderOnMainThread(source, info, recipe, previewMaxEdge, signal, perspective);
  } catch (error) {
    checkCancelled(signal);
    if (error instanceof ImageEditingError) throw error;
    throw new ImageEditingError('render-failed', 'The browser could not complete the local image edit.');
  } finally { release(); }
}
