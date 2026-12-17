import { expect } from '@playwright/test';

// WebView2 can expose the Studio target before Playwright has observed the
// navigation. Check the current top-level document and bridge in one read.
// Only fixed categories leave the page, never its title, URL or profile data.
async function documentState(page, origin) {
  try {
    return await page.evaluate(expected => {
      const { href, origin: current } = globalThis.location;
      if (!href || href === 'about:blank') return 'blank';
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
  return { state: `Studio not ready (contexts=${contexts.length}, pages=${states.length}, states=${states.join(', ') || 'none'})` };
}

export async function waitForStudioPage(browser, origin) {
  let result;
  await expect.poll(async () => {
    result = await findStudioPage(browser, origin);
    return result.state;
  }, { timeout: 20000 }).toBe('ready');
  return result.page;
}
