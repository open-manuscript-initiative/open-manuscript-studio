import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { findStudioPage, waitForStudioPage } from './windows-studio-page.mjs';

const origin = 'http://tauri.localhost';
const studio = origin + '/index.html';

function pageAt(href, { cached = studio, readyState = 'complete', native = true } = {}) {
  const document = { readyState };
  return {
    url: () => cached,
    isClosed: () => false,
    evaluate: (fn, expected) => runInNewContext(`(${fn})(expected)`, {
      expected, location: new URL(href), document, __TAURI_INTERNALS__: native ? {} : undefined,
    }),
  };
}

function browserWith(...groups) {
  return { contexts: () => groups.map(pages => ({ pages: () => pages })) };
}

test('the live installed document is ready even with a stale blank Playwright URL', async () => {
  const page = pageAt(studio, { cached: 'about:blank', readyState: 'interactive' });
  const result = await findStudioPage(browserWith([], [pageAt('about:blank'), page]), origin);
  assert.equal(result.page, page);
  assert.equal(result.state, 'ready');
});

for (const [label, href, options, state] of [
  ['blank', 'about:blank', {}, 'blank'],
  ['error page', 'chrome-error://chromewebdata/', {}, 'load error'],
  ['lookalike host', origin + '.invalid/private?token=secret', {}, 'other origin'],
  ['different port', origin + ':8000/', {}, 'other origin'],
  ['same-origin blob', 'blob:' + studio, {}, 'other origin'],
  ['unfinished document', studio, { readyState: 'loading' }, 'loading'],
  ['missing native bridge', studio, { native: false }, 'no native bridge'],
]) {
  test(`a cached Studio URL cannot authorize a ${label}`, async () => {
    const result = await findStudioPage(browserWith([pageAt(href, options)]), origin);
    assert.equal(result.page, undefined);
    assert.equal(result.state, `Studio not ready (contexts=1, pages=1, states=${state})`);
  });
}

test('a replaced execution context does not hide a new Studio page', async () => {
  const replaced = { isClosed: () => false, evaluate() { throw Error('Execution context was destroyed'); } };
  const page = pageAt(studio);
  assert.equal((await findStudioPage(browserWith([replaced], [page]), origin)).page, page);
});

test('unexpected evaluation failures stop discovery', async () => {
  const broken = { isClosed: () => false, evaluate() { throw Error('Protocol failure'); } };
  await assert.rejects(findStudioPage(browserWith([broken, pageAt(studio)]), origin), /Protocol failure/);
});

test('polling discovers a newly attached page without reusing the blank document', async () => {
  const page = pageAt(studio);
  let current = pageAt('about:blank');
  const browser = { contexts: () => [{ pages: () => {
    const previous = current;
    current = page;
    return [previous];
  } }] };
  assert.equal(await waitForStudioPage(browser, origin), page);
});
