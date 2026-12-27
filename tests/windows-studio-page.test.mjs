import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { findStudioPage, reattachSeedBrowser, waitForStudioPage } from './windows-studio-page.mjs';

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

const socket = 'ws://127.0.0.1:50101/devtools/browser/original';

test('only a persistently blank seed reattaches once and checks the new live document', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const blank = pageAt('about:blank');
  const ready = pageAt(studio, { cached: 'about:blank' });
  let reads = 0;
  const original = {
    contexts: () => [{ pages: () => { now += 2500; reads++; return [blank]; } }],
    close: t.mock.fn(),
  };
  let nextReads = 0;
  const next = { contexts: () => [{ pages: () => {
    now += 6000;
    return [++nextReads === 1 ? blank : ready];
  } }] };
  const connection = { browser: original, socket };
  const chromium = { connectOverCDP: t.mock.fn(async () => next) };
  const page = await waitForStudioPage(original, origin, () => reattachSeedBrowser(connection, '50101', chromium));
  assert.equal(page, ready);
  assert.equal(reads, 3);
  assert.equal(nextReads, 2);
  assert.equal(connection.browser, next);
  assert.equal(original.close.mock.callCount(), 1);
  assert.equal(chromium.connectOverCDP.mock.callCount(), 1);
  assert.deepEqual(chromium.connectOverCDP.mock.calls[0].arguments, [socket, { timeout: 5000 }]);
});

test('no reattachment for a mixed, unhealthy or previously nonblank document', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const blank = pageAt('about:blank');
  const broken = { isClosed: () => false, evaluate() { throw Error('Probe stopped'); } };
  const attach = t.mock.fn();
  for (const pages of [[blank, blank], [pageAt(studio, { native: false })],
    [pageAt('chrome-error://chromewebdata/')], [pageAt(origin + '.invalid/')]]) {
    const observations = [pages, [blank], [broken]];
    const browser = { contexts: () => [{ pages: () => { now += 6000; return observations.shift(); } }] };
    await assert.rejects(waitForStudioPage(browser, origin, attach), /Probe stopped/);
  }
  assert.equal(attach.mock.callCount(), 0);
});

test('a different browser endpoint cannot receive the historical profile', async t => {
  const browser = { close: t.mock.fn() };
  const chromium = { connectOverCDP: t.mock.fn() };
  for (const address of ['ws://127.0.0.1:50102/devtools/browser/id', 'ws://127.0.0.1:50101/devtools/page/id',
    'ws://localhost.invalid:50101/devtools/browser/id', 'ws://user@localhost:50101/devtools/browser/id']) {
    await assert.rejects(reattachSeedBrowser({ browser, socket: address }, '50101', chromium), /Unexpected WebView2/);
  }
  assert.equal(browser.close.mock.callCount(), 0);
  assert.equal(chromium.connectOverCDP.mock.callCount(), 0);
});

test('an unavailable original socket fails before seeding without a second connection attempt', async t => {
  const connection = { browser: { close: t.mock.fn() }, socket };
  const chromium = { connectOverCDP: t.mock.fn(async () => { throw Error('Socket closed'); }) };
  await assert.rejects(reattachSeedBrowser(connection, '50101', chromium), /Socket closed/);
  assert.equal(chromium.connectOverCDP.mock.callCount(), 1);
});
