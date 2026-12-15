import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { singleArtworkSheet } from '../tests/fixtures/pdfArtwork';
import { vectorDraft } from './support/advancedVectorFixture';
import { fillStudioField } from './support/fillStudioField';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';
import { loadVisualFixtureModules } from './support/visualFixture';
import { openPublicationWorkspace } from './support/publicationWorkspace';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.context().route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => route.abort('blockedbyclient'));
});

const blockId = 'raster-figure';
async function open(page: Page, width: number, height: number, frame = false) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const modules = await loadVisualFixtureModules(page);
  const asset = await page.evaluate(async ({ width, height }) => {
    const [{ useStudioStore }, { createAssetMetadata }, { putAssetPayload }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/assets.ts'), import('/src/services/assetRepository.ts'),
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff'; context.fillRect(0, 0, width, height);
    context.fillStyle = '#000';
    for (let i = 0; i < 5; i++) context.fillRect(1040, 788 + i * 40, 200, 2 ** i);
    context.fillStyle = '#f00'; context.fillRect(width / 2, 0, 1, height);
    const png = await new Promise<Blob>(resolve => { canvas.toBlob(b => resolve(b!), 'image/png'); });
    const bytes = new Uint8Array(await png.arrayBuffer());
    const asset = await createAssetMetadata(bytes, { id: 'scan-source', mediaType: 'image/png', fileName: 'scan.png', role: 'figure' });
    const manuscript = useStudioStore.getState().manuscript;
    await putAssetPayload(manuscript.id, asset.id, bytes);
    return asset;
  }, { width, height });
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
  const portable = await page.evaluate(async blockId => {
    const [{ useStudioStore }, { buildOmiContainer }, { inspectOmiContainer }, { buildRegisteredExport },
      { readLocalManuscriptBytes }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/services/omiContainer.ts'), import('/src/services/omiContainerImport.ts'),
      import('/src/services/exchangeAdapters.ts'), import('/src/services/localManuscriptImport.ts'),
    ]);
    const { manuscript } = useStudioStore.getState();
    const container = await buildOmiContainer(manuscript);
    const plan = await inspectOmiContainer(container.bytes);
    if (!plan.validForImport || !plan.manuscript) throw new Error(JSON.stringify(plan.diagnostics));
    const json = await buildRegisteredExport('omi-json', manuscript);
    const reopened = await readLocalManuscriptBytes(new Uint8Array(await json.blob.arrayBuffer()));
    return [plan.manuscript, reopened.manuscript].map(document => {
      const image = document.sections.flatMap(section => section.blocks).find(block => block.id === blockId)?.visual;
      if (image?.kind !== 'image') throw new Error('Missing portable image');
      return { recipe: image.imageEditing?.recipe, svg: image.imageEditing?.vector?.svg };
    });
  }, blockId);
  for (const item of portable) expect(item).toEqual({ recipe: applied.recipe, svg: applied.svg });
  await page.getByRole('button', { name: 'Edit source image', exact: true }).click();
  await editor.getByRole('button', { name: 'Restore original image' }).click();
  await expect(editor).toHaveCount(0);
  expect(await saved(page)).toEqual(original);
});
