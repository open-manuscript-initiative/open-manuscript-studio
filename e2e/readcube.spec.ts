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
    await page.locator('.omi-readcube-details > summary').click();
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
    expect(text).not.toContain('Other work');
    expect(text).not.toContain('app.readcube.com');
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

test('Enterprise sync requires review, retains citation identity and can disconnect', async ({ page }) => {
  await installMockStudioApi(page);
  const binding = 'b'.repeat(64);
  const calls: unknown[] = [];
  const grant = '1fad6ce7-3828-4724-a19b-7138b641afb6';
  const grantCalls: unknown[] = [];
  let connected = false;
  const connectionId = 'c41b1bb6-d789-469e-94fc-9fc93df19811';
  await page.route('**/api/v1/integrations/readcube/enterprise', route =>
    route.fulfill({ json: { binding, host: 'library.example.org', connected: false, connectionId: null, checkedAt: null } }));
  await page.route('**/api/v1/integrations/readcube/enterprise/grant', route => {
    grantCalls.push(route.request().postDataJSON());
    return route.fulfill({ json: { grant, expiresAt: '2026-12-19T10:00:00Z' } });
  });
  await page.route('**/api/v1/integrations/readcube/enterprise/sync', route => {
    calls.push(route.request().postDataJSON());
    connected = true;
    return route.fulfill({ json: { connectionId, checkedAt: '2026-12-19T10:00:00Z',
      items: [{ id: 'a'.repeat(64), title: calls.length === 1 ? 'First title' : 'Revised title', type: 'book' }] } });
  });
  await page.route('**/api/integrations/connections/' + connectionId, route => {
    if (route.request().method() === 'DELETE') connected = false;
    return route.fulfill({ status: 204 });
  });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
  await page.getByRole('button', { name: 'References', exact: true }).click();
  await page.locator('.omi-readcube-details > summary').click();
  await page.getByText('ReadCube Enterprise API', { exact: true }).click();
  const panel = page.getByRole('region', { name: 'ReadCube Enterprise API' });
  await panel.getByLabel('Personal Enterprise API key or token').fill('synthetic-key');
  await panel.getByRole('button', { name: 'Connect and fetch' }).click();
  await expect(panel).toContainText('New 1');
  const records = () => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    return (useStudioStore.getState().manuscript.bibliographicRecords ?? []).map(({ id, title }) => ({ id, title }));
  });
  expect(await records()).toEqual([]);
  await panel.getByRole('checkbox', { name: /First title/ }).check();
  await panel.getByRole('button', { name: /Apply selected changes/ }).click();
  const [first] = await records();
  expect(first.title).toBe('First title');
  await panel.getByRole('button', { name: 'Check for changes' }).click();
  await expect(panel).toContainText('Update 1');
  expect(await records()).toEqual([first]);
  await panel.getByRole('checkbox', { name: /Revised title/ }).check();
  await panel.getByRole('button', { name: /Apply selected changes/ }).click();
  expect(await records()).toEqual([{ id: first.id, title: 'Revised title' }]);
  await panel.getByRole('button', { name: 'Check for changes' }).click();
  await expect(panel).toContainText('Unchanged 1');
  expect(grantCalls).toEqual([{ binding, mode: 'connect' }, { binding, mode: 'refresh' }, { binding, mode: 'refresh' }]);
  expect(calls).toEqual([{ binding, grant, key: 'synthetic-key' }, { binding, grant }, { binding, grant }]);
  await panel.getByRole('button', { name: 'Disconnect' }).click();
  await expect(panel.getByLabel('Personal Enterprise API key or token')).toHaveValue('');
  expect(connected).toBe(false);
  await expect(panel).not.toContainText('Revised title');
});
