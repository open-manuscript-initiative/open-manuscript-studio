import { IMAGE_EDIT_MAX_OUTPUT_EDGE, IMAGE_EDIT_MAX_OUTPUT_PIXELS, type ImageEditDimensions } from './imageEditing';

export function exceedsImageLimits({ width, height }: { width: number; height: number }) {
  return Math.max(width, height) > IMAGE_EDIT_MAX_OUTPUT_EDGE || width * height > IMAGE_EDIT_MAX_OUTPUT_PIXELS;
}

/** Find the last legal integer width using the same rounding as imageEditDimensions.
 * A square-root estimate alone can be one pixel over the limit. */
export function largestRasterOutput({ rotatedWidth, rotatedHeight }: ImageEditDimensions) {
  const size = (width: number) => ({ width, height: Math.max(1, Math.round(rotatedHeight * width / rotatedWidth)) });
  let low = 1, high = Math.min(IMAGE_EDIT_MAX_OUTPUT_EDGE, rotatedWidth);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (exceedsImageLimits(size(mid))) high = mid - 1;
    else low = mid;
  }
  return exceedsImageLimits(size(low)) ? undefined : size(low);
}

export function printAdvice(width: number, ppi: number, target: number) {
  return {
    low: ppi + 1e-8 < target,
    maxWidthMm: width * 25.4 / target,
    requiredPixels: Math.ceil(width * target / ppi - 1e-8),
  };
}
