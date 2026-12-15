import { createHash } from 'node:crypto';
import { expect, test, type Locator } from '@playwright/test';
import { fillStudioField } from './support/fillStudioField';
import { advancedVectorBlock, advancedVectorSource, openAdvancedVectorEditor, vectorCanvasPoint, vectorDraft, vectorDraftAttribute, vectorDraftPixel } from './support/advancedVectorFixture';

test('layers preserve placement, enforce inherited locks, undo and reopen their editable metadata', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  await dialog.getByText('Manage layers', { exact: true }).click();
  await fillStudioField(dialog.getByRole('textbox', { name: 'New layer name', exact: true }), 'Ábrák — szerkesztett');
  await dialog.getByRole('button', { name: 'Add layer', exact: true }).click();
  const layerId = await dialog.getByRole('combobox', { name: 'Drawing layer', exact: true }).inputValue();
  expect(layerId).toBeTruthy();
  await dialog.locator('[data-element-id="rectangle"]').click();
  await dialog.getByRole('combobox', { name: 'Target layer', exact: true }).selectOption(layerId);
  await dialog.getByRole('button', { name: 'Move selection to layer', exact: true }).click();
  expect(await page.locator('.vector-editor-canvas img').evaluate(async image => {
    const doc = new DOMParser().parseFromString(await (await fetch((image as HTMLImageElement).src)).text(), 'image/svg+xml');
    return doc.getElementById('rectangle')?.parentElement?.id;
  })).toBe(layerId);
  await expect(dialog.getByRole('spinbutton', { name: 'X', exact: true })).toHaveValue('20');
  await expect(dialog.getByRole('spinbutton', { name: 'Y', exact: true })).toHaveValue('20');
  await dialog.locator(`[data-lock-id="${layerId}"]`).click();
  await expect(dialog.getByRole('button', { name: 'Delete selection', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('textbox', { name: 'Fill', exact: true })).toBeDisabled();
  const locked = await vectorDraft(page);
  await dialog.getByRole('application', { name: 'Vector canvas', exact: true }).focus();
  await page.keyboard.press('Delete');
  expect(await vectorDraft(page)).toBe(locked);
  await dialog.locator(`[data-lock-id="${layerId}"]`).click();
  await expect(dialog.getByRole('button', { name: 'Delete selection', exact: true })).toBeEnabled();
  await dialog.locator(`[data-visibility-id="${layerId}"]`).click();
  await expect(dialog.locator(`[data-layer-id="${layerId}"]`)).toHaveAttribute('data-hidden', 'true');
  await expect(dialog.getByRole('textbox', { name: 'Fill', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(dialog.locator(`[data-layer-id="${layerId}"]`)).toHaveAttribute('data-hidden', 'false');
  await expect(dialog.getByRole('textbox', { name: 'Fill', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const saved = await page.evaluate(async blockId => {
    const [{ useStudioStore }, { findManuscriptBlock }, repository, { sha256Hex }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/manuscriptTreeTraversal.ts'), import('/src/services/assetRepository.ts'), import('/src/model/assets.ts'),
    ]);
    const manuscript = useStudioStore.getState().manuscript, visual = findManuscriptBlock(manuscript.sections, blockId)!.block.visual!;
    if (visual.kind !== 'image') throw new Error('Missing edited vector');
    return { visual, originalDigest: await sha256Hex((await repository.getAssetPayload(manuscript.id, 'advanced-vector-original'))!) };
  }, advancedVectorBlock);
  expect(saved.originalDigest).toBe(createHash('sha256').update(advancedVectorSource).digest('hex'));
  expect(saved.visual.imageEditing?.vector?.svg).toContain('Ábrák — szerkesztett');
  await page.locator(`.omi-visual-block--image[data-block-id="${advancedVectorBlock}"]`).getByRole('button', { name: 'Edit image', exact: true }).click();
  await dialog.getByRole('button', { name: 'Object editing', exact: true }).click();
  await expect(dialog.locator(`[data-element-id="${layerId}"]`)).toContainText('Ábrák — szerkesztett');
  await dialog.locator('[data-element-id="rectangle"]').click();
  await fillStudioField(dialog.getByRole('textbox', { name: 'Fill', exact: true }), '#00ff00');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const afterCancel = await page.evaluate(async blockId => {
    const [{ useStudioStore }, { findManuscriptBlock }] = await Promise.all([import('/src/app/useStudioStore.ts'), import('/src/model/manuscriptTreeTraversal.ts')]);
    return findManuscriptBlock(useStudioStore.getState().manuscript.sections, blockId)!.block.visual;
  }, advancedVectorBlock);
  expect(afterCancel).toEqual(saved.visual);
});

test('Bézier pen drags real control handles and snapping remains a nonprinting editing aid', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Show grid', exact: true }).check();
  await dialog.getByRole('checkbox', { name: 'Enable snapping', exact: true }).check();
  await dialog.getByRole('checkbox', { name: 'Snap to grid', exact: true }).check();
  await dialog.getByRole('checkbox', { name: 'Snap to object edges and centres', exact: true }).uncheck();
  await dialog.getByRole('checkbox', { name: 'Snap to path nodes', exact: true }).uncheck();
  await fillStudioField(dialog.getByRole('spinbutton', { name: 'Grid spacing', exact: true }), '20');
  await dialog.getByRole('spinbutton', { name: 'Grid spacing', exact: true }).press('Enter');
  await fillStudioField(dialog.getByRole('spinbutton', { name: 'Guide position', exact: true }), '280');
  await dialog.getByRole('button', { name: 'Add guide', exact: true }).click();
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Drawing layer', exact: true }).selectOption('destination');
  await dialog.getByRole('button', { name: 'Draw path', exact: true }).click();
  await dialog.getByRole('application', { name: 'Vector canvas', exact: true }).scrollIntoViewIfNeeded();
  const a = await vectorCanvasPoint(page, 242, 82), ah = await vectorCanvasPoint(page, 260, 100);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  await page.mouse.move(ah.x, ah.y, { steps: 4 }); await page.mouse.up();
  await expect(dialog.locator('[data-pen-anchor="0"]')).toBeVisible();
  const b = await vectorCanvasPoint(page, 322, 102), bh = await vectorCanvasPoint(page, 340, 80);
  await page.mouse.move(b.x, b.y); await page.mouse.down();
  await page.mouse.move(bh.x, bh.y, { steps: 4 }); await page.mouse.up();
  await expect(dialog.locator('[data-pen-preview="true"]')).toHaveAttribute('d', /C/);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Finish path', exact: true }).click();
  const selected = dialog.locator('[data-element-id][aria-pressed="true"]');
  await expect(selected).toHaveCount(1);
  const id = (await selected.getAttribute('data-element-id'))!;
  expect(await vectorDraftAttribute(page, id, 'd')).toMatch(/^M\s*240[ ,]+80\s*C/);
  const draft = await vectorDraft(page);
  expect(draft).not.toMatch(/data-guide-id|vector-grid|data-pen-preview|data-snap-kind/);
  expect(draft).toMatch(/<g[^>]*id="destination"[^>]*>[\s\S]*<path/);
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(dialog.locator(`[data-element-id="${id}"]`)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(dialog.locator(`[data-element-id="${id}"]`)).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Draw path', exact: true }).click();
  await dialog.getByRole('application', { name: 'Vector canvas', exact: true }).scrollIntoViewIfNeeded();
  const c = await vectorCanvasPoint(page, 250, 190);
  await page.mouse.click(c.x, c.y);
  await dialog.getByRole('button', { name: 'Cancel drawing', exact: true }).click();
  expect(await vectorDraft(page)).toBe(draft);
  await page.setViewportSize({ width: 480, height: 900 });
  const bounds = await dialog.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(481);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeInViewport();
});

test('gradient, clipping, masks and editable path text render and survive portable working files', async ({ page }) => {
  test.setTimeout(75_000);
  const dialog = await openAdvancedVectorEditor(page);
  await dialog.locator('[data-element-id="rectangle"]').click();
  await fillStudioField(dialog.getByRole('textbox', { name: 'Stop color value 1', exact: true }), '#ff0000');
  await fillStudioField(dialog.getByRole('textbox', { name: 'Stop color value 2', exact: true }), '#0000ff');
  await dialog.getByRole('button', { name: 'Apply gradient', exact: true }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'rectangle', 'fill')).toMatch(/^url\(#/);
  const left = await vectorDraftPixel(page, 25, 25), right = await vectorDraftPixel(page, 115, 25);
  expect(left[0]).toBeGreaterThan(220); expect(left[2]).toBeLessThan(30);
  expect(right[2]).toBeGreaterThan(220); expect(right[0]).toBeLessThan(30);
  await dialog.getByText('Clipping and masks', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Source shape', exact: true }).selectOption('cutter');
  await dialog.getByRole('button', { name: 'Apply clipping path', exact: true }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'rectangle', 'clip-path')).toMatch(/^url\(#/);
  expect((await vectorDraftPixel(page, 25, 25))[3]).toBe(0);
  await dialog.getByRole('button', { name: 'Release clipping path', exact: true }).click();
  await expect.poll(async () => (await vectorDraftPixel(page, 25, 25))[3]).toBe(255);
  await dialog.getByRole('combobox', { name: 'Mask mode', exact: true }).selectOption('alpha');
  await dialog.getByRole('button', { name: 'Apply mask', exact: true }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'rectangle', 'mask')).toMatch(/^url\(#/);
  expect((await vectorDraftPixel(page, 25, 25))[3]).toBe(0);
  await dialog.getByRole('button', { name: 'Release mask', exact: true }).click();
  await expect.poll(async () => (await vectorDraftPixel(page, 25, 25))[3]).toBe(255);
  await dialog.getByRole('button', { name: 'Apply mask', exact: true }).click();
  await dialog.locator('[data-element-id="label"]').click();
  await dialog.getByText('Text on path', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Text path source', exact: true }).selectOption('curve');
  await fillStudioField(dialog.getByRole('textbox', { name: 'Path text content', exact: true }), 'Árvíztűrő tükörfúrógép — OMI');
  await fillStudioField(dialog.getByRole('spinbutton', { name: 'Text start offset', exact: true }), '35');
  await dialog.getByRole('combobox', { name: 'Text alignment', exact: true }).selectOption('middle');
  await dialog.getByRole('button', { name: 'Attach text to path', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toContain('startOffset="35%"');
  // The text is painted along y≈140, so its canvas selection must follow the
  // curve, rather than the old text bounds at the removed x/y attributes.
  await dialog.getByRole('button', { name: 'Select', exact: true }).click();
  await dialog.locator('[data-element-id="rectangle"]').click();
  await dialog.getByRole('application', { name: 'Vector canvas', exact: true }).scrollIntoViewIfNeeded();
  const pathTextPoint = await vectorCanvasPoint(page, 160, 140);
  await page.mouse.click(pathTextPoint.x, pathTextPoint.y);
  await expect(dialog.locator('[data-element-id="label"]')).toHaveAttribute('aria-pressed', 'true');
  await fillStudioField(dialog.getByRole('textbox', { name: 'Path text content', exact: true }), 'Szerkeszthető felirat');
  await dialog.getByRole('button', { name: 'Update path text', exact: true }).click();
  await fillStudioField(dialog.getByRole('spinbutton', { name: 'Font size', exact: true }), '28');
  await dialog.getByRole('spinbutton', { name: 'Font size', exact: true }).press('Enter');
  await expect.poll(() => vectorDraftAttribute(page, 'label', 'font-size')).toBe('28');
  const attached = await vectorDraft(page);
  expect(attached).toContain('Szerkeszthető felirat'); expect(attached).toContain('font-size:inherit');
  expect(await vectorDraftAttribute(page, 'curve', 'd')).toBe('M20 155 C90 75 220 220 350 140');
  await dialog.getByRole('button', { name: 'Release text from path', exact: true }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'label', 'x')).toBe('200');
  expect(await vectorDraftAttribute(page, 'label', 'y')).toBe('55');
  expect(await vectorDraft(page)).not.toMatch(/<textPath\b/);
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toContain('<textPath');
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const portable = await page.evaluate(async blockId => {
    const [{ useStudioStore }, { findManuscriptBlock }, { buildOmiContainer }, { inspectOmiContainer },
      { buildRegisteredExport }, repository, { readLocalManuscriptBytes }, { loadImageEditingSession }, { sha256Hex }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/manuscriptTreeTraversal.ts'), import('/src/services/omiContainer.ts'),
      import('/src/services/omiContainerImport.ts'), import('/src/services/exchangeAdapters.ts'), import('/src/services/assetRepository.ts'),
      import('/src/services/localManuscriptImport.ts'), import('/src/app/imageEditingActions.ts'), import('/src/model/assets.ts'),
    ]);
    const manuscript = useStudioStore.getState().manuscript;
    const container = await buildOmiContainer(manuscript), plan = await inspectOmiContainer(container.bytes);
    if (!plan.manuscript || !plan.validForImport) throw new Error(JSON.stringify(plan.diagnostics));
    const visual = findManuscriptBlock(plan.manuscript.sections, blockId)!.block.visual!;
    if (visual.kind !== 'image') throw new Error('Missing portable vector');
    const json = await buildRegisteredExport('omi-json', manuscript);
    for (const asset of manuscript.assets ?? []) await repository.deleteAssetPayload(manuscript.id, asset.id);
    const reopened = await readLocalManuscriptBytes(new Uint8Array(await json.blob.arrayBuffer()));
    useStudioStore.getState().loadManuscript(reopened.manuscript);
    const session = await loadImageEditingSession(blockId);
    return { valid: container.validForExport, nativeSvg: visual.imageEditing?.vector?.svg, jsonSvg: session.vectorSvg,
      sourceDigest: await sha256Hex((await repository.getAssetPayload(manuscript.id, 'advanced-vector-original'))!) };
  }, advancedVectorBlock);
  expect(portable.valid).toBe(true);
  expect(portable.nativeSvg).toContain('<textPath'); expect(portable.nativeSvg).toContain('<mask');
  expect(portable.nativeSvg).toContain('<linearGradient'); expect(portable.jsonSvg).toBe(portable.nativeSvg);
  expect(portable.sourceDigest).toBe(createHash('sha256').update(advancedVectorSource).digest('hex'));
});

test('real local worker joins and splits exact curves, outlines strokes and offsets filled geometry', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  await dialog.locator('[data-element-id="left-path"]').click();
  await dialog.locator('[data-element-id="right-path"]').click({ modifiers: ['Shift'] });
  await dialog.getByText('Advanced path operations', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Join endpoints', exact: true }).click();
  await expect(dialog.locator('[data-element-id="right-path"]')).toHaveCount(0);
  expect(await vectorDraftAttribute(page, 'left-path', 'd')).toMatch(/C.*L.*Q/);
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(dialog.locator('[data-element-id="right-path"]')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(dialog.locator('[data-element-id="right-path"]')).toHaveCount(0);
  await dialog.locator('[data-element-id="left-path"]').click();
  await dialog.getByRole('combobox', { name: 'Node', exact: true }).selectOption('1');
  await dialog.getByRole('button', { name: 'Split at selected node', exact: true }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'left-path', 'data-omi-path-operation')).toBe('split');
  const split = await page.locator('.vector-editor-canvas img').evaluate(async image => {
    const doc = new DOMParser().parseFromString(await (await fetch((image as HTMLImageElement).src)).text(), 'image/svg+xml');
    return Array.from(doc.getElementById('left-path')!.children).filter(child => child.localName === 'path').map(child => child.getAttribute('d'));
  });
  expect(split).toHaveLength(2); expect(split[0]).toContain('C'); expect(split[1]).toContain('Q');
  await dialog.locator('[data-element-id="curve"]').click();
  const strokePixel = await vectorDraftPixel(page, 20, 155);
  await dialog.getByRole('button', { name: 'Stroke to filled path', exact: true }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'curve', 'data-omi-path-operation')).toBe('stroke-to-path');
  expect(await vectorDraftPixel(page, 20, 155)).toEqual(strokePixel);
  expect(strokePixel[3]).toBe(255);
  await dialog.locator('[data-element-id="rectangle"]').click();
  await fillStudioField(dialog.getByRole('spinbutton', { name: 'Offset (path units)', exact: true }), '10');
  await dialog.getByRole('button', { name: 'Apply offset / inset', exact: true }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'rectangle', 'data-omi-path-operation')).toBe('offset');
  await expect(dialog.getByRole('spinbutton', { name: 'X', exact: true })).toHaveValue('10');
  await expect(dialog.getByRole('spinbutton', { name: 'Y', exact: true })).toHaveValue('10');
  await expect(dialog.getByRole('spinbutton', { name: 'Width', exact: true })).toHaveValue('120');
  await expect(dialog.getByRole('spinbutton', { name: 'Height', exact: true })).toHaveValue('100');
  expect((await vectorDraftPixel(page, 12, 12))[3]).toBe(255);
  await fillStudioField(dialog.getByRole('spinbutton', { name: 'Offset (path units)', exact: true }), '-10');
  await dialog.getByRole('button', { name: 'Apply offset / inset', exact: true }).click();
  await expect(dialog.getByRole('spinbutton', { name: 'X', exact: true })).toHaveValue('20');
  await expect(dialog.getByRole('spinbutton', { name: 'Width', exact: true })).toHaveValue('100');
  expect((await vectorDraftPixel(page, 12, 12))[3]).toBe(0);
});

test('pen handles can break symmetry during a draft and the first anchor closes it in one step', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  await dialog.getByRole('button', { name: 'Draw path', exact: true }).click();
  await dialog.getByRole('application', { name: 'Vector canvas', exact: true }).scrollIntoViewIfNeeded();
  const start = await vectorCanvasPoint(page, 180, 90), end = await vectorCanvasPoint(page, 210, 110);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 4 }); await page.mouse.up();
  const incoming = dialog.locator('[data-pen-handle="0-incoming"]');
  const outgoing = dialog.locator('[data-pen-handle="0-outgoing"]');
  const x = await incoming.getAttribute('cx'), y = await incoming.getAttribute('cy');
  expect(await vectorCanvasPoint(page, 180, 90)).toEqual(start);
  expect(Math.abs(Number(await outgoing.getAttribute('cy')) - 110)).toBeLessThan(1.5);
  await outgoing.hover();
  const moved = await vectorCanvasPoint(page, 220, 60);
  await page.keyboard.down('Control');
  await page.mouse.down(); await page.mouse.move(moved.x, moved.y, { steps: 4 }); await page.mouse.up();
  await page.keyboard.up('Control');
  await expect(incoming).toHaveAttribute('cx', x!);
  await expect(incoming).toHaveAttribute('cy', y!);
  expect(Math.abs(Number(await outgoing.getAttribute('cy')) - 60)).toBeLessThan(1.5);
  const next = await vectorCanvasPoint(page, 310, 120);
  await page.mouse.click(next.x, next.y);
  await expect(dialog.locator('[data-pen-anchor]')).toHaveCount(2);
  await dialog.locator('[data-pen-anchor="0"]').hover();
  await expect(dialog.locator('[data-pen-preview]')).toHaveAttribute('d', /C.*C.*Z$/);
  await dialog.locator('[data-pen-anchor="0"]').click();
  const created = (await dialog.locator('[data-element-id][aria-pressed="true"]').getAttribute('data-element-id'))!;
  expect(await vectorDraftAttribute(page, created, 'd')).toMatch(/^M.*C.*C.*Z$/);
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraftAttribute(page, created, 'd')).toBeNull();
});

test('layer roles, reversed curves and reversed text baselines preserve the original artwork', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  await dialog.locator('[data-element-id="shapes"]').click();
  await dialog.getByText('Manage layers', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Convert layer to group' }).click();
  const active = dialog.getByRole('combobox', { name: 'Drawing layer', exact: true });
  await expect(active).toHaveValue('');
  await dialog.getByRole('button', { name: 'Use group as layer' }).click();
  await expect(active).toHaveValue('shapes');
  await dialog.locator('[data-element-id="left-path"]').click();
  await dialog.getByText('Advanced path operations', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Reverse path direction' }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'left-path', 'd')).toBe('M85 210 C65 235 40 180 20 210');
  const original = await vectorDraftAttribute(page, 'curve', 'd');
  await dialog.locator('[data-element-id="label"]').click();
  await dialog.getByText('Text on path', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Text path source', exact: true }).selectOption('curve');
  await dialog.getByRole('button', { name: 'Attach along reversed path' }).click();
  await expect.poll(() => vectorDraft(page)).toContain('M350 140 C220 220 90 75 20 155');
  expect(await vectorDraftAttribute(page, 'curve', 'd')).toEqual(original);
});

test('reversed stop colors and independent mask and clip edits change actual canvas pixels', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  await dialog.locator('[data-element-id="rectangle"]').click();
  await fillStudioField(dialog.getByRole('textbox', { name: 'Stop color value 1', exact: true }), '#ff0000');
  await fillStudioField(dialog.getByRole('textbox', { name: 'Stop color value 2', exact: true }), '#0000ff');
  await dialog.getByRole('button', { name: 'Reverse gradient colors' }).click();
  await dialog.getByRole('button', { name: 'Apply gradient', exact: true }).click();
  await expect.poll(async () => (await vectorDraftPixel(page, 25, 25))[2]).toBeGreaterThan(220);
  await dialog.getByText('Clipping and masks', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Source shape', exact: true }).selectOption('cutter');
  for (const [effect, summary] of [['clipping path', 'Edit clipping path'], ['mask', 'Edit mask path']]) {
    await dialog.getByRole('button', { name: 'Apply ' + effect, exact: true }).click();
    await expect.poll(async () => (await vectorDraftPixel(page, 30, 60))[3]).toBe(0);
    await dialog.getByText(summary!, { exact: true }).click();
    await fillStudioField(dialog.getByRole('spinbutton', { name: 'Local shift X' }), '-50');
    await dialog.getByRole('button', { name: 'Apply path changes' }).click();
    await expect.poll(async () => (await vectorDraftPixel(page, 30, 60))[3]).toBe(255);
    expect(await vectorDraftAttribute(page, 'cutter', 'cx')).toBe('80');
    await dialog.getByRole('button', { name: 'Release ' + effect, exact: true }).click();
    await expect.poll(async () => (await vectorDraftPixel(page, 115, 25))[3]).toBe(255);
  }
});

test('pen uses the release position when the final pointer move is coalesced', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  await dialog.getByRole('button', { name: 'Draw path', exact: true }).click();
  const canvas = dialog.getByRole('application', { name: 'Vector canvas', exact: true });
  await canvas.scrollIntoViewIfNeeded();
  const start = await vectorCanvasPoint(page, 140, 80), end = await vectorCanvasPoint(page, 200, 125);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // Simulate a browser that delivers only down and up for a fast drag.
  await canvas.evaluate(element => {
    const stop = (event: Event) => event.stopPropagation();
    element.addEventListener('pointermove', stop);
    element.addEventListener('pointerup', () => element.removeEventListener('pointermove', stop), { once: true });
  });
  await page.mouse.move(end.x, end.y);
  await page.mouse.up();
  const handle = dialog.locator('[data-pen-handle="0-outgoing"]');
  await expect(handle).toBeVisible();
  expect(Math.abs(Number(await handle.getAttribute('cx')) - 200)).toBeLessThan(1.5);
  expect(Math.abs(Number(await handle.getAttribute('cy')) - 125)).toBeLessThan(1.5);
});

async function checkEffectWorkspace(dialog: Locator) {
  const panel = dialog.locator('.vector-effect-editor');
  const canvas = panel.getByRole('application');
  await expect(canvas).toBeInViewport({ ratio: .99 });
  const drawing = (await canvas.boundingBox())!, inspector = (await panel.locator('.vector-editor-properties').boundingBox())!;
  expect(drawing.width).toBeGreaterThan(inspector.width);
  expect(drawing.x + drawing.width).toBeLessThanOrEqual(inspector.x + 1);
}

for (const effect of ['clip', 'mask'] as const) {
  test('canvas edits a shared two-part ' + effect + ' in object coordinates and commits only one undo step', async ({ page }) => {
    const clip = effect === 'clip', tag = clip ? 'clipPath' : 'mask';
    const name = clip ? 'clip-path' : 'mask', units = clip ? 'clipPathUnits' : 'maskContentUnits';
    const source = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240" viewBox="0 0 400 240">' +
      '<defs><' + tag + ' id="shared" ' + units + '="objectBoundingBox">' +
      '<path d="M0 0 H.15 V1 H0 Z" fill="white"/>' +
      '<path d="M.35 .1 C.45 .1 .6 .1 .7 .1 L.7 .9 L.35 .9 Z" fill="white"/></' + tag + '></defs>' +
      '<rect id="target" x="20" y="20" width="100" height="80" fill="red" ' + name + '="url(#shared)"/>' +
      '<rect id="peer" x="220" y="20" width="100" height="80" fill="blue" ' + name + '="url(#shared)"/></svg>';
    const dialog = await openAdvancedVectorEditor(page, source);
    await dialog.locator('[data-element-id="target"]').click();
    const original = await vectorDraft(page);
    const open = async () => {
      await dialog.getByText('Clipping and masks', { exact: true }).click();
      await dialog.getByRole('button', { name: clip ? 'Edit clipping path on canvas 2' : 'Edit mask on canvas 2' }).click();
      await dialog.locator('[data-effect-outline]').waitFor();
      await dialog.locator('.vector-effect-editor img').waitFor();
      await checkEffectWorkspace(dialog);
      await dialog.getByRole('application', { name: 'Vector canvas' }).scrollIntoViewIfNeeded();
    };
    await open();
    await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeDisabled();
    const anchor = dialog.locator('[data-effect-node="0"][data-effect-point="end"]');
    await expect(anchor).toHaveAttribute('cx', '55');
    await expect(anchor).toHaveAttribute('cy', '28');
    const alpha = async (x: number) => (await vectorDraftPixel(page, x, 60))[3];
    expect(await alpha(98)).toBe(0);
    const start = await vectorCanvasPoint(page, 70, 60), end = await vectorCanvasPoint(page, 90, 60);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 4 }); await page.mouse.up();
    await expect.poll(() => alpha(98)).toBe(255);
    expect(await alpha(25)).toBe(255);
    expect(await alpha(298)).toBe(0);
    await dialog.getByRole('button', { name: 'Undo contour edit' }).click();
    await expect.poll(() => alpha(98)).toBe(0);
    await dialog.getByRole('button', { name: 'Redo contour edit' }).click();
    await expect.poll(() => alpha(98)).toBe(255);
    await dialog.getByRole('button', { name: 'Apply contour' }).click();
    await expect(dialog.locator('.vector-effect-editor')).toHaveCount(0);
    await expect.poll(() => vectorDraftAttribute(page, 'target', name)).not.toBe('url(#shared)');
    expect(await vectorDraftAttribute(page, 'peer', name)).toBe('url(#shared)');
    expect(await alpha(98)).toBe(255);
    await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => vectorDraft(page)).toBe(original);
    await open();
    await dialog.locator('[data-effect-point="control1"]').click();
    await page.keyboard.press('Shift+ArrowDown');
    await expect(dialog.locator('[data-effect-point="control1"]')).toHaveAttribute('cy', '38');
    await page.keyboard.press('Escape');
    await expect(dialog.locator('.vector-effect-editor')).toHaveCount(0);
    expect(await vectorDraft(page)).toBe(original);
  });
}

test('canvas handles edit the private path with snapping and exact node subdivision', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Enable snapping' }).check();
  await dialog.getByRole('checkbox', { name: 'Snap to grid' }).check();
  await dialog.getByRole('checkbox', { name: 'Snap to object edges and centres' }).uncheck();
  await dialog.getByRole('checkbox', { name: 'Snap to path nodes' }).uncheck();
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  await dialog.locator('[data-element-id="rectangle"]').click();
  const original = await vectorDraftAttribute(page, 'curve', 'd');
  await dialog.getByText('Clipping and masks', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Source shape' }).selectOption('curve');
  await dialog.getByRole('button', { name: 'Apply clipping path' }).click();
  await dialog.getByRole('button', { name: 'Edit clipping path on canvas' }).click();
  const control = dialog.locator('[data-effect-point="control1"]').first();
  await control.hover();
  const end = await vectorCanvasPoint(page, 101, 51);
  await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 5 }); await page.mouse.up();
  await expect(control).toHaveAttribute('cx', '100');
  await expect(control).toHaveAttribute('cy', '50');
  await dialog.getByRole('button', { name: 'Insert node', exact: true }).click();
  await expect(dialog.locator('[data-effect-point="end"]')).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Apply contour' }).click();
  expect(await vectorDraftAttribute(page, 'curve', 'd')).toEqual(original);
  await dialog.getByText('Clipping and masks', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Edit clipping path on canvas' }).click();
  await expect(dialog.locator('[data-effect-point="end"]')).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Discard contour edits' }).click();
  await expect(dialog.locator('.vector-effect-editor')).toHaveCount(0);
});

test('editing a text baseline redraws live glyphs while preserving the original curve and flat text position', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  const original = await vectorDraftAttribute(page, 'curve', 'd');
  await dialog.locator('[data-element-id="label"]').click();
  await dialog.getByText('Text on path', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Text path source', exact: true }).selectOption('curve');
  await dialog.getByRole('button', { name: 'Attach text to path', exact: true }).click();
  const rendered = () => dialog.locator('.vector-editor-canvas img').evaluate(async image => {
    const snapshot = new Image();
    snapshot.src = (image as HTMLImageElement).src;
    await snapshot.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 400; canvas.height = 240;
    canvas.getContext('2d')!.drawImage(snapshot, 0, 0);
    return canvas.toDataURL();
  });
  await expect.poll(() => vectorDraft(page)).toContain('<textPath');
  const before = await rendered();
  await dialog.getByRole('button', { name: 'Edit text baseline on canvas' }).click();
  const control = dialog.locator('[data-effect-point="control1"]');
  await control.click();
  await page.keyboard.press('Shift+ArrowUp');
  await expect(control).toHaveAttribute('cy', '65');
  await dialog.getByRole('button', { name: 'Reverse path direction' }).click();
  await expect.poll(() => vectorDraft(page)).toContain('M350 140 C220 220 90 65 20 155');
  await dialog.getByRole('button', { name: 'Apply contour' }).click();
  await expect(dialog.locator('.vector-effect-editor')).toHaveCount(0);
  expect(await vectorDraftAttribute(page, 'curve', 'd')).toEqual(original);
  await expect.poll(async () => (await rendered()) !== before).toBe(true);
  await dialog.getByText('Text on path', { exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Path text content' })).toHaveValue('Árvíz — OMI');
  await dialog.getByRole('button', { name: 'Release text from path' }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'label', 'x')).toBe('200');
  expect(await vectorDraftAttribute(page, 'label', 'y')).toBe('55');
});

const gradientArt = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240" viewBox="0 0 400 240">' +
  '<defs><linearGradient id="tint" y1="50%" y2="50%"><stop offset="0" stop-color="#ff0000"/>' +
  '<stop offset="1" stop-color="#0000ff"/></linearGradient></defs>' +
  '<rect id="target" x="30" y="40" width="150" height="140" fill="url(#tint)" stroke="#123456" stroke-width="8"/>' +
  '<rect id="peer" x="220" y="40" width="150" height="140" fill="url(#tint)" data-omi-vector-locked="true"/></svg>';

test('on-canvas linear gradient changes rendered fill only on the chosen shape, with local and global undo', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, gradientArt);
  await dialog.locator('[data-element-id="target"]').click();
  const original = await vectorDraft(page);
  const peer = await vectorDraftPixel(page, 330, 100);
  const target = await vectorDraftPixel(page, 140, 100);
  await dialog.getByRole('button', { name: 'Edit gradient on canvas' }).click();
  const panel = dialog.locator('.vector-gradient-editor');
  await checkEffectWorkspace(dialog);
  await panel.getByRole('application').scrollIntoViewIfNeeded();
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeDisabled();
  const handle = panel.locator('[data-gradient-handle="end"]');
  await expect(handle).toHaveAttribute('cx', '180');
  const start = await vectorCanvasPoint(page, 180, 110), dest = await vectorCanvasPoint(page, 105, 110);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down(); await page.mouse.move(dest.x, dest.y, { steps: 4 }); await page.mouse.up();
  await expect.poll(() => vectorDraftPixel(page, 140, 100)).toEqual([0, 0, 255, 255]);
  await expect.poll(() => vectorDraftPixel(page, 330, 100)).toEqual(peer);
  await panel.getByRole('button', { name: 'Undo gradient edit' }).click();
  await expect.poll(() => vectorDraftPixel(page, 140, 100)).toEqual(target);
  await panel.getByRole('button', { name: 'Redo gradient edit' }).click();
  await panel.getByRole('button', { name: 'Apply gradient', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect.poll(() => vectorDraftAttribute(page, 'target', 'fill')).not.toBe('url(#tint)');
  expect(await vectorDraftAttribute(page, 'target', 'stroke')).toBe('#123456');
  expect(await vectorDraftAttribute(page, 'peer', 'fill')).toBe('url(#tint)');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
});

test('on-canvas gradient inserts an interpolated stop, drags it and keeps its opacity when reversed', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, gradientArt);
  await dialog.locator('[data-element-id="target"]').click();
  await dialog.getByRole('button', { name: 'Edit gradient on canvas' }).click();
  const panel = dialog.locator('.vector-gradient-editor');
  await panel.getByRole('application').scrollIntoViewIfNeeded();
  const middle = await vectorCanvasPoint(page, 105, 110);
  await page.mouse.dblclick(middle.x, middle.y);
  const stops = panel.locator('[data-gradient-stop]');
  await expect(stops).toHaveCount(3);
  const color = await stops.nth(1).getAttribute('fill');
  expect(color).toMatch(/^#(?:7f|80)00(?:7f|80)$/);
  const coords = await stops.nth(1).boundingBox();
  const x = coords!.x + coords!.width / 2, y = coords!.y + coords!.height / 2;
  const offset = (await vectorCanvasPoint(page, 142.5, 110)).x - middle.x;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + offset, y, { steps: 3 }); await page.mouse.up();
  const pos = panel.getByRole('spinbutton', { name: 'Stop position (%)' });
  expect(Number(await pos.inputValue())).toBeCloseTo(75, 0);
  await fillStudioField(panel.getByRole('spinbutton', { name: 'Stop opacity (%)' }), '40');
  await panel.getByRole('button', { name: 'Reverse gradient colors' }).click();
  expect(Number(await pos.inputValue())).toBeCloseTo(25, 0);
  await expect(stops.nth(1)).toHaveAttribute('fill-opacity', '0.4');
  await panel.getByRole('button', { name: 'Remove color stop' }).click();
  await expect(stops).toHaveCount(2);
  await panel.getByRole('button', { name: 'Undo gradient edit' }).click();
  await panel.getByRole('button', { name: 'Apply gradient', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toContain('stop-opacity="0.4"');
});

test('on-canvas radial stroke keeps its draft on cancel and moves the focus independently of the centre', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, gradientArt);
  await dialog.locator('[data-element-id="target"]').click();
  const before = await vectorDraft(page);
  const paint = dialog.getByRole('combobox', { name: 'Apply to', exact: true });
  const kind = dialog.getByRole('combobox', { name: 'Gradient type' });
  await paint.selectOption('stroke');
  await kind.selectOption('radial');
  const edit = dialog.getByRole('button', { name: 'Edit gradient on canvas' });
  await edit.click();
  const panel = dialog.locator('.vector-gradient-editor');
  const focus = panel.locator('[data-gradient-handle="focus"]');
  await focus.click();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(async () => Number(await focus.getAttribute('cx'))).toBeCloseTo(95, 8);
  await expect(panel.locator('[data-gradient-handle="centre"]')).toHaveAttribute('cx', '105');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(paint).toHaveValue('stroke');
  await expect(kind).toHaveValue('radial');
  expect(await vectorDraft(page)).toBe(before);
  await edit.click();
  await expect(focus).toHaveAttribute('cx', '105');
  await panel.getByRole('combobox', { name: 'Gradient handle' }).selectOption('inner');
  await fillStudioField(panel.getByRole('spinbutton', { name: 'Inner radius (%)', exact: true }), '10');
  await panel.getByRole('button', { name: 'Apply gradient', exact: true }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'target', 'stroke')).toMatch(/^url\(#omi-radialgradient-/);
  expect(await vectorDraft(page)).toContain('fr="10%"');
  expect(await vectorDraftAttribute(page, 'target', 'fill')).toBe('url(#tint)');
});

test('on-canvas gradient respects grid snapping and keeps protected objects unavailable', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, gradientArt);
  const edit = dialog.getByRole('button', { name: 'Edit gradient on canvas' });
  await dialog.locator('[data-element-id="peer"]').click();
  await expect(edit).toBeDisabled();
  await dialog.locator('[data-element-id="target"]').click();
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Enable snapping', exact: true }).check();
  await dialog.getByRole('checkbox', { name: 'Snap to grid', exact: true }).check();
  await dialog.getByRole('checkbox', { name: 'Snap to object edges and centres', exact: true }).uncheck();
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  await edit.click();
  const panel = dialog.locator('.vector-gradient-editor');
  await panel.getByRole('application').scrollIntoViewIfNeeded();
  const start = await vectorCanvasPoint(page, 30, 110), end = await vectorCanvasPoint(page, 52, 112);
  await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y); await page.mouse.up();
  await expect.poll(async () => Number(await panel.locator('[data-gradient-handle="start"]').getAttribute('cx'))).toBeCloseTo(50, 8);
  await expect.poll(async () => Number(await panel.locator('[data-gradient-handle="start"]').getAttribute('cy'))).toBeCloseTo(110, 8);
  await panel.getByRole('button', { name: 'Discard gradient edits' }).click();
  expect(await vectorDraftAttribute(page, 'target', 'fill')).toBe('url(#tint)');
});

test('on-canvas transformed gradient preview matches original pixels and moves as a unit', async ({ page }) => {
  const source = gradientArt.replace('id="tint"', 'id="tint" gradientTransform="rotate(90 .5 .5)" spreadMethod="reflect"');
  const dialog = await openAdvancedVectorEditor(page, source);
  await dialog.locator('[data-element-id="target"]').click();
  const top = await vectorDraftPixel(page, 105, 54), bottom = await vectorDraftPixel(page, 105, 166);
  expect(top[0]).toBeGreaterThan(220); expect(bottom[2]).toBeGreaterThan(220);
  await dialog.getByRole('button', { name: 'Edit gradient on canvas' }).click();
  const panel = dialog.locator('.vector-gradient-editor');
  await panel.getByRole('application').scrollIntoViewIfNeeded();
  await panel.locator('img').waitFor();
  expect(await vectorDraftPixel(page, 105, 54)).toEqual(top);
  expect(await vectorDraftPixel(page, 105, 166)).toEqual(bottom);
  const a = await vectorCanvasPoint(page, 105, 110), b = await vectorCanvasPoint(page, 105, 75);
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up();
  const y = (name: string) => panel.locator('[data-gradient-handle="' + name + '"]').getAttribute('cy').then(Number);
  await expect.poll(() => y('start')).toBeCloseTo(5, 0);
  expect(await y('end')).toBeCloseTo(145, 0);
  await expect.poll(async () => (await vectorDraftPixel(page, 105, 54))[0]).toBeLessThan(180);
  await panel.getByRole('button', { name: 'Apply gradient', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toContain('gradientTransform="matrix(');
  expect(await vectorDraftAttribute(page, 'peer', 'fill')).toBe('url(#tint)');
});

test('path canvas projects a drag onto a transformed curve and applies only the final cut', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240" viewBox="0 0 400 240"><path id="arch" transform="translate(40 20)" d="M0 100 Q160 20 320 100" fill="none" stroke="#156099" stroke-width="4"/></svg>');
  await dialog.locator('[data-element-id="arch"]').click();
  const original = await vectorDraft(page);
  await dialog.getByText('Advanced path operations', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Cut or insert on canvas' }).click();
  const canvas = dialog.getByRole('application', { name: 'Vector canvas' });
  const apply = dialog.getByRole('button', { name: 'Apply path edit' });
  const parameter = dialog.getByRole('spinbutton', { name: 'Segment parameter (%)' });
  await expect(apply).toBeEnabled();
  await checkEffectWorkspace(dialog);
  await canvas.scrollIntoViewIfNeeded();
  const middle = await vectorCanvasPoint(page, 200, 80), quarter = await vectorCanvasPoint(page, 120, 90);
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(quarter.x, quarter.y, { steps: 5 });
  await expect(apply).toBeDisabled();
  await page.mouse.up();
  expect(Number(await parameter.inputValue())).toBeCloseTo(25, 0);
  await canvas.press('ArrowRight');
  expect(Number(await parameter.inputValue())).toBeCloseTo(26, 0);
  await fillStudioField(parameter, '100');
  await expect(apply).toBeDisabled();
  await fillStudioField(parameter, '75');
  await fillStudioField(parameter, '25');
  await expect(apply).toBeEnabled();
  await dialog.getByRole('checkbox', { name: 'Hide editing marks' }).check();
  await expect(dialog.locator('[data-path-position]')).toHaveCount(0);
  const preview = await vectorDraft(page);
  expect(preview).toContain('M0 100 Q40 80 80 70');
  expect(preview).toContain('M80 70 Q200 40 320 100');
  await apply.click();
  await expect.poll(() => vectorDraftAttribute(page, 'arch', 'data-omi-path-operation')).toBe('split');
  expect(await vectorDraft(page)).toBe(preview);
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
});

test('path canvas inserts an editable node, cancels cleanly and keeps an ellipse closed', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240"><ellipse id="oval" cx="180" cy="120" rx="120" ry="80" fill="none" stroke="black"/></svg>');
  await dialog.locator('[data-element-id="oval"]').click();
  const original = await vectorDraft(page);
  for (const cancel of [true, false]) {
    await dialog.getByText('Advanced path operations', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Cut or insert on canvas' }).click();
    await dialog.getByRole('button', { name: 'Insert node', exact: true }).click();
    const apply = dialog.getByRole('button', { name: 'Apply path edit' });
    const field = dialog.getByRole('spinbutton', { name: 'Segment parameter (%)' });
    await fillStudioField(field, '0');
    await expect(apply).toBeDisabled();
    await fillStudioField(field, '30');
    await expect(apply).toBeEnabled();
    if (cancel) {
      await field.press('Escape');
      await expect.poll(() => vectorDraft(page)).toBe(original);
    } else await apply.click();
  }
  await expect(dialog.getByRole('combobox', { name: 'Node', exact: true })).toHaveValue('1');
  expect(await vectorDraftAttribute(page, 'oval', 'd')).toMatch(/^M.*A.*A.*A.*Z$/);
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
});

test('path canvas connects chosen endpoints and can find the nearest pair', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  await dialog.locator('[data-element-id="left-path"]').click();
  await dialog.locator('[data-element-id="right-path"]').click({ modifiers: ['Shift'] });
  const original = await vectorDraft(page);
  await dialog.getByText('Advanced path operations', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Join on canvas' }).click();
  const first = dialog.getByRole('combobox', { name: 'First path endpoint' });
  const second = dialog.getByRole('combobox', { name: 'Second path endpoint' });
  await dialog.locator('[data-path-endpoint="left-path-start"]').click();
  await dialog.locator('[data-path-endpoint="right-path-end"]').click();
  await expect(first).toHaveValue('start'); await expect(second).toHaveValue('end');
  await dialog.getByRole('button', { name: 'Choose closest endpoints' }).click();
  await expect(first).toHaveValue('end'); await expect(second).toHaveValue('start');
  await first.selectOption('start');
  await second.selectOption('end');
  await dialog.getByRole('button', { name: 'Apply path edit' }).click();
  await expect(dialog.locator('[data-element-id="right-path"]')).toHaveCount(0);
  expect(await vectorDraftAttribute(page, 'left-path', 'd')).toMatch(/^M85 210 C65 235 40 180 20 210 L180 210 Q145 175 110 210$/);
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
});

test('path canvas snaps without moving the path and Escape cancels the gesture before the edit', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240"><path id="line" d="M20 120 L220 120" stroke="black"/></svg>');
  await dialog.locator('[data-element-id="line"]').click();
  const original = await vectorDraft(page);
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Enable snapping', exact: true }).check();
  await dialog.getByRole('checkbox', { name: 'Snap to grid', exact: true }).check();
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  await dialog.getByText('Advanced path operations', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Cut or insert on canvas' }).click();
  const canvas = dialog.getByRole('application', { name: 'Vector canvas' });
  await canvas.scrollIntoViewIfNeeded();
  const from = await vectorCanvasPoint(page, 62, 121), to = await vectorCanvasPoint(page, 143, 119);
  const marker = dialog.locator('[data-path-position]');
  await page.mouse.click(from.x, from.y);
  await expect(marker).toHaveAttribute('cx', '60');
  await expect(marker).toHaveAttribute('cy', '120');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down(); await page.mouse.move(to.x, to.y);
  await expect(marker).toHaveAttribute('cx', '140');
  await page.keyboard.press('Escape'); await page.mouse.up();
  await expect(marker).toHaveAttribute('cx', '60');
  await page.keyboard.down('Alt');
  try { await page.mouse.click(to.x, to.y); } finally { await page.keyboard.up('Alt'); }
  expect(Number(await marker.getAttribute('cx'))).toBeGreaterThan(142);
  await expect(marker).toHaveAttribute('cy', '120');
  await canvas.press('Escape');
  await expect.poll(() => vectorDraft(page)).toBe(original);
});

const nodeArtwork = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240" viewBox="0 0 400 240">' +
  '<g transform="translate(20 10)"><path id="letter" fill="#326693" fill-rule="evenodd" d="M30 30 L310 40 L310 185 L30 185 Z M90 80 Q110 60 130 80 L140 120 C130 140 90 140 90 80 Z"/></g></svg>';

test('multi-node editing moves a whole counter with both curve types and keeps its closing seam joined', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, nodeArtwork);
  await dialog.locator('[data-element-id="letter"]').click();
  await dialog.getByRole('button', { name: 'Nodes', exact: true }).click();
  const original = await vectorDraft(page);
  const canvas = dialog.getByRole('application', { name: 'Vector canvas' });
  const count = dialog.locator('[data-node-count]');
  await dialog.getByRole('combobox', { name: 'Node', exact: true }).selectOption('8');
  await dialog.getByRole('button', { name: 'Select subpath', exact: true }).click();
  await expect(count).toHaveAttribute('data-node-count', '3');
  await expect(canvas.locator('.vector-node--end.is-selected')).toHaveCount(3);
  await canvas.press('Shift+ArrowRight');
  await expect.poll(() => vectorDraftAttribute(page, 'letter', 'd')).toBe('M30 30 L310 40 L310 185 L30 185 Z M100 80 Q120 60 140 80 L150 120 C140 140 100 140 100 80 Z');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
  await canvas.press('ControlOrMeta+a');
  await expect(count).toHaveAttribute('data-node-count', '7');
  await canvas.press('Delete');
  await expect(dialog.getByText(/Keep at least two nodes/)).toBeVisible();
  expect(await vectorDraft(page)).toBe(original);
  await canvas.press('Escape');
  await expect(count).toHaveAttribute('data-node-count', '1');
  await expect(dialog.locator('[data-element-id="letter"]')).toHaveCount(1);
  await canvas.press('Delete');
  await expect.poll(() => vectorDraftAttribute(page, 'letter', 'd')).toBe('M30 30 L310 40 L310 185 L30 185 Z M130 80 L140 120 Z');
  await expect(dialog.getByRole('combobox', { name: 'Node', exact: true })).toHaveValue('5');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
});

test('multi-node marquee and Shift selection support active-point alignment, local coordinates and safe deletion', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, nodeArtwork);
  await dialog.locator('[data-element-id="letter"]').click();
  await dialog.getByRole('button', { name: 'Nodes', exact: true }).click();
  const canvas = dialog.getByRole('application', { name: 'Vector canvas' });
  const original = await vectorDraft(page);
  await canvas.scrollIntoViewIfNeeded();
  const from = await vectorCanvasPoint(page, 360, 65), to = await vectorCanvasPoint(page, 35, 25);
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 4 }); await page.mouse.up();
  const count = dialog.locator('[data-node-count]');
  await expect(count).toHaveAttribute('data-node-count', '2');
  await expect(dialog.getByRole('button', { name: 'Even X spacing' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Match active Y' }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'letter', 'd')).toContain('M30 30 L310 30 L310 185');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
  const node = (index: number) => canvas.locator('[data-node-index="' + index + '"][data-node-point="end"]');
  await node(2).click({ modifiers: ['Shift'] });
  await expect(count).toHaveAttribute('data-node-count', '3');
  await expect(node(2)).toHaveAttribute('data-active-node', 'true');
  await dialog.getByRole('button', { name: 'Even Y spacing' }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'letter', 'd')).toContain('M30 30 L310 107.5 L310 185');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await node(2).click({ modifiers: ['Shift'] });
  await expect(count).toHaveAttribute('data-node-count', '2');
  const field = dialog.getByRole('spinbutton', { name: 'Node X', exact: true });
  const x = Number(await field.inputValue());
  await fillStudioField(field, String(x + 5)); await field.press('Enter');
  await expect.poll(() => vectorDraftAttribute(page, 'letter', 'd')).toContain('M35 30 L315 40 L310 185');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await canvas.press('Backspace');
  await expect.poll(() => vectorDraftAttribute(page, 'letter', 'd')).toBe('M310 185 L30 185 Z M90 80 Q110 60 130 80 L140 120 C130 140 90 140 90 80 Z');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
});

test('multi-node tapping and drag keep one snap delta, cancel with Escape and respect inherited locks', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, nodeArtwork);
  await dialog.locator('[data-element-id="letter"]').click();
  await dialog.getByRole('button', { name: 'Nodes', exact: true }).click();
  const original = await vectorDraft(page);
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Enable snapping', exact: true }).check();
  await dialog.getByText('Grid, guides and snapping', { exact: true }).click();
  const toggle = dialog.getByRole('button', { name: 'Toggle nodes by tapping' });
  await toggle.click();
  const canvas = dialog.getByRole('application', { name: 'Vector canvas' });
  await canvas.locator('[data-node-index="1"][data-node-point="end"]').click();
  await toggle.click();
  await expect(dialog.locator('[data-node-count]')).toHaveAttribute('data-node-count', '2');
  for (const cancel of [true, false]) {
    await canvas.scrollIntoViewIfNeeded();
    const start = await vectorCanvasPoint(page, 50, 40), end = await vectorCanvasPoint(page, 72, 69);
    await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 5 });
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    if (cancel) await expect.poll(() => vectorDraft(page)).toBe(original);
  }
  await expect.poll(() => vectorDraftAttribute(page, 'letter', 'd')).toContain('M50 60 L330 70 L310 185 L30 185 Z M90 80');
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
  await dialog.locator('[data-lock-id]').first().click();
  await expect(canvas.locator('.vector-node--end')).toHaveCount(0);
  const protectedDraft = await vectorDraft(page);
  await canvas.press('Delete'); await canvas.press('ArrowDown');
  expect(await vectorDraft(page)).toBe(protectedDraft);
});

test('multi-node editing keeps the original asset and reopens the moved counter with no selection metadata', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, nodeArtwork);
  await dialog.locator('[data-element-id="letter"]').click();
  await dialog.getByRole('button', { name: 'Nodes', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Node', exact: true }).selectOption('6');
  await dialog.getByRole('button', { name: 'Select subpath' }).click();
  await dialog.getByRole('application', { name: 'Vector canvas' }).press('Shift+ArrowDown');
  await expect.poll(() => vectorDraftAttribute(page, 'letter', 'd')).toContain('M90 90 Q110 70 130 90');
  const moved = await vectorDraft(page);
  expect(moved).not.toMatch(/data-active-node|data-node-count|vector-marquee/);
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const digest = await page.evaluate(async () => {
    const [{ useStudioStore }, { getAssetPayload }, { sha256Hex }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/services/assetRepository.ts'), import('/src/model/assets.ts'),
    ]);
    return sha256Hex((await getAssetPayload(useStudioStore.getState().manuscript.id, 'advanced-vector-original'))!);
  });
  expect(digest).toEqual(createHash('sha256').update(nodeArtwork).digest('hex'));
  await page.locator('.omi-visual-block--image').getByRole('button', { name: 'Edit image', exact: true }).click();
  await dialog.getByRole('button', { name: 'Object editing', exact: true }).click();
  await expect.poll(() => vectorDraft(page)).toBe(moved);
  await dialog.locator('[data-element-id="letter"]').click();
  await dialog.getByRole('button', { name: 'Nodes', exact: true }).click();
  await expect(dialog.locator('[data-node-count]')).toHaveAttribute('data-node-count', '1');
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.getByRole('button', { name: 'Select all nodes' }).click();
  await expect(dialog.locator('[data-node-count]')).toHaveAttribute('data-node-count', '7');
  await expect.poll(() => dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
});

const handlesArtwork = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240" viewBox="0 0 400 240">'
  + '<path id="curve" d="M20 120 C60 50 130 120 180 120 C210 120 300 50 350 120" stroke="black" fill="none"/>'
  + '<path id="counter" transform="translate(40 10) scale(2 1)" d="M30 30 Q60 0 90 30 L90 75 Z" fill="purple"/></svg>';

test('Bézier handles follow the selected anchor, constrain dragging and undo together', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, handlesArtwork);
  await dialog.locator('[data-element-id="curve"]').click();
  await dialog.getByRole('button', { name: 'Nodes', exact: true }).click();
  const node = dialog.getByRole('combobox', { name: 'Node', exact: true });
  const canvas = dialog.getByRole('application', { name: 'Vector canvas' });
  const mode = dialog.getByRole('combobox', { name: 'Handle mode' });
  const field = (name: string) => dialog.getByRole('spinbutton', { name, exact: true });
  await node.selectOption('1');
  await expect(canvas.locator('[data-bezier-side="incoming"]')).toHaveAttribute('data-node-index', '1');
  await expect(canvas.locator('[data-bezier-side="outgoing"]')).toHaveAttribute('data-node-index', '2');
  const original = await vectorDraft(page);
  await expect(mode).toHaveValue('free');
  await mode.selectOption('symmetric');
  await canvas.locator('[data-bezier-side="outgoing"]').click();
  expect(await vectorDraft(page)).toBe(original);
  async function drag(modifier: string, cancel = false) {
    await canvas.scrollIntoViewIfNeeded();
    const from = await vectorCanvasPoint(page, 210, 120), to = await vectorCanvasPoint(page, 220, 150);
    await page.keyboard.down(modifier);
    await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 4 });
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up(); await page.keyboard.up(modifier);
  }
  await drag('Shift');
  await expect(node).toHaveValue('1');
  await expect(field('Outgoing · Angle (°)')).toHaveValue('45');
  await expect(field('Incoming · Angle (°)')).toHaveValue('-135');
  expect(await field('Incoming · Length').inputValue()).toBe(await field('Outgoing · Length').inputValue());
  expect(await vectorDraft(page)).not.toMatch(/data-bezier-side|vector-control-line|data-node-index/);
  const undo = dialog.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
  await drag('Control', true);
  await expect.poll(() => vectorDraft(page)).toBe(original);
  await drag('Control');
  await expect(field('Incoming X')).toHaveValue('130');
  await expect(field('Incoming Y')).toHaveValue('120');
  expect(Number(await field('Outgoing Y').inputValue())).toBeGreaterThan(145);
  await undo.click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
  await mode.selectOption('smooth');
  const angle = field('Outgoing · Angle (°)');
  await fillStudioField(angle, '90'); await angle.press('Enter');
  await expect.poll(() => vectorDraftAttribute(page, 'curve', 'd')).toBe('M20 120 C60 50 180 70 180 120 C180 150 300 50 350 120');
  await undo.click();
  await expect.poll(() => vectorDraft(page)).toBe(original);
});

test('Bézier handles elevate a transformed quadratic and the closing edge without opening a counter', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page, handlesArtwork);
  await dialog.locator('[data-element-id="counter"]').click();
  await dialog.getByRole('button', { name: 'Nodes', exact: true }).click();
  const mode = dialog.getByRole('combobox', { name: 'Handle mode' });
  const node = dialog.getByRole('combobox', { name: 'Node', exact: true });
  const d = () => vectorDraftAttribute(page, 'counter', 'd');
  const undo = dialog.getByRole('button', { name: 'Undo', exact: true });
  await expect(mode).toHaveCount(0);
  await node.selectOption('1');
  await dialog.getByRole('combobox', { name: 'Segment type' }).selectOption('C');
  await expect.poll(d).toBe('M30 30 C50 10 70 10 90 30 L90 75 Z');
  await undo.click();
  await expect.poll(d).toBe('M30 30 Q60 0 90 30 L90 75 Z');
  await node.selectOption('0');
  await dialog.getByRole('button', { name: 'Create Bézier handles' }).click();
  const cubic = 'M30 30 C50 10 70 10 90 30 L90 75 C70 60 50 45 30 30 Z';
  await expect.poll(d).toBe(cubic);
  await mode.selectOption('symmetric');
  await dialog.getByRole('button', { name: 'Match to outgoing' }).click();
  await expect.poll(d).toBe('M30 30 C50 10 70 10 90 30 L90 75 C70 60 10 50 30 30 Z');
  await undo.click();
  await expect.poll(d).toBe(cubic);
  const angle = dialog.getByRole('spinbutton', { name: 'Outgoing · Angle (°)' });
  await fillStudioField(angle, '0'); await angle.press('Enter');
  const length = dialog.getByRole('spinbutton', { name: 'Outgoing · Length' });
  await fillStudioField(length, '60'); await length.press('Enter');
  await expect.poll(d).toBe('M30 30 C60 30 70 10 90 30 L90 75 C70 60 0 30 30 30 Z');
  await expect(node).toHaveValue('0');
  await expect(dialog.locator('[data-node-point="end"]')).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Select all nodes', exact: true }).click();
  await expect(mode).toHaveCount(0);
  await expect(dialog.locator('[data-bezier-side]')).toHaveCount(0);
});

test('image and object modes keep the publication rail, canvas and collapsible inspector around the same draft', async ({ page }) => {
  const dialog = await openAdvancedVectorEditor(page);
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  const dock = dialog.locator('.artwork-dock'), rail = dialog.locator('.artwork-rail'), center = dialog.locator('.artwork-center');
  const toggle = button('Show or hide properties');
  async function checkLayout() {
    const tools = await rail.boundingBox(), canvas = await center.boundingBox(), panel = await dock.boundingBox();
    expect(tools!.x + tools!.width).toBeLessThanOrEqual(canvas!.x + 1);
    expect(canvas!.x + canvas!.width).toBeLessThanOrEqual(panel!.x + 1);
    await expect(button('Apply changes')).toBeInViewport();
    return { x: canvas!.x, width: canvas!.width, background: await center.evaluate(el => getComputedStyle(el).backgroundColor) };
  }
  const layout = await checkLayout();
  await dialog.locator('[data-element-id="rectangle"]').click();
  await fillStudioField(dialog.getByRole('textbox', { name: 'Fill', exact: true }), '#448844');
  await expect.poll(() => vectorDraftAttribute(page, 'rectangle', 'fill')).toBe('#448844');
  const draft = await vectorDraft(page);
  await toggle.press('Enter');
  await expect(dock).toBeHidden();
  expect((await center.boundingBox())!.width).toBeGreaterThan(layout.width);
  await toggle.press('Space');
  await expect(dock).toBeVisible();
  await button('Layers and objects').click();
  await expect(dialog.locator('.vector-editor-elements')).toBeHidden();
  await expect(dialog.getByRole('textbox', { name: 'Fill', exact: true })).toHaveValue('#448844');
  await button('Whole image').click();
  expect(await checkLayout()).toEqual(layout);
  await button('Enlarge preview').click();
  await expect(dialog.locator('.image-editor-crop-stage')).toBeHidden();
  await toggle.click();
  await button('Crop').click();
  await expect(dock).toBeVisible();
  await expect(dialog.locator('.image-editor-crop-stage')).toBeVisible();
  await button('Image adjustments').click();
  await expect(dialog.getByRole('slider', { name: 'Brightness' })).toBeInViewport();
  await button('Object editing').click();
  await expect.poll(() => vectorDraft(page)).toBe(draft);
  await page.setViewportSize({ width: 1024, height: 720 });
  expect((await rail.boundingBox())!.width).toBeGreaterThan((await rail.boundingBox())!.height);
  await expect(dialog.getByRole('application', { name: 'Vector canvas' })).toBeInViewport({ ratio: .99 });
  await button('Undo').click();
  await expect.poll(() => vectorDraftAttribute(page, 'rectangle', 'fill')).not.toBe('#448844');
});
