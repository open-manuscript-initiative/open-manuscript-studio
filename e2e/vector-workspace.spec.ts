import { expect, test } from '@playwright/test';
import { advancedVectorBlock, openAdvancedVectorEditor, reopenPortableVector, vectorCanvasPoint, vectorDraft, vectorDraftAttribute, vectorDraftPixel } from './support/advancedVectorFixture';
import { fixtureFont } from './support/vectorFixtureFont';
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

test('native stars stay adjustable across undo and reopening, and a ring has a transparent counter', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240"/>');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const create = dialog.locator('.vector-shape-controls').first();
  await button('More shapes').click();
  await create.getByRole('combobox', { name: 'Shape type' }).selectOption('ring');
  await button('Add shape').click();
  expect((await vectorDraftPixel(page, 200, 120))[3]).toBe(0);
  expect((await vectorDraftPixel(page, 240, 120))[3]).toBe(255);
  await button('Undo').click();
  await button('More shapes').click();
  await create.getByRole('combobox', { name: 'Shape type' }).selectOption('star');
  await fillStudioField(create.getByRole('spinbutton', { name: 'Star points' }), '7');
  await button('Add shape').click();
  const id = (await dialog.locator('[data-element-id][aria-pressed=true]').getAttribute('data-element-id'))!;
  const sides = async () => (await vectorDraftAttribute(page, id, 'd'))!.split('L').length;
  expect(await sides()).toBe(14);
  await dialog.getByText('Shape settings', { exact: true }).click();
  await fillStudioField(dialog.getByRole('spinbutton', { name: 'Star points' }), '9');
  await button('Update shape').click();
  expect(await sides()).toBe(18);
  await button('Undo').click();
  expect(await sides()).toBe(14);
  await button('Redo').click();
  await button('Apply changes').click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit image', exact: true }).click();
  await button('Object editing').click();
  await dialog.locator('[data-element-id="' + id + '"]').click();
  await dialog.getByText('Shape settings', { exact: true }).click();
  await expect(dialog.getByRole('spinbutton', { name: 'Star points' })).toHaveValue('9');
  expect(await sides()).toBe(18);
});

test('both arrowheads render, follow stroke colour and can be removed or restored independently of the line', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240">' +
    '<line id="testline" x1="40" y1="50" x2="240" y2="50" stroke="#243c5a" stroke-width="4" stroke-linecap="round"/></svg>');
  await dialog.locator('[data-element-id="testline"]').click();
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  await dialog.getByText('Arrowheads', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Start marker' }).selectOption('triangle');
  await dialog.getByRole('combobox', { name: 'End marker' }).selectOption('triangle');
  await button('Apply arrowheads').click();
  expect((await vectorDraftPixel(page, 242, 50))[3]).toBeGreaterThan(200);
  for (const x of [52, 228]) expect(await vectorDraftPixel(page, x, 54)).toEqual([36, 60, 90, 255]);
  await button('Publication swatches').click();
  await dialog.locator('.publication-swatches').getByRole('button', { name: 'Stroke', exact: true }).click();
  await button('Basic colors #b91c1c').click();
  expect(await vectorDraftPixel(page, 228, 54)).toEqual([185, 28, 28, 255]);
  await button('Remove both markers').click();
  expect((await vectorDraftPixel(page, 228, 54))[3]).toBe(0);
  expect(await vectorDraftPixel(page, 100, 50)).toEqual([185, 28, 28, 255]);
  await button('Undo').click();
  expect(await vectorDraftPixel(page, 228, 54)).toEqual([185, 28, 28, 255]);
  await button('Apply changes').click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit image', exact: true }).click();
  await button('Object editing').click();
  await dialog.locator('[data-element-id="testline"]').click();
  await dialog.getByText('Arrowheads', { exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: 'End marker' })).toHaveValue('triangle');
  expect(await vectorDraftPixel(page, 52, 54)).toEqual([185, 28, 28, 255]);
});

test('simplification is an overlay until applied, with physical units, cancellation and one undo', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240">' +
    '<path id="trace" d="M10 10L20 10.1L30 10L40 10L40 20L40 30" fill="none" stroke="#222222" transform="translate(40 20) scale(2)"/></svg>');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  await dialog.locator('[data-element-id="trace"]').click();
  await dialog.getByRole('combobox', { name: 'Drawing unit' }).selectOption('mm');
  const original = await vectorDraft(page);
  await dialog.getByText('Simplify path', { exact: true }).click();
  await fillStudioField(dialog.getByRole('spinbutton', { name: 'Maximum deviation (mm)' }), '0.1');
  await button('Preview simplification').click();
  const preview = dialog.locator('[data-simplify-preview]');
  await expect(preview).toHaveCount(1);
  await expect(dialog.getByText('Nodes 6 → 3', { exact: true })).toBeVisible();
  expect(await vectorDraft(page)).toBe(original);
  await expect(button('Apply changes')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await button('Preview simplification').click();
  await button('Apply simplification').click();
  await expect(preview).toHaveCount(0);
  expect(await vectorDraftAttribute(page, 'trace', 'd')).toBe('M10 10 L40 10 L40 30');
  await button('Undo').click();
  expect(await vectorDraft(page)).toBe(original);
  await button('Redo').click();
  expect(await vectorDraft(page)).not.toContain('data-simplify-preview');
});

test('individual letter placement, editable glyphs and original type survive apply, reopen and undo', async ({ page }) => {
  test.setTimeout(75_000);
  const dialog = await openAdvancedVectorEditor(page,
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240"><text id="type" x="170" y="130" font-size="24pt" word-spacing="1.5pt" fill="#243c5a">AOA</text></svg>');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const field = (name: string) => dialog.getByRole('spinbutton', { name, exact: true });
  const select = (name: string) => dialog.getByRole('combobox', { name, exact: true });
  const attr = (name: string) => vectorDraftAttribute(page, 'type', name);
  await dialog.locator('[data-element-id="type"]').click();
  await button('Typography').click();
  await expect(field('Type size (pt)')).toHaveValue('24');
  await expect(field('Font size')).toHaveValue('32');
  await expect(field('Word spacing')).toHaveValue('2');
  await fillStudioField(field('Type size (pt)'), '30');
  await field('Type size (pt)').press('Enter');
  await expect.poll(() => attr('font-size')).toBe('40');
  await select('Text anchor').selectOption('middle');
  await select('Font style').selectOption('italic');
  await fillStudioField(field('Word spacing'), '3');
  await field('Word spacing').press('Enter');
  await button('Next character').click();
  await expect(select('Character')).toHaveValue('1');
  await fillStudioField(field('Space before'), '8');
  await fillStudioField(field('Baseline shift'), '12');
  await fillStudioField(field('Character rotation (°)'), '90');
  await button('Apply character settings').click();
  expect(await attr('dx')).toBe('0 8');
  expect(await attr('dy')).toBe('0 -12 12');
  expect(await attr('rotate')).toBe('0 90 0');
  await button('Undo').click();
  await expect.poll(() => attr('rotate')).toBeNull();
  await button('Redo').click();
  await dialog.getByLabel('Font file', { exact: true }).setInputFiles({ name: 'lettering-fixture.otf', mimeType: 'font/otf', buffer: fixtureFont() });
  await button('Convert text to paths').click();
  await button('Edit glyph 2 · O').click();
  await expect(dialog.locator('[data-element-id="type-glyph-2"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(field('Node X')).toBeVisible();
  const previous = await vectorDraftAttribute(page, 'type-glyph-2', 'd');
  await fillStudioField(field('Node X'), '177');
  await field('Node X').press('Enter');
  await expect.poll(() => vectorDraftAttribute(page, 'type-glyph-2', 'd')).not.toBe(previous);
  const edited = await vectorDraft(page);
  await button('Apply changes').click();
  await expect(dialog).toHaveCount(0);
  const portable = await reopenPortableVector(page);
  expect(portable.valid).toBe(true);
  expect(portable.nativeSvg).toBe(edited);
  expect(portable.jsonSvg).toBe(edited);
  await page.getByRole('button', { name: 'Edit image', exact: true }).click();
  await button('Object editing').click();
  await dialog.locator('[data-element-id="type-glyph-2"]').click();
  const outlines = await vectorDraft(page);
  await button('Restore editable text').click();
  await button('Keep outlines').click();
  expect(await vectorDraft(page)).toBe(outlines);
  await button('Restore editable text').click();
  await button('Replace outlines with text').click();
  await expect(dialog.getByRole('textbox', { name: 'Text content', exact: true })).toHaveValue('AOA');
  await button('Typography').click();
  await expect(select('Font style')).toHaveValue('italic');
  await expect(select('Text anchor')).toHaveValue('middle');
  await expect(field('Word spacing')).toHaveValue('3');
  await expect(field('Type size (pt)')).toHaveValue('30');
  expect(await attr('dy')).toBe('0 -12 12');
  await button('Undo').click();
  expect(await vectorDraft(page)).toBe(outlines);
  await button('Redo').click();
  await button('Typography').click();
  await button('Reset all positions').click();
  await expect.poll(() => attr('dx')).toBeNull();
  expect(await attr('dy')).toBeNull();
  expect(await attr('rotate')).toBeNull();
  await button('Apply changes').click();
  await expect(dialog).toHaveCount(0);
});

test('graphic effects preview, blending, shadows and blur survive OMI and JSON with one undo step', async ({ page }) => {
  test.setTimeout(85_000);
  const dialog = await openAdvancedVectorEditor(page,
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240">' +
    '<rect x="30" y="40" width="120" height="150" fill="#ffff00"/>' +
    '<rect id="card" x="100" y="60" width="140" height="100" fill="#00ffff"/></svg>');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const field = (name: string) => dialog.getByRole('spinbutton', { name, exact: true });
  const blend = dialog.getByRole('combobox', { name: 'Blend mode', exact: true });
  const shadow = dialog.getByRole('checkbox', { name: 'Drop shadow', exact: true });
  const card = dialog.locator('[data-element-id="card"]');
  await card.click();
  await button('Graphic effects').click();
  const original = await vectorDraft(page);
  await blend.selectOption('multiply');
  await expect(button('Apply effects')).toBeEnabled();
  expect(await vectorDraftPixel(page, 125, 100)).toEqual([0, 255, 0, 255]);
  await expect(button('Apply changes')).toBeDisabled();
  await button('Show original').click();
  expect(await vectorDraft(page)).toBe(original);
  await page.keyboard.press('Escape');
  await expect(blend).toHaveValue('normal');
  await blend.selectOption('multiply');
  await shadow.check();
  await fillStudioField(field('Offset X'), '36');
  await fillStudioField(field('Offset Y'), '0');
  await fillStudioField(field('Shadow opacity (%)'), '70');
  await fillStudioField(field('Gaussian blur'), '129');
  await expect(dialog.getByText('Check the values or reduce the effect size.')).toBeVisible();
  await expect(button('Apply effects')).toBeDisabled();
  await fillStudioField(field('Gaussian blur'), '3');
  await expect(button('Apply effects')).toBeEnabled();
  const expected = await vectorDraft(page);
  expect(expected).toContain('<feDropShadow');
  expect(expected).toContain('<feGaussianBlur');
  expect((await vectorDraftPixel(page, 258, 105))[3]).toBeGreaterThan(155);
  const edge = (await vectorDraftPixel(page, 190, 58))[3]!;
  expect(edge).toBeGreaterThan(5);
  expect(edge).toBeLessThan(160);
  await button('Apply effects').click();
  await button('Undo').click();
  expect(await vectorDraft(page)).toBe(original);
  await button('Redo').click();
  expect(await vectorDraft(page)).toBe(expected);
  await button('Apply changes').click();
  await expect(dialog).toHaveCount(0);
  const portable = await reopenPortableVector(page);
  expect(portable.valid).toBe(true);
  expect(portable.nativeSvg).toBe(expected);
  expect(portable.jsonSvg).toBe(expected);
  await page.getByRole('button', { name: 'Edit image', exact: true }).click();
  await button('Object editing').click();
  await card.click();
  await button('Graphic effects').click();
  await expect(blend).toHaveValue('multiply');
  await expect(field('Offset X')).toHaveValue('36');
  await expect(field('Shadow opacity (%)')).toHaveValue('70');
  await expect(field('Gaussian blur')).toHaveValue('3');
  await button('Clear effects').click();
  await button('Apply effects').click();
  expect(await vectorDraft(page)).not.toContain('<filter');
  expect(await vectorDraftPixel(page, 125, 100)).toEqual([0, 255, 255, 255]);
  expect((await vectorDraftPixel(page, 258, 105))[3]).toBe(0);
});

test('graphic effects isolate blending and preserve custom filters until explicitly detached', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page,
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240">' +
    '<defs><filter id="custom"><feOffset dx="12" dy="6"/></filter></defs>' +
    '<rect width="300" height="180" fill="#ffff00"/><g id="layer" data-omi-vector-layer="true">' +
    '<rect width="100" height="100" style="mix-blend-mode:multiply" fill="#00ffff"/></g>' +
    '<circle id="circle" cx="250" cy="150" r="20" filter="url(#custom)"/></svg>');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  expect(await vectorDraftPixel(page, 50, 50)).toEqual([0, 255, 0, 255]);
  await dialog.locator('[data-element-id="layer"]').click();
  await button('Graphic effects').click();
  await dialog.getByRole('checkbox', { name: 'Isolate blending inside group' }).check();
  await button('Apply effects').click();
  expect(await vectorDraftPixel(page, 50, 50)).toEqual([0, 255, 255, 255]);
  await dialog.locator('[data-element-id="circle"]').click();
  await button('Graphic effects').click();
  const detach = dialog.getByRole('checkbox', { name: 'Detach custom filter' });
  await expect(detach).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Blend mode' }).selectOption('screen');
  await button('Apply effects').click();
  expect(await vectorDraftAttribute(page, 'circle', 'filter')).toBe('url(#custom)');
  await detach.check();
  await button('Discard preview').click();
  expect(await vectorDraftAttribute(page, 'circle', 'filter')).toBe('url(#custom)');
  await detach.check();
  await button('Apply effects').click();
  expect(await vectorDraftAttribute(page, 'circle', 'filter')).toBe('none');
  expect(await vectorDraft(page)).toContain('<feOffset');
});

test('linked symbols, independent copies and repeating fills retain pixels and editing through OMI and JSON', async ({ page }) => {
  test.setTimeout(90_000);
  const dialog = await openAdvancedVectorEditor(page,
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240">' +
    '<rect id="stamp" x="30" y="10" width="20" height="20" fill="#007799"/>' +
    '<rect id="new" x="30" y="50" width="40" height="40" fill="#cc3300"/>' +
    '<rect id="paper" x="240" y="60" width="120" height="120" fill="#ffcc00"/></svg>');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const field = (name: string) => dialog.getByRole('spinbutton', { name, exact: true });
  const pick = (id: string) => dialog.locator('[data-element-id="' + id + '"]').click();
  const teal = [0, 119, 153, 255], red = [204, 51, 0, 255];
  await pick('stamp');
  await button('Symbols and patterns').click();
  await fillStudioField(dialog.getByRole('textbox', { name: 'New symbol name' }), 'Fejléc');
  await button('Save selection as symbol').click();
  await expect(dialog.getByRole('img', { name: 'Fejléc' })).toBeVisible();
  await button('Insert linked instance').click();
  expect(await vectorDraftPixel(page, 200, 120)).toEqual(teal);
  await button('Detach instance').click();
  expect(await vectorDraftPixel(page, 200, 120)).toEqual(teal);
  await button('Align and distribute').click();
  await button('Align left').click();
  expect(await vectorDraftPixel(page, 10, 120)).toEqual(teal);
  await button('Insert linked instance').click();
  await pick('paper');
  await fillStudioField(field('Column gap'), '10');
  await fillStudioField(field('Row gap'), '10');
  await button('Apply pattern').click();
  expect(await vectorDraftPixel(page, 250, 70)).toEqual(teal);
  expect(await vectorDraftPixel(page, 280, 100)).toEqual(teal);
  expect((await vectorDraftPixel(page, 265, 70))[3]).toBe(0);
  await pick('new');
  await dialog.getByText('Symbol · Fejléc', { exact: true }).click();
  await expect(button('Delete symbol')).toBeDisabled();
  await button('Update from selection').click();
  await button('Keep symbol').click();
  expect(await vectorDraftPixel(page, 200, 120)).toEqual(teal);
  await button('Update from selection').click();
  await button('Update all').click();
  expect(await vectorDraftPixel(page, 200, 120)).toEqual(red);
  expect(await vectorDraftPixel(page, 10, 120)).toEqual(teal);
  expect(await vectorDraftPixel(page, 250, 70)).toEqual(red);
  await button('Undo').click();
  expect(await vectorDraftPixel(page, 250, 70)).toEqual(teal);
  await button('Redo').click();
  const expected = await vectorDraft(page);
  await button('Apply changes').click();
  await expect(dialog).toHaveCount(0);
  const portable = await reopenPortableVector(page);
  expect(portable.valid).toBe(true);
  expect(portable.nativeSvg).toBe(expected);
  expect(portable.jsonSvg).toBe(expected);
  await page.getByRole('button', { name: 'Edit image', exact: true }).click();
  await button('Object editing').click();
  await pick('paper');
  await button('Symbols and patterns').click();
  await expect(field('Column gap')).toHaveValue('10');
  await button('Restore previous fill').click();
  expect(await vectorDraftPixel(page, 250, 70)).toEqual([255, 204, 0, 255]);
  expect(await vectorDraft(page)).not.toContain('<pattern');
});

test('equal gap guides snap while dragging, respect Alt and never enter saved artwork', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page,
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240">' +
    '<rect id="left" x="20" y="80" width="40" height="40"/><rect id="right" x="180" y="80" width="40" height="40"/>' +
    '<rect id="mid" x="300" y="80" width="20" height="40" fill="#007799"/></svg>');
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const check = (name: string) => dialog.getByRole('checkbox', { name, exact: true });
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  await check('Enable snapping').check();
  await check('Snap to grid').uncheck();
  await expect(check('Snap to equal gaps')).toBeChecked();
  const begin = await vectorCanvasPoint(page, 310, 100);
  const target = await vectorCanvasPoint(page, 121, 100);
  const marks = dialog.locator('[data-snap-kind="gap"]');
  await page.mouse.move(begin.x, begin.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y);
  await expect(marks.locator('text')).toHaveText(['50 px', '50 px']);
  await page.keyboard.down('Alt');
  await page.mouse.move(target.x + 1, target.y);
  await expect(marks).toHaveCount(0);
  await page.keyboard.up('Alt');
  await page.mouse.move(target.x, target.y);
  await expect(marks).toHaveCount(1);
  await page.mouse.up();
  await expect(marks).toHaveCount(0);
  expect(await vectorDraft(page)).not.toContain('data-snap-kind');
  expect(await vectorDraftPixel(page, 111, 100)).toEqual([0, 119, 153, 255]);
  await dialog.locator('[data-element-id="left"]').click({ modifiers: ['Shift'] });
  await dialog.locator('[data-element-id="right"]').click({ modifiers: ['Shift'] });
  await button('Align and distribute').click();
  await dialog.getByRole('combobox', { name: 'Align to', exact: true }).selectOption('key');
  await dialog.getByRole('combobox', { name: 'Key object', exact: true }).selectOption('mid');
  await fillStudioField(dialog.getByRole('spinbutton', { name: 'Gap (px)' }), '10');
  await button('Space horizontally').click();
  expect((await vectorDraftPixel(page, 61, 100))[3]).toBe(255);
  expect((await vectorDraftPixel(page, 105, 100))[3]).toBe(0);
  expect(await vectorDraftPixel(page, 111, 100)).toEqual([0, 119, 153, 255]);
  await button('Undo').click();
  expect((await vectorDraftPixel(page, 61, 100))[3]).toBe(0);
});
