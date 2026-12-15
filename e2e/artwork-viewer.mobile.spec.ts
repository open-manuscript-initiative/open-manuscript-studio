import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('phone and landscape artwork previews show the saved raster and vector without starting editing', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const [{ useStudioStore }, { createAssetMetadata }, { createVersionedTestManuscript }, { createDocumentStructureProfile },
      { putAssetPayload }, { extractManuscriptState, createInitialVersioningEnvelope }, { createTextBox }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/assets.ts'), import('/tests/testManuscriptFixture.ts'),
      import('/src/model/documentProfile.ts'), import('/src/services/assetRepository.ts'), import('/src/model/versioning.ts'),
      import('/src/model/textBoxes.ts'),
    ]);
    const manuscript = createVersionedTestManuscript();
    manuscript.documentStructure = createDocumentStructureProfile('study');
    const canvas = document.createElement('canvas');
    canvas.width = 360; canvas.height = 240;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#6d2130'; context.fillRect(0, 0, 360, 240);
    const png = await new Promise<Blob>(resolve => { canvas.toBlob(blob => resolve(blob!), 'image/png'); });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240"><circle cx="180" cy="120" r="80" fill="navy"/></svg>';
    const originals = [new Uint8Array(await png.arrayBuffer()), new TextEncoder().encode(svg)];
    manuscript.assets = await Promise.all(originals.map(async (bytes, i) => {
      const asset = await createAssetMetadata(bytes, { id: 'preview-' + i, mediaType: i ? 'image/svg+xml' : 'image/png',
        fileName: i ? 'figure.svg' : 'figure.png', role: 'figure' });
      await putAssetPayload(manuscript.id, asset.id, bytes);
      return asset;
    }));
    manuscript.sections = [{ id: 'artwork', title: 'Artwork', blocks: manuscript.assets.map((asset, i) => ({
      id: 'art-' + i, type: 'image', content: '', visual: { kind: 'image', src: '', assetId: asset.id, mediaType: asset.mediaType,
        width: 360, height: 240, fileName: asset.fileName, alt: i ? 'Vector figure' : 'Raster figure',
        textBoxes: i ? [] : [{ ...createTextBox('Caption on artwork'), x: 52, y: 80 }] },
    })) }];
    const state = extractManuscriptState(manuscript);
    useStudioStore.getState().loadManuscript({ ...state, ...createInitialVersioningEnvelope(state, {
      summary: 'Mobile preview', timestamp: state.updatedAt, completeness: 'complete',
    }) });
  });
  const snapshot = () => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    return JSON.stringify(useStudioStore.getState().manuscript);
  });
  const original = await snapshot();
  const dialog = page.getByRole('dialog', { name: 'Image preview', exact: true });
  for (const i of [0, 1]) {
    if (i) await page.setViewportSize({ width: 900, height: 420 });
    const block = page.locator('.omi-visual-block--image[data-block-id="art-' + i + '"]');
    await expect(block.getByRole('button', { name: 'Edit image', exact: true })).toHaveCount(0);
    await expect(block.locator('.omi-text-box-hit, .omi-text-box-add')).toHaveCount(0);
    await block.getByRole('button', { name: 'View image' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('input, select, textarea, [contenteditable=true], .vector-editor, .image-editor-crop-stage, .raster-vectorization')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Apply changes' })).toHaveCount(0);
    const image = dialog.getByRole('img', { name: i ? 'Vector figure' : 'Raster figure' });
    await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(360);
    await expect(image).toBeInViewport({ ratio: .99 });
    const width = (await image.boundingBox())!.width;
    if (!i) await expect(dialog.getByText('Caption on artwork')).toBeVisible();
    await dialog.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(async () => (await image.boundingBox())!.width).toBeGreaterThan(width * 1.9);
    await dialog.getByRole('button', { name: 'Fit to view' }).click();
    await expect(image).toBeInViewport({ ratio: .99 });
    await dialog.getByRole('button', { name: 'Close preview' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await snapshot()).toBe(original);
  }
});
