import { captureDocumentScope } from './documentScope';
import { isLatexArchive, unpackLatex } from './latexArchive';
import { parseOmiJson } from './omiPortableFormat';
import { inspectOmiContainer, MAX_OMI_IMPORT_BYTES } from './omiContainerImport';
import { putAssetPayload } from './assetRepository';
import { readInlineImageAsset } from './imageAssetPortability';
import { MAX_CONTAINER_ASSET_BYTES, sha256Hex } from '../model/assets';
import { assertNoInvalidRevisionStateDigests } from '../model/revisionIntegrity';
import type { OmiManuscript } from '../types/omi';
import { inspectSvgImage } from './svgImageEditing';

/** All local open surfaces use the same content checks, independent of MIME/name. */
export async function readLocalManuscriptBytes(bytes: Uint8Array, admit?: (manuscript: OmiManuscript) => void): Promise<{
  manuscript: OmiManuscript;
  isContainer: boolean;
}> {
  const checkAccount = captureDocumentScope();
  if (bytes.byteLength === 0) throw new Error('The selected file is empty (0 bytes). Save a new copy from the original document.');
  if (bytes.byteLength > MAX_OMI_IMPORT_BYTES) throw new Error('The selected file exceeds the OMI import size limit.');
  if (isLatexArchive(bytes)) {
    const archive = await unpackLatex(bytes);
    if (archive.edited) throw Error('The LaTeX source has edits. Open the original manuscript and review the file in LaTeX source.');
    bytes = archive.bytes;
  }
  const isContainer = bytes.length >= 4
    && bytes[0] === 0x50 && bytes[1] === 0x4b
    && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (!isContainer) {
    const manuscript = parseOmiJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    assertNoInvalidRevisionStateDigests(manuscript);
    // Portable JSON can carry an edited image and its original without an
    // existing device cache. Validate the entire incoming set before touching
    // an existing document's cache, even when identities are reused by a file.
    const restored: { id: string; bytes: Uint8Array }[] = [];
    let restoredBytes = 0;
    for (const asset of manuscript.assets ?? []) {
      const payload = readInlineImageAsset(manuscript, asset);
      if (!payload) continue;
      restoredBytes += payload.length;
      if (restoredBytes > MAX_CONTAINER_ASSET_BYTES) throw new Error('Embedded images exceed the 100 MiB restoration limit.');
      if (payload.length !== asset.size || asset.checksum?.algorithm !== 'sha256' ||
          asset.checksum.scope !== 'raw-bytes' || await sha256Hex(payload) !== asset.checksum.value.toLowerCase()) {
        throw new Error(`Embedded image ${asset.id} does not match its recorded size or checksum.`);
      }
      if (asset.mediaType === 'image/svg+xml') inspectSvgImage(payload);
      restored.push({ id: asset.id, bytes: payload });
    }
    admit?.(manuscript);
    for (const payload of restored) {
      checkAccount();
      await putAssetPayload(manuscript.id, payload.id, payload.bytes);
    }
    checkAccount();
    return { manuscript, isContainer };
  }
  const plan = await inspectOmiContainer(bytes);
  if (!plan.validForImport || !plan.manuscript) {
    throw new Error(plan.diagnostics.filter((item) => item.severity === 'error')
      .map((item) => item.message).join(' ') || 'The selected OMI container failed integrity validation.');
  }
  admit?.(plan.manuscript);
  for (const asset of plan.assets) {
    checkAccount();
    await putAssetPayload(plan.manuscript.id, asset.metadata.id, asset.bytes);
  }
  checkAccount();
  return { manuscript: plan.manuscript, isContainer };
}
