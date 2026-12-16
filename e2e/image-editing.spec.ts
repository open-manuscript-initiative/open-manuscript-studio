import { PNG } from 'pngjs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';
import { loadVisualFixtureModules } from './support/visualFixture';
import { openPublicationWorkspace } from './support/publicationWorkspace';

const blockId = 'image-editing-fixture';
const sourceAssetId = 'image-editing-original';
const publicationApiRoute = (url: URL) => /^\/api\/(?:v1\/)?publication\//i.test(url.pathname);

async function openImageDocument(page: Page) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const modules = await loadVisualFixtureModules(page);
  const fixture = await page.evaluate(async ({ sourceAssetId }) => {
    const [{ useStudioStore }, { createAssetMetadata }, { putAssetPayload }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/assets.ts'),
      import('/src/services/assetRepository.ts'),
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 160;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ff0000'; context.fillRect(0, 0, 160, 160);
    context.fillStyle = '#0000ff'; context.fillRect(160, 0, 160, 160);
    const blob = await new Promise<Blob>(resolve => { canvas.toBlob(value => resolve(value!), 'image/png'); });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const asset = await createAssetMetadata(bytes, {
      id: sourceAssetId, mediaType: 'image/png', fileName: 'red-and-blue.png', role: 'figure',
    });
    const manuscriptId = useStudioStore.getState().manuscript.id;
    await putAssetPayload(manuscriptId, asset.id, bytes);
    return { asset, manuscriptId, sourceDigest: asset.checksum.value };
  }, { sourceAssetId });
  await modules.evaluate(({ store: { useStudioStore }, blocks: { createImageBlock } }, { asset, blockId }) => {
    const manuscript = useStudioStore.getState().manuscript;
    useStudioStore.getState().loadManuscript({
      ...manuscript, title: 'Local image editing', assets: [asset],
      sections: [{ id: 'image-editing-section', title: 'Images', blocks: [createImageBlock({
        src: '', assetId: asset.id, mediaType: 'image/png', fileName: asset.fileName,
        alt: 'Original red and blue image', width: 320, height: 160,
      }, blockId)] }],
    });
  }, { asset: fixture.asset, blockId }).finally(() => modules.dispose());
  await expect(page.locator(`.omi-visual-block--image[data-block-id="${blockId}"]`).getByRole('button', { name: 'Edit image', exact: true })).toBeVisible();
  return fixture;
}

async function readImage(page: Page) {
  return page.evaluate(async blockId => {
    const [{ useStudioStore }, { getAssetPayload }, { sha256Hex }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/services/assetRepository.ts'),
      import('/src/model/assets.ts'),
    ]);
    const manuscript = useStudioStore.getState().manuscript;
    const visual = manuscript.sections.flatMap(section => section.blocks).find(block => block.id === blockId)!.visual!;
    if (visual.kind !== 'image') throw new Error('The fixture image disappeared.');
    const bytes = visual.assetId ? await getAssetPayload(manuscript.id, visual.assetId) : undefined;
    let pixels: number[] = [], width = 0, height = 0;
    if (bytes) {
      const bitmap = await createImageBitmap(new Blob([bytes], { type: visual.mediaType }));
      width = bitmap.width; height = bitmap.height;
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d')!; context.drawImage(bitmap, 0, 0); bitmap.close();
      pixels = Array.from(context.getImageData(Math.floor(width / 2), Math.floor(height / 2), 1, 1).data);
    }
    return {
      manuscriptId: manuscript.id, visual, assetIds: (manuscript.assets ?? []).map(asset => asset.id),
      width, height, pixels, digest: bytes ? await sha256Hex(bytes) : undefined,
    };
  }, blockId);
}

async function openImageEditor(page: Page) {
  await page.locator(`.omi-visual-block--image[data-block-id="${blockId}"]`).getByRole('button', { name: 'Edit image', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit image', exact: true });
  await expect(dialog.getByText('Preview ready', { exact: true })).toBeVisible();
  return dialog;
}

test('tone histogram compares the same raster crop and refreshes after tone changes without saving', async ({ page }) => {
  const fixture = await openImageDocument(page);
  const dialog = await openImageEditor(page);
  await dialog.getByRole('button', { name: 'Tone histogram' }).click();
  const table = dialog.getByRole('table', { name: 'Tone histogram' });
  const samples = table.getByRole('row', { name: /Sampled pixels/ });
  const white = table.getByRole('row', { name: /Pure white/ });
  await expect(samples.getByRole('cell')).toHaveText(['51,200', '51,200']);
  await expect(white.getByRole('cell')).toHaveText(['0%', '0%']);

  await dialog.getByRole('spinbutton', { name: 'Crop width (px)' }).fill('160');
  await dialog.getByRole('spinbutton', { name: 'Crop width (px)' }).press('Tab');
  await expect(samples.getByRole('cell')).toHaveText(['25,600', '25,600']);
  await dialog.getByRole('combobox', { name: 'Histogram channel' }).selectOption('red');
  await dialog.getByRole('slider', { name: 'Brightness' }).fill('100');
  await expect(white.getByRole('cell')).toHaveText(['0%', '100%']);
  await dialog.getByRole('slider', { name: 'Brightness' }).fill('0');
  await expect(white.getByRole('cell')).toHaveText(['0%', '0%']);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const image = await readImage(page);
  expect(image.digest).toBe(fixture.sourceDigest);
  expect(image.assetIds).toEqual([fixture.asset.id]);
});

test('advanced raster tone renders, saves and reopens without altering the original asset', async ({ page }) => {
  const fixture = await openImageDocument(page);
  let dialog = await openImageEditor(page);
  await dialog.getByRole('button', { name: 'Advanced tone', exact: true }).click();
  await dialog.getByRole('slider', { name: 'Blue gain' }).fill('0.5');
  await dialog.getByRole('slider', { name: 'Curve midtones (128)' }).fill('100');
  await expect(dialog.getByText('Preview ready', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const edited = await readImage(page);
  expect(edited.visual.imageEditing?.version).toBe(3);
  expect(edited.visual.imageEditing?.recipe.tone).toMatchObject({ blueGain: .5, curve: [64, 100, 192] });
  expect(edited.pixels).toEqual([0, 0, 100, 255]);
  expect(edited.assetIds).toContain(fixture.asset.id);
  dialog = await openImageEditor(page);
  await expect(dialog.getByRole('slider', { name: 'Blue gain' })).toHaveValue('0.5');
  await expect(dialog.getByRole('slider', { name: 'Curve midtones (128)' })).toHaveValue('100');
  await dialog.getByRole('button', { name: 'Reset advanced tone', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(dialog.getByRole('slider', { name: 'Blue gain' })).toHaveValue('0.5');
  await dialog.getByRole('button', { name: 'Reset advanced tone', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const restored = await readImage(page);
  expect(restored.visual.imageEditing).toBeUndefined();
  expect(restored.digest).toBe(fixture.sourceDigest);
});

function storedZipEntries(values: number[]) {
  const bytes = Uint8Array.from(values), view = new DataView(bytes.buffer);
  const entries = new Map<string, Uint8Array>();
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    expect(view.getUint16(offset + 8, true)).toBe(0);
    const size = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true), extraLength = view.getUint16(offset + 28, true);
    const start = offset + 30, dataStart = start + nameLength + extraLength;
    const name = new TextDecoder().decode(bytes.subarray(start, start + nameLength));
    entries.set(name, bytes.slice(dataStart, dataStart + size));
    offset = dataStart + size;
  }
  return entries;
}

test('the real local worker produces exact crop, clockwise rotation and flip pixels without transferring the original', async ({ page }) => {
  await installMockStudioApi(page);
  await page.goto('/');
  const uploads: string[] = [];
  await page.route(publicationApiRoute, route => {
    if (route.request().method() === 'POST') uploads.push(route.request().url());
    return route.abort();
  });
  const result = await page.evaluate(async () => {
    const [{ renderEditedImage }, { DEFAULT_IMAGE_EDITS }, { sha256Hex }] = await Promise.all([
      import('/src/services/imageEditing.ts'), import('/src/model/imageEditing.ts'), import('/src/model/assets.ts'),
    ]);
    const colors = [
      [255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 255, 255],
      [0, 255, 255, 255], [255, 0, 255, 255], [255, 255, 0, 255], [0, 0, 0, 0],
    ];
    const source = document.createElement('canvas'); source.width = 4; source.height = 2;
    source.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(colors.flat()), 4, 2), 0, 0);
    const blob = await new Promise<Blob>(resolve => { source.toBlob(value => resolve(value!), 'image/png'); });
    const bytes = new Uint8Array(await blob.arrayBuffer()), digestBefore = await sha256Hex(bytes);
    const nativeCreateImageBitmap = window.createImageBitmap;
    let mainThreadDecodes = 0;
    // The renderer must actually use its dedicated worker on a supporting browser.
    window.createImageBitmap = (() => { mainThreadDecodes++; throw new Error('Unexpected main-thread decode'); }) as typeof createImageBitmap;
    try {
      const samples = [];
      for (const change of [
        { crop: { x: 0.5, y: 0, width: 0.5, height: 1 } }, { rotation: 90 },
        { flipX: true }, { flipY: true },
      ]) {
        const rendered = await renderEditedImage(bytes, 'image/png', { ...DEFAULT_IMAGE_EDITS, ...change });
        const bitmap = await Reflect.apply(nativeCreateImageBitmap, window, [rendered.blob]);
        const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
        const context = canvas.getContext('2d')!; context.drawImage(bitmap, 0, 0); bitmap.close();
        samples.push({
          width: rendered.width, height: rendered.height, backend: rendered.backend, type: rendered.blob.type,
          pixels: Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data),
        });
      }
      const preview = await renderEditedImage(bytes, 'image/png', DEFAULT_IMAGE_EDITS, { previewMaxEdge: 2 });
      const full = await renderEditedImage(bytes, 'image/png', DEFAULT_IMAGE_EDITS);
      const resized = await renderEditedImage(bytes, 'image/png', { ...DEFAULT_IMAGE_EDITS, outputWidth: 2 });
      // Real JPEG encoding plus an EXIF orientation=6 APP1 segment. The crop
      // coordinates refer to the displayed portrait, not its encoded landscape.
      source.width = 80; source.height = 40;
      const jpegContext = source.getContext('2d')!;
      jpegContext.fillStyle = '#ff0000'; jpegContext.fillRect(0, 0, 40, 40);
      jpegContext.fillStyle = '#0000ff'; jpegContext.fillRect(40, 0, 40, 40);
      const webpBlob = await new Promise<Blob>(resolve => { source.toBlob(value => resolve(value!), 'image/webp', 1); });
      const webp = await renderEditedImage(new Uint8Array(await webpBlob.arrayBuffer()), 'image/webp', {
        ...DEFAULT_IMAGE_EDITS, crop: { x: 0.5, y: 0, width: 0.5, height: 1 }, flipX: true,
      });
      const jpegBlob = await new Promise<Blob>(resolve => { source.toBlob(value => resolve(value!), 'image/jpeg', 1); });
      const jpeg = new Uint8Array(await jpegBlob.arrayBuffer());
      const exif = new Uint8Array([
        255, 225, 0, 34, 69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0,
        1, 0, 18, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
      ]);
      const orientedJpeg = new Uint8Array(jpeg.length + exif.length);
      orientedJpeg.set(jpeg.subarray(0, 2)); orientedJpeg.set(exif, 2); orientedJpeg.set(jpeg.subarray(2), exif.length + 2);
      const oriented = await renderEditedImage(orientedJpeg, 'image/jpeg', {
        ...DEFAULT_IMAGE_EDITS, crop: { x: 0, y: 0.5, width: 1, height: 0.5 },
      });
      const orientedBitmap = await Reflect.apply(nativeCreateImageBitmap, window, [oriented.blob]);
      source.width = orientedBitmap.width; source.height = orientedBitmap.height;
      const orientedContext = source.getContext('2d')!; orientedContext.drawImage(orientedBitmap, 0, 0); orientedBitmap.close();
      const orientedPixel = Array.from(orientedContext.getImageData(20, 20, 1, 1).data);
      return {
        colors, samples, mainThreadDecodes, digestBefore, digestAfter: await sha256Hex(bytes), byteLength: bytes.byteLength,
        preview: [preview.width, preview.height, preview.sourceWidth, preview.sourceHeight],
        full: [full.width, full.height], resized: [resized.width, resized.height],
        oriented: [oriented.width, oriented.height, oriented.sourceWidth, oriented.sourceHeight], orientedPixel,
        webp: [webp.width, webp.height, webp.sourceWidth, webp.sourceHeight], webpOutputType: webp.blob.type,
      };
    } finally { window.createImageBitmap = nativeCreateImageBitmap; }
  });
  expect(result.mainThreadDecodes).toBe(0);
  expect(result.byteLength).toBeGreaterThan(0);
  expect(result.digestAfter).toBe(result.digestBefore);
  const expected = [[2, 3, 6, 7], [4, 0, 5, 1, 6, 2, 7, 3], [3, 2, 1, 0, 7, 6, 5, 4], [4, 5, 6, 7, 0, 1, 2, 3]];
  expect(result.samples.map(sample => [sample.width, sample.height])).toEqual([[2, 2], [2, 4], [4, 2], [4, 2]]);
  result.samples.forEach((sample, index) => {
    expect(sample.backend).toBe('worker'); expect(sample.type).toBe('image/png');
    expect(sample.pixels).toEqual(expected[index]!.flatMap(pixel => result.colors[pixel]!));
  });
  expect(result.preview).toEqual([2, 1, 4, 2]);
  expect(result.full).toEqual([4, 2]); expect(result.resized).toEqual([2, 1]);
  expect(result.oriented).toEqual([40, 40, 40, 80]);
  expect(result.webp).toEqual([40, 40, 80, 40]); expect(result.webpOutputType).toBe('image/png');
  expect(result.orientedPixel[0]).toBeLessThan(10); expect(result.orientedPixel[1]).toBeLessThan(10);
  expect(result.orientedPixel[2]).toBeGreaterThan(240); expect(result.orientedPixel[3]).toBe(255);
  expect(uploads).toEqual([]);
});

test('fallback rendering preserves pixels and cancellation, unsupported inputs and source limits reject cleanly', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ renderEditedImage }, { DEFAULT_IMAGE_EDITS, DEFAULT_RASTER_TONE }, { sha256Hex }] = await Promise.all([
      import('/src/services/imageEditing.ts'), import('/src/model/imageEditing.ts'), import('/src/model/assets.ts'),
    ]);
    const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 1;
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]), 2, 1), 0, 0);
    const blob = await new Promise<Blob>(resolve => { canvas.toBlob(value => resolve(value!), 'image/png'); });
    const bytes = new Uint8Array(await blob.arrayBuffer()), before = await sha256Hex(bytes);
    const originalWorker = window.Worker;
    Object.defineProperty(window, 'Worker', { configurable: true, writable: true, value: undefined });
    let fallback, advancedFallback;
    const advanced = { ...DEFAULT_IMAGE_EDITS, tone: { ...DEFAULT_RASTER_TONE, blueGain: .5, curve: [64, 100, 192] as const } };
    const pixels = async (result: Awaited<ReturnType<typeof renderEditedImage>>) => {
      const bitmap = await createImageBitmap(result.blob);
      const context = canvas.getContext('2d')!; context.clearRect(0, 0, 2, 1); context.drawImage(bitmap, 0, 0); bitmap.close();
      return { backend: result.backend, pixels: Array.from(context.getImageData(0, 0, 2, 1).data) };
    };
    try {
      const rendered = await renderEditedImage(bytes, 'image/png', { ...DEFAULT_IMAGE_EDITS, flipX: true });
      const bitmap = await createImageBitmap(rendered.blob);
      const context = canvas.getContext('2d')!; context.clearRect(0, 0, 2, 1); context.drawImage(bitmap, 0, 0); bitmap.close();
      fallback = { backend: rendered.backend, pixels: Array.from(context.getImageData(0, 0, 2, 1).data) };
      advancedFallback = await pixels(await renderEditedImage(bytes, 'image/png', advanced));
    } finally { Object.defineProperty(window, 'Worker', { configurable: true, writable: true, value: originalWorker }); }
    const advancedWorker = await pixels(await renderEditedImage(bytes, 'image/png', advanced));
    const errors: string[] = [];
    const reject = async (operation: Promise<unknown>) => {
      try { await operation; return 'resolved'; } catch (error) { return (error as { code?: string; name: string }).code ?? (error as Error).name; }
    };
    const cancelled = new AbortController(); cancelled.abort();
    errors.push(await reject(renderEditedImage(bytes, 'image/png', DEFAULT_IMAGE_EDITS, { signal: cancelled.signal })));
    errors.push(await reject(renderEditedImage(new TextEncoder().encode('GIF89a'), 'image/gif', DEFAULT_IMAGE_EDITS)));
    errors.push(await reject(renderEditedImage(bytes, 'image/jpeg', DEFAULT_IMAGE_EDITS)));
    errors.push(await reject(renderEditedImage(new Uint8Array([0, 1, 2]), 'image/png', DEFAULT_IMAGE_EDITS)));
    const hugeHeader = bytes.slice();
    new DataView(hugeHeader.buffer).setUint32(16, 20_000); new DataView(hugeHeader.buffer).setUint32(20, 20_000);
    errors.push(await reject(renderEditedImage(hugeHeader, 'image/png', DEFAULT_IMAGE_EDITS)));
    errors.push(await reject(renderEditedImage(bytes, 'image/png', { ...DEFAULT_IMAGE_EDITS, outputWidth: 3 })));
    const active = new AbortController();
    const pending = renderEditedImage(bytes, 'image/png', DEFAULT_IMAGE_EDITS, { signal: active.signal });
    active.abort(); errors.push(await reject(pending));
    const recovery = await renderEditedImage(bytes, 'image/png', DEFAULT_IMAGE_EDITS);
    return { fallback, advancedFallback, advancedWorker, errors, before, after: await sha256Hex(bytes), recovery: [recovery.width, recovery.height] };
  });
  expect(result.advancedFallback.backend).toBe('main-thread');
  expect(result.advancedWorker.backend).toBe('worker');
  expect(result.advancedFallback.pixels).toEqual([255, 0, 0, 255, 0, 0, 100, 255]);
  expect(result.advancedWorker.pixels).toEqual(result.advancedFallback.pixels);
  expect(result.fallback.backend).toBe('main-thread');
  expect(result.fallback.pixels).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
  expect(result.errors[0]).toBe('cancelled');
  expect(result.errors[1]).toBe('unsupported-source');
  expect(result.errors.slice(2, 4)).not.toContain('resolved');
  expect(result.errors[4]).toBe('source-limit'); expect(result.errors[5]).toBe('output-limit');
  expect(result.errors[6]).toBe('cancelled'); expect(result.recovery).toEqual([2, 1]);
  expect(result.after).toBe(result.before);
});

test('Apply and Cancel preserve the original, exports contain the edited raster, and both portable formats reopen for restoration', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const fixture = await openImageDocument(page), original = await readImage(page);
  const uploads: string[] = [];
  await page.route(publicationApiRoute, route => {
    if (route.request().method() === 'POST') uploads.push(route.request().url());
    return route.abort();
  });
  let dialog = await openImageEditor(page);
  await dialog.getByRole('button', { name: 'Rotate right', exact: true }).click();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await readImage(page)).toEqual(original);
  dialog = await openImageEditor(page);
  await dialog.getByRole('spinbutton', { name: 'Crop width (px)', exact: true }).fill('160');
  await dialog.getByRole('spinbutton', { name: 'Crop X (px)', exact: true }).fill('160');
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Export artwork' }).click();
  const panel = page.getByRole('dialog', { name: 'Export artwork' });
  await expect(panel.getByLabel('File format')).toHaveValue('png');
  await expect(panel.locator('option[value="svg"]')).toHaveCount(0);
  const [file] = await Promise.all([page.waitForEvent('download'), panel.getByRole('button', { name: 'Save file' }).click()]);
  const png = PNG.sync.read(await readFile(await file.path()));
  expect([png.width, png.height]).toEqual([160,160]);
  expect([...png.data.subarray(0,4)]).toEqual([0,0,255,255]);
  expect(await readImage(page)).toEqual(original);
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const edited = await readImage(page);
  expect(edited.visual.assetId).not.toBe(sourceAssetId);
  expect([edited.width, edited.height]).toEqual([160, 160]);
  expect(edited.pixels).toEqual([0, 0, 255, 255]);
  expect(edited.visual.imageEditing?.source.assetId).toBe(sourceAssetId);
  expect(edited.visual.alt).toBe(original.visual.alt);
  expect(edited.assetIds).toContain(sourceAssetId);
  dialog = await openImageEditor(page);
  await expect(dialog.getByRole('spinbutton', { name: 'Crop X (px)', exact: true })).toHaveValue('160');
  await expect(dialog.getByRole('spinbutton', { name: 'Crop width (px)', exact: true })).toHaveValue('160');
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('image-editor-desktop.png') });
  await page.setViewportSize({ width: 480, height: 900 });
  const bounds = await dialog.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(481);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('image-editor-mobile.png') });
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  expect((await readImage(page)).visual).toEqual(edited.visual);
  await page.setViewportSize({ width: 1440, height: 900 });

  const exported = await page.evaluate(async ({ blockId, sourceAssetId }) => {
    const [{ useStudioStore }, { buildOmiContainer }, { inspectOmiContainer }, { buildHtmlPackage }, { buildRegisteredExport }, assets, repository, actions] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/services/omiContainer.ts'), import('/src/services/omiContainerImport.ts'),
      import('/src/services/exportHtmlPackage.ts'), import('/src/services/exchangeAdapters.ts'), import('/src/model/assets.ts'), import('/src/services/assetRepository.ts'),
      import('/src/app/imageEditingActions.ts'),
    ]);
    useStudioStore.getState().checkpoint('manual');
    const manuscript = useStudioStore.getState().manuscript;
    const container = await buildOmiContainer(manuscript), html = await buildHtmlPackage(manuscript);
    const plan = await inspectOmiContainer(container.bytes);
    if (!plan.manuscript) throw new Error(JSON.stringify(plan.diagnostics));
    const visual = plan.manuscript.sections.flatMap(section => section.blocks).find(block => block.id === blockId)!.visual!;
    if (visual.kind !== 'image') throw new Error('Expected imported image');
    // Office export must resolve asset-backed images after a real .omi import.
    for (const asset of plan.assets) await repository.putAssetPayload(plan.manuscript.id, asset.metadata.id, asset.bytes);
    const docx = await buildRegisteredExport('docx', plan.manuscript);
    const odt = await buildRegisteredExport('odt', plan.manuscript);
    const epub = await buildRegisteredExport('epub', plan.manuscript);
    useStudioStore.getState().loadManuscript(plan.manuscript);
    const reopened = await actions.loadImageEditingSession(blockId);
    const reopenedSourceDigest = await assets.sha256Hex(reopened.sourceBytes);
    useStudioStore.getState().loadManuscript(manuscript);
    return {
      validForExport: container.validForExport, validForImport: plan.validForImport,
      containerDiagnostics: container.diagnostics, importDiagnostics: plan.diagnostics,
      importedSrc: visual.src, importedSourceDataUrl: visual.imageEditing?.source.dataUrl,
      importedSourceId: visual.imageEditing?.source.assetId,
      reopenedSourceDigest, reopenedSourceSize: [reopened.sourceWidth, reopened.sourceHeight],
      importedAssetDigests: await Promise.all(plan.assets.map(async asset => ({ id: asset.metadata.id, digest: await assets.sha256Hex(asset.bytes) }))),
      sourceDigest: await assets.sha256Hex((await repository.getAssetPayload(manuscript.id, sourceAssetId))!),
      htmlAssetIds: html.manifest.entries.filter(entry => entry.role === 'asset').map(entry => entry.assetId),
      html: Array.from(html.bytes), docx: Array.from(new Uint8Array(await docx.blob.arrayBuffer())),
      odt: Array.from(new Uint8Array(await odt.blob.arrayBuffer())),
      epub: Array.from(new Uint8Array(await epub.blob.arrayBuffer())),
    };
  }, { blockId, sourceAssetId });
  expect(exported.validForExport, JSON.stringify(exported.containerDiagnostics)).toBe(true);
  expect(exported.validForImport, JSON.stringify(exported.importDiagnostics)).toBe(true);
  expect(exported.importedSrc).toBe(''); expect(exported.importedSourceDataUrl).toBeUndefined();
  expect(exported.importedSourceId).toBe(sourceAssetId);
  expect(exported.sourceDigest).toBe(fixture.sourceDigest);
  expect(exported.reopenedSourceDigest).toBe(fixture.sourceDigest);
  expect(exported.reopenedSourceSize).toEqual([320, 160]);
  expect(exported.importedAssetDigests).toEqual(expect.arrayContaining([
    { id: sourceAssetId, digest: fixture.sourceDigest }, { id: edited.visual.assetId, digest: edited.digest },
  ]));
  expect(exported.htmlAssetIds).toEqual([edited.visual.assetId]);
  for (const [kind, bytes, mediaPattern] of [
    ['HTML', exported.html, /^media\//], ['DOCX', exported.docx, /^word\/media\//], ['ODT', exported.odt, /^Pictures\//],
    ['EPUB', exported.epub, /(?:^|\/)images\//],
  ] as const) {
    const media = [...storedZipEntries(bytes)].filter(([name]) => mediaPattern.test(name));
    expect(media.length, `${kind} must contain the actual edited image`).toBeGreaterThan(0);
    const digests = media.map(([, data]) => createHash('sha256').update(data).digest('hex'));
    expect(digests, kind).toContain(edited.digest);
    expect(digests, `${kind} must not publish the uncropped source`).not.toContain(fixture.sourceDigest);
  }

  // Plain .omi.json is a native working-file format: its inline originals must
  // survive on another device where neither repository payload exists yet.
  const portable = await page.evaluate(async ({ blockId, sourceAssetId }) => {
    const [{ useStudioStore }, { serializeOmiJson }, { parseOmiJson }, repository, actions, { sha256Hex }, { DEFAULT_IMAGE_EDITS }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/services/exportOmi.ts'), import('/src/services/omiPortableFormat.ts'),
      import('/src/services/assetRepository.ts'), import('/src/app/imageEditingActions.ts'), import('/src/model/assets.ts'), import('/src/model/imageEditing.ts'),
    ]);
    const manuscript = useStudioStore.getState().manuscript;
    const parsed = parseOmiJson(serializeOmiJson(manuscript));
    const visual = parsed.sections.flatMap(section => section.blocks).find(block => block.id === blockId)!.visual!;
    if (visual.kind !== 'image') throw new Error('Expected parsed image');
    for (const asset of parsed.assets ?? []) await repository.deleteAssetPayload(parsed.id, asset.id);
    useStudioStore.getState().loadManuscript(parsed);
    const session = await actions.loadImageEditingSession(blockId);
    const recipe = session.recipe;
    const loadedSourceDigest = await sha256Hex(session.sourceBytes);
    await actions.applyImageEditingSession(session, DEFAULT_IMAGE_EDITS);
    const restored = useStudioStore.getState().manuscript.sections.flatMap(section => section.blocks).find(block => block.id === blockId)!.visual!;
    return {
      sourceWasPortable: Boolean(visual.imageEditing?.source.dataUrl), recipe,
      loadedSourceDigest, restored,
      restoredDigest: await sha256Hex((await repository.getAssetPayload(parsed.id, sourceAssetId))!),
    };
  }, { blockId, sourceAssetId });
  expect(portable.sourceWasPortable).toBe(true);
  expect(portable.recipe.crop).toEqual({ x: 0.5, y: 0, width: 0.5, height: 1 });
  expect(portable.loadedSourceDigest).toBe(fixture.sourceDigest);
  expect(portable.restoredDigest).toBe(fixture.sourceDigest);
  expect(portable.restored.kind).toBe('image');
  expect(portable.restored.assetId).toBe(sourceAssetId); expect(portable.restored.imageEditing).toBeUndefined();
  expect(uploads).toEqual([]);
});

test('stale image edits, changed documents, explicit locks and corrupt originals never commit an asset or visual update', async ({ page }) => {
  await openImageDocument(page);
  const outcomes = await page.evaluate(async ({ blockId, sourceAssetId }) => {
    const [{ useStudioStore }, actions, { DEFAULT_IMAGE_EDITS }, { stageUpdateVisualBlock }, { registerExplicitAcceptanceOwner }, repository] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/app/imageEditingActions.ts'), import('/src/model/imageEditing.ts'),
      import('/src/app/visualBlockActions.ts'), import('/src/editor/publicationEditorActivity.ts'), import('/src/services/assetRepository.ts'),
    ]);
    const state = () => {
      const manuscript = useStudioStore.getState().manuscript;
      return { id: manuscript.id, assets: manuscript.assets, visual: manuscript.sections.flatMap(section => section.blocks).find(block => block.id === blockId)?.visual };
    };
    const applyRejected = async (session: Awaited<ReturnType<typeof actions.loadImageEditingSession>>) => {
      const before = JSON.stringify(state()); let rejected = false;
      try { await actions.applyImageEditingSession(session, { ...DEFAULT_IMAGE_EDITS, rotation: 90 }); } catch { rejected = true; }
      return { rejected, unchanged: JSON.stringify(state()) === before };
    };
    const stale = await actions.loadImageEditingSession(blockId);
    if (stale.visual.kind !== 'image') throw new Error('Expected image');
    stageUpdateVisualBlock(blockId, { ...stale.visual, alt: 'A new description supersedes this session' });
    const staleResult = await applyRejected(stale);
    const inFlightSession = await actions.loadImageEditingSession(blockId);
    const pendingApply = actions.applyImageEditingSession(inFlightSession, { ...DEFAULT_IMAGE_EDITS, rotation: 90 });
    stageUpdateVisualBlock(blockId, { ...inFlightSession.visual, alt: 'A description changed while Apply was running' });
    const afterConcurrentEdit = JSON.stringify(state()); let inFlightRejected = false;
    try { await pendingApply; } catch { inFlightRejected = true; }
    const inFlight = { rejected: inFlightRejected, unchanged: JSON.stringify(state()) === afterConcurrentEdit };
    const locked = await actions.loadImageEditingSession(blockId), release = registerExplicitAcceptanceOwner(locked.manuscriptId);
    let lockedResult;
    try { lockedResult = await applyRejected(locked); } finally { release(); }
    const cancelled = await actions.loadImageEditingSession(blockId), abort = new AbortController(); abort.abort();
    const beforeCancel = JSON.stringify(state()); let cancelRejected = false;
    try { await actions.applyImageEditingSession(cancelled, { ...DEFAULT_IMAGE_EDITS, rotation: 90 }, abort.signal); } catch { cancelRejected = true; }
    const cancellation = { rejected: cancelRejected, unchanged: JSON.stringify(state()) === beforeCancel };
    const bytes = (await repository.getAssetPayload(cancelled.manuscriptId, sourceAssetId))!;
    const corrupt = bytes.slice(); corrupt[corrupt.length - 1] ^= 0xff;
    await repository.putAssetPayload(cancelled.manuscriptId, sourceAssetId, corrupt);
    let corruptionRejected = false;
    try { await actions.loadImageEditingSession(blockId); } catch { corruptionRejected = true; }
    finally { await repository.putAssetPayload(cancelled.manuscriptId, sourceAssetId, bytes); }
    const switched = await actions.loadImageEditingSession(blockId);
    useStudioStore.getState().loadManuscript({ ...useStudioStore.getState().manuscript, id: 'another-image-editing-document', title: 'Another document', assets: [], sections: [] });
    const documentResult = await applyRejected(switched);
    return { staleResult, inFlight, lockedResult, cancellation, corruptionRejected, documentResult };
  }, { blockId, sourceAssetId });
  expect(outcomes.staleResult).toEqual({ rejected: true, unchanged: true });
  expect(outcomes.inFlight).toEqual({ rejected: true, unchanged: true });
  expect(outcomes.lockedResult).toEqual({ rejected: true, unchanged: true });
  expect(outcomes.cancellation).toEqual({ rejected: true, unchanged: true });
  expect(outcomes.corruptionRejected).toBe(true);
  expect(outcomes.documentResult).toEqual({ rejected: true, unchanged: true });
});

test('editing a DTP source changes the raster while retaining frame placement and graphic transforms', async ({ page }) => {
  await openImageDocument(page);
  const workspace = await openPublicationWorkspace(page);
  await workspace.getByRole('button', { name: 'Frames and page styles', exact: true }).click();
  await page.evaluate(async () => {
    const [{ createFrameLayout }, { stageFrameLayout }] = await Promise.all([
      import('/src/model/publicationFrames.ts'), import('/src/app/publicationFrameActions.ts'),
    ]);
    stageFrameLayout(createFrameLayout());
  });
  const editor = workspace.locator('.omi-frame-editor');
  await editor.getByRole('button', { name: 'Add graphic frame', exact: true }).click();
  await editor.getByRole('spinbutton', { name: 'Graphic X (mm)', exact: true }).fill('-7');
  await editor.getByRole('spinbutton', { name: 'Graphic rotation (°)', exact: true }).fill('17');
  const getFrame = () => page.evaluate(async blockId => {
    const [{ useStudioStore }, { getFrameLayout }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/publicationFrames.ts'),
    ]);
    return getFrameLayout(useStudioStore.getState().manuscript)!.frames.find(frame => frame.sourceBlockId === blockId)!;
  }, blockId);
  const originalFrame = await getFrame();
  await editor.getByRole('button', { name: 'Edit source image', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit image', exact: true });
  await expect(dialog.getByRole('button', { name: 'Rotate right', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Rotate right', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await getFrame()).toEqual(originalFrame);
  const image = await readImage(page);
  expect([image.width, image.height]).toEqual([160, 320]);
  expect(image.visual.imageEditing?.source.assetId).toBe(sourceAssetId);
});

test('annotated images keep label geometry fixed while tone edits and exact original restoration remain available', async ({ page }) => {
  const fixture = await openImageDocument(page);
  await page.evaluate(async blockId => {
    const [{ useStudioStore }, { stageUpdateVisualBlock }, { createTextBox }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/app/visualBlockActions.ts'), import('/src/model/textBoxes.ts'),
    ]);
    const image = useStudioStore.getState().manuscript.sections.flatMap(section => section.blocks).find(block => block.id === blockId)!.visual!;
    if (image.kind !== 'image') throw new Error('Expected image');
    stageUpdateVisualBlock(blockId, { ...image, textBoxes: [{ ...createTextBox('A preserved figure label'), x: 20, y: 30, width: 90, height: 24 }] });
  }, blockId);
  const before = await readImage(page);
  let dialog = await openImageEditor(page);
  await expect(dialog.getByRole('spinbutton', { name: 'Crop X (px)', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Rotate right', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Flip horizontally', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Correct scan' })).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'Grayscale', exact: true }).check();
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const gray = await readImage(page);
  expect(gray.visual.textBoxes).toEqual(before.visual.textBoxes);
  expect([gray.width, gray.height]).toEqual([320, 160]);
  expect(gray.pixels).toEqual([18, 18, 18, 255]);
  expect(gray.digest).not.toBe(fixture.sourceDigest);
  const rejected = await page.evaluate(async blockId => {
    const actions = await import('/src/app/imageEditingActions.ts');
    const session = await actions.loadImageEditingSession(blockId);
    const corners = [{ x: .1, y: .1 }, { x: .9, y: .1 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    for (const change of [
      () => actions.applyImageEditingSession(session, { ...session.recipe, rotation: 90 }),
      () => actions.applyImageEditingSession(session, session.recipe, undefined, undefined, undefined, corners),
    ]) {
      try { await change(); return false; }
      catch (error) { if ((error as { code?: string }).code !== 'geometry-locked') return false; }
    }
    return true;
  }, blockId);
  expect(rejected).toBe(true);
  expect((await readImage(page)).visual).toEqual(gray.visual);
  const cancelledRestore = await page.evaluate(async blockId => {
    const actions = await import('/src/app/imageEditingActions.ts');
    const session = await actions.loadImageEditingSession(blockId), controller = new AbortController();
    controller.abort();
    try { await actions.restoreImageEditingSession(session, controller.signal); return false; } catch { return true; }
  }, blockId);
  expect(cancelledRestore).toBe(true);
  expect((await readImage(page)).visual).toEqual(gray.visual);
  dialog = await openImageEditor(page);
  await dialog.getByRole('button', { name: 'Restore original image', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const restored = await readImage(page);
  expect(restored.visual.assetId).toBe(sourceAssetId); expect(restored.visual.imageEditing).toBeUndefined();
  expect(restored.visual.textBoxes).toEqual(before.visual.textBoxes);
  expect(restored.digest).toBe(fixture.sourceDigest);
});

test('resetting an imported Word crop applies the original raster and clears the old display crop', async ({ page }) => {
  const fixture = await openImageDocument(page);
  await page.evaluate(async blockId => {
    const [{ useStudioStore }, { stageUpdateVisualBlock }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/app/visualBlockActions.ts'),
    ]);
    const image = useStudioStore.getState().manuscript.sections.flatMap(section => section.blocks).find(block => block.id === blockId)!.visual!;
    if (image.kind !== 'image') throw new Error('Expected image');
    stageUpdateVisualBlock(blockId, { ...image, wordPicture: {
      cx: 3_048_000, cy: 1_524_000, crop: { l: 25_000, t: 0, r: 25_000, b: 0 },
    } });
  }, blockId);
  let dialog = await openImageEditor(page);
  await expect(dialog.getByRole('spinbutton', { name: 'Crop X (px)', exact: true })).toHaveValue('80');
  await expect(dialog.getByRole('spinbutton', { name: 'Crop width (px)', exact: true })).toHaveValue('160');
  await dialog.getByRole('button', { name: 'Reset to original', exact: true }).click();
  await expect(dialog.getByRole('spinbutton', { name: 'Crop X (px)', exact: true })).toHaveValue('0');
  await expect(dialog.getByRole('spinbutton', { name: 'Crop width (px)', exact: true })).toHaveValue('320');
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const reset = await readImage(page);
  expect(reset.visual.wordPicture?.crop).toBeUndefined();
  expect([reset.width, reset.height]).toEqual([320, 160]);
  expect(reset.pixels).toEqual([0, 0, 255, 255]);
  expect(reset.visual.imageEditing?.source.assetId).toBe(sourceAssetId);
  expect(reset.visual.imageEditing?.source.wordPicture?.crop).toEqual({ l: 25_000, t: 0, r: 25_000, b: 0 });
  // Resetting later tone edits still means the full original raster. Only the
  // separate Restore action reinstates the Word import's original display crop.
  dialog = await openImageEditor(page);
  await dialog.getByRole('checkbox', { name: 'Grayscale', exact: true }).check();
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  dialog = await openImageEditor(page);
  await dialog.getByRole('button', { name: 'Reset to original', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const resetAgain = await readImage(page);
  expect(resetAgain.visual.wordPicture?.crop).toBeUndefined();
  expect([resetAgain.width, resetAgain.height]).toEqual([320, 160]);
  expect(resetAgain.pixels).toEqual([0, 0, 255, 255]);
  dialog = await openImageEditor(page);
  await dialog.getByRole('button', { name: 'Restore original image', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const restored = await readImage(page);
  expect(restored.visual.wordPicture?.crop).toEqual({ l: 25_000, t: 0, r: 25_000, b: 0 });
  expect(restored.visual.assetId).toBe(sourceAssetId); expect(restored.visual.imageEditing).toBeUndefined();
  expect(restored.digest).toBe(fixture.sourceDigest);
});

test('pointer crop handles, keyboard movement and draft undo/redo stay local until Apply', async ({ page }) => {
  await openImageDocument(page);
  const original = await readImage(page), dialog = await openImageEditor(page);
  const width = dialog.getByRole('spinbutton', { name: 'Crop width (px)', exact: true });
  const height = dialog.getByRole('spinbutton', { name: 'Crop height (px)', exact: true });
  const x = dialog.getByRole('spinbutton', { name: 'Crop X (px)', exact: true });
  const stage = await dialog.locator('.image-editor-crop-stage').boundingBox();
  const handle = await dialog.getByRole('button', { name: 'Resize crop from bottom right', exact: true }).boundingBox();
  expect(stage).not.toBeNull(); expect(handle).not.toBeNull();
  const start = { x: handle!.x + handle!.width / 2, y: handle!.y + handle!.height / 2 };
  await page.mouse.move(start.x, start.y); await page.mouse.down();
  const end = { x: start.x - stage!.width / 4, y: start.y - stage!.height / 4 };
  await page.mouse.move(end.x, end.y, { steps: 4 });
  await page.mouse.up();
  // Check both fields against the release position before taking the undo
  // snapshot. An intermediate frame must not be accepted as the final size.
  const expectedWidth = (end.x - stage!.x) * 320 / stage!.width;
  const expectedHeight = (end.y - stage!.y) * 160 / stage!.height;
  await expect.poll(async () => Math.max(
    Math.abs(Number(await width.inputValue()) - expectedWidth),
    Math.abs(Number(await height.inputValue()) - expectedHeight),
  )).toBeLessThan(1);
  const cropped = { width: await width.inputValue(), height: await height.inputValue() };
  expect(Number(cropped.width)).toBeGreaterThan(1); expect(Number(cropped.width)).toBeLessThan(320);
  expect(Number(cropped.height)).toBeGreaterThan(1); expect(Number(cropped.height)).toBeLessThan(160);
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(width).toHaveValue('320'); await expect(height).toHaveValue('160');
  await dialog.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(width).toHaveValue(cropped.width); await expect(height).toHaveValue(cropped.height);
  const move = dialog.getByRole('button', { name: 'Move crop selection', exact: true });
  await move.focus(); await move.press('ArrowRight');
  await expect(x).toHaveValue('1');
  await move.press('Control+z'); await expect(x).toHaveValue('0');
  await expect(width).toHaveValue(cropped.width); await expect(height).toHaveValue(cropped.height);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await readImage(page)).toEqual(original);
});
