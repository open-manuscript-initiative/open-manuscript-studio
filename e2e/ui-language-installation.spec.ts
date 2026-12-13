import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi } from './support/mockStudioApi';
import { installMockAndroidRuntime } from './support/mockAndroidRuntime';
import { STUDIO_UI_LOCALES } from '../src/i18n/platformLocales';
import { setupLabels, setupNotes } from '../src/i18n/uiSetupCopy';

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
    await expect(dialog.locator('select')).toBeDisabled();
    await expect(dialog).toContainText('Válassz legalább egy nyelvet.');
    await box('hu').check();
    await dialog.getByRole('searchbox').fill('nemet');
    await box('de').check();
    await dialog.locator('select').selectOption('de');
    await expect(submit).toHaveText('Installieren');
    await expect(box('de')).toBeVisible();
    await expect(dialog).toContainText(setupNotes.de[0]);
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

  async function windows(page: Page, selection: string) {
    await native(page);
    await page.addInitScript(saved => {
      Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
      Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {
        invoke: async (cmd: string, args: { path?: string }) => {
          if (cmd === 'plugin:fs|read_text_file' && args.path === 'installer-ui-languages.txt') {
            return new TextEncoder().encode(saved);
          }
          throw Error(cmd);
        },
      } });
    }, selection);
    await page.goto('/');
  }

  for (const [version, saved, active, next] of [
    ['legacy', 'hu,de,hu,unknown', 'hu', 'de'],
    ['explicit default', '{"active":"de","locales":["de","hu"]}', 'de', 'hu'],
  ]) {
    test('NSIS ' + version + ' skips setup and respects later changes', async ({ page }) => {
      await windows(page, saved);
      await expect(page.locator(switcher)).toHaveValue(active);
      expect(await languages(page)).toEqual(['de', 'hu']);
      expect(await packs(page)).toEqual(['de', 'hu']);
      await expect(page.locator('.ui-setup')).toHaveCount(0);
      await page.reload();
      await expect(page.locator(switcher)).toHaveValue(active);
      await page.locator(switcher).selectOption(next);
      await expect(page.locator('html')).toHaveAttribute('lang', next);
      await page.reload();
      await expect(page.locator(switcher)).toHaveValue(next);
    });
  }

  test('an invalid NSIS default reopens local setup without installing anything', async ({ page }) => {
    await windows(page, '{"active":"de","locales":["hu"]}');
    await expect(page.locator('.ui-setup')).toHaveAccessibleName('A kezelőfelület nyelvei');
    expect(await page.evaluate(key => localStorage.getItem(key), profile)).toBeNull();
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

test('EXE to MSI keeps the legacy selection across a slow pack store open and an aborted write', async ({ page }) => {
  await native(page);
  await page.addInitScript(() => {
    if (localStorage.getItem('omi-studio-ui-installation-v1')) return;
    localStorage.setItem('omi-studio-ui-locale-registry-version', '4');
    localStorage.setItem('omi-studio-ui-enabled-locales', '["de","hu"]');
    localStorage.setItem('omi-studio-ui-locale', 'de');
    // Delay only the first open of the real pack store past the cache read deadline.
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) {
      const request = open.call(this, name, version);
      if (name === 'omi-studio-ui-packs') {
        IDBFactory.prototype.open = open;
        request.addEventListener('success', event => {
          event.stopImmediatePropagation();
          setTimeout(() => request.onsuccess?.call(request, event), 3300);
        }, { once: true });
      }
      return request;
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === 'packs' && args[1] === 'hu') {
        IDBObjectStore.prototype.put = put;
        sessionStorage.setItem('profile-at-abort', localStorage.getItem('omi-studio-ui-installation-v1') ?? 'absent');
        this.transaction.abort();
      }
      return request;
    };
  });
  await page.goto('/');
  const dialog = page.locator('.ui-setup');
  await expect(dialog.locator('select')).toHaveValue('de');
  await dialog.getByRole('button').click();
  await expect(page.locator(switcher)).toHaveValue('de', { timeout: 15000 });
  expect(await page.evaluate(() => sessionStorage.getItem('profile-at-abort'))).toBe('absent');
  expect(await languages(page)).toEqual(['de', 'hu']);
  expect(await packs(page)).toEqual(['de', 'hu']);
  await page.locator(switcher).selectOption('hu');
  await expect(page.locator('html')).toHaveAttribute('lang', 'hu');
  await page.reload();
  await expect(page.locator(switcher)).toHaveValue('hu');
  await expect(dialog).toHaveCount(0);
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


test('the setup dialog previews labels, help and empty search results in every language', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await native(page);
  await page.goto('/');
  const dialog = page.locator('.ui-setup');
  await expect(dialog).toBeVisible();
  for (const tag of STUDIO_UI_LOCALES) {
    await dialog.locator('input[type=checkbox][value="' + tag + '"]').check();
  }
  await dialog.getByRole('searchbox').fill('zz-no-match');
  for (const tag of STUDIO_UI_LOCALES) {
    await dialog.locator('select').selectOption(tag);
    await expect(dialog).toHaveAttribute('lang', tag);
    await expect(dialog).toHaveAttribute('dir', tag === 'he' ? 'rtl' : 'ltr');
    await expect(dialog).toHaveAccessibleName(setupLabels[tag][0]);
    await expect(dialog).toContainText(setupNotes[tag][0]);
    await expect(dialog.locator('.ui-setup-list')).toHaveText(setupNotes[tag][1]);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), tag).toBe(true);
  }
});
