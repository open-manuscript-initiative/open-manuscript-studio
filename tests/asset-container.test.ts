import assert from 'node:assert/strict';
import test from 'node:test';
import { preparePublicationHandoff } from '../src/services/publicationHandoff.ts';
import { clonePublicationStyleTemplate } from '../src/services/publicationStyleExport.ts';
import { PUBLICATION_TEMPLATE_EXTENSION, getAppliedPublicationTemplate } from '../src/model/publicationTemplates.ts';

import { inspectMissingManuscriptAssets, restoreMissingAssetsFromVerifiedPackage } from '../src/services/assetRecovery.ts';
import { applyOmiContainerImportPlan } from '../src/app/omiContainerImportActions.ts';
import { readOmiStudyImportSource } from '../src/services/omiStudyImport.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';
import {
  createAssetMetadata,
  decodeDataUrl,
  externalizeImageBlock,
  sha256Hex,
} from '../src/model/assets.ts';
import {
  commitManuscriptRevision,
  extractManuscriptState,
} from '../src/model/versioning.ts';
import {
  clearMemoryAssetCache,
  getAssetPayload,
  putAssetPayload,
} from '../src/services/assetRepository.ts';
import { buildPdfArtifactDocument } from '../src/services/exportPdf.ts';
import {
  buildOmiContainer,
  isSafeContainerPath,
  OMI_CONTAINER_MEDIA_TYPE,
} from '../src/services/omiContainer.ts';
import {
  inspectOmiContainer,
} from '../src/services/omiContainerImport.ts';
import type { OmiAsset } from '../src/types/assets.ts';
import type { OmiManuscript, OmiManuscriptState } from '../src/types/omi.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';

test('decodes embedded image data and produces deterministic SHA-256 evidence', async () => {
  const decoded = decodeDataUrl('data:text/plain;base64,aGVsbG8=');
  assert.ok(decoded);
  assert.equal(decoded.mediaType, 'text/plain');
  assert.equal(new TextDecoder().decode(decoded.bytes), 'hello');
  assert.equal(
    await sha256Hex(decoded.bytes),
    '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
  );
});

test('creates portable asset metadata without embedding payload bytes', async () => {
  const bytes = new TextEncoder().encode('figure payload');
  const asset = await createAssetMetadata(bytes, {
    id: 'asset-figure-1',
    mediaType: 'image/png',
    fileName: '../unsafe figure.png',
    role: 'figure',
    createdAt: '2026-08-07T00:00:00.000Z',
  });

  assert.equal(asset.id, 'asset-figure-1');
  assert.equal(asset.mediaType, 'image/png');
  assert.equal(asset.size, bytes.byteLength);
  assert.equal(asset.checksum.algorithm, 'sha256');
  assert.equal(asset.checksum.scope, 'raw-bytes');
  assert.equal(asset.fileName.includes('/'), false);
  assert.equal('bytes' in asset, false);
});

test('externalized image state no longer retains Base64 authoring preview data', async () => {
  const externalized = await externalizeImageBlock({
    id: 'image-block',
    type: 'image',
    content: '',
    visual: {
      kind: 'image',
      src: 'data:image/png;base64,ZmFrZS1wbmctcGF5bG9hZA==',
      mediaType: 'image/png',
      fileName: 'figure.png',
      alt: 'Figure',
    },
  });

  assert.ok(externalized);
  assert.ok(externalized.block.visual?.kind === 'image');
  assert.equal(externalized.block.visual.src, '');
  assert.equal(externalized.block.visual.assetId, externalized.asset.id);
  assert.equal(new TextDecoder().decode(externalized.bytes), 'fake-png-payload');
});

test('rejects archive traversal and ambiguous container paths', () => {
  assert.equal(isSafeContainerPath('media/images/figure.png'), true);
  assert.equal(isSafeContainerPath('../figure.png'), false);
  assert.equal(isSafeContainerPath('/absolute/path'), false);
  assert.equal(isSafeContainerPath('media\\figure.png'), false);
  assert.equal(isSafeContainerPath('media//figure.png'), false);
  assert.equal(isSafeContainerPath('C:/media/figure.png'), false);
  assert.equal(isSafeContainerPath('media/figure\\u0000.png'), false);
  assert.equal(isSafeContainerPath('media/figure\\u000A.png'), false);
});

test('builds a portable OMI ZIP with external asset payload and clean document JSON', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, bytes);

  const result = await buildOmiContainer(manuscript);
  const entries = readStoreZipEntries(result.bytes);
  const documentJson = new TextDecoder().decode(entries.get('manuscript/document.json'));
  const jats = new TextDecoder().decode(entries.get('publication/article.jats.xml'));
  const manifest = new TextDecoder().decode(entries.get('META-INF/manifest.json'));

  assert.equal(result.validForExport, true, JSON.stringify(result.diagnostics));
  assert.equal(new TextDecoder().decode(entries.get('META-INF/mimetype')), OMI_CONTAINER_MEDIA_TYPE);
  assert.ok(entries.has('META-INF/checksums.json'));
  assert.ok(entries.has('media/images/asset-figure-1-figure.png'));
  assert.equal(documentJson.includes('data:image/png;base64'), false);
  assert.ok(documentJson.includes('"assetId": "asset-figure-1"'));
  assert.ok(jats.includes('xlink:href="media/images/asset-figure-1-figure.png"'));
  assert.ok(manifest.includes('OMI-SPEC-330@0.1.0'));
});

test('verifies an exported OMI package and preserves manuscript and revision identities', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const exported = await buildOmiContainer(manuscript);

  const plan = await inspectOmiContainer(exported.bytes);

  assert.equal(plan.validForImport, true, JSON.stringify(plan.diagnostics));
  assert.equal(plan.diagnostics.filter((item) => item.severity === 'error').length, 0);
  assert.equal(plan.manuscript?.id, manuscript.id);
  assert.equal(plan.manuscript?.headRevisionId, manuscript.headRevisionId);
  assert.equal(plan.summary.revisionCount, manuscript.revisionHistory.revisions.length);
  assert.equal(plan.summary.assetCount, 1);
  assert.equal(plan.summary.verifiedChecksums, plan.summary.declaredChecksums);
  assert.equal(plan.assets[0]?.metadata.id, asset.id);
  assert.equal(new TextDecoder().decode(plan.assets[0]?.bytes), 'fake-png-payload');
  const importedImage = plan.manuscript?.sections[0]?.blocks.find(
    (block) => block.id === 'figure-block-1',
  );
  assert.ok(importedImage?.visual?.kind === 'image');
  assert.equal(importedImage.visual.src, '');
  assert.equal(importedImage.visual.assetId, asset.id);
});

test('opens a verified package without creating a new manuscript or revision root', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const exported = await buildOmiContainer(manuscript);
  clearMemoryAssetCache();
  const plan = await inspectOmiContainer(exported.bytes);

  await applyOmiContainerImportPlan(plan);
  const loaded = useStudioStore.getState().manuscript;

  assert.equal(loaded.id, manuscript.id);
  assert.equal(loaded.headRevisionId, manuscript.headRevisionId);
  assert.equal(loaded.revisionHistory.rootRevisionId, manuscript.revisionHistory.rootRevisionId);
  assert.equal(loaded.revisionHistory.revisions.length, manuscript.revisionHistory.revisions.length);
  assert.equal(new TextDecoder().decode(await getAssetPayload(loaded.id, asset.id)), 'fake-png-payload');

  useStudioStore.getState().resetSample();
});

test('downloaded .omi file can be reopened through the browser File import reader', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const exported = await buildOmiContainer(manuscript);
  assert.equal(exported.validForExport, true);
  const downloaded = new File([exported.bytes], 'downloaded.omi', {
    type: 'application/vnd.openmanuscript.omi+zip',
  });

  const reopened = await readOmiStudyImportSource(downloaded);
  assert.equal(reopened.manuscript.id, manuscript.id);
  assert.equal(reopened.packagedAssets.length, 1);
  assert.equal(reopened.packagedAssets[0]?.metadata.id, asset.id);
  assert.deepEqual(reopened.packagedAssets[0]?.bytes, bytes);
});

test('browser .omi reader rejects modified downloaded packages', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const exported = await buildOmiContainer(manuscript);
  const corrupted = new Uint8Array(exported.bytes);
  const offset = findStoreEntryDataOffset(corrupted, 'manuscript/document.json');
  assert.ok(offset >= 0);
  corrupted[offset] = (corrupted[offset] ?? 0) ^ 1;
  await assert.rejects(
    readOmiStudyImportSource(new File([corrupted], 'corrupted.omi')),
  );
});

test('rejects a package whose archived bytes were modified after checksums were created', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const exported = await buildOmiContainer(manuscript);
  const corrupted = new Uint8Array(exported.bytes);
  const documentOffset = findStoreEntryDataOffset(corrupted, 'manuscript/document.json');
  assert.ok(documentOffset >= 0);
  corrupted[documentOffset] = (corrupted[documentOffset] ?? 0) ^ 0x01;

  const plan = await inspectOmiContainer(corrupted);

  assert.equal(plan.validForImport, false);
  assert.ok(
    plan.diagnostics.some((item) => item.code === 'invalid-omi-archive'),
  );
});

async function createCommittedAssetManuscript(): Promise<{
  manuscript: OmiManuscript;
  asset: OmiAsset;
  bytes: Uint8Array;
}> {
  const manuscript = createVersionedTestManuscript();
  const bytes = new TextEncoder().encode('fake-png-payload');
  const asset = await createAssetMetadata(bytes, {
    id: 'asset-figure-1',
    mediaType: 'image/png',
    fileName: 'figure.png',
    role: 'figure',
    createdAt: '2026-08-07T00:00:00.000Z',
  });
  const figureBlock = {
    id: 'figure-block-1',
    type: 'image',
    content: '',
    visual: {
      kind: 'image' as const,
      assetId: asset.id,
      src: '',
      mediaType: 'image/png',
      fileName: 'figure.png',
      alt: 'Test figure',
      caption: 'Portable figure',
    },
  };
  const currentState = extractManuscriptState(manuscript);
  const nextState: OmiManuscriptState = {
    ...currentState,
    assets: [asset],
    sections: currentState.sections.map((section, index) =>
      index === 0
        ? { ...section, blocks: [...section.blocks, figureBlock] }
        : section,
    ),
  };
  const committed = commitManuscriptRevision(manuscript, nextState, {
    summary: 'Attached test figure asset',
    timestamp: '2026-08-07T12:01:00.000Z',
    events: [
      {
        operation: 'asset.attach' as never,
        targetId: asset.id,
        path: '/assets/-',
        nextValue: asset,
      },
      {
        operation: 'block.update' as never,
        targetId: figureBlock.id,
        path: `/sections/${nextState.sections[0]?.id}/blocks/-`,
        nextValue: figureBlock,
      },
    ],
  });

  return { manuscript: committed, asset, bytes };
}

function readStoreZipEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const entries = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  let offset = 0;

  while (offset + 30 <= bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, bytes.byteLength - offset);
    if (view.getUint32(0, true) !== 0x04034b50) break;
    const method = view.getUint16(8, true);
    assert.equal(method, 0);
    const size = view.getUint32(18, true);
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
    entries.set(name, bytes.slice(dataStart, dataStart + size));
    offset = dataStart + size;
  }

  return entries;
}

function findStoreEntryDataOffset(bytes: Uint8Array, target: string): number {
  const decoder = new TextDecoder();
  let offset = 0;
  while (offset + 30 <= bytes.byteLength) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, bytes.byteLength - offset);
    if (view.getUint32(0, true) !== 0x04034b50) return -1;
    const size = view.getUint32(18, true);
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
    if (name === target) return dataStart;
    offset = dataStart + size;
  }
  return -1;
}


test('embedded-section image is collected, preview stripped and verified across full OMI container round trip', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const original = JSON.stringify(manuscript);
  const state = extractManuscriptState(manuscript);
  const imageBlock = state.sections[0]!.blocks.find((block) => block.visual?.kind === 'image');
  assert.ok(imageBlock?.visual?.kind === 'image');
  const nestedSection = {
    id: 'section-embedded-image',
    title: 'Nested illustration',
    blocks: [{
      ...imageBlock,
      visual: { ...imageBlock.visual, src: 'data:image/png;base64,ZmFrZS1wbmctcGF5bG9hZA==' },
    }],
  };
  const nestedState: OmiManuscriptState = {
    ...state,
    sections: [{
      ...state.sections[0]!,
      blocks: state.sections[0]!.blocks.filter((block) => block.id !== imageBlock.id),
      children: [nestedSection],
    }],
  };
  const nested = commitManuscriptRevision(manuscript, nestedState, {
    summary: 'Move figure to a nested section',
    events: [{ operation: 'manuscript.structure.set', targetId: manuscript.id }],
  });
  const exported = await buildOmiContainer(nested);
  assert.equal(exported.validForExport, true, JSON.stringify(exported.diagnostics));
  assert.equal(exported.diagnostics.some((issue) => issue.code === 'unreferenced-asset-retained'), false);
  const entries = readStoreZipEntries(exported.bytes);
  assert.ok(entries.has('media/images/asset-figure-1-figure.png'));
  const document = JSON.parse(new TextDecoder().decode(entries.get('manuscript/document.json')));
  const historyJson = new TextDecoder().decode(entries.get('manuscript/history.json'));
  assert.equal(historyJson.includes('data:image/png;base64'), true, 'historical preview bytes must not be silently removed');
  const originalHistoricVisual = nested.revisionHistory.revisions.at(-1)?.snapshot.state.sections[0]?.children?.[0]?.blocks?.[0]?.visual;
  assert.equal(originalHistoricVisual?.kind, 'image');
  if (originalHistoricVisual?.kind === 'image') assert.ok(originalHistoricVisual.src.startsWith('data:'));
  const embeddedImage = document.sections[0].children[0].blocks[0];
  assert.equal(embeddedImage.visual.src, '');
  assert.equal(embeddedImage.visual.assetId, asset.id);
  const reopened = await inspectOmiContainer(exported.bytes);
  assert.equal(reopened.validForImport, true, JSON.stringify(reopened.diagnostics));
  assert.equal(reopened.summary.assetCount, 1);
  assert.equal(reopened.manuscript?.sections[0]?.children?.[0]?.blocks?.[0]?.visual?.kind, 'image');
  const reopenedVisual = reopened.manuscript?.sections[0]?.children?.[0]?.blocks?.[0]?.visual;
  if (reopenedVisual?.kind === 'image') assert.equal(reopenedVisual.src, '');
  assert.equal(JSON.stringify(manuscript), original);
});

test('missing or corrupted unreferenced asset payload blocks a purportedly complete OMI package', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset } = await createCommittedAssetManuscript();
  const noImageReferenceState: OmiManuscriptState = {
    ...extractManuscriptState(manuscript),
    sections: manuscript.sections.map((section) => ({
      ...section,
      blocks: section.blocks.filter((block) => block.visual?.kind !== 'image'),
    })),
  };
  const preservationState = commitManuscriptRevision(manuscript, noImageReferenceState, {
    summary: 'Retain an uncited image asset for archival preservation',
    events: [{ operation: 'manuscript.structure.set', targetId: manuscript.id }],
  });
  const missing = await buildOmiContainer(preservationState);
  assert.equal(missing.validForExport, false);
  assert.ok(missing.diagnostics.some((issue) => issue.code === 'asset-payload-missing' && issue.targetId === asset.id));

  await putAssetPayload(manuscript.id, asset.id, new TextEncoder().encode('corrupted payload'));
  const tampered = await buildOmiContainer(preservationState);
  assert.equal(tampered.validForExport, false);
  assert.ok(tampered.diagnostics.some((issue) => issue.code === 'asset-integrity-mismatch' && issue.targetId === asset.id));
});

test('PDF export diagnoses missing image payload before contacting the renderer', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset } = await createCommittedAssetManuscript();
  await assert.rejects(
    buildPdfArtifactDocument(manuscript),
    (error: unknown) => error instanceof Error &&
      error.message.includes(asset.fileName) &&
      error.message.includes(asset.id) &&
      error.message.includes('missing from local storage'),
  );
});

test('PDF export rejects corrupt stored image bytes instead of producing invalid PDF input', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, new TextEncoder().encode('modified-bytes'));
  await assert.rejects(
    buildPdfArtifactDocument(manuscript),
    (error: unknown) => error instanceof Error &&
      error.message.includes(asset.id) &&
      error.message.includes('integrity check'),
  );
});

test('PDF export embeds intact image bytes as data URL', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const html = await buildPdfArtifactDocument(manuscript);
  assert.ok(html.includes('data:image/png;base64,'));
  assert.ok(!html.includes(`media/images/${asset.id}-`));
});

test('asset recovery reports missing bytes and recovers without changing manuscript revisions', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const packaged = await buildOmiContainer(manuscript);
  assert.equal(packaged.validForExport, true);
  await putAssetPayload(manuscript.id, asset.id, new Uint8Array([1, 2, 3]));
  const missing = await inspectMissingManuscriptAssets(manuscript);
  assert.equal(missing.length, 1);
  assert.equal(missing[0]?.reason, 'corrupt');
  const originalState = JSON.stringify(manuscript);
  assert.equal(await restoreMissingAssetsFromVerifiedPackage(manuscript, packaged.bytes), 1);
  assert.deepEqual(await getAssetPayload(manuscript.id, asset.id), bytes);
  assert.equal(JSON.stringify(manuscript), originalState);
  assert.equal((await inspectMissingManuscriptAssets(manuscript)).length, 0);
});

test('asset recovery refuses an unrelated manuscript package', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  await putAssetPayload(manuscript.id, asset.id, bytes);
  const packaged = await buildOmiContainer(manuscript);
  const other = { ...manuscript, id: 'different-manuscript' };
  await assert.rejects(
    restoreMissingAssetsFromVerifiedPackage(other, packaged.bytes),
    /another manuscript/,
  );
  assert.equal(await getAssetPayload(manuscript.id, asset.id) !== undefined, true);
});

test('shared frozen container fixture verifies nested previews, payload and revision digests', async () => {
  const { readFileSync } = await import('node:fs');
  const { calculateManuscriptStateDigestValue } = await import('../src/model/stateDigest.ts');
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/container-profile-v1.json', import.meta.url), 'utf8'));
  const bytes = Buffer.from(fixture.packageBase64, 'base64');
  assert.equal(await sha256Hex(bytes), fixture.sha256);
  const plan = await inspectOmiContainer(bytes);
  assert.equal(plan.validForImport, true, JSON.stringify(plan.diagnostics));
  assert.equal(plan.manifest?.serializationProfile, 'urn:omi:studio:container:asset-previews:1');
  assert.equal(plan.assets[0]?.metadata.id, fixture.assetId);
  assert.equal(await sha256Hex(plan.assets[0]!.bytes), fixture.assetSha256);
  const entries = readStoreZipEntries(bytes);
  const history = JSON.parse(new TextDecoder().decode(entries.get('manuscript/history.json')));
  assert.equal(JSON.stringify(history).includes('data:image/'), true, 'exact historical snapshots are preserved');
  assert.deepEqual(plan.manuscript!.revisionHistory.revisions.map(revision => calculateManuscriptStateDigestValue(revision.snapshot.state)), fixture.revisionStateDigests);
  const { createStoreZip } = await import('../src/services/simpleZip.ts');
  const manifest = JSON.parse(new TextDecoder().decode(entries.get('META-INF/manifest.json')));
  manifest.serializationProfile = 'urn:omi:studio:container:asset-previews:9';
  entries.set('META-INF/manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));
  const future = createStoreZip([...entries].map(([name, bytes]) => ({ name, bytes })));
  const rejected = await inspectOmiContainer(future);
  assert.equal(rejected.validForImport, false);
  assert.ok(rejected.diagnostics.some(issue => issue.code === 'unsupported-container-profile'));
});


test('DTP-18 reviewed handoff verifies actual OMI bytes and preserves the portable publication format', async () => {
  clearMemoryAssetCache();
  const { manuscript, asset, bytes } = await createCommittedAssetManuscript();
  const style = clonePublicationStyleTemplate();
  style.page.facingPages = true;
  style.fonts.body.family = 'Example Editorial Family';
  const next = extractManuscriptState(manuscript);
  next.extensions = { ...next.extensions, [PUBLICATION_TEMPLATE_EXTENSION]: {
    version: 1, source: 'document-style', id: 'publication-format', name: style.name, style,
  } };
  const formatted = commitManuscriptRevision(manuscript, next, {
    summary: 'Save publication format', timestamp: '2026-08-07T12:02:00.000Z',
    events: [{ operation: 'publication.template.set', targetId: manuscript.id, path: '/extensions', previousValue: manuscript.extensions, nextValue: next.extensions }],
  });
  const before = structuredClone(formatted);
  await assert.rejects(() => preparePublicationHandoff(formatted), /unavailable/i);
  await putAssetPayload(formatted.id, asset.id, bytes);
  const review = await preparePublicationHandoff(formatted);
  assert.equal(review.manuscriptId, formatted.id);
  assert.equal(review.headRevisionId, formatted.headRevisionId);
  assert.equal(review.summary.assetCount, 1);
  assert.equal(review.summary.verifiedChecksums, review.summary.declaredChecksums);
  assert.ok(review.fontFamilies.includes('Example Editorial Family'));
  const reopened = await inspectOmiContainer(await review.blob.arrayBuffer());
  assert.equal(reopened.validForImport, true, JSON.stringify(reopened.diagnostics));
  assert.deepEqual(getAppliedPublicationTemplate(reopened.manuscript!)?.style, style);
  assert.deepEqual(formatted, before);
  await putAssetPayload(formatted.id, asset.id, new TextEncoder().encode('corrupt'));
  await assert.rejects(() => preparePublicationHandoff(formatted), /digest or size/i);
  await assert.rejects(() => preparePublicationHandoff(manuscript), /save the publication style/i);
});
