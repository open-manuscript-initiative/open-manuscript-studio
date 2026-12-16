import { scanSurface, type ScanCorners } from '../model/scanCorrection';
import { isExplicitAcceptanceMutationBlocked } from '../editor/publicationEditorActivity';
import { createAssetMetadata, decodeDataUrl, sha256Hex } from '../model/assets';
import {
  DEFAULT_IMAGE_EDITS, IMAGE_EDIT_MAX_SOURCE_BYTES, ImageEditingError,
  hasImageEdits, normalizeImageEditingState, normalizeImageEdits, sameImageEditGeometry,
  type VectorArtboard, type ImageEditRecipe, type ImageEditingState,
} from '../model/imageEditing';
import { findManuscriptBlock, mapManuscriptBlocks } from '../model/manuscriptTreeTraversal';
import { readSwatches, sameSwatches, type Swatches } from '../model/publicationSwatches';
import { savePublicationSwatches, swatchChange } from './publicationSwatchActions';
import { extractManuscriptState } from '../model/versioning';
import { normalizeWordPictureLayout } from '../model/wordPictureLayout';
import { stagePendingChanges } from '../model/workingState';
import { deleteAssetPayload, getAssetPayload, putAssetPayload } from '../services/assetRepository';
import { renderEditedImage } from '../services/imageEditing';
import { inspectEditableSvg, inspectSvgImage, type SvgImageInfo } from '../services/svgImageEditing';
import type { OmiAsset } from '../types/assets';
import type { OmiImageBlockData } from '../types/omi';
import { useStudioStore } from './useStudioStore';

export interface ImageEditingSession {
  manuscriptId: string;
  swatches: Swatches | null;
  blockId: string;
  visual: OmiImageBlockData;
  sourceBytes: Uint8Array;
  sourceMediaType: string;
  sourceWidth: number;
  sourceHeight: number;
  originalPreview: Blob;
  recipe: ImageEditRecipe;
  perspective?: ScanCorners;
  geometryLocked: boolean;
  canRestore: boolean;
  sourceAsset: OmiAsset;
  sourceWasRegistered: boolean;
  source: ImageEditingState['source'];
  /** Editable artwork before whole-image operations; separate from its immutable original. */
  vectorSvg?: string;
  artboard?: VectorArtboard;
  originalVectorSvg?: string;
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

export { assertCurrent as assertImageEditingSessionCurrent };

function assertCurrent(session: Pick<ImageEditingSession,
  'manuscriptId' | 'blockId' | 'visual'> & Partial<Pick<ImageEditingSession, 'sourceAsset' | 'sourceWasRegistered'>>): void {
  const state = useStudioStore.getState();
  const current = findManuscriptBlock(state.manuscript.sections, session.blockId)?.block.visual;
  if (!state.hasOpenDocument || state.manuscript.id !== session.manuscriptId ||
      isExplicitAcceptanceMutationBlocked(session.manuscriptId) || !same(current, session.visual) ||
      (session.sourceWasRegistered && !same(
        state.manuscript.assets?.find(asset => asset.id === session.sourceAsset?.id), session.sourceAsset))) {
    throw new ImageEditingError('stale-session', 'The image or active manuscript changed. Reopen the image editor.');
  }
}

function embeddedBytes(src: string, mediaType: string): Uint8Array | undefined {
  if (src.length > Math.ceil(IMAGE_EDIT_MAX_SOURCE_BYTES / 3) * 4 + 128) {
    throw new ImageEditingError('source-limit', 'The source image exceeds the editing size limit.');
  }
  const decoded = decodeDataUrl(src);
  return decoded?.mediaType === mediaType ? decoded.bytes : undefined;
}

async function verifiedBytes(manuscriptId: string, asset: OmiAsset, fallback = ''): Promise<Uint8Array> {
  if (!Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > IMAGE_EDIT_MAX_SOURCE_BYTES) {
    throw new ImageEditingError('source-limit', 'The source image exceeds the editing size limit.');
  }
  // A corrupt local payload must never be silently replaced by its fallback.
  const bytes = await getAssetPayload(manuscriptId, asset.id) ?? embeddedBytes(fallback, asset.mediaType);
  if (!bytes) throw new ImageEditingError('source-unavailable', 'The original image is not available on this device.');
  if (bytes.length !== asset.size || asset.checksum?.algorithm !== 'sha256' ||
      asset.checksum.scope !== 'raw-bytes' || await sha256Hex(bytes) !== asset.checksum.value.toLowerCase()) {
    throw new ImageEditingError('source-mismatch', 'The source image does not match its recorded checksum.');
  }
  return bytes;
}

function dataUrl(bytes: Uint8Array, mediaType: string): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return `data:${mediaType};base64,${btoa(binary)}`;
}

/** Read an immutable draft source; opening/cancelling does not attach assets. */
export async function loadImageEditingSession(blockId: string, signal?: AbortSignal): Promise<ImageEditingSession> {
  signal?.throwIfAborted();
  const manuscript = useStudioStore.getState().manuscript;
  const image = findManuscriptBlock(manuscript.sections, blockId)?.block.visual;
  if (image?.kind !== 'image' || image.researchNetwork) {
    throw new ImageEditingError('unsupported-format', 'Open this figure in its specialized editor.');
  }
  const visual = structuredClone(image);
  const expected = { manuscriptId: manuscript.id, blockId, visual };
  assertCurrent(expected);
  let previousVector: SvgImageInfo | undefined;
  const previous = visual.imageEditing ? normalizeImageEditingState(visual.imageEditing, (svg, original) => {
    previousVector = inspectEditableSvg(svg, original);
    return previousVector;
  }) : undefined;
  if (previous && previous.renderedAssetId !== visual.assetId) {
    throw new ImageEditingError('source-mismatch', 'The edited image does not match its source profile.');
  }
  const mime = previous?.source.mediaType ?? visual.mediaType;
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(mime) || visual.wordPicture?.originalRaster) {
    throw new ImageEditingError('unsupported-format', 'Image editing supports local PNG, JPEG, WebP and SVG images.');
  }
  const sourceId = previous?.source.assetId ?? visual.assetId;
  let asset = sourceId ? manuscript.assets?.find(candidate => candidate.id === sourceId) : undefined;
  const sourceWasRegistered = Boolean(asset);
  let bytes: Uint8Array;
  if (sourceId) {
    if (!asset || asset.mediaType !== mime) {
      throw new ImageEditingError('source-unavailable', 'The original image metadata is unavailable.');
    }
    asset = structuredClone(asset);
    bytes = await verifiedBytes(manuscript.id, asset, previous?.source.dataUrl ?? visual.src);
  } else {
    bytes = embeddedBytes(visual.src, mime) ?? new Uint8Array();
    if (!bytes.length) throw new ImageEditingError('source-unavailable', 'Import the image file before editing it.');
    asset = await createAssetMetadata(bytes, { mediaType: mime, fileName: visual.fileName,
      originalFileName: visual.fileName, provenance: visual.provenance });
  }
  signal?.throwIfAborted();
  assertCurrent(expected);
  const preview = await renderEditedImage(bytes, mime, DEFAULT_IMAGE_EDITS,
    { previewMaxEdge: 1200, signal });
  signal?.throwIfAborted();
  assertCurrent(expected);
  if (previous && (previous.source.width !== preview.sourceWidth || previous.source.height !== preview.sourceHeight)) {
    throw new ImageEditingError('source-mismatch', 'The original image dimensions changed.');
  }
  const wordPicture = normalizeWordPictureLayout(visual.wordPicture);
  const wordCrop = !previous && wordPicture?.crop;
  const recipe = previous?.recipe ?? normalizeImageEdits(wordCrop ? {
    crop: { x: wordCrop.l / 100000, y: wordCrop.t / 100000,
      width: 1 - (wordCrop.l + wordCrop.r) / 100000,
      height: 1 - (wordCrop.t + wordCrop.b) / 100000 },
  } : DEFAULT_IMAGE_EDITS);
  const geometryLocked = Boolean(visual.textBoxes?.length);
  if (geometryLocked && wordCrop && Object.values(wordCrop).some(Boolean)) {
    throw new ImageEditingError('unsupported-format', 'This imported figure has linked crop and label geometry.');
  }
  const source: ImageEditingState['source'] = previous?.source ?? {
    assetId: asset!.id, mediaType: mime as ImageEditingState['source']['mediaType'],
    fileName: visual.fileName ?? asset!.fileName,
    width: preview.sourceWidth, height: preview.sourceHeight,
    ...(visual.width ? { displayWidth: visual.width } : {}),
    ...(visual.height ? { displayHeight: visual.height } : {}),
    ...(wordPicture ? { wordPicture } : {}),
  };
  const session: ImageEditingSession = { ...expected, swatches: readSwatches(manuscript), sourceBytes: bytes, sourceMediaType: mime,
    sourceWidth: preview.sourceWidth, sourceHeight: preview.sourceHeight, originalPreview: preview.blob,
    recipe, perspective: previous?.perspective, geometryLocked, canRestore: Boolean(previous) &&
      (!geometryLocked || (!previous?.perspective && sameImageEditGeometry(recipe, DEFAULT_IMAGE_EDITS))),
    sourceAsset: asset!, sourceWasRegistered, source };
  if (mime === 'image/svg+xml') {
    session.originalVectorSvg = inspectSvgImage(bytes).svg;
  }
  session.vectorSvg = previousVector?.svg ?? session.originalVectorSvg;
  if (previousVector) session.artboard = { width: previousVector.width, height: previousVector.height };
  if (geometryLocked && session.vectorSvg !== session.originalVectorSvg) session.canRestore = false;
  assertCurrent(session);
  return session;
}

function commitImage(session: ImageEditingSession, visual: OmiImageBlockData, additions: OmiAsset[], swatches?: Swatches): void {
  assertCurrent(session);
  let committed = false;
  useStudioStore.setState(state => {
    assertCurrent(session);
    const located = findManuscriptBlock(state.manuscript.sections, session.blockId)!;
    const palette = swatches && swatchChange(state.manuscript, session.swatches, swatches);
    const nextBlock = { ...located.block, visual };
    const timestamp = new Date().toISOString();
    const assets = [...(state.manuscript.assets ?? [])];
    const attached = additions.filter(asset => !assets.some(existing => existing.id === asset.id));
    assets.push(...attached);
    const pendingChangeSet = stagePendingChanges(state.pendingChangeSet, {
      baseRevisionId: state.manuscript.headRevisionId,
      summary: visual.imageEditing ? 'Edited image with preserved original' : 'Restored original image',
      events: [
        ...(palette ? [palette.event] : []),
        ...attached.map(asset => ({ operation: 'asset.attach' as never,
          targetId: asset.id, path: '/assets/-', nextValue: asset })),
        { operation: 'block.update' as never, targetId: session.blockId,
          path: `/sections/${located.section.id}/blocks/${session.blockId}`,
          previousValue: located.block, nextValue: nextBlock },
      ], timestamp,
    });
    committed = true;
    return { manuscript: { ...state.manuscript, ...extractManuscriptState(state.manuscript), assets,
      ...(palette ? { extensions: palette.extensions } : {}),
      sections: mapManuscriptBlocks(state.manuscript.sections, block => block.id === session.blockId ? nextBlock : block),
      updatedAt: timestamp }, pendingChangeSet };
  });
  if (!committed) throw new ImageEditingError('stale-session', 'The image could not be updated.');
  // A completed dialog operation is one checkpoint, including both asset records.
  useStudioStore.getState().checkpoint('manual');
}

export async function applyImageEditingSession(session: ImageEditingSession, input: ImageEditRecipe,
  signal?: AbortSignal, vectorSvg?: string | null, swatches?: Swatches,
  corners: ScanCorners | null | undefined = session.perspective): Promise<void> {
  const perspective = corners === null ? undefined : structuredClone(corners);
  const pageChanged = !same(perspective, session.perspective);
  if (perspective && session.sourceMediaType === 'image/svg+xml') {
    throw new ImageEditingError('invalid-recipe', 'Only a raster can be rectified.');
  }
  const recipe = normalizeImageEdits(input);
  signal?.throwIfAborted();
  assertCurrent(session);
  if (session.geometryLocked && (pageChanged || !sameImageEditGeometry(recipe, session.recipe))) {
    throw new ImageEditingError('geometry-locked', 'Keep the geometry of editable labels unchanged.');
  }
  // Resetting the editing recipe must show the uncropped source. Restoring a
  // Word import's original placement is a separate action that restores its crop.
  const importedCrop = Object.values(session.source.wordPicture?.crop ?? {}).some(Boolean);
  // An omitted argument preserves the current draft. Null explicitly resets
  // artwork to its original, including dropping a raster-backed vector trace.
  const requestedArtwork = vectorSvg === null ? session.originalVectorSvg
    : vectorSvg ?? session.vectorSvg ?? session.originalVectorSvg;
  const page = scanSurface(session.source, perspective);
  const board = requestedArtwork === undefined ? undefined : inspectEditableSvg(requestedArtwork, page);
  const vectorArtwork = board?.svg;
  if (recipe.tone && (vectorArtwork !== undefined || session.sourceMediaType === 'image/svg+xml')) {
    throw new ImageEditingError('invalid-recipe', 'Advanced raster tone controls do not apply to SVG.');
  }
  const resized = (board?.width ?? page.width) !== (session.artboard?.width ?? page.width)
    || (board?.height ?? page.height) !== (session.artboard?.height ?? page.height);
  const geometryChanged = resized || pageChanged || !sameImageEditGeometry(recipe, session.recipe);
  if (session.geometryLocked && (resized || vectorArtwork !== session.vectorSvg)) {
    throw new ImageEditingError('geometry-locked', 'Keep vector objects aligned with their editable labels.');
  }
  if (swatches && sameSwatches(session.swatches, swatches)) swatches = undefined;
  if (swatches && !pageChanged && vectorArtwork === session.vectorSvg && same(recipe, normalizeImageEdits(session.recipe))) {
    savePublicationSwatches(session.manuscriptId, session.swatches, swatches);
    return;
  }
  const objectEdits = vectorArtwork !== undefined && vectorArtwork !== session.originalVectorSvg;
  if (!perspective && !hasImageEdits(recipe) && !importedCrop && !objectEdits) {
    if (session.visual.imageEditing) await restoreImageEditingSession(session, signal, swatches);
    else if (swatches) savePublicationSwatches(session.manuscriptId, session.swatches, swatches);
    return;
  }
  // Verify again after a potentially long-lived editing dialog.
  const sourceBytes = await verifiedBytes(session.manuscriptId, session.sourceAsset,
    session.source.dataUrl ?? dataUrl(session.sourceBytes, session.sourceMediaType));
  signal?.throwIfAborted();
  assertCurrent(session);
  const result = await renderEditedImage(vectorArtwork === undefined ? sourceBytes : new TextEncoder().encode(vectorArtwork),
    vectorArtwork === undefined ? session.sourceMediaType : 'image/svg+xml', recipe, { signal, perspective: vectorArtwork ? undefined : perspective });
  signal?.throwIfAborted();
  assertCurrent(session);
  const bytes = new Uint8Array(await result.blob.arrayBuffer());
  const baseName = (session.source.fileName ?? 'image').replace(/\.[^.]+$/, '');
  const outputType = vectorArtwork === undefined ? 'image/png' : 'image/svg+xml';
  const extension = outputType === 'image/svg+xml' ? 'svg' : 'png';
  if (result.blob.type !== outputType) throw new ImageEditingError('render-failed', 'The edited image has an unexpected format.');
  const asset = await createAssetMetadata(bytes, { mediaType: outputType, fileName: `${baseName}-edited.${extension}`,
    originalFileName: session.sourceAsset.originalFileName ?? session.sourceAsset.fileName,
    provenance: { sourceFormat: 'studio-image-editor', fileName: session.source.fileName,
      sourcePart: session.sourceAsset.id, importedAt: new Date().toISOString() } });
  const ownPayloads: string[] = [];
  let committed = false;
  try {
    signal?.throwIfAborted();
    assertCurrent(session);
    if (!await getAssetPayload(session.manuscriptId, session.sourceAsset.id)) {
      signal?.throwIfAborted();
      assertCurrent(session);
      if (!session.sourceWasRegistered) ownPayloads.push(session.sourceAsset.id);
      await putAssetPayload(session.manuscriptId, session.sourceAsset.id, sourceBytes);
    }
    ownPayloads.push(asset.id);
    await putAssetPayload(session.manuscriptId, asset.id, bytes);
    signal?.throwIfAborted();
    assertCurrent(session);
    const source = { ...session.source, dataUrl: dataUrl(sourceBytes, session.sourceMediaType) };
    const editing = normalizeImageEditingState({ version: recipe.tone ? 3 : perspective ? 2 : 1, ...(perspective ? { perspective } : {}),
      source, recipe, renderedAssetId: asset.id,
      ...(objectEdits ? { vector: { version: 1, svg: vectorArtwork } } : {}) }, () => board!);
    let width = session.visual.width, height = session.visual.height;
    if (!session.geometryLocked && (geometryChanged || !width || !height)) {
      width = resized && !session.visual.wordPicture ? result.width : width || Math.min(600, result.width);
      height = width * result.height / result.width;
    }
    const wordPicture = session.visual.wordPicture && {
      cx: session.visual.wordPicture.cx,
      cy: geometryChanged
        ? Math.max(1, Math.round(session.visual.wordPicture.cx * result.height / result.width))
        : session.visual.wordPicture.cy,
      ...(session.visual.wordPicture.floating ? { floating: session.visual.wordPicture.floating } : {}),
    };
    if (wordPicture && !normalizeWordPictureLayout(wordPicture)) {
      throw new ImageEditingError('output-limit', 'The edited image has unsupported Word placement dimensions.');
    }
    const visual: OmiImageBlockData = { ...session.visual, assetId: asset.id,
      src: dataUrl(bytes, outputType), mediaType: outputType, fileName: asset.fileName,
      width, height, imageEditing: editing, wordPicture };
    commitImage(session, visual, [session.sourceAsset, asset], swatches);
    committed = true;
  } finally {
    if (!committed) {
      // Only remove uncommitted IDs created by this operation; never delete a
      // registered original, another document's payload, or a retained revision.
      for (const id of ownPayloads) {
        if (useStudioStore.getState().manuscript.id === session.manuscriptId &&
            useStudioStore.getState().manuscript.assets?.some(asset => asset.id === id)) continue;
        await deleteAssetPayload(session.manuscriptId, id).catch(() => undefined);
      }
    }
  }
}

export async function restoreImageEditingSession(session: ImageEditingSession, signal?: AbortSignal, swatches?: Swatches): Promise<void> {
  signal?.throwIfAborted();
  assertCurrent(session);
  if (!session.visual.imageEditing) return;
  if (!session.canRestore) throw new ImageEditingError('geometry-locked', 'Restore the label geometry before restoring this original.');
  const bytes = await verifiedBytes(session.manuscriptId, session.sourceAsset, session.source.dataUrl);
  signal?.throwIfAborted();
  assertCurrent(session);
  if (!await getAssetPayload(session.manuscriptId, session.sourceAsset.id)) {
    signal?.throwIfAborted();
    assertCurrent(session);
    await putAssetPayload(session.manuscriptId, session.sourceAsset.id, bytes);
  }
  signal?.throwIfAborted();
  assertCurrent(session);
  const visual = { ...session.visual, assetId: session.source.assetId,
    src: dataUrl(bytes, session.sourceMediaType), mediaType: session.sourceMediaType,
    fileName: session.source.fileName, width: session.source.displayWidth, height: session.source.displayHeight,
    wordPicture: session.source.wordPicture };
  delete visual.imageEditing;
  commitImage(session, visual, [], swatches);
}
