// Check the production UI with the bytes written by the actual installer.
// Only bridge the native file read. Keep the same browser profile across the update.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { BaseDirectory } from '@tauri-apps/api/path';
import { preview } from 'vite';

const [, , data, profile, expected] = process.argv;
assert.ok(profile && ['hu', 'de'].includes(expected));
const handoff = await readFile(join(data, 'installer-ui-languages.txt'), 'utf8');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launchPersistentContext(profile, {
    ...(executablePath ? { executablePath } : { channel: 'msedge' }),
    locale: 'en-US',
  });
  const page = browser.pages()[0];
  const base = 'http://127.0.0.1:' + server.httpServer.address().port;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://tauri.localhost') return route.abort();
    const response = await route.fetch({ url: base + url.pathname + url.search });
    await route.fulfill({ response });
  });
  await page.addInitScript(({ text, directory }) => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
    globalThis.installerReads = 0;
    globalThis.__TAURI_INTERNALS__ = {
      invoke: async (command, args) => {
        if (command === 'plugin:fs|read_text_file' && args.path === 'installer-ui-languages.txt'
            && args.options.baseDir === directory) {
          globalThis.installerReads++;
          return new TextEncoder().encode(text);
        }
        throw Error('Unavailable in installer test: ' + command);
      },
    };
  }, { text: handoff, directory: BaseDirectory.AppLocalData });
  await page.goto('http://tauri.localhost/');
  const picker = page.locator('.auth-language-switcher select');
  const heading = page.locator('.auth-login-header h1');
  const profileKey = 'omi-studio-ui-installation-v1';

  async function check(locale) {
    await expect(picker).toHaveValue(locale, { timeout: 10000 });
    await expect(page.locator('.ui-setup')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(heading).toContainText(locale === 'hu' ? 'Üdvözöljük' : 'Willkommen');
    const codes = await picker.locator('option:not([value=manage])')
      .evaluateAll(rows => rows.map(row => row.value).sort());
    assert.deepEqual(codes, ['de', 'hu']);
    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), profileKey);
    assert.deepEqual(saved, { active: locale, locales: ['de', 'hu'] });
    console.log('Verified production login with Windows installer preferences in', locale);
  }

  await check(expected);
  assert.equal(await page.evaluate(() => globalThis.installerReads), expected === 'hu' ? 1 : 0);
  if (expected === 'hu') {
    await picker.selectOption('de');
    await check('de');
  }
} finally {
  await browser?.close();
  await new Promise(resolve => { server.httpServer.close(resolve); });
}
