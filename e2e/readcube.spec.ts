import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

for (const width of [1440, 390]) {
  test(`ReadCube selection, duplicate check and RIS download at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await installMockStudioApi(page);
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
    await page.getByRole('button', { name: 'References', exact: true }).click();
    await page.locator('.omi-readcube-details summary').click();
    const panel = page.getByRole('region', { name: 'ReadCube', exact: true });
    const file = {
      name: 'Library.csv', mimeType: 'text/csv',
      buffer: Buffer.from('Title,Authors,DOI,Library URL\n"Első, mű","Minta, Éva",10.9999/one,https://app.readcube.com/item/1\nOther work,Second,10.9999/two,'),
    };
    const input = panel.locator('input[type=file]');
    await input.setInputFiles(file);
    await expect(panel.getByRole('checkbox')).toHaveCount(2);
    await panel.getByRole('searchbox').fill('eva');
    await expect(panel.getByRole('checkbox')).toHaveCount(1);
    await panel.getByRole('checkbox').check();
    await panel.getByRole('button', { name: /Add to manuscript/ }).click();
    await expect(panel.getByRole('status')).toContainText('Added 1');
    await input.setInputFiles(file);
    await expect(panel.getByRole('checkbox', { name: /Első/ })).toBeDisabled();
    await panel.getByRole('combobox').selectOption('bibliography');
    await expect(panel.getByRole('button', { name: /Export RIS/ })).toBeDisabled();
    await panel.getByRole('combobox').selectOption('all');
    const pending = page.waitForEvent('download');
    await panel.getByRole('button', { name: /Export RIS/ }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe('OMI-ReadCube.ris');
    const text = await readFile(await download.path(), 'utf8');
    expect(text).toContain('TI  - Első, mű');
    expect(text).not.toMatch(/Other work|app.readcube.com/);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await panel.getByRole('button', { name: 'Close file' }).click();
    await expect(panel.getByRole('checkbox')).toHaveCount(0);
  });
}

test('Integrations offers local preview only until explicit import', async ({ page }) => {
  await installMockStudioApi(page);
  await page.route('**/api/v1/integrations/extensions', route => route.fulfill({ json: { extensions: [] } }));
  await page.route(/\/api\/integrations\/audit(?:\?.*)?$/, route => route.fulfill({ json: { events: [] } }));
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
  await page.locator('[data-integrations-navigation="true"]').click();
  await page.getByRole('button', { name: 'Open ReadCube tools' }).click();
  const panel = page.getByRole('region', { name: 'ReadCube', exact: true });
  const input = panel.locator('input[type=file]');
  await input.setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('Year,DOI\n2026,') });
  await expect(panel.getByRole('alert')).toBeVisible();
  await input.setInputFiles({ name: 'example.bib', mimeType: 'application/x-bibtex',
    buffer: Buffer.from('@book{test, title={Unselected title},author={Example, Alice}}') });
  await expect(panel.getByRole('checkbox', { name: /Unselected title/ })).toBeVisible();
  await panel.getByRole('button', { name: 'Select this page' }).click();
  await expect(panel.getByRole('button', { name: 'Add to manuscript (1)' })).toBeEnabled();
  await panel.getByRole('button', { name: 'Close file' }).click();
  await expect(panel.getByRole('button', { name: /Export RIS/ })).toBeDisabled();
});
