import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { singleArtworkSheet } from '../tests/fixtures/pdfArtwork';
import { vectorDraft } from './support/advancedVectorFixture';
import { fillStudioField } from './support/fillStudioField';
import { mockSessionStorage, installMockStudioApi, signInToStudio } from './support/mockStudioApi';
import { loadVisualFixtureModules } from './support/visualFixture';
import { openPublicationWorkspace } from './support/publicationWorkspace';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.context().route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => route.abort('blockedbyclient'));
});

const blockId = 'raster-figure';
async function open(page: Page, width: number, height: number, frame = false, scan = false) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const modules = await loadVisualFixtureModules(page);
  const asset = await page.evaluate(async ({ width, height, scan }) => {
    const [{ useStudioStore }, { createAssetMetadata }, { putAssetPayload }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/assets.ts'), import('/src/services/assetRepository.ts'),
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff'; context.fillRect(0, 0, width, height);
    if (scan) {
      // Paper, a stamp close to the right edge, and one isolated marginal mark.
      context.fillStyle = '#efe1c9'; context.fillRect(100, 50, 550, 500);
      context.fillStyle = '#212121';
      for (let y = 110; y < 475; y += 20) context.fillRect(135, y, 400, 3);
      context.fillStyle = '#a31831'; context.fillRect(630, 400, 80, 80);
      context.fillStyle = '#15335b'; context.fillRect(61, 170, 1, 1);
    } else {
      context.fillStyle = '#000';
      for (let i = 0; i < 5; i++) context.fillRect(1040, 788 + i * 40, 200, 2 ** i);
      context.fillStyle = '#f00'; context.fillRect(width / 2, 0, 1, height);
    }
    const png = await new Promise<Blob>(resolve => { canvas.toBlob(b => resolve(b!), 'image/png'); });
    const bytes = new Uint8Array(await png.arrayBuffer());
    const asset = await createAssetMetadata(bytes, { id: 'scan-source', mediaType: 'image/png', fileName: 'scan.png', role: 'figure' });
    const manuscript = useStudioStore.getState().manuscript;
    await putAssetPayload(manuscript.id, asset.id, bytes);
    return asset;
  }, { width, height, scan });
  await modules.evaluate(({ store: { useStudioStore }, blocks: { createImageBlock } }, { asset, blockId, width, height }) => {
    const manuscript = useStudioStore.getState().manuscript;
    useStudioStore.getState().loadManuscript({ ...manuscript, title: 'Scanned figure', assets: [asset],
      sections: [{ id: 'images', title: 'Images', blocks: [createImageBlock({
        src: '', assetId: asset.id, mediaType: 'image/png', fileName: asset.fileName, alt: 'Lines', width, height,
      }, blockId)] }] });
  }, { asset, width, height, blockId }).finally(() => modules.dispose());
  if (frame) {
    const workspace = await openPublicationWorkspace(page);
    await workspace.getByRole('button', { name: 'Frames and page styles', exact: true }).click();
    await page.evaluate(async blockId => {
      const [{ createFrameLayout, RECTANGLE_POINTS }, { stageFrameLayout }] = await Promise.all([
        import('/src/model/publicationFrames.ts'), import('/src/app/publicationFrameActions.ts'),
      ]);
      const layout = createFrameLayout(210, 297);
      layout.frames.push({ id: 'figure-frame', name: 'Figure', kind: 'graphic', page: 0, xMm: 15, yMm: 25,
        widthMm: 150, heightMm: 100, rotation: 0, styleId: layout.styles[0]!.id, sourceBlockId: blockId,
        shape: 'rectangle', points: RECTANGLE_POINTS });
      stageFrameLayout(layout);
    }, blockId);
    await workspace.getByRole('button', { name: 'Edit source image', exact: true }).click();
  } else {
    await page.locator(`.omi-visual-block--image[data-block-id="${blockId}"]`).getByRole('button', { name: 'Edit image', exact: true }).click();
  }
  const dialog = page.getByRole('dialog', { name: 'Edit image', exact: true });
  await expect(dialog.getByText('Preview ready', { exact: true })).toBeVisible({ timeout: 15000 });
  return dialog;
}

const saved = (page: Page) => page.evaluate(async blockId => {
  const [{ useStudioStore }, { getFrameLayout }, { loadImageEditingSession }, { sha256Hex }] = await Promise.all([
    import('/src/app/useStudioStore.ts'), import('/src/model/publicationFrames.ts'),
    import('/src/app/imageEditingActions.ts'), import('/src/model/assets.ts'),
  ]);
  const session = await loadImageEditingSession(blockId);
  return { frame: getFrameLayout(useStudioStore.getState().manuscript)?.frames[0], recipe: session.recipe,
    svg: session.vectorSvg, original: await sha256Hex(session.sourceBytes), asset: session.visual.assetId };
}, blockId);

const portableEdits = (page: Page) => page.evaluate(async blockId => {
  const [{ useStudioStore }, { buildOmiContainer }, { inspectOmiContainer }, { buildRegisteredExport },
    { readLocalManuscriptBytes }] = await Promise.all([
    import('/src/app/useStudioStore.ts'), import('/src/services/omiContainer.ts'), import('/src/services/omiContainerImport.ts'),
    import('/src/services/exchangeAdapters.ts'), import('/src/services/localManuscriptImport.ts'),
  ]);
  // Match the Studio menu's portable backup action, including pending edits after session restore.
  useStudioStore.getState().checkpoint('export');
  const { manuscript } = useStudioStore.getState();
  const container = await buildOmiContainer(manuscript);
  const plan = await inspectOmiContainer(container.bytes);
  if (!plan.validForImport || !plan.manuscript) throw new Error(JSON.stringify(plan.diagnostics));
  const json = await buildRegisteredExport('omi-json', manuscript);
  const reopened = await readLocalManuscriptBytes(new Uint8Array(await json.blob.arrayBuffer()));
  return [plan.manuscript, reopened.manuscript].map(document => {
    const image = document.sections.flatMap(section => section.blocks).find(block => block.id === blockId)?.visual;
    if (image?.kind !== 'image') throw new Error('Missing portable image');
    return { version: image.imageEditing?.version, perspective: image.imageEditing?.perspective,
      recipe: image.imageEditing?.recipe, svg: image.imageEditing?.vector?.svg };
  });
}, blockId);

test('a 600 ppi scan offers the largest fitting output before editing and exports an A4 sheet without reducing it again', async ({ page }) => {
  test.setTimeout(90000);
  const editor = await open(page, 4961, 7016);
  await expect(editor.getByRole('alert')).toContainText('output limit');
  await expect(editor.getByRole('button', { name: 'Export artwork' })).toBeDisabled();
  await editor.getByRole('button', { name: /Fit to pixel limit.*3363 × 4756/ }).click();
  await expect(editor.getByLabel('Output width (px)')).toHaveValue('3363');
  await fillStudioField(editor.getByLabel('Print width (mm)'), '210');
  await expect(editor.locator('.raster-print-size')).toContainText('210 × 296.98 mm · 406.76 ppi');
  await page.evaluate(async () => (await import('/src/services/publicationProcessor.ts')).selectServerProcessor());
  await editor.getByRole('button', { name: 'Export artwork' }).click();
  const panel = page.getByRole('dialog', { name: 'Export artwork' });
  await panel.getByLabel('File format').selectOption('pdf');
  await expect(panel.getByLabel('Print width (mm)')).toHaveValue('210');
  await panel.getByLabel('File format').selectOption('press');
  await fillStudioField(panel.getByLabel('Print width (mm)'), '890');
  await expect(panel.getByRole('alert')).toContainText('20–1200');
  await fillStudioField(panel.getByLabel('Print width (mm)'), '210');
  await panel.getByLabel('Enable printer thresholds').check();
  await fillStudioField(panel.getByLabel('Min measured image-axis DPI'), '600');
  await expect(panel.locator('.raster-print-size')).toContainText('Below target (600 ppi)');
  await panel.getByLabel('Enable printer thresholds').uncheck();
  await expect(panel.locator('.raster-print-size')).not.toContainText('Below target');
  const pdf = singleArtworkSheet(595, 842);
  await page.route('**/api/publication/render/press', async route => {
    const { html, settings } = route.request().postDataJSON();
    expect(html).toContain('size: 210.000000mm 296.984835mm');
    const data = Buffer.from(html.match(/data:image\/png;base64,([^"]+)/)[1], 'base64');
    expect([data.readUInt32BE(16), data.readUInt32BE(20)]).toEqual([3363, 4756]);
    await route.fulfill({ json: { pdf: pdf.toString('base64'), report: { protocol: 'omi-press-pdf/1',
      pdfSha256: createHash('sha256').update(pdf).digest('hex'), iccSha256: 'a'.repeat(64),
      standard: settings.standard, settings, engine: { version: '10.05.1' }, structuralChecks: 'passed',
      independentPdfXValidation: 'not-run', pages: [{ trimMm: [210, 297], bleedMm: 0 }],
      embeddedFontCount: 0, spotPlates: [] } } });
  });
  await panel.getByRole('button', { name: 'Prepare for review' }).click();
  await expect(panel.getByRole('status')).toContainText('Full independent PDF/X validation', { timeout: 30000 });
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  expect((await saved(page)).asset).toBe('scan-source');
});

test('frame print advice tracks crop and respects an independent PDF width', async ({ page }) => {
  const editor = await open(page, 2400, 1600, true);
  const placement = editor.locator('.raster-print-size').first();
  await expect(placement).toContainText('406.4 ppi');
  await fillStudioField(editor.getByLabel('Crop width (px)'), '1200');
  await fillStudioField(editor.getByLabel('Crop height (px)'), '800');
  await expect(placement).toContainText('203.2 ppi');
  await expect(placement).toContainText('101.6 mm');
  await expect(placement).toContainText('1772 px');
  await fillStudioField(editor.getByLabel('Print width (mm)'), '90');
  await expect(placement).toContainText('203.2 ppi');
  await expect(editor.locator('.raster-print-size').last()).toContainText('338.67 ppi');
  await fillStudioField(editor.getByLabel('Target (ppi)'), '200');
  await expect(placement).not.toContainText('Below target');
  await editor.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(editor.getByLabel('Crop height (px)')).toHaveValue('1600');
});

test('inspect original single pixels with aligned colour correction, pan and 200% zoom', async ({ page }) => {
  const editor = await open(page, 2400, 1600);
  await editor.getByLabel('Grayscale').check();
  await editor.getByRole('button', { name: 'Inspect pixels' }).click();
  const detail = page.getByRole('dialog', { name: 'Inspect pixels' });
  const board = detail.locator('.raster-detail-board');
  const stripe = () => detail.locator('canvas').evaluateAll(canvases => canvases.map(node => {
    const canvas = node as HTMLCanvasElement;
    const data = canvas.getContext('2d')!.getImageData(0, 5, canvas.width, 1).data;
    const index = data.findIndex((value, i) => i % 4 === 1 && value < 255);
    return { x: (index - 1) / 4, rgb: Array.from(data.slice(index - 1, index + 2)), scale: canvas.clientWidth / canvas.width };
  }));
  await expect.poll(stripe).toMatchObject([{ rgb: [255, 0, 0], scale: 1 }, { rgb: [54, 54, 54], scale: 1 }]);
  const start = (await stripe())[0]!.x;
  await board.press('ArrowRight');
  await expect.poll(stripe).toMatchObject([{ x: start - 10 }, { x: start - 10 }]);
  await detail.getByRole('button', { name: '200%' }).click();
  await expect.poll(stripe).toMatchObject([{ rgb: [255, 0, 0], scale: 2 }, { rgb: [54, 54, 54], scale: 2 }]);
  const rect = (await board.boundingBox())!;
  await page.mouse.move(rect.x + 100, rect.y + 100);
  await page.mouse.down();
  await page.mouse.move(rect.x + 60, rect.y + 100);
  await page.mouse.up();
  const zoomedCentre = await detail.locator('canvas').first().evaluate(node => Math.floor((node as HTMLCanvasElement).width / 2));
  await expect.poll(stripe).toMatchObject([{ x: zoomedCentre - 30 }, { x: zoomedCentre - 30 }]);
  const handle = (await detail.locator('[data-divider]').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 30);
  await page.mouse.down();
  await page.mouse.move(handle.x + 120, handle.y + 30);
  await page.mouse.up();
  expect(Number(await detail.getByRole('slider').inputValue())).toBeGreaterThan(50);
  await expect.poll(stripe).toMatchObject([{ x: zoomedCentre - 30 }, { x: zoomedCentre - 30 }]);
  await detail.getByRole('slider').press('End');
  await expect(detail.getByRole('slider')).toHaveValue('100');
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expect(editor.getByLabel('Grayscale')).toBeChecked();
  await editor.getByRole('button', { name: 'Inspect pixels' }).click();
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
});

test('a cropped trace opens five editable paths at source coordinates and preserves the frame and original', async ({ page }) => {
  const editor = await open(page, 4096, 3072, true);
  const original = await saved(page);
  for (const [label, value] of [['width', '256'], ['height', '256'], ['X', '1024'], ['Y', '768']]) {
    await fillStudioField(editor.getByLabel(`Crop ${label} (px)`), value);
  }
  await editor.getByText('Vectorize image', { exact: true }).click();
  await editor.getByRole('combobox', { name: 'Tracing mode' }).selectOption('monochrome');
  await editor.getByRole('slider', { name: 'Contour smoothing' }).press('Home');
  await editor.getByRole('slider', { name: 'Minimum region size (px)' }).press('Home');
  await editor.getByRole('button', { name: 'Vectorize cropped area' }).click();
  await expect(editor.getByRole('application', { name: 'Vector canvas' })).toBeVisible();
  await expect(editor.locator('.raster-vectorization-result')).toContainText('256 × 256 px');
  const svg = await vectorDraft(page);
  expect(svg.match(/<path /g)).toHaveLength(5);
  expect(svg).toContain('M1040 788 L1240 788 L1240 789 L1040 789 Z');
  await editor.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(editor.getByLabel('Crop X (px)')).toHaveValue('1024');
  await editor.getByRole('button', { name: 'Redo', exact: true }).click();
  await editor.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const applied = await saved(page);
  expect(applied).toMatchObject({ original: original.original, frame: original.frame,
    recipe: { crop: { x: .25, y: .25, width: 256 / 4096, height: 256 / 3072 } } });
  expect(applied.svg?.match(/<path /g)).toHaveLength(5);
  const portable = await portableEdits(page);
  for (const item of portable) expect(item).toEqual({ version: 1, recipe: applied.recipe, svg: applied.svg });
  await page.getByRole('button', { name: 'Edit source image', exact: true }).click();
  await editor.getByRole('button', { name: 'Restore original image' }).click();
  await expect(editor).toHaveCount(0);
  expect(await saved(page)).toEqual(original);
});

test('scan trimming keeps the stamp and an isolated mark, combines with deskew and undoes in one step', async ({ page }) => {
  const editor = await open(page, 800, 600, false, true);
  const original = await saved(page);
  const correct = editor.getByRole('button', { name: 'Correct scan' });
  await correct.click();
  const panel = page.getByRole('dialog', { name: 'Correct scan' });
  await panel.getByRole('button', { name: 'Trim edges' }).click();
  await panel.getByRole('button', { name: 'Detect edges' }).click();
  await expect(panel).toContainText('661 × 512 px');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await correct.click();
  await panel.getByRole('button', { name: 'Point 2' }).press('Shift+ArrowDown');
  await expect(panel).toContainText('-1.19');
  await panel.getByRole('button', { name: 'Trim edges' }).click();
  await panel.getByRole('button', { name: 'Detect edges' }).click();
  await panel.getByRole('button', { name: 'Use correction' }).click();
  await expect(editor.getByLabel('Crop X (px)')).toHaveValue('55');
  await expect(editor.getByLabel('Crop width (px)')).toHaveValue('661');
  await expect(editor.getByLabel('Rotation (°)')).toHaveValue('-1.19');
  await editor.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(editor.getByLabel('Rotation (°)')).toHaveValue('0');
  await expect(editor.getByLabel('Crop width (px)')).toHaveValue('800');
  await editor.getByRole('button', { name: 'Redo', exact: true }).click();
  await editor.getByRole('button', { name: 'Apply changes' }).click();
  await expect(editor).toHaveCount(0);
  const after = await saved(page);
  expect(after.original).toEqual(original.original);
  expect(after.recipe.rotation).toBeCloseTo(-1.19349, 4);
  for (const file of await portableEdits(page)) expect(file).toMatchObject({ version: 1, recipe: after.recipe });
});

test('perspective uses an editable page, rejects crossed edges and round trips the original with its frame', async ({ page }) => {
  const editor = await open(page, 800, 600, true, true);
  const original = await saved(page);
  await editor.getByRole('button', { name: 'Correct scan' }).click();
  const panel = page.getByRole('dialog', { name: 'Correct scan' });
  await panel.getByRole('button', { name: 'Perspective', exact: true }).click();
  const board = panel.locator('.scan-stage');
  const box = (await board.boundingBox())!;
  const place = async (x: number, y: number) => {
    await page.mouse.click(box.x + x * box.width, box.y + y * box.height);
  };
  await place(.9, .8);
  await expect(panel.getByRole('alert')).toContainText('clockwise');
  await expect(panel.getByRole('button', { name: 'Use correction' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Reset this tool' }).click();
  await place(.15, .1); await place(.85, .1); await place(.95, .9); await place(.05, .9);
  await expect(panel.getByRole('img', { name: 'Image preview' })).toBeVisible();
  await panel.getByRole('button', { name: 'Use correction' }).click();
  await expect(editor.locator('.image-editor-crop-stage img')).toBeVisible();
  const w = Number(await editor.getByLabel('Crop width (px)').inputValue());
  expect(Math.abs(w - 720)).toBeLessThan(3);
  await editor.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(editor.getByLabel('Crop width (px)')).toHaveValue('800');
  await editor.getByRole('button', { name: 'Redo', exact: true }).click();
  await editor.getByRole('button', { name: 'Inspect pixels' }).click();
  const detail = page.getByRole('dialog', { name: 'Inspect pixels' });
  await expect.poll(() => detail.locator('canvas').last().evaluate(node => (node as HTMLCanvasElement).width)).toBe(w);
  await page.keyboard.press('Escape');
  await editor.getByRole('button', { name: 'Apply changes' }).click();
  await expect(editor).toHaveCount(0);
  const after = await saved(page);
  expect(after).toMatchObject({ original: original.original, frame: original.frame });
  const portable = await portableEdits(page);
  expect(portable[0].version).toBe(2);
  expect(portable[0].perspective).toHaveLength(4);
  expect(portable[0]).toEqual(portable[1]);
  await page.getByRole('button', { name: 'Edit source image', exact: true }).click();
  await expect(editor.getByLabel('Crop width (px)')).toHaveValue(String(w));
  await editor.getByRole('button', { name: 'Correct scan' }).click();
  await expect(panel.getByRole('button', { name: 'Perspective', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Remove perspective' }).click();
  await panel.getByRole('button', { name: 'Use correction' }).click();
  await expect(editor.getByLabel('Crop width (px)')).toHaveValue('800');
  await editor.getByRole('button', { name: 'Restore original image' }).click();
  await expect(editor).toHaveCount(0);
  expect(await saved(page)).toEqual(original);
});

test('corrected pixels match local PNG export, the detail tile and the non-worker renderer', async ({ page }) => {
  await open(page, 800, 600, false, true);
  const proof = await page.evaluate(async blockId => {
    const [actions, { renderEditedImage, openRasterDetail }, { renderArtwork }, { imageEditingRenderPlan, paintImageEditingCanvas },
      { sha256Hex }, { vectorizeRasterImage }, { DEFAULT_RASTER_VECTORIZATION_OPTIONS }, { publicPublicationManuscript }, { useStudioStore }] =
      await Promise.all([
        import('/src/app/imageEditingActions.ts'), import('/src/services/imageEditing.ts'), import('/src/services/artworkExport.ts'),
        import('/src/services/imageEditingWorkerProtocol.ts'), import('/src/model/assets.ts'), import('/src/services/rasterVectorization.ts'),
        import('/src/services/rasterVectorizationProtocol.ts'), import('/src/model/publicationAnnotations.ts'), import('/src/app/useStudioStore.ts'),
      ]);
    const session = await actions.loadImageEditingSession(blockId);
    const { sourceBytes, sourceMediaType } = session;
    const perspective = [{ x: .2, y: .1 }, { x: .8, y: .1 }, { x: 1, y: .9 }, { x: 0, y: .9 }];
    const signal = new AbortController().signal;
    const recipe = { ...session.recipe, flipX: true, rotation: 90, brightness: 5, crop: { x: .1, y: .1, width: .8, height: .8 } };
    const plan = imageEditingRenderPlan(800, 600, recipe, undefined, perspective);
    const original = await openRasterDetail(sourceBytes, sourceMediaType, signal);
    const canvas = (w: number, h: number) => {
      const out = document.createElement('canvas');
      out.width = w; out.height = h;
      return out.getContext('2d', { willReadFrequently: true })!;
    };
    const before = canvas(1, 1), after = canvas(1, 1);
    const x = 10, y = 55, w = 363, h = 515;
    await paintImageEditingCanvas(canvas(w, h), original.decoded, recipe, plan, undefined, { x, y, before, after });
    original.dispose();
    const hash = (data: Uint8ClampedArray) => sha256Hex(new Uint8Array(data));
    const pixels = async (blob: Blob) => {
      const bitmap = await createImageBitmap(blob);
      const ctx = canvas(bitmap.width, bitmap.height);
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return ctx;
    };
    const output = await renderArtwork({ recipe, perspective, sourceBytes, sourceMediaType }, 'png', 300, signal);
    const png = await pixels(output);
    const region = (ctx: CanvasRenderingContext2D) => hash(ctx.getImageData(x, y, w, h).data);
    const nativeWorker = window.Worker;
    let fallback;
    try {
      Object.defineProperty(window, 'Worker', { configurable: true, value: undefined });
      fallback = await renderEditedImage(sourceBytes, sourceMediaType, recipe, { perspective });
    } finally { Object.defineProperty(window, 'Worker', { configurable: true, writable: true, value: nativeWorker }); }
    // A red stamp at the bottom right should survive the actual projection.
    const plain = await renderEditedImage(sourceBytes, sourceMediaType, session.recipe, { perspective });
    const check = await pixels(plain.blob);
    const stamp = Array.from(check.getImageData(710, 435, 1, 1).data);
    const trace = await vectorizeRasterImage(sourceBytes, sourceMediaType, {
      ...DEFAULT_RASTER_VECTORIZATION_OPTIONS, mode: 'monochrome',
    }, { perspective });
    await actions.applyImageEditingSession(session, recipe, signal, trace.svg, undefined, perspective);
    const saved = await actions.loadImageEditingSession(blockId);
    const publicImage = publicPublicationManuscript(useStudioStore.getState().manuscript).sections
      .flatMap(section => section.blocks).find(block => block.id === blockId)?.visual;
    if (publicImage?.kind !== 'image' || publicImage.mediaType !== 'image/svg+xml') throw new Error('Missing published trace');
    return { stamp, backend: fallback.backend, size: [png.canvas.width, png.canvas.height],
      png: await region(png), detail: await hash(after.getImageData(0, 0, w, h).data),
      before: await hash(before.getImageData(0, 0, w, h).data), fallback: await region(await pixels(fallback.blob)),
      board: saved.artboard, hasScan: !!saved.perspective, published: publicImage.imageEditing };
  }, blockId);
  expect(proof).toMatchObject({ stamp: [163, 24, 49, 255], backend: 'main-thread', size: [404, 640],
    board: { width: 800, height: 506 }, hasScan: true });
  expect(proof.published).toBeUndefined();
  expect(proof.detail).toEqual(proof.png);
  expect(proof.fallback).toEqual(proof.png);
  expect(proof.before).not.toEqual(proof.png);
  for (const file of await portableEdits(page)) {
    expect(file.version).toBe(2);
    expect(file.svg).toContain('viewBox="0 0 800 506"');
  }
});

test('a rectified scan survives local autosave and browser reload', async ({ page }) => {
  const editor = await open(page, 800, 600, false, true);
  await editor.getByRole('button', { name: 'Correct scan' }).click();
  const panel = page.getByRole('dialog', { name: 'Correct scan' });
  await panel.getByRole('button', { name: 'Perspective', exact: true }).click();
  await panel.getByRole('button', { name: 'Point 1' }).press('Shift+ArrowRight');
  await panel.getByRole('button', { name: 'Use correction' }).click();
  await editor.getByRole('button', { name: 'Apply changes' }).click();
  await expect(editor).toHaveCount(0);
  const applied = await saved(page);
  // Observe the completed write, independently of any save requested by pagehide.
  await expect.poll(() => page.evaluate(async ({ blockId, dbName }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(dbName, 1);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise<number | undefined>((resolve, reject) => {
        const tx = db.transaction('session', 'readonly');
        const read = tx.objectStore('session').get('last-session');
        tx.oncomplete = () => {
          const image = read.result?.manuscript?.sections.flatMap(section => section.blocks).find(block => block.id === blockId);
          resolve(image?.visual?.imageEditing?.perspective?.[0]?.x);
        };
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }, { blockId, dbName: mockSessionStorage(page).database })).toBe(10 / 800);
  await page.reload();
  await expect(page.locator(`.omi-visual-block--image[data-block-id="${blockId}"]`)).toBeVisible();
  expect(await saved(page)).toEqual(applied);
  for (const file of await portableEdits(page)) expect(file.perspective?.[0]).toEqual({ x: 10 / 800, y: 0 });
});
