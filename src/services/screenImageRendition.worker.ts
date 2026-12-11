import {
  SCREEN_IMAGE_MAX_SOURCE_BYTES, SCREEN_IMAGE_MAX_PREVIEW_PIXELS,
  type ScreenImageWorkerRequest, type ScreenImageWorkerReply,
} from './screenImageWorkerProtocol';

// No document, network fetch, persistence or manuscript mutation in this worker.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ScreenImageWorkerRequest>) => void) | null;
  postMessage: (response: ScreenImageWorkerReply) => void;
};

scope.onmessage = async ({ data }) => {
  // One request per worker instance, even if a caller sends duplicates.
  scope.onmessage = null;
  let bitmap: ImageBitmap | undefined;
  let canvas: OffscreenCanvas | undefined;
  try {
    if (!data || data.kind !== 'screen-raster/1' || !(data.source instanceof Blob) ||
        data.source.size < 1 || data.source.size > SCREEN_IMAGE_MAX_SOURCE_BYTES ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(data.source.type) ||
        !Number.isSafeInteger(data.width) || !Number.isSafeInteger(data.height) ||
        data.width < 1 || data.height < 1 || Math.max(data.width, data.height) > 4096 ||
        data.width * data.height > SCREEN_IMAGE_MAX_PREVIEW_PIXELS) {
      throw new Error('Invalid raster worker request.');
    }
    if (typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function' ||
        typeof OffscreenCanvas.prototype.convertToBlob !== 'function') {
      scope.postMessage({ kind: 'screen-raster/1', status: 'unsupported' });
      return;
    }
    canvas = new OffscreenCanvas(data.width, data.height);
    const context = canvas.getContext('2d', { alpha: true });
    if (!context) {
      scope.postMessage({ kind: 'screen-raster/1', status: 'unsupported' });
      return;
    }
    bitmap = await createImageBitmap(data.source, {
      resizeWidth: data.width, resizeHeight: data.height, resizeQuality: 'medium',
    });
    context.drawImage(bitmap, 0, 0, data.width, data.height);
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 });
    if (!blob.size || blob.size > SCREEN_IMAGE_MAX_SOURCE_BYTES) throw new Error('Invalid rendition.');
    scope.postMessage({ kind: 'screen-raster/1', status: 'completed', blob });
  } catch {
    scope.postMessage({ kind: 'screen-raster/1', status: 'failed' });
  } finally {
    bitmap?.close();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
};
