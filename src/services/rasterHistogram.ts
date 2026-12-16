import { rasterHistogram, type RasterHistogram } from '../model/rasterHistogram';
import { ImageEditingError } from '../model/imageEditing';

/** Only analyze the renderer's bounded, local PNG preview. Do not decode a
 * full-resolution original or a user-supplied SVG in this diagnostic. */
export async function analyzeRasterPreview(blob: Blob, maxEdge: number, signal: AbortSignal): Promise<RasterHistogram> {
  signal.throwIfAborted();
  if (blob.type !== 'image/png') throw new ImageEditingError('render-failed', 'Unexpected raster histogram preview.');
  const url = URL.createObjectURL(blob);
  const image = new Image();
  const canvas = document.createElement('canvas');
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    if (image.naturalWidth < 1 || image.naturalHeight < 1 ||
        image.naturalWidth > maxEdge || image.naturalHeight > maxEdge) {
      throw new ImageEditingError('render-failed', 'Unexpected raster histogram preview.');
    }
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new ImageEditingError('unsupported-browser', 'Cannot inspect preview pixels.');
    context.drawImage(image, 0, 0);
    return rasterHistogram(context.getImageData(0, 0, canvas.width, canvas.height).data);
  } finally {
    canvas.width = canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}
