// Probe the installed WebView2 login screen before and after the silent update.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';

const [, , profile, expected] = process.argv;
assert.ok(profile && ['hu', 'de'].includes(expected));

async function connect() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    for (const root of [join(profile, 'EBWebView'), profile]) {
      const file = await readFile(join(root, 'DevToolsActivePort'), 'utf8').catch(() => '');
      const port = Number(file.split(/\r?\n/)[0]);
      if (Number.isInteger(port) && port > 0 && port <= 65535) {
        return chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 10000 });
      }
    }
    await delay(200);
  }
  throw Error('Installed Studio did not start its WebView2 test profile');
}

const browser = await connect();
try {
  const mainPage = () => browser.contexts().flatMap(context => context.pages())
    .find(page => /^https?:\/\/tauri\.localhost\//.test(page.url()));
  await expect.poll(() => Boolean(mainPage()), { timeout: 10000 }).toBe(true);
  const page = mainPage();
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
    console.log('Verified installed Studio login and selected languages in', locale);
  }

  await check(expected);
  if (expected === 'hu') {
    await picker.selectOption('de');
    await check('de');
  }
} finally {
  await browser.close();
}
