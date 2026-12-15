import { expect, test, type Page } from '@playwright/test';
import { pdfArtwork } from '../tests/fixtures/pdfArtwork';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';
import { vectorDraft } from './support/advancedVectorFixture';

// Only the local Studio origin is needed. Keep the fixture and all
// preview checks independent of external resources such as footer badges.
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => route.abort('blockedbyclient'));
});

async function start(page: Page) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.locator('.focus-insert-menu-trigger').click();
  const open = async (buffer = pdfArtwork()) => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Import PDF artwork', exact: true }).click();
    await (await chooser).setFiles({ name: 'chart.pdf', mimeType: 'application/pdf', buffer });
    return page.getByRole('dialog', { name: 'Import PDF artwork' });
  };
  return open;
}

test('compare pages, accept omissions explicitly and edit the inserted SVG as independent paths', async ({ page }) => {
  const open = await start(page);
  const dialog = await open();
  const insert = dialog.getByRole('button', { name: 'Insert editable SVG' });
  const next = dialog.getByRole('button', { name: 'Next page' });
  const number = dialog.getByRole('spinbutton', { name: 'Page' });
  await expect(dialog.getByText('Paths 2 · Outlined letters 0')).toBeVisible({ timeout: 15000 });
  await expect(dialog.getByRole('img')).toHaveCount(2);
  await next.click();
  await expect(dialog.getByText(/Raster images are omitted/)).toBeVisible();
  await expect(insert).toBeDisabled();
  const accept = dialog.getByRole('checkbox', { name: /I checked the preview/ });
  await accept.check();
  await expect(insert).toBeEnabled();
  await next.click();
  await expect(dialog.getByText(/No editable paths/)).toBeVisible();
  await expect(insert).toBeDisabled();
  await number.fill('6');
  await expect(dialog.getByText(/artwork looks blank/)).toBeVisible();
  await expect(insert).toBeDisabled();
  await number.fill('5');
  await expect(dialog.getByText('Paths 1 · Outlined letters 3')).toBeVisible();
  await dialog.getByRole('checkbox', { name: /Convert embedded/ }).uncheck();
  await expect(dialog.getByText(/Some or all text is omitted/)).toBeVisible();
  await expect(accept).not.toBeChecked();
  await number.fill('1');
  await expect(insert).toBeEnabled();
  await expect(dialog.getByRole('textbox')).toHaveValue('chart.pdf · Page 1');
  await dialog.getByRole('checkbox', { name: /My own work/ }).check();
  await insert.click();
  await expect(dialog).toHaveCount(0);
  const block = page.locator('.omi-visual-block--image').last();
  await block.getByRole('button', { name: 'Edit image', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit image', exact: true });
  const button = (name: string) => editor.getByRole('button', { name, exact: true });
  await button('Object editing').click();
  const shape = editor.locator('[data-element-id="pdf-path-2"]');
  await shape.click();
  await button('Cut objects').click();
  await expect(shape).toHaveCount(0);
  await expect(editor.locator('[data-element-id="pdf-path-1"]')).toHaveCount(1);
  await button('Undo').click();
  await expect(shape).toHaveCount(1);
  await button('Redo').click();
  await button('Apply changes').click();
  await expect(editor).toHaveCount(0);
  await block.getByRole('button', { name: 'Edit image', exact: true }).click();
  await button('Object editing').click();
  await expect(editor.locator('[data-element-id="pdf-path-1"]')).toHaveCount(1);
  expect(await vectorDraft(page)).not.toMatch(/pdf-path-2|secret|chart\.pdf|<image/);
  const manuscript = await page.evaluate(async () => (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().manuscript);
  expect(JSON.stringify(manuscript)).not.toMatch(/application\/pdf|chart\.pdf|example\.invalid/);
});

test('invalid input, cancellation and rapid page navigation leave the manuscript alone', async ({ page }) => {
  const open = await start(page);
  const snapshot = () => page.evaluate(async () => JSON.stringify((await import('/src/app/useStudioStore.ts')).useStudioStore.getState().manuscript));
  const before = await snapshot();
  const dialog = await open(Buffer.from('not a PDF'));
  await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 15000 });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await open();
  const field = dialog.getByRole('spinbutton', { name: 'Page' });
  await expect(field).toBeEnabled();
  await field.fill('2');
  await field.fill('4');
  await expect(dialog.getByRole('textbox')).toHaveValue('chart.pdf · Page 4');
  await field.fill('7');
  await expect(dialog.getByRole('button', { name: 'Insert editable SVG' })).toBeDisabled();
  await field.fill('1');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await snapshot()).toBe(before);
});
