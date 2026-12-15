import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { pdfArtwork, singleArtworkSheet } from '../tests/fixtures/pdfArtwork';
import { openAdvancedVectorEditor, vectorDraft, vectorDraftAttribute } from './support/advancedVectorFixture';
import { fillStudioField } from './support/fillStudioField';

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => route.abort('blockedbyclient'));
});

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240">' +
  '<rect id="square" x="30" y="40" width="100" height="100" fill="#123456"/>' +
  '<circle id="fixed" cx="230" cy="50" r="20" data-omi-vector-locked="true" fill="#abc"/></svg>';
const open = async (page: Page) => {
  await page.getByRole('button', { name: 'Export artwork', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Export artwork', exact: true });
  await expect(panel).toBeVisible();
  return panel;
};
// Autosave may add a checkpoint while the dialog is open. Compare all
// editable manuscript data including styles, assets and image recipes.
const snapshot = (page: Page) => page.evaluate(async () => {
  const { extractManuscriptState } = await import('/src/model/versioning.ts');
  const { manuscript } = (await import('/src/app/useStudioStore.ts')).useStudioStore.getState();
  return JSON.stringify({ ...extractManuscriptState(manuscript), updatedAt: undefined });
});
async function download(page: Page, file: string) {
  const [result] = await Promise.all([page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save file', exact: true }).click()]);
  expect(result.suggestedFilename()).toBe(file);
  return readFile(await result.path());
}

test('canvas shortcuts, skew and full-size transparent exports use the visible draft without applying it', async ({ page }) => {
  const editor = await openAdvancedVectorEditor(page, svg);
  const original = await snapshot(page);
  const canvas = editor.getByRole('application', { name: 'Vector canvas' });
  await canvas.press('Control+a');
  await canvas.press('Control+d');
  await expect.poll(async () => (await vectorDraft(page)).match(/<rect /g)?.length).toBe(2);
  await editor.getByRole('button', { name: 'Undo', exact: true }).click();
  await canvas.press('Control+a');
  await fillStudioField(editor.getByLabel('Horizontal skew (°)'), '20');
  await editor.getByRole('button', { name: 'Apply skew' }).click();
  await expect.poll(() => vectorDraftAttribute(page, 'square', 'transform')).toContain('matrix');
  expect(await vectorDraftAttribute(page, 'fixed', 'transform')).toBeNull();
  const panel = await open(page);
  await expect(panel.getByLabel('File format')).toHaveValue('svg');
  const data = (await download(page, 'advanced-tools-edited.svg')).toString('utf8');
  expect(data).toContain('matrix('); expect(data).not.toContain('data-omi-');
  await open(page);
  await panel.getByLabel('File format').selectOption('png');
  const field = panel.getByLabel('Sampling density (ppi)');
  await fillStudioField(field, '1201');
  await expect(panel.getByRole('button', { name: 'Save file' })).toBeDisabled();
  await fillStudioField(field, '192');
  const png = PNG.sync.read(await download(page, 'advanced-tools-edited.png'));
  expect([png.width, png.height]).toEqual([800, 480]);
  expect(png.data[3]).toBe(0);
  const offset = (180 * 800 + 160) * 4;
  expect([...png.data.subarray(offset, offset + 4)]).toEqual([18,52,86,255]);
  await open(page);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0); await expect(editor).toBeVisible();
  expect(await snapshot(page)).toBe(original);
});

test('one-page PDF and reviewed press ZIP only send the artwork and keep ink settings local to this export', async ({ page }) => {
  await openAdvancedVectorEditor(page, svg);
  const original = await snapshot(page);
  await page.evaluate(async () => (await import('/src/services/publicationProcessor.ts')).selectServerProcessor());
  let pdfs = 0, packages = 0;
  const pdf = singleArtworkSheet();
  await page.route('**/api/publication/render/pdf', async route => {
    const { html, fileName } = route.request().postDataJSON();
    expect(fileName).toBe('figure.pdf');
    expect(html).toContain('105.833333mm 63.500000mm');
    expect(html).toContain('data:image/svg+xml;base64,');
    expect(html).not.toMatch(/advanced-tools|Advanced vector editing|Synthetic shapes/);
    await route.fulfill({ contentType: 'application/pdf', body: ++pdfs === 1 ? pdfArtwork() : pdf });
  });
  const panel = await open(page);
  await panel.getByLabel('File format').selectOption('pdf');
  await panel.getByRole('button', { name: 'Save file' }).click();
  await expect(panel.getByRole('alert')).toContainText('does not match');
  expect((await download(page, 'advanced-tools-edited.pdf')).equals(pdf)).toBe(true);
  await open(page);
  await panel.getByLabel('File format').selectOption('press');
  await panel.getByRole('button', { name: '#123456', exact: true }).click();
  await panel.getByRole('combobox', { name: 'Ink type', exact: true }).selectOption('spot');
  await panel.getByLabel('Overprint this ink', { exact: true }).check();
  await page.route('**/api/publication/render/press', async route => {
    packages++;
    const { settings } = route.request().postDataJSON();
    expect(settings).toMatchObject({ bleedMm: 0, cropMarks: false, condition: 'fogra51',
      inks: [{ sourceRgb: '#123456', kind: 'spot', overprint: true }] });
    await route.fulfill({ json: { pdf: pdf.toString('base64'), report: { protocol: 'omi-press-pdf/1',
      pdfSha256: createHash('sha256').update(pdf).digest('hex'), iccSha256: 'a'.repeat(64),
      standard: settings.standard, settings, engine: { version: '10.05.1' }, structuralChecks: 'passed',
      independentPdfXValidation: 'not-run', pages: [{ trimMm: [105.83,63.5], bleedMm: 0 }],
      embeddedFontCount: 0, spotPlates: [] } } });
  });
  await panel.getByRole('button', { name: 'Prepare for review' }).click();
  await expect(panel.getByRole('status')).toContainText('Full independent PDF/X validation');
  await expect(panel.getByText('Full independent PDF/X validation', { exact: true }).locator('+ dd')).toHaveText('Not run');
  await expect(panel.getByRole('alert')).toContainText('RGB 123456');
  const zip = await download(page, 'advanced-tools-press.zip');
  expect(zip.includes(pdf)).toBe(true);
  expect(zip.includes('print-report.json')).toBe(true);
  expect(packages).toBe(1);
  expect(await snapshot(page)).toBe(original);
});
