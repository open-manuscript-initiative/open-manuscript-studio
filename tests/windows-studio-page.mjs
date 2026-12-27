import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

// WebView2 can expose the Studio target before Playwright has observed the
// navigation. Check the current top-level document and bridge in one read.
// Only fixed categories leave the page, never its title, URL or profile data.
async function documentState(page, origin) {
  try {
    return await page.evaluate(expected => {
      const { href, origin: current } = globalThis.location;
      if (href === 'about:blank') return 'blank';
      if (!href) return 'no document URL';
      if (/^(chrome|edge)-error:/.test(href)) return 'load error';
      if (current !== expected || !href.startsWith(expected + '/')) return 'other origin';
      if (globalThis.document.readyState === 'loading') return 'loading';
      return globalThis.__TAURI_INTERNALS__ ? 'ready' : 'no native bridge';
    }, origin);
  } catch (error) {
    // The initial document can disappear between enumeration and evaluation.
    if (page.isClosed() || /Execution context was destroyed|Cannot find context with specified id/.test(error.message)) {
      return 'document replaced';
    }
    throw error;
  }
}

export async function findStudioPage(browser, origin) {
  const contexts = browser.contexts();
  const states = [];
  for (const context of contexts) {
    for (const page of context.pages()) {
      const state = await documentState(page, origin);
      if (state === 'ready') return { page, state };
      states.push(state);
    }
  }
  return {
    state: `Studio not ready (contexts=${contexts.length}, pages=${states.length}, states=${states.join(', ') || 'none'})`,
    singleBlank: contexts.length === 1 && states.length === 1 && states[0] === 'blank',
  };
}

export async function reattachSeedBrowser(connection, port, chromium) {
  // Only detach the test driver. Never navigate, launch a process or look up
  // a replacement browser on a port that could have changed hands.
  const socket = new URL(connection.socket);
  assert.ok(socket.protocol === 'ws:' && ['127.0.0.1', 'localhost'].includes(socket.hostname)
    && socket.port === port && /^\/devtools\/browser\/[^/]+$/.test(socket.pathname)
    && !socket.username && !socket.password, 'Unexpected WebView2 browser endpoint');
  console.log('seed: only a blank document after 5s, reattaching to the same installed WebView2 once');
  await connection.browser.close();
  connection.browser = await chromium.connectOverCDP(socket.href, { timeout: 5000 });
  return connection.browser;
}

export async function waitForStudioPage(browser, origin, reattachBlankSeed) {
  let result;
  let blankSince;
  // The old installer can advertise Studio in /json/list while the first
  // Playwright attachment sees only about:blank. Re-enumerate the same
  // WebView2 once, before seeding and within the original polling budget.
  await expect.poll(async () => {
    result = await findStudioPage(browser, origin);
    if (!result.singleBlank) reattachBlankSeed = undefined;
    blankSince ??= performance.now();
    if (reattachBlankSeed && performance.now() - blankSince >= 5000) {
      browser = await reattachBlankSeed();
      reattachBlankSeed = undefined;
      result = await findStudioPage(browser, origin);
    }
    return result.state;
  }, { timeout: 20000 }).toBe('ready');
  return result.page;
}
