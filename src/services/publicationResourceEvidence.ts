import { MAX_CONTAINER_ASSET_BYTES, sha256Hex } from '../model/assets';
import type { OmiAsset } from '../types/assets';
import { getAssetPayload } from './assetRepository';
import { inspectRasterHeader, RASTER_HEADER_BUDGET, type RasterHeaderEvidence } from './rasterHeaderEvidence';
import { imageSize, type RasterSize } from './screenImageRendition';

export type LocalResourceEvidence =
  | { status: 'missing' | 'error' }
  | { status: 'verified' | 'mismatch' | 'unverified'; bytes: number; sha256: string;
      raster?: RasterHeaderEvidence; pixels?: RasterSize; mediaTypeMismatch: boolean };

/** Check the actual original payload, not the editor's screen rendition.
 * No uploads, persistent changes, pixel decoding or ICC interpretation. */
export async function inspectLocalPublicationAsset(
  manuscriptId: string,
  assetId: string,
  asset?: OmiAsset,
  readAsset: typeof getAssetPayload = getAssetPayload,
): Promise<LocalResourceEvidence> {
  try {
    const bytes = await readAsset(manuscriptId, assetId);
    if (!bytes) return { status: 'missing' };
    if (bytes.byteLength > MAX_CONTAINER_ASSET_BYTES) return { status: 'error' };
    const digest = await sha256Hex(bytes);
    const status = !asset ? 'unverified'
      : asset.id === assetId && asset.size === bytes.byteLength &&
        asset.checksum?.algorithm === 'sha256' && asset.checksum.scope === 'raw-bytes' &&
        asset.checksum.value?.toLowerCase() === digest ? 'verified' : 'mismatch';
    const raster = inspectRasterHeader(bytes);
    const pixels = raster ? imageSize(bytes.subarray(0, RASTER_HEADER_BUDGET)) : undefined;
    const declared = asset?.mediaType.toLowerCase();
    const mediaTypeMismatch = Boolean(declared &&
      (raster ? raster.mediaType !== declared :
        ['image/png', 'image/jpeg', 'image/webp'].includes(declared)));
    return { status, bytes: bytes.byteLength, sha256: digest, raster, pixels, mediaTypeMismatch };
  } catch {
    return { status: 'error' };
  }
}
