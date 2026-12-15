import {
  ImageEditingError, IMAGE_EDIT_MAX_SOURCE_BYTES, normalizeImageEdits,
  validateImageEditSourceDimensions,
} from '../model/imageEditing';
import {
  imageEditingRenderPlan, paintImageEditingCanvas, validateImageEditingOutput,
  type ImageEditingWorkerRequest, type ImageEditingWorkerReply,
} from './imageEditingWorkerProtocol';

// One-shot local raster work only: no network, document, storage, or asset writes.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ImageEditingWorkerRequest>) => void) | null;
  postMessage: (response: ImageEditingWorkerReply) => void;
};

scope.onmessage = async ({ data }) => {
  scope.onmessage = null;
  let bitmap: ImageBitmap | undefined;
  let canvas: OffscreenCanvas | undefined;
  try {
    if (!data || data.kind !== 'image-edit/1' || !(data.source instanceof Blob) ||
        data.source.size < 1 || data.source.size > IMAGE_EDIT_MAX_SOURCE_BYTES ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(data.source.type)) {
      throw new ImageEditingError('invalid-source', 'The local image editing request is invalid.');
    }
    validateImageEditSourceDimensions(data.sourceWidth, data.sourceHeight);
    const recipe = normalizeImageEdits(data.recipe);
    const plan = imageEditingRenderPlan(data.sourceWidth, data.sourceHeight, recipe, data.previewMaxEdge, data.perspective);
    if (typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function' ||
        typeof OffscreenCanvas.prototype.convertToBlob !== 'function') {
      scope.postMessage({ kind: 'image-edit/1', status: 'unsupported' });
      return;
    }
    canvas = new OffscreenCanvas(plan.width, plan.height);
    const context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
    if (!context) {
      scope.postMessage({ kind: 'image-edit/1', status: 'unsupported' });
      return;
    }
    try { bitmap = await createImageBitmap(data.source, { imageOrientation: 'from-image' }); }
    catch { throw new ImageEditingError('decode-failed', 'The browser could not decode this image.'); }
    if (bitmap.width !== data.sourceWidth || bitmap.height !== data.sourceHeight) {
      throw new ImageEditingError('decode-failed', 'The decoded image dimensions or EXIF orientation differ from the source header.');
    }
    await paintImageEditingCanvas(context, bitmap, recipe, plan);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    await validateImageEditingOutput(blob, plan.width, plan.height);
    scope.postMessage({ kind: 'image-edit/1', status: 'completed', blob,
      width: plan.width, height: plan.height, sourceWidth: bitmap.width, sourceHeight: bitmap.height });
  } catch (error) {
    const failure = error instanceof ImageEditingError ? error
      : new ImageEditingError('render-failed', 'The browser could not render the image edit.');
    scope.postMessage({ kind: 'image-edit/1', status: 'failed', code: failure.code, message: failure.message });
  } finally {
    bitmap?.close();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
};
