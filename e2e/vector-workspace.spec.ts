import { expect, test } from '@playwright/test';
import { advancedVectorBlock, openAdvancedVectorEditor, vectorCanvasPoint, vectorDraft, vectorDraftAttribute } from './support/advancedVectorFixture';
import { fillStudioField } from './support/fillStudioField';
import { openPublicationWorkspace } from './support/publicationWorkspace';

test('physical artboard, rulers and cross-drawing clipboard survive undo and reopening', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const canvas = dialog.getByRole('application', { name: 'Vector canvas', exact: true });
  const field = (name: string) => dialog.getByRole('spinbutton', { name, exact: true });
  const unit = dialog.getByRole('combobox', { name: 'Drawing unit' });
  await dialog.locator('[data-element-id="rectangle"]').click();
  await canvas.press('Control+c');
  await expect(button('Paste objects')).toBeEnabled();
  await button('Cancel').click();
  await page.locator('.focus-insert-menu-trigger').click();
  await page.getByRole('button', { name: 'New vector graphic', exact: true }).click();
  const target = page.locator('.omi-visual-block--image:not([data-block-id="' + advancedVectorBlock + '"])');
  const targetId = await target.getAttribute('data-block-id');
  expect(targetId).not.toBe(advancedVectorBlock);
  async function reopen() {
    await target.getByRole('button', { name: 'Edit image', exact: true }).click();
    await button('Object editing').click();
  }
  await reopen();
  await unit.selectOption('mm');
  await fillStudioField(field('Artboard width'), '85');
  await fillStudioField(field('Artboard height'), '120');
  await button('Resize artboard').click();
  const size = () => canvas.evaluate(svg => Number(svg.getAttribute('viewBox')!.split(' ')[2]));
  await expect.poll(size).toBeCloseTo(85 * 96 / 25.4, 6);
  await button('Undo').click();
  await expect.poll(size).toBe(600);
  await button('Redo').click();
  await expect.poll(size).toBeCloseTo(85 * 96 / 25.4, 6);
  await button('Show rulers').click();
  const ruler = dialog.locator('[data-ruler=x]');
  await expect(ruler.getByText('0', { exact: true })).toBeVisible();
  const sheet = (await canvas.boundingBox())!, bar = (await ruler.boundingBox())!;
  await page.mouse.click(sheet.x + sheet.width / 2, bar.y + 10);
  const guide = dialog.locator('[data-guide-id]');
  await expect(guide).toHaveCount(1);
  expect(Math.abs(Number(await guide.getAttribute('x1')) / await size() - .5) * sheet.width).toBeLessThan(1.1);
  await canvas.press('Control+v');
  await expect(dialog.locator('[data-element-id]')).toHaveCount(1);
  await unit.selectOption('pt');
  await expect(field('Width')).toHaveValue('75');
  await button('Cut objects').click();
  await expect(dialog.locator('[data-element-id]')).toHaveCount(0);
  await button('Undo').click();
  await expect(dialog.locator('[data-element-id]')).toHaveCount(1);
  await button('Apply changes').click();
  await expect(dialog).toHaveCount(0);
  const saved = await page.evaluate(async id => {
    const [{ useStudioStore }, { findManuscriptBlock }, { toPortableOmiManuscript, parseOmiJson }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/manuscriptTreeTraversal.ts'), import('/src/services/omiPortableFormat.ts'),
    ]);
    const result = parseOmiJson(JSON.stringify(toPortableOmiManuscript(useStudioStore.getState().manuscript)));
    const block = findManuscriptBlock(result.sections, id!)!.block;
    if (block.visual?.kind !== 'image') throw new Error('Missing drawing');
    return block.visual;
  }, targetId);
  expect(saved.imageEditing?.source.width).toBe(600);
  expect(saved.height).toBeCloseTo(120 * 96 / 25.4, 6);
  expect(saved.imageEditing?.vector?.svg).toContain('data-omi-artboard');
  expect(atob(saved.src.split(',')[1]!)).not.toContain('data-omi-artboard');
  expect(saved.imageEditing?.vector?.svg).not.toMatch(/guide-|ruler|cutter/);
  expect(saved.width).toBeCloseTo(85 * 96 / 25.4, 6);
  await reopen();
  await expect.poll(size).toBeCloseTo(85 * 96 / 25.4, 6);
  expect(await vectorDraft(page)).toContain('#d03020');
  await expect(dialog.locator('[data-guide-id]')).toHaveCount(0);
});

test('using a publication frame size is explicit and preserves the frame', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  await button('Cancel').click();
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
  const getFrame = () => page.evaluate(async blockId => {
    const [{ useStudioStore }, { getFrameLayout }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/publicationFrames.ts'),
    ]);
    return getFrameLayout(useStudioStore.getState().manuscript)!.frames.find(frame => frame.sourceBlockId === blockId)!;
  }, advancedVectorBlock);
  const frame = await getFrame();
  await editor.getByRole('button', { name: 'Edit source image', exact: true }).click();
  await button('Object editing').click();
  await expect(button('Apply changes')).toBeDisabled();
  await dialog.locator('.vector-board-settings summary').click();
  await dialog.getByRole('button', { name: /Use frame size/ }).click();
  await expect(dialog.getByRole('spinbutton', { name: 'Artboard width' })).toHaveValue(String(Number(frame.widthMm.toFixed(5))));
  await expect(dialog.getByRole('spinbutton', { name: 'Artboard height' })).toHaveValue(String(Number(frame.heightMm.toFixed(5))));
  await button('Apply changes').click();
  await expect(dialog).toHaveCount(0);
  expect(await getFrame()).toEqual(frame);
});

test('eyedropper samples only painted artwork at zoom and keeps palette edits in the cancelable draft', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const eyedropper = button('Eyedropper');
  const fill = () => vectorDraftAttribute(page, 'cutter', 'fill');
  await dialog.locator('[data-element-id="cutter"]').click();
  await dialog.locator('.vector-zoom select').selectOption('2');
  await eyedropper.click();
  const pick = async (x: number, y: number) => {
    await dialog.locator('.vector-editor-canvas img').evaluate(image => (image as HTMLImageElement).decode());
    const point = await vectorCanvasPoint(page, x, y);
    await page.mouse.click(point.x, point.y);
  };
  await pick(10, 10);
  await expect(eyedropper).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Undo')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(eyedropper).toHaveAttribute('aria-pressed', 'false');
  await eyedropper.click();
  await pick(34, 45);
  await expect.poll(fill).toBe('#d03020');
  await expect(eyedropper).toHaveAttribute('aria-pressed', 'false');
  await button('Undo').click();
  await expect.poll(fill).toBe('#ffffff');
  await button('Redo').click();
  await fillStudioField(dialog.getByRole('textbox', { name: 'Swatch name' }), 'Cover red');
  await button('Save swatch').click();
  await expect(button('Cover red')).toBeVisible();
  await button('Undo').click();
  await expect(button('Cover red')).toHaveCount(0);
  await expect.poll(fill).toBe('#d03020');
  await button('Redo').click();
  await button('Stroke').click();
  await button('Cover red').click();
  await expect.poll(() => vectorDraftAttribute(page, 'cutter', 'stroke')).toBe('#d03020');
  await dialog.getByRole('combobox', { name: 'Swatch for stop 2' }).selectOption('#d03020');
  await expect(dialog.getByRole('textbox', { name: 'Stop color value 2' })).toHaveValue('#d03020');
  await button('Cancel').click();
  expect(await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { readSwatches } = await import('/src/model/publicationSwatches.ts');
    const { manuscript } = useStudioStore.getState();
    return [readSwatches(manuscript), manuscript.assets?.length];
  })).toEqual([[], 1]);
});

test('saving only swatches reuses the asset and shares colors with local frame styles and reopened artwork', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  await button('Publication swatches').click();
  await button('Basic colors #1d4ed8').click();
  await fillStudioField(dialog.getByRole('textbox', { name: 'Swatch name' }), 'Journal blue');
  await button('Save swatch').click();
  await button('Apply changes').click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    return useStudioStore.getState().manuscript.assets?.map(asset => asset.id);
  })).toEqual(['advanced-vector-original']);
  const workspace = await openPublicationWorkspace(page);
  await workspace.getByRole('button', { name: 'Frames and page styles', exact: true }).click();
  await page.evaluate(async () => {
    const { createFrameLayout } = await import('/src/model/publicationFrames.ts');
    const { stageFrameLayout } = await import('/src/app/publicationFrameActions.ts');
    stageFrameLayout(createFrameLayout());
  });
  const editor = workspace.locator('.omi-frame-editor');
  await editor.getByRole('button', { name: 'Add graphic frame', exact: true }).click();
  await editor.getByRole('checkbox', { name: 'Local style overrides' }).check();
  const panel = editor.locator('.publication-swatches:visible');
  await panel.locator('summary').first().click();
  await panel.getByRole('button', { name: 'Journal blue' }).click();
  await expect(editor.locator('.omi-frame-style-fields:visible').getByLabel('Frame fill', { exact: true })).toHaveValue('#1d4ed8');
  await panel.getByText('Manage swatches', { exact: true }).first().click();
  await panel.getByRole('combobox', { name: 'Manage swatches' }).selectOption('#1d4ed8');
  await fillStudioField(panel.getByRole('textbox', { name: 'Rename swatch' }), 'Issue blue');
  await panel.getByRole('button', { name: 'Rename swatch' }).click();
  await editor.getByRole('button', { name: 'Edit source image', exact: true }).click();
  await button('Object editing').click();
  await dialog.locator('[data-element-id="rectangle"]').click();
  await button('Publication swatches').click();
  await expect(button('Frame colors #1d4ed8')).toBeVisible();
  await button('Issue blue').click();
  await expect.poll(() => vectorDraftAttribute(page, 'rectangle', 'fill')).toBe('#1d4ed8');
  await dialog.locator('.publication-swatches details summary').click();
  await dialog.getByRole('combobox', { name: 'Manage swatches' }).selectOption('#1d4ed8');
  await button('Remove swatch').click();
  await button('Apply changes').click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(async blockId => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { readSwatches } = await import('/src/model/publicationSwatches.ts');
    const { findManuscriptBlock } = await import('/src/model/manuscriptTreeTraversal.ts');
    const { manuscript } = useStudioStore.getState();
    const svg = findManuscriptBlock(manuscript.sections, blockId)!.block.visual!.imageEditing!.vector!.svg;
    return [readSwatches(manuscript), manuscript.assets?.length, svg.includes('#1d4ed8'), svg.includes('Issue blue')];
  }, advancedVectorBlock)).toEqual([[], 2, true, false]);
});

test('spot ink uses its exact RGB selector and a conflicting palette prevents a partial image save', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  await page.evaluate(async () => {
    const { stageAppliedPublicationStyle } = await import('/src/app/publicationTemplateActions.ts');
    const { clonePublicationStyleTemplate } = await import('/src/services/publicationStyleExport.ts');
    const { defaultPrintProductionSettings } = await import('/src/model/printProduction.ts');
    const style = clonePublicationStyleTemplate();
    style.printProduction = { ...defaultPrintProductionSettings(), inks: [
      { name: 'Cover plate', kind: 'spot', sourceRgb: '#123abc', cmyk: [0, 100, 50, 0], overprint: true },
    ] };
    stageAppliedPublicationStyle(style);
  });
  await dialog.locator('[data-element-id="rectangle"]').click();
  await button('Publication swatches').click();
  await dialog.getByRole('button', { name: /Cover plate/ }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'rectangle', 'fill')).toBe('#123abc');
  await fillStudioField(dialog.getByRole('textbox', { name: 'Swatch name' }), 'Cover');
  await button('Save swatch').click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { savePublicationSwatches } = await import('/src/app/publicationSwatchActions.ts');
    savePublicationSwatches(useStudioStore.getState().manuscript.id, [], [{ name: 'Newer', rgb: '#444444' }]);
  });
  await button('Apply changes').click();
  await expect(dialog.getByRole('alert')).toContainText('changed while you were editing');
  await button('Cancel').click();
  expect(await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { readSwatches } = await import('/src/model/publicationSwatches.ts');
    const { getAppliedPublicationTemplate } = await import('/src/model/publicationTemplates.ts');
    const { manuscript } = useStudioStore.getState();
    return [readSwatches(manuscript), manuscript.assets?.map(asset => asset.id),
      getAppliedPublicationTemplate(manuscript)?.style.printProduction?.inks[0]];
  })).toEqual([[{ name: 'Newer', rgb: '#444444' }], ['advanced-vector-original'],
    { name: 'Cover plate', kind: 'spot', sourceRgb: '#123abc', cmyk: [0, 100, 50, 0], overprint: true }]);
});
