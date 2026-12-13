import assert from 'node:assert/strict';
import test from 'node:test';
import * as Y from 'yjs';
import { createHash } from 'node:crypto';
import { captureRenderRequest, isProcessingPost, checkRenderBinding } from '../scripts/lcc-collaborative/browser.mjs';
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
