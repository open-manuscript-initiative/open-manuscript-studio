import { scanSurface, type ScanCorners } from '../model/scanCorrection';
import { paintScan } from './scanProjection';
import {
  applyImageEditTones, hasImageEditTones, validateImageEditSourceDimensions, imageEditDimensions, normalizeImageEdits,
  ImageEditingError, IMAGE_EDIT_MAX_OUTPUT_BYTES, IMAGE_EDIT_MAX_OUTPUT_EDGE,
  IMAGE_EDIT_MAX_OUTPUT_PIXELS, IMAGE_EDIT_MAX_PREVIEW_EDGE,
  type ImageEditDimensions, type ImageEditRecipe, type ImageEditingErrorCode,
} from '../model/imageEditing';

export const IMAGE_EDIT_WORKER_TIMEOUT_MS = 30_000;

export interface ImageEditingWorkerRequest {
  kind: 'image-edit/1';
  source: Blob;
  /** Measured dimensions after the source's EXIF orientation. */
  sourceWidth: number;
  sourceHeight: number;
  recipe: ImageEditRecipe;
  perspective?: ScanCorners;
  previewMaxEdge?: number;
}

export type ImageEditingWorkerReply =
  | { kind: 'image-edit/1'; status: 'completed'; blob: Blob; width: number; height: number; sourceWidth: number; sourceHeight: number }
  | { kind: 'image-edit/1'; status: 'unsupported' }
  | { kind: 'image-edit/1'; status: 'failed'; code: ImageEditingErrorCode; message: string };

const ERROR_CODES: readonly ImageEditingErrorCode[] = [
  'invalid-recipe', 'invalid-state', 'invalid-source', 'unsupported-source', 'source-limit',
  'output-limit', 'decode-failed', 'render-failed', 'cancelled', 'timeout', 'busy', 'unsupported-browser',
  'source-unavailable', 'source-mismatch', 'unsupported-format', 'stale-session', 'geometry-locked',
];

export function decodeImageEditingWorkerReply(value: unknown): ImageEditingWorkerReply | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const reply = value as Partial<ImageEditingWorkerReply>;
  if (reply.kind !== 'image-edit/1') return undefined;
  if (reply.status === 'unsupported') return { kind: 'image-edit/1', status: 'unsupported' };
  if (reply.status === 'failed') {
    if (!ERROR_CODES.includes(reply.code!) || typeof reply.message !== 'string' || reply.message.length > 500) return undefined;
    return reply as ImageEditingWorkerReply;
  }
  if (reply.status !== 'completed' || !(reply.blob instanceof Blob) || reply.blob.type !== 'image/png' ||
      !reply.blob.size || reply.blob.size > IMAGE_EDIT_MAX_OUTPUT_BYTES ||
      ![reply.width, reply.height, reply.sourceWidth, reply.sourceHeight].every(n => Number.isSafeInteger(n) && n! > 0) ||
      reply.width! > IMAGE_EDIT_MAX_OUTPUT_EDGE || reply.height! > IMAGE_EDIT_MAX_OUTPUT_EDGE ||
      reply.width! * reply.height! > IMAGE_EDIT_MAX_OUTPUT_PIXELS) return undefined;
  return reply as ImageEditingWorkerReply;
}

export interface ImageEditingRenderPlan {
  width: number;
  height: number;
  geometry: ImageEditDimensions;
  page?: { source: { width: number; height: number }; corners: ScanCorners; width: number; height: number };
}

export function scanRenderPage(sourceWidth: number, sourceHeight: number, perspective?: ScanCorners) {
  const source = { width: sourceWidth, height: sourceHeight };
  let page: ImageEditingRenderPlan['page'];
  if (perspective !== undefined) {
    validateImageEditSourceDimensions(sourceWidth, sourceHeight);
    try { page = { source, corners: perspective, ...scanSurface(source, perspective) }; }
    catch { throw new ImageEditingError('invalid-recipe', 'Invalid scan corners.'); }
  }
  return page;
}

export function imageEditingRenderPlan(sourceWidth: number, sourceHeight: number,
  recipe: ImageEditRecipe, previewMaxEdge?: number, perspective?: ScanCorners): ImageEditingRenderPlan {
  const page = scanRenderPage(sourceWidth, sourceHeight, perspective);
  const geometry = imageEditDimensions(page?.width ?? sourceWidth, page?.height ?? sourceHeight, recipe);
  let width = geometry.width, height = geometry.height;
  if (previewMaxEdge !== undefined) {
    if (!Number.isSafeInteger(previewMaxEdge) || previewMaxEdge < 1 || previewMaxEdge > IMAGE_EDIT_MAX_PREVIEW_EDGE) {
      throw new ImageEditingError('invalid-recipe', `Preview size must be a whole number between 1 and ${IMAGE_EDIT_MAX_PREVIEW_EDGE}.`);
    }
    const scale = Math.min(1, previewMaxEdge / Math.max(width, height));
    width = Math.max(1, Math.floor(width * scale));
    height = Math.max(1, Math.floor(height * scale));
  }
  if (width > IMAGE_EDIT_MAX_OUTPUT_EDGE || height > IMAGE_EDIT_MAX_OUTPUT_EDGE || width * height > IMAGE_EDIT_MAX_OUTPUT_PIXELS) {
    throw new ImageEditingError('output-limit', 'The edited image exceeds 16 megapixels or 16,384 pixels on one side. Choose a smaller output width.');
  }
  return { width, height, geometry, ...(page && { page }) };
}

/** Shared drawing order keeps worker and compatibility output identical. The
 * optional checkpoint yields between tone chunks on the UI thread. */
export async function paintImageEditingCanvas(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  source: CanvasImageSource,
  edits: ImageEditRecipe,
  plan: ImageEditingRenderPlan,
  checkpoint?: () => Promise<void>,
  detail?: { x: number; y: number; before: CanvasRenderingContext2D; after: CanvasRenderingContext2D },
): Promise<void> {
  const recipe = normalizeImageEdits(edits);
  const { crop, rotatedWidth, rotatedHeight } = plan.geometry;
  // The destination canvas clips to a bounded output tile. Translate in
  // output pixels before the common crop / rotation / resize transform.
  const width = detail ? context.canvas.width : plan.width;
  const height = detail ? context.canvas.height : plan.height;
  if (plan.page) {
    await paintScan(context, source, recipe, plan, checkpoint, detail);
  } else {
    context.save();
    try {
      if (detail) context.translate(-detail.x, -detail.y);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.scale(plan.width / rotatedWidth, plan.height / rotatedHeight);
      context.translate(rotatedWidth / 2, rotatedHeight / 2);
      context.rotate(recipe.rotation * Math.PI / 180);
      context.scale(recipe.flipX ? -1 : 1, recipe.flipY ? -1 : 1);
      context.drawImage(source, crop.x, crop.y, crop.width, crop.height,
        -crop.width / 2, -crop.height / 2, crop.width, crop.height);
    } finally { context.restore(); }
  }
  const pixels = hasImageEditTones(recipe) ? context.getImageData(0, 0, width, height) : undefined;
  // A chunk is 262,144 pixels (~1 MiB); cancellation is checked between chunks.
  for (let offset = 0; pixels && offset < pixels.data.length; offset += 1_048_576) {
    applyImageEditTones(pixels.data.subarray(offset, Math.min(offset + 1_048_576, pixels.data.length)), recipe);
    if (checkpoint) await checkpoint();
  }
  if (detail) {
    // Publish both halves together. A cancelled pan cannot show uncorrected
    // pixels on the edited side, or compare tiles from different positions.
    for (const target of [detail.before, detail.after]) {
      target.canvas.width = width;
      target.canvas.height = height;
    }
    detail.before.drawImage(context.canvas, 0, 0);
    if (!pixels) detail.after.drawImage(context.canvas, 0, 0);
  }
  if (pixels) (detail?.after ?? context).putImageData(pixels, 0, 0);
}

/** PNG encoding is checked without a second pixel decode. */
export async function validateImageEditingOutput(blob: Blob, width: number, height: number): Promise<void> {
  if (!blob.size || blob.type !== 'image/png') throw new ImageEditingError('render-failed', 'The image encoder did not produce a PNG.');
  if (blob.size > IMAGE_EDIT_MAX_OUTPUT_BYTES) throw new ImageEditingError('output-limit', 'The edited PNG exceeds 25 MiB. Choose a smaller output width.');
  const header = new Uint8Array(await blob.slice(0, 24).arrayBuffer());
  if (header.length !== 24 || ![137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => header[i] === n) ||
      header[12] !== 73 || header[13] !== 72 || header[14] !== 68 || header[15] !== 82) {
    throw new ImageEditingError('render-failed', 'The encoded image has an invalid PNG header.');
  }
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (view.getUint32(16) !== width || view.getUint32(20) !== height) {
    throw new ImageEditingError('render-failed', 'The encoded image dimensions do not match the requested edit.');
  }
}
