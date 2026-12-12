import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi } from './support/mockStudioApi';
import { installMockAndroidRuntime } from './support/mockAndroidRuntime';
import { STUDIO_UI_LOCALES } from '../src/i18n/platformLocales';

const profile = 'omi-studio-ui-installation-v1';
const switcher = '.auth-language-switcher select';
const languages = (page: Page) => page.locator(switcher + ' option:not([value=manage])')
  .evaluateAll(items => items.map(item => (item as HTMLOptionElement).value).sort());

async function native(page: Page) {
  await installMockStudioApi(page);
  await page.addInitScript(() => Object.defineProperty(window, 'isTauri', { value: true }));
}

async function packs(page: Page) {
  return page.evaluate(async () => new Promise((resolve, reject) => {
    const db = indexedDB.open('omi-studio-ui-packs');
    db.onsuccess = () => {
      const request = db.result.transaction('packs').objectStore('packs').getAllKeys();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      db.result.close();
    };
  }));
}

test('web account forms keep all interface languages and never run native setup', async ({ page }) => {
  await installMockStudioApi(page);
  await page.goto('/');
  await expect(page.locator(switcher)).toBeVisible();
  expect(await languages(page)).toEqual([...STUDIO_UI_LOCALES].sort());
  await expect(page.locator('.ui-setup')).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), profile)).toBeNull();
});

test.describe('Hungarian device', () => {
  test.use({ locale: 'hu-HU' });

  test('Android setup installs only chosen packs, works after restart and manages them before login', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await installMockAndroidRuntime(page);
    await native(page);
    await page.addInitScript(() => {
      localStorage.setItem('omi-studio-enabled-manuscript-languages', '["it"]');
      localStorage.setItem('omi-studio-enabled-metadata-languages', '["nl"]');
    });
    await page.goto('/');
    const dialog = page.locator('.ui-setup');
    const box = (code: string) => dialog.locator('input[type=checkbox][value="' + code + '"]');
    const submit = dialog.locator('.ui-setup-actions button:last-child');
    await expect(dialog).toHaveAccessibleName('A kezelőfelület nyelvei');
    await expect(page.locator(switcher)).toHaveCount(0);
    await expect(dialog.locator('input:checked')).toHaveCount(1);
    await expect(box('hu')).toBeChecked();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await box('hu').uncheck();
    await expect(submit).toBeDisabled();
    await box('hu').check();
    await dialog.getByRole('searchbox').fill('nemet');
    await box('de').check();
    await dialog.locator('select').selectOption('de');
    await expect(submit).toHaveText('Installieren');
    await submit.click();
    await expect(page.locator(switcher)).toHaveValue('de');
    expect(await languages(page)).toEqual(['de', 'hu']);
    expect(await packs(page)).toEqual(['de', 'hu']);
    await page.locator(switcher).selectOption('hu');
    await expect(page.locator('html')).toHaveAttribute('lang', 'hu');
    const reloadedSources: string[] = [];
    await page.route(/\/locales\/(hu|de)\/studio\.json/, route => {
      reloadedSources.push(route.request().url());
      return route.abort();
    });
    await page.reload();
    await expect(page.locator(switcher)).toHaveValue('hu');
    await expect(page.locator('.auth-login-header h1')).toContainText('Üdvözöljük');
    await expect(dialog).toHaveCount(0);
    await page.locator(switcher).selectOption('manage');
    await box('de').uncheck();
    await dialog.getByRole('searchbox').fill('uk');
    await box('uk').check();
    await submit.click();
    await expect(dialog).toHaveCount(0);
    expect(await languages(page)).toEqual(['hu', 'uk']);
    expect(await packs(page)).toEqual(['hu', 'uk']);
    expect(reloadedSources).toEqual([]);
    expect(await page.evaluate(() => [
      localStorage.getItem('omi-studio-enabled-manuscript-languages'),
      localStorage.getItem('omi-studio-enabled-metadata-languages'),
    ])).toEqual(['["it"]', '["nl"]']);
  });

  test('NSIS selections skip the second dialog and survive changes on the next launch', async ({ page }) => {
    await native(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
      Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {
        invoke: async (cmd: string, args: { path?: string }) => {
          if (cmd === 'plugin:fs|read_text_file' && args.path === 'installer-ui-languages.txt') {
            return new TextEncoder().encode('hu,de,hu,unknown');
          }
          throw Error(cmd);
        },
      } });
    });
    await page.goto('/');
    await expect(page.locator(switcher)).toHaveValue('hu');
    expect(await languages(page)).toEqual(['de', 'hu']);
    await expect(page.locator('.ui-setup')).toHaveCount(0);
    await page.locator(switcher).selectOption('de');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await page.reload();
    await expect(page.locator(switcher)).toHaveValue('de');
  });
});

test('preserve a custom upgrade, allow cancelling changes and handle RTL', async ({ page }) => {
  await native(page);
  await page.addInitScript(() => {
    localStorage.setItem('omi-studio-ui-locale-registry-version', '4');
    localStorage.setItem('omi-studio-ui-enabled-locales', '["en","he"]');
    localStorage.setItem('omi-studio-ui-locale', 'he');
  });
  await page.goto('/');
  const dialog = page.locator('.ui-setup');
  await expect(dialog).toHaveAttribute('dir', 'rtl');
  await expect(dialog.locator('input:checked')).toHaveCount(2);
  await dialog.getByRole('button').click();
  await expect(page.locator(switcher)).toHaveValue('he');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.locator(switcher).selectOption('manage');
  await dialog.locator('input[value="he"]').uncheck();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await languages(page)).toEqual(['en', 'he']);
  await expect(page.locator(switcher)).toHaveValue('he');
});

test('a failed write cannot publish a partial selection and English remains usable', async ({ page }) => {
  await native(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { get() { throw new Error('test unavailable'); } });
  });
  await page.goto('/');
  const dialog = page.locator('.ui-setup');
  await dialog.locator('input[value="de"]').check();
  await dialog.getByRole('button').click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect(await page.evaluate(key => localStorage.getItem(key), profile)).toBeNull();
  await dialog.locator('input[value="de"]').uncheck();
  await dialog.getByRole('button').click();
  await expect(page.locator(switcher)).toHaveValue('en');
});
