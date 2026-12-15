import { expect, test } from '@playwright/test';
import { advancedVectorBlock, openAdvancedVectorEditor, vectorDraft } from './support/advancedVectorFixture';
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
