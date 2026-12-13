// Check the actual installed application and retain its native profile across update.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';

const [, , port, expected] = process.argv;
assert.ok(Number.isInteger(Number(port)) && Number(port) > 0 && Number(port) <= 65535);
assert.ok(['hu', 'de'].includes(expected));
const origin = 'http://tauri.localhost';
const endpoint = `http://127.0.0.1:${port}`;
const profileKey = 'omi-studio-ui-installation-v1';
let browser;
let page;
const diagnostics = { pageErrors: [], failedAppRequests: [], appHttpErrors: [] };

function record(list, value) {
  if (list.length < 20) list.push(value);
}

async function connect() {
  const deadline = Date.now() + 45000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(endpoint + '/json/version', { signal: AbortSignal.timeout(1500) });
      if (!response.ok) throw Error(`CDP HTTP ${response.status}`);
      const info = await response.json();
      assert.ok(info.webSocketDebuggerUrl, 'CDP version response has no WebSocket endpoint');
      const connection = await chromium.connectOverCDP(endpoint, { timeout: 5000 });
      console.log(`Installer ${expected}: attached to installed WebView2 (${info.Browser ?? 'unknown runtime'})`);
      return connection;
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw Error(`Installed WebView2 CDP endpoint unavailable for installer ${expected}`, { cause: lastError });
}

try {
  browser = await connect();
  const context = browser.contexts()[0];
  assert.ok(context, 'Missing installed WebView2 context');
  await expect.poll(() => {
    page = context.pages().find(candidate => candidate.url().startsWith(origin + '/'));
    return Boolean(page);
  }, { timeout: 20000 }).toBe(true);
  assert.equal(new URL(page.url()).origin, origin);
  assert.ok(await page.evaluate(() => Boolean(globalThis.__TAURI_INTERNALS__)), 'Not a native Tauri WebView');

  page.on('pageerror', error => record(diagnostics.pageErrors, (error.stack ?? error.message).slice(0, 2000)));
  page.on('requestfailed', request => {
    if (new URL(request.url()).origin === origin) {
      record(diagnostics.failedAppRequests, { url: request.url(), failure: request.failure() });
    }
  });
  page.on('response', response => {
    if (new URL(response.url()).origin === origin && response.status() >= 400) {
      record(diagnostics.appHttpErrors, { url: response.url(), status: response.status() });
    }
  });
  // The native launcher blocks external traffic before this connection is ready.
  // Keep the installed frontend and native IPC intact; do not mock or seed storage.
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return (['data:', 'blob:'].includes(url.protocol) ||
      [origin, 'http://ipc.localhost', 'http://asset.localhost'].includes(url.origin))
      ? route.continue() : route.abort();
  });
  const picker = page.locator('.auth-language-switcher select');
  const heading = page.locator('.auth-login-header h1');

  async function check(locale) {
    await expect(picker).toHaveValue(locale, { timeout: 10000 });
    await expect(page.locator('.ui-setup')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(heading).toContainText(locale === 'hu' ? 'Üdvözöljük' : 'Willkommen');
    const codes = await picker.locator('option:not([value=manage])')
      .evaluateAll(rows => rows.map(row => row.value).sort());
    assert.deepEqual(codes, ['de', 'hu']);
    const saved = await page.evaluate(key => JSON.parse(globalThis.localStorage.getItem(key)), profileKey);
    assert.deepEqual(saved, { active: locale, locales: ['de', 'hu'] });
    console.log('Verified installed WebView2 login with Windows installer preferences in', locale);
  }

  await check(expected);
  if (expected === 'hu') {
    await picker.selectOption('de');
    await check('de');
  }
} catch (error) {
  let timer;
  let state;
  try {
    state = await Promise.race([
      page?.evaluate(key => ({
        url: globalThis.location.href,
        readyState: globalThis.document.readyState,
        installation: globalThis.localStorage.getItem(key),
        setupVisible: Boolean(globalThis.document.querySelector('.ui-setup')),
        body: globalThis.document.body?.innerText.slice(0, 4000),
      }), profileKey).catch(reason => ({ inspectionError: String(reason) })),
      new Promise(resolve => {
        timer = setTimeout(() => resolve({ inspectionError: 'Native page inspection timed out' }), 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  console.error('Windows installer handoff diagnostics:', JSON.stringify({ ...diagnostics, state }, null, 2));
  throw error;
} finally {
  await browser?.close();
}
