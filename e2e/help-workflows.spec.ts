import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

async function openHelp(page: Page, locale: 'en' | 'hu') {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  if (locale === 'hu') {
    await page.getByRole('button', { name: 'Interface language', exact: true }).click();
    await page.getByRole('combobox', { name: 'Interface language' }).selectOption('hu');
    const dialog = page.getByRole('dialog', { name: 'Menü', exact: true });
    await dialog.getByRole('button', { name: 'Menü', exact: true }).click();
    await dialog.getByRole('button', { name: 'Súgó', exact: true }).click();
  } else {
    const dialog = page.getByRole('dialog', { name: 'Menu', exact: true });
    await dialog.getByRole('button', { name: 'Help', exact: true }).click();
  }
  return page.locator('.studio-help-portal');
}

test('Help finds a module section and restores all sections when the search is cleared', async ({ page }) => {
  const help = await openHelp(page, 'en');
  const search = help.getByRole('searchbox');
  const modules = help.locator('details').filter({ has: page.getByText('Modules', { exact: true }) });
  await search.fill('transkribus');
  await expect(modules.getByRole('heading', { name: /Transkribus/ })).toBeVisible();
  await expect(modules.locator('.studio-help-module-section')).toHaveCount(1);

  await search.fill('SyncTeX');
  await expect(help.locator('details[open] summary')).toHaveText('LaTeX source and manuscript conversion');
  await expect(help.getByRole('heading', { name: 'Navigate between PDF and source' })).toBeVisible();
  await search.clear();
  await expect(modules).toContainText('MusicXML');
  await expect(modules).toContainText('Transkribus');
});

test('Hungarian Help searches accented section text, nested tips and topic titles', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const help = await openHelp(page, 'hu');
  const search = help.getByRole('searchbox');
  const result = help.locator('details[open]');
  await search.fill('KULCSOSZLOP');
  await expect(result.locator('summary')).toContainText('Kapcsolt eredmények');
  await expect(result).toContainText('település és az év');
  await search.fill('dontesfajl');
  await expect(result.getByRole('heading', { name: /Gephi/ })).toBeVisible();
  await expect(result).toContainText('döntésfájl');
  await search.fill('gitlab');
  await expect(result.locator('summary')).toContainText('Bejelentkezés');
  await search.fill('keziras-felismeres');
  await expect(result.getByRole('heading', { name: /Teljes oldal átírása/ })).toBeVisible();
  await expect.poll(() => result.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
});

test('Terminal help keeps version and undo guidance visible in a filtered merge result', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const help = await openHelp(page, 'hu');
  const search = help.getByRole('searchbox');
  const terminal = help.locator('details[open]').filter({ hasText: 'kötegelt konfliktusfeloldás' });
  await search.fill('  KIJELÖLT   egyesitesek alkalmazasa  ');
  await expect(terminal).toHaveCount(1);
  await expect(terminal).toContainText(/1\.0\.1.*főágon \(main\)/);
  await expect(terminal.getByRole('heading')).toHaveText('Háromutas egyesítés több fájlban');
  await expect(terminal).toContainText('a teljes köteg kimarad');
  await expect(terminal).toContainText('Ctrl+Z');
  await expect.poll(() => terminal.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await search.fill('kotegelt konfliktusfeloldas');
  await expect(terminal.getByRole('heading', { name: 'Projektfájlok szinkronizálása' })).toBeVisible();
  await expect(terminal.getByRole('heading', { name: /soronkénti diffnézet/ })).toBeVisible();
});
