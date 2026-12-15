import { createHash } from 'node:crypto';
import opentype from 'opentype.js';
import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const blockId = 'vector-editing-fixture';
const sourceAssetId = 'vector-editing-original';
const sourceXml = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120"><path id="triangle" d="M10 10L100 10L50 70Z" fill="#d03020"/><rect id="square" x="140" y="10" width="60" height="60" fill="#2050d0"/><text id="label" x="10" y="105" font-size="20">Original label</text></svg>';

async function openVectorFixture(page: Page, ui = false) {
  await installMockStudioApi(page);
  if (ui) {
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
  } else await page.goto('/');
  return page.evaluate(async ({ blockId, sourceAssetId, sourceXml }) => {
    const [{ useStudioStore }, { createAssetMetadata }, { createVersionedTestManuscript }, { createDocumentStructureProfile }, repository, versioning] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/assets.ts'), import('/tests/testManuscriptFixture.ts'),
      import('/src/model/documentProfile.ts'), import('/src/services/assetRepository.ts'), import('/src/model/versioning.ts'),
    ]);
    const bytes = new TextEncoder().encode(sourceXml);
    const asset = await createAssetMetadata(bytes, { id: sourceAssetId, mediaType: 'image/svg+xml', fileName: 'editable.svg', role: 'figure' });
    const manuscript = createVersionedTestManuscript();
    manuscript.documentStructure = createDocumentStructureProfile('study');
    manuscript.title = 'Editable vector illustration';
    manuscript.assets = [asset];
    manuscript.sections = [{ id: 'vectors', title: 'Vector illustrations', blocks: [{
      id: blockId, type: 'image', content: '', visual: { kind: 'image', src: '', assetId: asset.id,
        mediaType: asset.mediaType, fileName: asset.fileName, alt: 'Editable triangle, square and label', width: 240, height: 120 },
    }] }];
    await repository.putAssetPayload(manuscript.id, asset.id, bytes);
    const state = versioning.extractManuscriptState(manuscript);
    useStudioStore.getState().loadManuscript({ ...state, ...versioning.createInitialVersioningEnvelope(state, {
      summary: 'Synthetic SVG fixture', timestamp: state.updatedAt, completeness: 'complete',
    }) });
    return { sourceDigest: asset.checksum.value, manuscriptId: manuscript.id };
  }, { blockId, sourceAssetId, sourceXml });
}

async function openRasterVectorFixture(page: Page) {
  await openVectorFixture(page);
  return page.evaluate(async ({ blockId, sourceAssetId }) => {
    const [{ useStudioStore }, { createAssetMetadata }, { putAssetPayload }, versioning] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/assets.ts'), import('/src/services/assetRepository.ts'),
      import('/src/model/versioning.ts'),
    ]);
    const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 120;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#d03020'; context.fillRect(0, 0, 120, 120);
    context.fillStyle = '#2050d0'; context.fillRect(120, 0, 120, 120);
    const blob = await new Promise<Blob>(resolve => { canvas.toBlob(value => resolve(value!), 'image/png'); });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const asset = await createAssetMetadata(bytes, { id: sourceAssetId, mediaType: 'image/png', fileName: 'traced-original.png', role: 'figure' });
    const manuscript = structuredClone(useStudioStore.getState().manuscript);
    manuscript.assets = [asset];
    manuscript.sections[0]!.blocks = [{ id: blockId, type: 'image', content: '', visual: {
      kind: 'image', assetId: asset.id, src: '', mediaType: asset.mediaType, fileName: asset.fileName,
      alt: 'Raster original with red and blue panels', width: 240, height: 120,
    } }];
    await putAssetPayload(manuscript.id, asset.id, bytes);
    const state = versioning.extractManuscriptState(manuscript);
    useStudioStore.getState().loadManuscript({ ...state, ...versioning.createInitialVersioningEnvelope(state, {
      summary: 'Synthetic raster original', timestamp: state.updatedAt, completeness: 'complete',
    }) });
    return { sourceDigest: asset.checksum.value };
  }, { blockId, sourceAssetId });
}

function storedZipEntries(values: number[]) {
  const bytes = Uint8Array.from(values), view = new DataView(bytes.buffer);
  const entries = new Map<string, Uint8Array>();
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    expect(view.getUint16(offset + 8, true)).toBe(0);
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true), extraLength = view.getUint16(offset + 28, true);
    const start = offset + 30, dataStart = start + nameLength + extraLength;
    entries.set(new TextDecoder().decode(bytes.subarray(start, start + nameLength)), bytes.slice(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return entries;
}

/** A real, wholly synthetic OpenType font: editable curves and an O counter. */
function fixtureFont() {
  const { Font, Glyph, Path } = opentype;
  const a = new Path();
  a.moveTo(20, 0); a.lineTo(220, 700); a.curveTo(240, 760, 300, 760, 320, 700);
  a.lineTo(520, 0); a.lineTo(400, 0); a.lineTo(350, 220); a.lineTo(190, 220); a.lineTo(140, 0); a.close();
  const o = new Path();
  o.moveTo(30, 0); o.lineTo(30, 600); o.curveTo(30, 780, 570, 780, 570, 600);
  o.lineTo(570, 100); o.curveTo(570, -30, 30, -30, 30, 0); o.close();
  o.moveTo(200, 150); o.lineTo(400, 150); o.lineTo(400, 550); o.lineTo(200, 550); o.close();
  const font = new Font({ familyName: 'OMI Browser Fixture', styleName: 'Regular', unitsPerEm: 1000, ascender: 800, descender: -200,
    glyphs: [new Glyph({ name: '.notdef', advanceWidth: 600, path: new Path() }),
      new Glyph({ name: 'A', unicode: 65, advanceWidth: 600, path: a }), new Glyph({ name: 'O', unicode: 79, advanceWidth: 650, path: o })] });
  return Buffer.from(font.toArrayBuffer());
}

test('SVG service renders crop, rotations, flips, colours and vector upscaling with transparent PNG compatibility', async ({ page }) => {
  await installMockStudioApi(page);
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ renderEditedImage }, { DEFAULT_IMAGE_EDITS }, { svgImagePngFallback }, { sha256Hex }] = await Promise.all([
      import('/src/services/imageEditing.ts'), import('/src/model/imageEditing.ts'), import('/src/services/svgImageExport.ts'), import('/src/model/assets.ts'),
    ]);
    const xml = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" viewBox="0 0 80 40"><path d="M0 0H40V20H0Z" fill="red"/><rect x="40" width="40" height="20" fill="blue"/></svg>';
    const bytes = new TextEncoder().encode(xml), before = await sha256Hex(bytes);
    const sample = async (blob: Blob, width: number, height: number) => {
      const url = URL.createObjectURL(blob), image = new Image();
      try {
        await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = reject; image.src = url; });
        const canvas = document.createElement('canvas'); canvas.width = Math.ceil(width); canvas.height = Math.ceil(height);
        const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0, canvas.width, canvas.height);
        return [[.25, .25], [.75, .25], [.25, .75], [.75, .75]].map(([x, y]) =>
          Array.from(context.getImageData(Math.floor(canvas.width * x!), Math.floor(canvas.height * y!), 1, 1).data));
      } finally { URL.revokeObjectURL(url); }
    };
    const samples = [];
    for (const change of [
      { crop: { x: .5, y: 0, width: .5, height: 1 } }, { rotation: 90 }, { rotation: 30 },
      { flipX: true }, { flipY: true }, { brightness: -20, contrast: 30, saturation: -100, grayscale: true }, { outputWidth: 160 },
    ]) {
      const edited = await renderEditedImage(bytes, 'image/svg+xml', { ...DEFAULT_IMAGE_EDITS, ...change });
      samples.push({ width: edited.width, height: edited.height, backend: edited.backend, type: edited.blob.type,
        xml: await edited.blob.text(), pixels: await sample(edited.blob, edited.width, edited.height) });
    }
    const fallback = await svgImagePngFallback(bytes);
    const bitmap = await createImageBitmap(new Blob([fallback], { type: 'image/png' }));
    const fallbackSize = [bitmap.width, bitmap.height]; bitmap.close();
    const fallbackPixels = await sample(new Blob([fallback], { type: 'image/png' }), fallbackSize[0]!, fallbackSize[1]!);
    return { before, after: await sha256Hex(bytes), samples, fallbackSize, fallbackPixels };
  });
  expect(result.after).toBe(result.before);
  for (const sample of result.samples) {
    expect(sample.backend).toBe('vector'); expect(sample.type).toBe('image/svg+xml');
    expect(sample.xml).toMatch(/<path\b/); expect(sample.xml).not.toMatch(/data:image\/png/);
  }
  const transparent = [0, 0, 0, 0], red = [255, 0, 0, 255], blue = [0, 0, 255, 255];
  expect([result.samples[0]!.width, result.samples[0]!.height]).toEqual([40, 40]);
  expect(result.samples[0]!.pixels).toEqual([blue, blue, transparent, transparent]);
  expect([result.samples[1]!.width, result.samples[1]!.height]).toEqual([40, 80]);
  expect(result.samples[1]!.pixels).toEqual([transparent, red, transparent, blue]);
  expect(result.samples[2]!.width).toBeGreaterThan(80); expect(result.samples[2]!.height).toBeGreaterThan(40);
  expect(result.samples[3]!.pixels).toEqual([blue, red, transparent, transparent]);
  expect(result.samples[4]!.pixels).toEqual([transparent, transparent, red, blue]);
  for (const pixel of result.samples[5]!.pixels.slice(0, 2)) {
    expect(pixel[0]).toBe(pixel[1]); expect(pixel[1]).toBe(pixel[2]); expect(pixel[3]).toBe(255);
  }
  expect([result.samples[6]!.width, result.samples[6]!.height]).toEqual([160, 80]);
  expect(result.samples[6]!.pixels).toEqual([red, blue, transparent, transparent]);
  expect(result.fallbackSize).toEqual([250, 125]);
  expect(result.fallbackPixels).toEqual([red, blue, transparent, transparent]);
});

test('SVG service preserves editable artwork through actual Office/HTML/EPUB exports and native working-file restoration', async ({ page }) => {
  const fixture = await openVectorFixture(page);
  const result = await page.evaluate(async ({ blockId, sourceAssetId }) => {
    const [{ useStudioStore }, actions, vector, { DEFAULT_IMAGE_EDITS }, assets, repository, { buildRegisteredExport }, { buildOmiContainer },
      { inspectOmiContainer }, { buildHtmlPackage }, { readLocalManuscriptBytes }, { parseDocxManuscript }, { walkManuscriptStructure }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/app/imageEditingActions.ts'), import('/src/services/vectorDocumentEditing.ts'),
      import('/src/model/imageEditing.ts'), import('/src/model/assets.ts'), import('/src/services/assetRepository.ts'),
      import('/src/services/exchangeAdapters.ts'), import('/src/services/omiContainer.ts'), import('/src/services/omiContainerImport.ts'),
      import('/src/services/exportHtmlPackage.ts'), import('/src/services/localManuscriptImport.ts'), import('/src/services/docxManuscriptImport.ts'),
      import('/src/model/manuscriptTreeTraversal.ts'),
    ]);
    const session = await actions.loadImageEditingSession(blockId);
    let artwork = vector.applyVectorDocumentEdit(session.vectorSvg!, { type: 'attributes', id: 'label', attributes: {}, text: 'Published label' });
    artwork = vector.applyVectorDocumentEdit(artwork, { type: 'path-node', id: 'triangle', index: 1, point: 'end', x: 110, y: 20 });
    await actions.applyImageEditingSession(session, { ...DEFAULT_IMAGE_EDITS, rotation: 90 }, undefined, artwork);
    useStudioStore.getState().checkpoint('manual');
    const manuscript = useStudioStore.getState().manuscript;
    const currentEntry = [...walkManuscriptStructure(manuscript.sections)].find(entry => entry.kind === 'block' && entry.block.id === blockId);
    const visual = currentEntry?.kind === 'block' ? currentEntry.block.visual : undefined;
    if (visual?.kind !== 'image' || !visual.assetId) throw new Error('Missing edited vector');
    const currentBytes = (await repository.getAssetPayload(manuscript.id, visual.assetId))!;
    const currentDigest = await assets.sha256Hex(currentBytes);
    const container = await buildOmiContainer(manuscript), plan = await inspectOmiContainer(container.bytes);
    if (!plan.manuscript || !plan.validForImport) throw new Error(JSON.stringify(plan.diagnostics));
    const html = await buildHtmlPackage(manuscript);
    const exports = [];
    for (const format of ['docx', 'odt', 'epub'] as const) {
      const output = await buildRegisteredExport(format, plan.manuscript);
      exports.push({ format, bytes: Array.from(new Uint8Array(await output.blob.arrayBuffer())) });
    }
    const docx = exports.find(item => item.format === 'docx')!;
    const reimported = await parseDocxManuscript(new File([Uint8Array.from(docx.bytes)], 'vector.docx'));
    const imported = [...walkManuscriptStructure(reimported.sections)].find(entry => entry.kind === 'block' && entry.block.visual?.kind === 'image');
    const importedVisual = imported?.kind === 'block' ? imported.block.visual : undefined;
    if (importedVisual?.kind !== 'image') throw new Error('Native DOCX SVG was not imported');
    const importedBytes = assets.decodeDataUrl(importedVisual.src)!.bytes;
    const json = await buildRegisteredExport('omi-json', manuscript);
    for (const asset of manuscript.assets ?? []) await repository.deleteAssetPayload(manuscript.id, asset.id);
    const opened = await readLocalManuscriptBytes(new Uint8Array(await json.blob.arrayBuffer()));
    useStudioStore.getState().loadManuscript(opened.manuscript);
    const restoredSession = await actions.loadImageEditingSession(blockId);
    const reopenedArtwork = restoredSession.vectorSvg;
    await actions.restoreImageEditingSession(restoredSession);
    const restoredEntry = [...walkManuscriptStructure(useStudioStore.getState().manuscript.sections)].find(entry => entry.kind === 'block' && entry.block.id === blockId);
    const restored = restoredEntry?.kind === 'block' ? restoredEntry.block.visual : undefined;
    return { currentDigest, currentXml: new TextDecoder().decode(currentBytes), exports, html: Array.from(html.bytes),
      validForExport: container.validForExport, sourceDigest: await assets.sha256Hex((await repository.getAssetPayload(manuscript.id, sourceAssetId))!),
      originalInContainer: plan.assets.some(asset => asset.metadata.id === sourceAssetId), reopenedArtwork,
      importedType: importedVisual.mediaType, importedDigest: await assets.sha256Hex(importedBytes),
      restoredId: restored?.kind === 'image' ? restored.assetId : undefined,
      restoredProfile: restored?.kind === 'image' ? restored.imageEditing : undefined };
  }, { blockId, sourceAssetId });
  expect(result.validForExport).toBe(true); expect(result.originalInContainer).toBe(true);
  expect(result.sourceDigest).toBe(fixture.sourceDigest);
  expect(result.currentXml).toContain('Published label'); expect(result.currentXml).not.toContain('Original label');
  expect(result.currentXml).toMatch(/<path\b/); expect(result.currentXml).toMatch(/<text\b/);
  expect(result.importedType).toBe('image/svg+xml'); expect(result.importedDigest).toBe(result.currentDigest);
  expect(result.reopenedArtwork).toContain('Published label');
  expect(result.restoredId).toBe(sourceAssetId); expect(result.restoredProfile).toBeUndefined();
  for (const { format, bytes } of [...result.exports, { format: 'html', bytes: result.html }]) {
    const entries = storedZipEntries(bytes);
    const vectors = [...entries].filter(([name]) => name.endsWith('.svg'));
    expect(vectors, format).toHaveLength(1);
    expect(createHash('sha256').update(vectors[0]![1]).digest('hex'), format).toBe(result.currentDigest);
    const media = [...entries].filter(([name]) => /^(?:word\/media|Pictures|EPUB\/images|media)\//.test(name));
    expect(media.map(([, data]) => createHash('sha256').update(data).digest('hex')), format).not.toContain(fixture.sourceDigest);
    if (format === 'docx') expect(media.some(([name]) => name.endsWith('.png'))).toBe(true);
  }
});

test('raster-backed vector drafts preserve exact originals, recipes and editable paths through apply, reopen, reset and restore', async ({ page }) => {
  const fixture = await openRasterVectorFixture(page);
  const result = await page.evaluate(async ({ blockId, sourceAssetId }) => {
    const [{ useStudioStore }, actions, { DEFAULT_IMAGE_EDITS }, repository, { sha256Hex }, { buildRegisteredExport },
      { readLocalManuscriptBytes }, { findManuscriptBlock }, { renderEditedImage }, { inspectSvgImage }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/app/imageEditingActions.ts'), import('/src/model/imageEditing.ts'),
      import('/src/services/assetRepository.ts'), import('/src/model/assets.ts'), import('/src/services/exchangeAdapters.ts'),
      import('/src/services/localManuscriptImport.ts'), import('/src/model/manuscriptTreeTraversal.ts'),
      import('/src/services/imageEditing.ts'), import('/src/services/svgImageEditing.ts'),
    ]);
    const currentVisual = () => {
      const visual = findManuscriptBlock(useStudioStore.getState().manuscript.sections, blockId)!.block.visual;
      if (visual?.kind !== 'image') throw new Error('The raster fixture disappeared.');
      return visual;
    };
    const artwork = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120"><path id="trace-red" d="M0 0H120V120H0Z" fill="#d03020"/><path id="trace-blue" d="M120 0H240V120H120Z" fill="#2050d0"/></svg>';
    const session = await actions.loadImageEditingSession(blockId);
    const before = JSON.stringify(useStudioStore.getState().manuscript);
    const rejected: string[] = [];
    for (const invalid of [artwork.replace('width="240"', 'width="241"'), artwork.replace('</svg>', '<script>alert(1)</script></svg>')]) {
      try { await actions.applyImageEditingSession(session, DEFAULT_IMAGE_EDITS, undefined, invalid); }
      catch (error) { rejected.push((error as { code: string }).code); }
    }
    const cancelled = new AbortController(); cancelled.abort();
    let cancellationRejected = false;
    try { await actions.applyImageEditingSession(session, DEFAULT_IMAGE_EDITS, cancelled.signal, artwork); }
    catch { cancellationRejected = true; }
    const invalidUnchanged = JSON.stringify(useStudioStore.getState().manuscript) === before;
    const recipe = { ...DEFAULT_IMAGE_EDITS, crop: { x: .25, y: 0, width: .5, height: .5 }, rotation: 90, brightness: 10, outputWidth: 120 };
    await actions.applyImageEditingSession(session, recipe, undefined, artwork);
    const visual = currentVisual(), manuscript = useStudioStore.getState().manuscript;
    const output = (await repository.getAssetPayload(manuscript.id, visual.assetId!))!;
    const size = inspectSvgImage(output);
    const json = await buildRegisteredExport('omi-json', manuscript);
    for (const asset of manuscript.assets ?? []) await repository.deleteAssetPayload(manuscript.id, asset.id);
    const opened = await readLocalManuscriptBytes(new Uint8Array(await json.blob.arrayBuffer()));
    useStudioStore.getState().loadManuscript(opened.manuscript);
    const reopened = await actions.loadImageEditingSession(blockId);
    const nextRecipe = { ...reopened.recipe, brightness: 25 };
    // Omitting the draft argument must retain traced artwork on later global edits.
    await actions.applyImageEditingSession(reopened, nextRecipe);
    const subsequent = currentVisual();
    const subsequentBytes = (await repository.getAssetPayload(opened.manuscript.id, subsequent.assetId!))!;
    const expected = await renderEditedImage(new TextEncoder().encode(reopened.vectorSvg!), 'image/svg+xml', nextRecipe);
    const subsequentMatches = await sha256Hex(subsequentBytes) === await sha256Hex(new Uint8Array(await expected.blob.arrayBuffer()));
    // Explicit null distinguishes resetting a trace from keeping the current draft.
    await actions.applyImageEditingSession(await actions.loadImageEditingSession(blockId), DEFAULT_IMAGE_EDITS, undefined, null);
    const reset = currentVisual();
    await actions.applyImageEditingSession(await actions.loadImageEditingSession(blockId), DEFAULT_IMAGE_EDITS, undefined, artwork);
    const neutralTrace = currentVisual();
    await actions.restoreImageEditingSession(await actions.loadImageEditingSession(blockId));
    const restored = currentVisual();
    return { rejected, cancellationRejected, invalidUnchanged, outputSize: [size.width, size.height],
      outputXml: new TextDecoder().decode(output), mediaType: visual.mediaType, sourceMediaType: visual.imageEditing!.source.mediaType,
      sourceId: visual.imageEditing!.source.assetId, savedRecipe: visual.imageEditing!.recipe,
      reopenedMediaType: reopened.sourceMediaType, reopenedRecipe: reopened.recipe, reopenedSvg: reopened.vectorSvg,
      originalVectorSvg: reopened.originalVectorSvg ?? null, originalPreviewType: reopened.originalPreview.type,
      subsequentMatches, subsequentVector: subsequent.imageEditing!.vector!.svg,
      resetType: reset.mediaType, resetId: reset.assetId, resetProfile: reset.imageEditing ?? null,
      neutralTraceType: neutralTrace.mediaType, neutralTraceSvg: neutralTrace.imageEditing?.vector?.svg,
      restoredType: restored.mediaType, restoredId: restored.assetId, restoredSize: [restored.width, restored.height],
      restoredAlt: restored.alt, restoredProfile: restored.imageEditing ?? null,
      originalDigest: await sha256Hex((await repository.getAssetPayload(opened.manuscript.id, sourceAssetId))!) };
  }, { blockId, sourceAssetId });
  expect(result.rejected).toHaveLength(2); expect(result.rejected[0]).toBe('source-mismatch');
  expect(result.cancellationRejected).toBe(true); expect(result.invalidUnchanged).toBe(true);
  expect(result.mediaType).toBe('image/svg+xml'); expect(result.sourceMediaType).toBe('image/png');
  expect(result.sourceId).toBe(sourceAssetId); expect(result.outputSize).toEqual([120, 240]);
  expect(result.outputXml).toMatch(/<path\b/); expect(result.outputXml).not.toMatch(/<image\b/);
  expect(result.reopenedMediaType).toBe('image/png'); expect(result.reopenedRecipe).toEqual(result.savedRecipe);
  expect(result.reopenedSvg).toContain('trace-red'); expect(result.originalVectorSvg).toBeNull();
  expect(result.originalPreviewType).toBe('image/png'); expect(result.subsequentMatches).toBe(true);
  expect(result.subsequentVector).toBe(result.reopenedSvg);
  expect(result.resetType).toBe('image/png'); expect(result.resetId).toBe(sourceAssetId); expect(result.resetProfile).toBeNull();
  expect(result.neutralTraceType).toBe('image/svg+xml'); expect(result.neutralTraceSvg).toContain('trace-blue');
  expect(result.restoredType).toBe('image/png'); expect(result.restoredId).toBe(sourceAssetId); expect(result.restoredProfile).toBeNull();
  expect(result.restoredSize).toEqual([240, 120]); expect(result.restoredAlt).toBe('Raster original with red and blue panels');
  expect(result.originalDigest).toBe(fixture.sourceDigest);
});

test('raster vectorization cannot change objects or restore originals after label geometry is attached', async ({ page }) => {
  const fixture = await openRasterVectorFixture(page);
  const result = await page.evaluate(async ({ blockId, sourceAssetId }) => {
    const [{ useStudioStore }, actions, { DEFAULT_IMAGE_EDITS }, { stageUpdateVisualBlock }, { createTextBox },
      { findManuscriptBlock }, repository, { sha256Hex }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/app/imageEditingActions.ts'), import('/src/model/imageEditing.ts'),
      import('/src/app/visualBlockActions.ts'), import('/src/model/textBoxes.ts'), import('/src/model/manuscriptTreeTraversal.ts'),
      import('/src/services/assetRepository.ts'), import('/src/model/assets.ts'),
    ]);
    const artwork = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><path d="M0 0H240V120H0Z" fill="blue"/></svg>';
    await actions.applyImageEditingSession(await actions.loadImageEditingSession(blockId), DEFAULT_IMAGE_EDITS, undefined, artwork);
    const visual = findManuscriptBlock(useStudioStore.getState().manuscript.sections, blockId)!.block.visual!;
    if (visual.kind !== 'image') throw new Error('Missing fixture');
    stageUpdateVisualBlock(blockId, { ...visual, textBoxes: [{ ...createTextBox('Fixed geometry'), x: 20, y: 30, width: 90, height: 24 }] });
    useStudioStore.getState().checkpoint('manual');
    const locked = await actions.loadImageEditingSession(blockId);
    const before = JSON.stringify(findManuscriptBlock(useStudioStore.getState().manuscript.sections, blockId)!.block.visual);
    const rejected: string[] = [];
    for (const operation of [
      () => actions.applyImageEditingSession(locked, locked.recipe, undefined, artwork.replace('blue', 'red')),
      () => actions.applyImageEditingSession(locked, locked.recipe, undefined, null),
      () => actions.restoreImageEditingSession(locked),
    ]) try { await operation(); } catch (error) { rejected.push((error as { code: string }).code); }
    return { rejected, geometryLocked: locked.geometryLocked, canRestore: locked.canRestore,
      unchanged: JSON.stringify(findManuscriptBlock(useStudioStore.getState().manuscript.sections, blockId)!.block.visual) === before,
      originalDigest: await sha256Hex((await repository.getAssetPayload(locked.manuscriptId, sourceAssetId))!) };
  }, { blockId, sourceAssetId });
  expect(result.geometryLocked).toBe(true); expect(result.canRestore).toBe(false);
  expect(result.rejected).toEqual(['geometry-locked', 'geometry-locked', 'geometry-locked']);
  expect(result.unchanged).toBe(true); expect(result.originalDigest).toBe(fixture.sourceDigest);
});

test('SVG service projects a transparent PNG only for raster-only OJS JATS transfer and reports that conversion', async ({ page }) => {
  const fixture = await openVectorFixture(page);
  const result = await page.evaluate(async () => {
    const [{ useStudioStore }, { preparePublicationArtifact }, repository, { sha256Hex }, versioning] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/services/publicationArtifact.ts'),
      import('/src/services/assetRepository.ts'), import('/src/model/assets.ts'), import('/src/model/versioning.ts'),
    ]);
    useStudioStore.getState().checkpoint('manual');
    const state = versioning.extractManuscriptState(useStudioStore.getState().manuscript);
    const manuscript = { ...state, ...versioning.createInitialVersioningEnvelope(state, {
      summary: 'Synthetic transfer checkpoint', timestamp: state.updatedAt, completeness: 'complete',
    }) }, before = JSON.stringify(manuscript);
    const prepared = await preparePublicationArtifact(manuscript, 'jats', {
      jatsImageUrlTemplate: 'https://journal.example.test/images/OMI_IMAGE_SHA256',
    });
    const image = prepared.jatsImages?.[0];
    if (!image) throw new Error('The transfer lost its SVG figure');
    const bytes = Uint8Array.from(atob(image.contentBase64), char => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: image.mediaType }));
    const width = bitmap.width, height = bitmap.height;
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d')!; context.drawImage(bitmap, 0, 0); bitmap.close();
    const alpha = context.getImageData(width - 1, height - 1, 1, 1).data[3];
    return { type: image.mediaType, fileName: image.fileName, digest: image.sha256, actualDigest: await sha256Hex(bytes),
      warnings: prepared.warnings, xml: prepared.previewText, dimensions: [width, height], alpha,
      unchanged: JSON.stringify(manuscript) === before,
      sourceDigest: await sha256Hex((await repository.getAssetPayload(manuscript.id, manuscript.assets![0]!.id))!) };
  });
  expect(result.type).toBe('image/png'); expect(result.fileName).toMatch(/\.png$/);
  expect(result.digest).toBe(result.actualDigest); expect(result.digest).not.toBe(fixture.sourceDigest);
  expect(result.warnings?.join(' ')).toContain('PNG compatibility');
  expect(result.xml).toContain(`https://journal.example.test/images/${result.digest}`);
  expect(result.dimensions).toEqual([750, 375]); expect(result.alpha).toBe(0);
  expect(result.unchanged).toBe(true); expect(result.sourceDigest).toBe(fixture.sourceDigest);
});

test('SVG editor applies object, node and genuine font-outline edits with undo, cancellation and responsive controls', async ({ page }, testInfo) => {
  const fixture = await openVectorFixture(page, true);
  const uploads: string[] = [];
  await page.route(url => /^\/api\/(?:v1\/)?publication\//i.test(url.pathname), route => {
    if (route.request().method() === 'POST') uploads.push(route.request().url());
    return route.abort();
  });
  const image = page.locator(`.omi-visual-block--image[data-block-id="${blockId}"]`);
  await image.getByRole('button', { name: 'Edit image', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit image', exact: true });
  await expect(dialog.getByText('Preview ready', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Object editing', exact: true }).click();
  await dialog.locator('[data-element-id="triangle"]').click();
  await dialog.getByRole('button', { name: 'Nodes', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Node', exact: true }).selectOption('1');
  await dialog.getByRole('spinbutton', { name: 'Node X', exact: true }).fill('110');
  await dialog.getByRole('spinbutton', { name: 'Node X', exact: true }).press('Enter');
  await dialog.getByRole('spinbutton', { name: 'Node Y', exact: true }).fill('20');
  await dialog.getByRole('spinbutton', { name: 'Node Y', exact: true }).press('Enter');
  await dialog.getByRole('textbox', { name: 'Fill', exact: true }).fill('#00aa44');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Fill', exact: true })).toHaveValue('#d03020');
  await dialog.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Fill', exact: true })).toHaveValue('#00aa44');
  await dialog.locator('[data-element-id="label"]').click();
  await dialog.getByRole('textbox', { name: 'Text content', exact: true }).fill('AO');
  await dialog.getByLabel('Font file', { exact: true }).setInputFiles({ name: 'omi-browser-fixture.otf', mimeType: 'font/otf', buffer: fixtureFont() });
  await dialog.getByRole('button', { name: 'Convert text to paths', exact: true }).click();
  await expect(dialog.locator('[data-element-id="label-glyph-1"]')).toBeVisible();
  await expect(dialog.locator('[data-element-id="label-glyph-2"]')).toBeVisible();
  await dialog.locator('[data-element-id="label-glyph-1"]').click();
  await dialog.getByRole('combobox', { name: 'Node', exact: true }).selectOption('0');
  const glyphX = dialog.getByRole('spinbutton', { name: 'Node X', exact: true });
  const nextX = Number(await glyphX.inputValue()) + 2;
  await glyphX.fill(String(nextX)); await glyphX.press('Enter');
  await expect(glyphX).toHaveValue(String(nextX));
  await dialog.getByRole('button', { name: 'Add ellipse', exact: true }).click();
  await dialog.getByRole('button', { name: 'Duplicate selection', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete selection', exact: true }).click();
  await dialog.locator('[data-element-id="triangle"]').click();
  await dialog.locator('[data-element-id="square"]').click({ modifiers: ['Shift'] });
  await dialog.getByRole('button', { name: 'Group', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Ungroup', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Ungroup', exact: true }).click();
  await dialog.locator('[data-element-id="triangle"]').click();
  await dialog.getByRole('button', { name: 'Nodes', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('svg-editor-desktop.png') });
  await page.setViewportSize({ width: 480, height: 900 });
  const bounds = await dialog.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(481);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('svg-editor-mobile.png') });
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await page.evaluate(async ({ blockId, sourceAssetId }) => {
    const [{ useStudioStore }, { findManuscriptBlock }, repository, { sha256Hex }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/manuscriptTreeTraversal.ts'), import('/src/services/assetRepository.ts'), import('/src/model/assets.ts'),
    ]);
    const manuscript = useStudioStore.getState().manuscript;
    const visual = findManuscriptBlock(manuscript.sections, blockId)!.block.visual!;
    if (visual.kind !== 'image') throw new Error('Missing image');
    return { visual, svg: new TextDecoder().decode((await repository.getAssetPayload(manuscript.id, visual.assetId!))!),
      originalDigest: await sha256Hex((await repository.getAssetPayload(manuscript.id, sourceAssetId))!) };
  }, { blockId, sourceAssetId });
  expect(saved.visual.mediaType).toBe('image/svg+xml'); expect(saved.originalDigest).toBe(fixture.sourceDigest);
  expect(saved.visual.imageEditing?.vector?.svg).toContain('data-omi-font-family="OMI Browser Fixture Regular"');
  expect(saved.svg).toContain('label-glyph-1'); expect(saved.svg).toContain('label-glyph-2');
  expect(saved.svg).toContain('#00aa44'); expect(saved.svg).not.toContain('Original label');
  expect(saved.svg).not.toMatch(/<text\b/);
  await page.setViewportSize({ width: 1440, height: 900 });
  await image.getByRole('button', { name: 'Edit image', exact: true }).click();
  await dialog.getByRole('button', { name: 'Object editing', exact: true }).click();
  await dialog.locator('[data-element-id="triangle"]').click();
  await dialog.getByRole('textbox', { name: 'Fill', exact: true }).fill('#ff00ff');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const unchanged = await page.evaluate(async blockId => {
    const [{ useStudioStore }, { findManuscriptBlock }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/manuscriptTreeTraversal.ts'),
    ]);
    return findManuscriptBlock(useStudioStore.getState().manuscript.sections, blockId)!.block.visual;
  }, blockId);
  expect(unchanged).toEqual(saved.visual); expect(uploads).toEqual([]);
});

test('SVG service runs Boolean geometry in the actual worker and preserves a curved hole', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ applyVectorBoolean }, { inspectVectorDocument }] = await Promise.all([
      import('/src/services/vectorBooleanOperations.ts'), import('/src/services/vectorDocumentEditing.ts'),
    ]);
    const ring = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle id="outer" cx="50" cy="50" r="40" fill="red"/><circle id="inner" cx="50" cy="50" r="20" fill="red"/></svg>';
    const rectangles = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect id="left" x="10" y="10" width="50" height="40" fill="red"/><rect id="right" x="40" y="10" width="50" height="40" fill="red"/></svg>';
    const subtracted = await applyVectorBoolean(ring, ['outer', 'inner'], 'subtract');
    const united = await applyVectorBoolean(rectangles, ['left', 'right'], 'union');
    const raster = async (svg: string, points: [number, number][]) => {
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), image = new Image();
      try {
        await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = reject; image.src = url; });
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 100;
        const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0, 100, 100);
        return points.map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data));
      } finally { URL.revokeObjectURL(url); }
    };
    const controller = new AbortController();
    const pending = applyVectorBoolean(ring, ['outer', 'inner'], 'subtract', { signal: controller.signal });
    controller.abort();
    let cancelled = false;
    try { await pending; } catch (error) { cancelled = (error as { code?: string }).code === 'cancelled'; }
    return { subtracted, united, paths: inspectVectorDocument(subtracted).elements.filter(element => element.tag === 'path').length,
      ringPixels: await raster(subtracted, [[50, 50], [50, 20], [5, 5]]),
      unionPixels: await raster(united, [[20, 30], [50, 30], [80, 30], [95, 30]]), cancelled };
  });
  expect(result.paths).toBe(1); expect(result.subtracted).toMatch(/\bC/);
  expect(result.subtracted).toContain('data-omi-boolean-operation="subtract"');
  expect(result.ringPixels).toEqual([[0, 0, 0, 0], [255, 0, 0, 255], [0, 0, 0, 0]]);
  expect(result.unionPixels).toEqual([[255, 0, 0, 255], [255, 0, 0, 255], [255, 0, 0, 255], [0, 0, 0, 0]]);
  expect(result.united).toContain('data-omi-boolean-operation="union"'); expect(result.cancelled).toBe(true);
});

test('SVG service rejects object mutation and original restoration after external label geometry is attached', async ({ page }) => {
  const fixture = await openVectorFixture(page);
  const result = await page.evaluate(async ({ blockId, sourceAssetId }) => {
    const [{ useStudioStore }, actions, vector, { DEFAULT_IMAGE_EDITS }, { stageUpdateVisualBlock }, { createTextBox },
      { findManuscriptBlock }, repository, { sha256Hex }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/app/imageEditingActions.ts'), import('/src/services/vectorDocumentEditing.ts'),
      import('/src/model/imageEditing.ts'), import('/src/app/visualBlockActions.ts'), import('/src/model/textBoxes.ts'),
      import('/src/model/manuscriptTreeTraversal.ts'), import('/src/services/assetRepository.ts'), import('/src/model/assets.ts'),
    ]);
    const session = await actions.loadImageEditingSession(blockId);
    const firstEdit = vector.applyVectorDocumentEdit(session.vectorSvg!, { type: 'attributes', id: 'triangle', attributes: { fill: '#00aa44' } });
    await actions.applyImageEditingSession(session, DEFAULT_IMAGE_EDITS, undefined, firstEdit);
    const visual = findManuscriptBlock(useStudioStore.getState().manuscript.sections, blockId)!.block.visual!;
    if (visual.kind !== 'image') throw new Error('Missing fixture');
    stageUpdateVisualBlock(blockId, { ...visual, textBoxes: [{ ...createTextBox('Fixed geometry'), x: 20, y: 30, width: 90, height: 24 }] });
    useStudioStore.getState().checkpoint('manual');
    const locked = await actions.loadImageEditingSession(blockId);
    const before = JSON.stringify(findManuscriptBlock(useStudioStore.getState().manuscript.sections, blockId)!.block.visual);
    const secondEdit = vector.applyVectorDocumentEdit(locked.vectorSvg!, { type: 'attributes', id: 'label', attributes: {}, text: 'Blocked object edit' });
    let editCode = '', restoreCode = '';
    try { await actions.applyImageEditingSession(locked, locked.recipe, undefined, secondEdit); }
    catch (error) { editCode = (error as { code: string }).code; }
    try { await actions.restoreImageEditingSession(locked); }
    catch (error) { restoreCode = (error as { code: string }).code; }
    return { editCode, restoreCode, geometryLocked: locked.geometryLocked, canRestore: locked.canRestore,
      unchanged: JSON.stringify(findManuscriptBlock(useStudioStore.getState().manuscript.sections, blockId)!.block.visual) === before,
      originalDigest: await sha256Hex((await repository.getAssetPayload(locked.manuscriptId, sourceAssetId))!) };
  }, { blockId, sourceAssetId });
  expect(result.geometryLocked).toBe(true); expect(result.canRestore).toBe(false);
  expect(result.editCode).toBe('geometry-locked'); expect(result.restoreCode).toBe('geometry-locked');
  expect(result.unchanged).toBe(true); expect(result.originalDigest).toBe(fixture.sourceDigest);
});

test('a new blank SVG accepts real letter outlines and a long freehand path while cancelled gestures leave the draft intact', async ({ page }) => {
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.locator('.focus-insert-menu-trigger').click();
  await page.getByRole('button', { name: 'New vector graphic', exact: true }).click();
  const image = page.locator('.omi-visual-block--image').last();
  const createdBlockId = await image.getAttribute('data-block-id');
  await image.getByRole('button', { name: 'Edit image', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit image', exact: true });
  await expect(dialog.getByText('Preview ready', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Object editing', exact: true }).click();
  await dialog.getByRole('button', { name: 'Add text', exact: true }).click();
  const selected = dialog.locator('.vector-element-list button[data-element-id][aria-pressed="true"]');
  const textId = await selected.getAttribute('data-element-id');
  await dialog.getByRole('textbox', { name: 'Text content', exact: true }).fill('AO');
  await dialog.getByLabel('Font file', { exact: true }).setInputFiles({ name: 'omi-blank-fixture.otf', mimeType: 'font/otf', buffer: fixtureFont() });
  await dialog.getByRole('button', { name: 'Convert text to paths', exact: true }).click();
  await expect(dialog.locator(`[data-element-id="${textId}-glyph-2"]`)).toBeVisible();
  const elementCount = await dialog.locator('.vector-element-list button[data-element-id]').count();
  const canvas = dialog.getByRole('application', { name: 'Vector canvas', exact: true });
  await dialog.getByRole('button', { name: 'Freehand', exact: true }).click();
  await canvas.scrollIntoViewIfNeeded();
  const bounds = (await canvas.boundingBox())!;
  await canvas.evaluate(element => element.addEventListener('pointerdown', event => {
    element.setAttribute('data-test-pointer-id', String((event as PointerEvent).pointerId));
  }, { once: true }));
  await page.mouse.move(bounds.x + bounds.width * .1, bounds.y + bounds.height * .7);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .4, bounds.y + bounds.height * .8, { steps: 12 });
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Whole image', exact: true })).toBeDisabled();
  const pointerId = Number(await canvas.getAttribute('data-test-pointer-id'));
  await canvas.dispatchEvent('pointercancel', { pointerId, pointerType: 'mouse', bubbles: true });
  await page.mouse.up();
  await expect(dialog.locator('.vector-element-list button[data-element-id]')).toHaveCount(elementCount);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Freehand', exact: true }).click();
  await canvas.scrollIntoViewIfNeeded();
  const drawing = (await canvas.boundingBox())!;
  await page.mouse.move(drawing.x + drawing.width * .1, drawing.y + drawing.height * .7);
  await page.mouse.down();
  for (let index = 1; index <= 80; index++) {
    await page.mouse.move(drawing.x + drawing.width * (.1 + .75 * index / 80),
      drawing.y + drawing.height * (.7 + Math.sin(index / 5) * .08));
  }
  await page.mouse.up();
  await expect(dialog.locator('.vector-element-list button[data-element-id]')).toHaveCount(elementCount + 1);
  expect(await dialog.getByRole('combobox', { name: 'Node', exact: true }).locator('option').count()).toBeGreaterThan(50);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const result = await page.evaluate(async id => {
    const [{ useStudioStore }, { findManuscriptBlock }, { inspectVectorDocument }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/manuscriptTreeTraversal.ts'), import('/src/services/vectorDocumentEditing.ts'),
    ]);
    const visual = findManuscriptBlock(useStudioStore.getState().manuscript.sections, id!)!.block.visual!;
    if (visual.kind !== 'image' || !visual.imageEditing?.vector) throw new Error('The new SVG was not preserved as an editable vector');
    const view = inspectVectorDocument(visual.imageEditing.vector.svg);
    return { type: visual.mediaType, glyphs: view.elements.filter(element => element.id.includes('-glyph-')).length,
      longest: Math.max(...view.elements.map(element => element.path?.length ?? 0)), svg: view.svg };
  }, createdBlockId);
  expect(result.type).toBe('image/svg+xml'); expect(result.glyphs).toBe(2); expect(result.longest).toBeGreaterThan(50);
  expect(result.svg).not.toMatch(/<text\b|data:image\/png/);
});
