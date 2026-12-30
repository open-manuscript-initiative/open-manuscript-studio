import { collectReferencedManuscriptAssetIds, sha256Hex } from '../model/assets';
import type { OmiAsset } from '../types/assets';
import type { OmiManuscript } from '../types/omi';

/** The portable container preserves all declared attachments, including
 * uncited ones. Keep references first, even if their metadata is missing. */
export function collectContainerAssets(manuscript: OmiManuscript) {
  const assetMap = new Map((manuscript.assets ?? []).map(asset => [asset.id, asset]));
  const referenced = collectReferencedManuscriptAssetIds(manuscript);
  const ids = new Set([...referenced, ...assetMap.keys()]);
  return { assetMap, referenced, ids };
}

export async function matchesAssetPayload(asset: OmiAsset, bytes: Uint8Array): Promise<boolean> {
  return bytes.byteLength === asset.size && asset.checksum?.algorithm === 'sha256'
    && asset.checksum.scope === 'raw-bytes' && typeof asset.checksum.value === 'string'
    && await sha256Hex(bytes) === asset.checksum.value.toLowerCase();
}
