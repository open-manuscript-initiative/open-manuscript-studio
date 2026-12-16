import assert from 'node:assert/strict';
import test from 'node:test';
import * as Y from 'yjs';
import { createHash } from 'node:crypto';
import { captureRenderRequest, isProcessingPost, checkRenderBinding, observeRenderResponse, browserFailureCode, renderRequestFailure, diagnoseReaderAbort, sharedProjectionConverged } from '../scripts/lcc-collaborative/browser.mjs';
import { canonicalJson, captureYjsState } from '../scripts/lcc-collaborative/browser-runtime.mjs';
import { BLOCK_ID, INITIAL_TEXT, FINAL_TEXT, REMOVED_MARKER, SECTION_ID } from '../scripts/lcc-collaborative/fixture.mjs';

function fixture(t) {
  const document = new Y.Doc();
  t.after(() => document.destroy());
  const paragraph = new Y.XmlElement('paragraph'), text = new Y.XmlText();
  paragraph.setAttribute('omiBlockId', BLOCK_ID);
  paragraph.setAttribute('omiSectionId', SECTION_ID);
  paragraph.insert(0, [text]);
  document.getXmlFragment(SECTION_ID).insert(0, [paragraph]);
  text.insert(0, INITIAL_TEXT);
  return { document, paragraph, text };
}

test('passive real Yjs capture detects a deletion that leaves its state vector unchanged', t => {
  const { document, text } = fixture(t);
  const before = captureYjsState(document);
  assert.equal(before.text, INITIAL_TEXT);
  assert.deepEqual(before.rootIds, [SECTION_ID]);
  assert.deepEqual(before.blockIds, [BLOCK_ID]);
  const unchanged = Y.encodeStateAsUpdate(document);
  assert.deepEqual(Uint8Array.from(before.update), unchanged);
  assert.deepEqual(Y.encodeStateAsUpdate(document), unchanged);
  text.delete(0, REMOVED_MARKER.length + 1);
  const after = captureYjsState(document);
  assert.equal(after.text, FINAL_TEXT);
  assert.deepEqual(after.vector, before.vector);
  assert.notDeepEqual(after.update, before.update);
  after.update.fill(0);
  assert.notDeepEqual(captureYjsState(document).update, after.update);
});

test('committed-projection barrier checks Yjs clocks and deletions, even after text returns to its former value', t => {
  const { document, text } = fixture(t);
  const peer = new Y.Doc(); t.after(() => peer.destroy());
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(document));
  assert.equal(sharedProjectionConverged(captureYjsState(document), captureYjsState(peer), INITIAL_TEXT), true);
  text.delete(0, REMOVED_MARKER.length + 1);
  assert.equal(sharedProjectionConverged(captureYjsState(document), captureYjsState(peer), FINAL_TEXT), false);
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(document));
  assert.equal(sharedProjectionConverged(captureYjsState(document), captureYjsState(peer), FINAL_TEXT), true);
  text.insert(0, 'temporary');
  text.delete(0, 'temporary'.length);
  assert.equal(captureYjsState(document).text, captureYjsState(peer).text);
  assert.equal(sharedProjectionConverged(captureYjsState(document), captureYjsState(peer), FINAL_TEXT), false);
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(document));
  assert.equal(sharedProjectionConverged(captureYjsState(document), captureYjsState(peer), FINAL_TEXT), true);
  text.insert(0, 'temporary');
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(document));
  text.delete(0, 'temporary'.length);
  // A deletion changes the update without advancing the state vector.
  assert.deepEqual(captureYjsState(document).vector, captureYjsState(peer).vector);
  assert.equal(sharedProjectionConverged(captureYjsState(document), captureYjsState(peer), FINAL_TEXT), false);
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(document));
  assert.equal(sharedProjectionConverged(captureYjsState(document), captureYjsState(peer), FINAL_TEXT), true);
});

test('undo retention and garbage collection may encode the same deletion differently', t => {
  const author = new Y.Doc({ gc: false }), owner = new Y.Doc();
  t.after(() => { author.destroy(); owner.destroy(); });
  const paragraph = new Y.XmlElement('paragraph'), text = new Y.XmlText();
  paragraph.setAttribute('omiBlockId', BLOCK_ID);
  paragraph.setAttribute('omiSectionId', SECTION_ID);
  paragraph.insert(0, [text]);
  author.getXmlFragment(SECTION_ID).insert(0, [paragraph]);
  text.insert(0, INITIAL_TEXT);
  Y.applyUpdate(owner, Y.encodeStateAsUpdate(author));
  text.delete(0, REMOVED_MARKER.length + 1);
  Y.applyUpdate(owner, Y.encodeStateAsUpdate(author));
  const retained = captureYjsState(author), collected = captureYjsState(owner);
  assert.notDeepEqual(retained.update, collected.update);
  assert.deepEqual(retained.vector, collected.vector);
  assert.deepEqual(retained.deletions, collected.deletions);
  assert.equal(sharedProjectionConverged(retained, collected, FINAL_TEXT), true);
});

test('equal clocks and text do not hide different deleted character identities', t => {
  const { document, text } = fixture(t);
  text.insert(0, 'xx');
  const peer = new Y.Doc(); t.after(() => peer.destroy());
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(document));
  const peerText = peer.getXmlFragment(SECTION_ID).get(0).get(0);
  text.delete(0, 1);
  peerText.delete(1, 1);
  const a = captureYjsState(document), b = captureYjsState(peer);
  assert.equal(a.text, b.text);
  assert.deepEqual(a.vector, b.vector);
  assert.notDeepEqual(a.deletions, b.deletions);
  assert.equal(sharedProjectionConverged(a, b, 'x' + INITIAL_TEXT), false);
});

test('proof capture rejects unknown roots, identities and formatting without modifying the document', t => {
  const empty = new Y.Doc(); t.after(() => empty.destroy());
  assert.throws(() => captureYjsState(empty), /LCC_BROWSER_INVALID_SHARED_STATE/);
  assert.equal(empty.share.size, 0);
  for (const kind of ['root', 'block', 'section', 'mark', 'extra-block']) {
    const { document, paragraph, text } = fixture(t);
    if (kind === 'root') document.getXmlFragment('unknown-root');
    if (kind === 'block') paragraph.setAttribute('omiBlockId', 'unknown-block');
    if (kind === 'section') paragraph.setAttribute('omiSectionId', 'unknown-section');
    if (kind === 'mark') text.format(0, 1, { bold: {} });
    if (kind === 'extra-block') document.getXmlFragment(SECTION_ID).insert(1, [new Y.XmlElement('paragraph')]);
    const before = Y.encodeStateAsUpdate(document);
    assert.throws(() => captureYjsState(document), /LCC_BROWSER_INVALID_SHARED_STATE/, kind);
    assert.deepEqual(Y.encodeStateAsUpdate(document), before, kind);
  }
});

test('request capture preserves exact renderer HTML and rejects extra or malformed upload fields', () => {
  const origin = 'http://127.0.0.1:5317';
  const html = '<!doctype html><p>árvíz OMIKEEP</p>\n';
  const body = Buffer.from(JSON.stringify({ html, fileName: 'captured.print.pdf' }));
  for (const [url, kind] of [[origin + '/api/publication/render/pdf', 'shared'],
    ['http://127.0.0.1:43871/render/pdf', 'local']]) {
    assert.deepEqual(captureRenderRequest(url, 'POST', body, origin), { kind, html, fileName: 'captured.print.pdf' });
    assert.equal(captureRenderRequest(url, 'OPTIONS', null, origin), null);
    for (const invalid of [Buffer.from('bad-json'), Buffer.from(JSON.stringify({ html, fileName: 'x.pdf', token: 'private' })),
      Buffer.from(JSON.stringify({ html, fileName: '../private.pdf' })), Buffer.from(JSON.stringify({ html: '', fileName: 'x.pdf' }))]) {
      assert.throws(() => captureRenderRequest(url, 'POST', invalid, origin), { message: 'LCC_BROWSER_RENDER_REQUEST' });
    }
    assert.throws(() => captureRenderRequest(url + '?private=value', 'POST', body, origin), /LCC_BROWSER_RENDER_REQUEST/);
  }
  assert.equal(captureRenderRequest(origin + '/api/collaboration/documents', 'POST', body, origin), null);
  assert.equal(captureRenderRequest('https://outside.example/render/pdf', 'POST', body, origin), null);
});

test('captured canonical profile bytes retain Unicode, array order and meaningful scalar changes', () => {
  assert.equal(canonicalJson({ z: undefined, b: [3, 'árvíz'], a: { y: true, x: -0 } }),
    '{"a":{"x":0,"y":true},"b":[3,"árvíz"]}');
  assert.notEqual(canonicalJson({ rules: [1, 2] }), canonicalJson({ rules: [2, 1] }));
  for (const value of [NaN, Infinity, undefined, { rules: () => {} }]) {
    assert.throws(() => canonicalJson(value), /LCC_BROWSER_INVALID_CANONICAL_INPUT/);
  }
});

test('real local queue admission controls are distinct from extra processing requests', () => {
  const origin = 'http://127.0.0.1:5317', worker = 'http://127.0.0.1:43871';
  for (const path of ['/queue/reserve', '/queue/release']) {
    assert.equal(isProcessingPost(worker + path, 'POST', origin), false);
    assert.equal(isProcessingPost(worker + path + '?unexpected=1', 'POST', origin), true);
  }
  for (const path of ['/render/pdf', '/render/press', '/pdf/inspect', '/unknown']) {
    assert.equal(isProcessingPost(worker + path, 'POST', origin), true);
  }
  for (const path of ['/api/publication/render/pdf', '/api/import/pdf?fileName=private',
    '/api/publication/validate/press-connection', '/api/v1/publication/validate/press-connection',
    '/API/V1/PUBLICATION/VALIDATE/PRESS-CONNECTION/']) {
    assert.equal(isProcessingPost(origin + path, 'POST', origin), true);
  }
  assert.equal(isProcessingPost(origin + '/api/v1/publication/compute-policy', 'GET', origin), false);
  assert.equal(isProcessingPost(origin + '/api/collaboration/documents', 'POST', origin), false);
  assert.equal(isProcessingPost(worker + '/render/pdf', 'OPTIONS', origin), false);
});

test('the live export observer requires distinct bound local jobs and no compute headers on shared renders', () => {
  const body = Buffer.from('{"html":"árvíz","fileName":"test.pdf"}'), pdf = Buffer.from('%PDF-1.7');
  const hash = value => createHash('sha256').update(value).digest('hex');
  const sent = { 'x-omi-compute-profile': 'render-pdf/1', 'x-omi-compute-job': 'a'.repeat(32),
    'x-omi-compute-input': hash(body) };
  const received = { ...sent, 'x-omi-compute-output': hash(pdf), 'content-length': String(pdf.length) };
  const seen = new Set();
  const verify = (mode, input, result) => checkRenderBinding(mode,
    { headers: () => input, postDataBuffer: () => body }, { headers: () => result }, pdf, seen);
  verify('shared', {}, {});
  assert.throws(() => verify('shared', sent, {}), /LCC_BROWSER_RENDER_RESPONSE/);
  assert.throws(() => verify('shared', {}, received), /LCC_BROWSER_RENDER_RESPONSE/);
  assert.throws(() => verify('local', {}, {}), /LCC_BROWSER_RENDER_RESPONSE/);
  for (const key of Object.keys(received)) {
    assert.throws(() => verify('local', sent, { ...received, [key]: '0' }), /LCC_BROWSER_RENDER_RESPONSE/);
  }
  const changed = { 'x-omi-compute-input': hash(Buffer.from('different source')) };
  assert.throws(() => verify('local', { ...sent, ...changed }, { ...received, ...changed }), /LCC_BROWSER_RENDER_RESPONSE/);
  verify('local', sent, received);
  assert.throws(() => verify('local', sent, received), /LCC_BROWSER_RENDER_RESPONSE/);
});

function renderResponse(mode = 'shared', pdf = Buffer.from('%PDF-1.7\nactual transport bytes\n%%EOF\n')) {
  const body = Buffer.from('{"html":"árvíz","fileName":"test.pdf"}');
  const hash = value => createHash('sha256').update(value).digest('hex');
  const sent = mode === 'local' ? { 'x-omi-compute-profile': 'render-pdf/1',
    'x-omi-compute-job': 'a'.repeat(32), 'x-omi-compute-input': hash(body) } : {};
  const received = { 'content-type': 'application/pdf', 'x-omi-pdf-renderer': 'vivliostyle-cli',
    'x-omi-pdf-renderer-version': '11.0.4', ...(mode === 'local'
      ? { ...sent, 'x-omi-compute-output': hash(pdf), 'content-length': String(pdf.length) } : {}) };
  let bodyReads = 0;
  const response = { status: () => 200, headerValue: async name => received[name] ?? null,
    headers: () => received, request: () => ({ headers: () => sent, postDataBuffer: () => body }),
    body: async () => { bodyReads++; return pdf; } };
  return { pdf, sent, received, response, bodyReads: () => bodyReads };
}

test('response observation retains the exact local and shared transport bytes without retries', async () => {
  for (const mode of ['local', 'shared']) {
    const observed = renderResponse(mode), seen = new Set();
    assert.equal(await observeRenderResponse(mode, observed.response, seen), observed.pdf);
    assert.equal(observed.bodyReads(), 1);
    assert.equal(seen.size, mode === 'local' ? 1 : 0);
    if (mode === 'local') await assert.rejects(observeRenderResponse(mode, observed.response, seen),
      { message: 'LCC_BROWSER_RENDER_BINDING' });
  }
});

test('response observation distinguishes unsuccessful HTTP status from header failures', async () => {
  for (const status of [201, 204, 302, 422, 503]) {
    const observed = renderResponse();
    observed.response.status = () => status;
    await assert.rejects(observeRenderResponse('shared', observed.response, new Set()),
      { message: 'LCC_BROWSER_RENDER_STATUS' });
    assert.equal(observed.bodyReads(), 0);
  }
  const invalidHeaders = [
    ['content-type', null], ['content-type', 'application/json'], ['content-type', 'Application/PDF'],
    ['content-type', 'application/pdf '], ['x-omi-pdf-renderer', null], ['x-omi-pdf-renderer', 'other'],
    ['x-omi-pdf-renderer-version', null], ['x-omi-pdf-renderer-version', '11.0.3'],
  ];
  for (const [header, value] of invalidHeaders) {
    const observed = renderResponse();
    observed.received[header] = value;
    await assert.rejects(observeRenderResponse('shared', observed.response, new Set()),
      { message: 'LCC_BROWSER_RENDER_HEADERS' });
    assert.equal(observed.bodyReads(), 0);
  }
  const observed = renderResponse();
  observed.response.headerValue = async () => { throw new Error('private response header details'); };
  await assert.rejects(observeRenderResponse('shared', observed.response, new Set()),
    error => error.message === 'LCC_BROWSER_RENDER_HEADERS' && error.cause === undefined);
  assert.equal(observed.bodyReads(), 0);
});

test('response observation fails closed on an unavailable body and preserves both byte limits', async () => {
  const observed = renderResponse();
  let attempts = 0;
  observed.response.body = async () => { attempts++; throw new Error('private CDP URL and request details'); };
  await assert.rejects(observeRenderResponse('shared', observed.response, new Set()),
    error => error.message === 'LCC_BROWSER_RENDER_BODY_UNAVAILABLE' && error.cause === undefined);
  assert.equal(attempts, 1);
  for (const size of [0, 5, 16 * 1024 * 1024 + 1]) {
    const oversized = renderResponse('shared', Buffer.alloc(size));
    await assert.rejects(observeRenderResponse('shared', oversized.response, new Set()),
      { message: 'LCC_BROWSER_RENDER_BODY_SIZE' });
  }
  for (const size of [6, 16 * 1024 * 1024]) {
    const bounded = renderResponse('shared', Buffer.alloc(size));
    assert.equal(await observeRenderResponse('shared', bounded.response, new Set()), bounded.pdf);
  }
});

test('response observation keeps strict shared and local binding checks as a separate failure', async () => {
  for (const direction of ['sent', 'received']) {
    const shared = renderResponse();
    shared[direction]['x-omi-compute-profile'] = 'render-pdf/1';
    await assert.rejects(observeRenderResponse('shared', shared.response, new Set()),
      { message: 'LCC_BROWSER_RENDER_BINDING' });
  }
  const local = renderResponse('local');
  local.response.body = async () => Buffer.from('%PDF-1.7\ndifferent actual bytes\n%%EOF\n');
  const seen = new Set();
  await assert.rejects(observeRenderResponse('local', local.response, seen),
    { message: 'LCC_BROWSER_RENDER_BINDING' });
  assert.equal(seen.size, 0);
});

test('browser failure codes retain the export phase without emitting raw protocol details', () => {
  const failures = ['RENDER_STATUS', 'RENDER_HEADERS', 'RENDER_BODY_UNAVAILABLE', 'RENDER_BODY_SIZE',
    'RENDER_BINDING', 'RENDER_REQUEST_FAILED'];
  for (const phase of ['INITIAL_EXPORT', 'STALE_EXPORT', 'STALE_RESPONSE_OBSERVATION', 'RECOVERY_EXPORT']) {
    for (const failure of failures) {
      const code = browserFailureCode(new Error('LCC_BROWSER_' + failure), phase);
      assert.equal(code, 'LCC_BROWSER_' + phase + '_' + failure);
      assert.match(code, /^LCC_[A-Z0-9_]{1,70}$/);
    }
    assert.equal(browserFailureCode(new Error('private URL and document data'), phase), 'LCC_BROWSER_' + phase + '_FAILED');
  }
  assert.equal(browserFailureCode(new Error('LCC_BROWSER_SOURCE_CAPTURE'), 'INITIAL_EXPORT'), 'LCC_BROWSER_SOURCE_CAPTURE');
  for (const phase of ['private URL', 'A'.repeat(33), undefined]) {
    assert.equal(browserFailureCode(new Error('LCC_BROWSER_RENDER_STATUS'), phase), 'LCC_BROWSER_SCENARIO_RENDER_STATUS');
  }
});

test('terminal render failures retain only a bounded transport category and the affected phase', () => {
  for (const [errorText, expected] of [
    ['net::ERR_ABORTED', 'ABORTED'], ['net::ERR_CONNECTION_RESET', 'DISCONNECTED'],
    ['net::ERR_CONNECTION_CLOSED', 'DISCONNECTED'], ['net::ERR_EMPTY_RESPONSE', 'DISCONNECTED'],
    ['net::ERR_TIMED_OUT', 'TIMEOUT'], ['net::ERR_ABORTED with private data', 'REQUEST_FAILED'],
    [null, 'REQUEST_FAILED'],
  ]) {
    const error = renderRequestFailure({ failure: () => errorText ? { errorText } : null });
    assert.equal(browserFailureCode(error, 'INITIAL_EXPORT'), 'LCC_BROWSER_INITIAL_EXPORT_RENDER_' + expected);
    assert.equal(error.cause, undefined);
  }
});

// An observed abort is never converted into success, even if a reader exposes a file.
test('aborted reader exports keep only fixed contextual diagnostics', () => {
  for (const [messages, ready, code] of [
    [['The manuscript, account or PDF processor changed. Prepare the PDF again.'], false, 'CONTEXT_CHANGED'],
    [['The PDF could not be verified against this request. The result was discarded.'], false, 'COMPUTE_INTEGRITY'],
    [['private manuscript text and account data'], false, 'ABORTED'],
    [[], true, 'UI_READY_AFTER_ABORT'],
  ]) {
    const failure = diagnoseReaderAbort(messages, ready);
    assert.equal(browserFailureCode(failure, 'INITIAL_EXPORT'), 'LCC_BROWSER_INITIAL_EXPORT_RENDER_' + code);
  }
});
