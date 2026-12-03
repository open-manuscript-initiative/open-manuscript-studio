import type { OmiImageBlockData } from '../types/omi';
import { getAssetPayload } from './assetRepository';
import { imageSize, type RasterSize } from './screenImageRendition';

export type FrameImageEvidence =
  | { status: 'measured'; pixels: RasterSize; orientationUncertain: boolean }
  | { status: 'missing' | 'unavailable' | 'unmeasured' | 'vector' };
const HEADER_BUDGET = 1024 * 1024;

/** Read local original bytes, not browser-resampled preview images. No external
 * fetches, image decoding or persistent changes. Header evidence is not proof
 * that the complete image is decodable. */
export async function inspectFrameImage(manuscriptId: string, visual: OmiImageBlockData,
  readAsset = getAssetPayload): Promise<FrameImageEvidence> {
  const mime = visual.mediaType.toLowerCase();
  let bytes: Uint8Array | undefined;
  if (visual.assetId) {
    try { bytes = await readAsset(manuscriptId, visual.assetId); }
    catch { return { status: 'unavailable' }; }
    if (!bytes?.length) return { status: 'missing' };
  } else {
    if (!visual.src.trim()) return { status: 'missing' };
    if (mime === 'image/svg+xml' && /^data:image\/svg\+xml[;,]/i.test(visual.src)) return { status: 'vector' };
    const prefix = /^data:image\/(?:png|jpeg|webp);base64,/i.exec(visual.src);
    if (!prefix) return { status: 'unmeasured' };
    try {
      // Only decode a bounded prefix. Do not copy multi-megabyte strings.
      const end = prefix[0].length + Math.floor(HEADER_BUDGET / 3) * 4;
      const decoded = atob(visual.src.slice(prefix[0].length, end));
      bytes = Uint8Array.from(decoded, char => char.charCodeAt(0));
    } catch { return { status: 'unavailable' }; }
  }
  if (mime === 'image/svg+xml') return { status: 'vector' };
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime)) return { status: 'unmeasured' };
  const header = bytes.subarray(0, HEADER_BUDGET);
  // Keep the declared MIME and recognized signature consistent.
  const signature = mime === 'image/png' ? header[0] === 137 && header[1] === 80 && header[2] === 78 && header[3] === 71
    : mime === 'image/jpeg' ? header[0] === 255 && header[1] === 216
      : header.length >= 12 && String.fromCharCode(...header.subarray(0,4)) === 'RIFF' && String.fromCharCode(...header.subarray(8,12)) === 'WEBP';
  if (!signature) return { status: 'unmeasured' };
  let pixels: RasterSize | undefined;
  try { pixels = imageSize(header); } catch { return { status: 'unmeasured' }; }
  if (!pixels || !Number.isSafeInteger(pixels.width) || !Number.isSafeInteger(pixels.height) ||
      pixels.width <= 0 || pixels.height <= 0) return { status: 'unmeasured' };
  // EXIF orientation is not parsed. JPEG/WebP and PNG eXIf may swap axes;
  // the geometry estimate evaluates both orientations conservatively.
  return { status: 'measured', pixels, orientationUncertain: true };
}
