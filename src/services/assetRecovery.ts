import type { OmiManuscript } from '../types/omi';
import { inspectAssetPayload, restoreAssetPayloadIfUnchanged } from './assetRepository';
import { collectContainerAssets, matchesAssetPayload } from './containerAssets';
import { captureDocumentScope } from './documentScope';
import { readInlineImageAsset } from './imageAssetPortability';
import { inspectOmiContainer } from './omiContainerImport';

interface ManuscriptAssetIdentity {
  id: string;
  fileName: string;
}

export interface MissingManuscriptAsset extends ManuscriptAssetIdentity {
  reason: 'missing' | 'corrupt' | 'metadata-missing' | 'unreadable';
}

export async function inspectManuscriptAssets(manuscript: OmiManuscript) {
  const checkAccount = captureDocumentScope();
  const { assetMap, ids } = collectContainerAssets(manuscript);
  const missing: MissingManuscriptAsset[] = [];
  const memoryOnly: ManuscriptAssetIdentity[] = [];
  for (const id of ids) {
    checkAccount();
    const asset = assetMap.get(id);
    if (!asset) {
      missing.push({ id, fileName: id, reason: 'metadata-missing' });
      continue;
    }
    const fileName = asset.originalFileName || asset.fileName;
    let payload;
    try {
      payload = await inspectAssetPayload(manuscript.id, id);
    } catch {
      // A read failure is not proof that existing data can be replaced.
      missing.push({ id, fileName, reason: 'unreadable' });
      continue;
    }
    const bytes = payload?.bytes ?? readInlineImageAsset(manuscript, asset);
    if (!bytes) {
      missing.push({ id, fileName, reason: 'missing' });
    } else if (!await matchesAssetPayload(asset, bytes)) {
      missing.push({ id, fileName, reason: 'corrupt' });
    } else if (payload?.storage === 'memory-only') {
      memoryOnly.push({ id, fileName });
    }
  }
  checkAccount();
  return { missing, memoryOnly };
}

export async function inspectMissingManuscriptAssets(
  manuscript: OmiManuscript,
): Promise<MissingManuscriptAsset[]> {
  return (await inspectManuscriptAssets(manuscript)).missing;
}

/**
 * Only restore byte-identical assets from an independently verified OMI package.
 * Do not replace the manuscript, revision history, or valid local payloads.
 */
export async function restoreMissingAssetsFromVerifiedPackage(
  manuscript: OmiManuscript,
  packageBytes: Uint8Array,
): Promise<number> {
  const checkAccount = captureDocumentScope();
  const plan = await inspectOmiContainer(packageBytes);
  checkAccount();
  if (!plan.validForImport || !plan.manuscript || plan.manuscript.id !== manuscript.id) {
    throw new Error('The recovery package is invalid or belongs to another manuscript.');
  }
  const candidates = new Map(plan.assets.map((asset) => [asset.metadata.id, asset]));
  const { assetMap, ids } = collectContainerAssets(manuscript);
  let restored = 0;
  for (const id of ids) {
    checkAccount();
    const expected = assetMap.get(id);
    const candidate = candidates.get(id);
    if (!expected || !candidate || expected.mediaType !== candidate.metadata.mediaType ||
        !await matchesAssetPayload(expected, candidate.bytes)) continue;
    let payload;
    try {
      payload = await inspectAssetPayload(manuscript.id, id);
    } catch { continue; } // unreadable is not permission to overwrite
    checkAccount();
    const observed = payload?.bytes;
    const available = observed ?? readInlineImageAsset(manuscript, expected);
    if (available && await matchesAssetPayload(expected, available)) continue;
    checkAccount();
    if (await restoreAssetPayloadIfUnchanged(manuscript.id, id, observed, candidate.bytes)) restored++;
  }
  checkAccount();
  return restored;
}
