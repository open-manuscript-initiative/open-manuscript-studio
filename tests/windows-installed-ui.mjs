// Probe the installed WebView2 login screen before and after the silent update.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';

const [, , port, expected] = process.argv;
assert.match(port, /^[1-9]\d{0,4}$/);
assert.ok(Number(port) <= 65535 && ['hu', 'de'].includes(expected));

async function connect() {
  const url = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + 85000;
  let status;
  while (Date.now() < deadline) {
    status = await fetch(url + '/json/version', { signal: AbortSignal.timeout(1500) })
      .then(response => response.status).catch(error => error.cause?.code ?? error.name);
    if (status === 200) return chromium.connectOverCDP(url, { timeout: 10000 });
    await delay(200);
  }
  throw Error('WebView2 did not become ready, last status ' + status);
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
