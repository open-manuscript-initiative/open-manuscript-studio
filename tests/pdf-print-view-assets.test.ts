import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { artworkMm, artworkFileName, artworkPaints, artworkPdfDocument, artworkPrintSettings, matchesArtworkPage, renderArtwork } from '../src/services/artworkExport.ts';
import { artworkPngSize } from '../src/services/svgImageExport.ts';
import { defaultPrintProductionSettings, defaultPrintControlMarks } from '../src/model/printProduction.ts';
import { DOMParser } from '@xmldom/xmldom';
import { applyVectorDocumentEdit, inspectVectorDocument } from '../src/services/vectorDocumentEditing.ts';
import { createAssetMetadata } from '../src/model/assets.ts';
import { clearMemoryAssetCache, putAssetPayload } from '../src/services/assetRepository.ts';
import { pdfSvgProjection, projectPdfImages } from '../src/services/pdfImageProjection.ts';
import { openPdfPrintView } from '../src/services/exportPdf.ts';
import { createTestManuscript } from './testManuscriptFixture.ts';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path d="M0 0H100V50H0Z" fill="#123456"/></svg>';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function fixture(payload: 'valid' | 'missing' | 'corrupt' = 'valid') {
  clearMemoryAssetCache();
  const manuscript = createTestManuscript();
  const bytes = new TextEncoder().encode(svg);
  const asset = await createAssetMetadata(bytes, { id: 'print-view-vector', mediaType: 'image/svg+xml',
    fileName: 'vector.svg', role: 'figure', createdAt: manuscript.createdAt });
  manuscript.assets = [asset];
  manuscript.sections[0]!.blocks.push({ id: 'print-figure', type: 'image', content: '',
    visual: { kind: 'image', assetId: asset.id, src: '', mediaType: asset.mediaType,
      fileName: asset.fileName, alt: 'Vector print fixture', width: 100, height: 50 } });
  if (payload !== 'missing') await putAssetPayload(manuscript.id, asset.id,
    payload === 'valid' ? bytes : new Uint8Array([0]));
  return manuscript;
}

class PrintWindow {
  closed = false;
  opener: unknown = {};
  printed = 0;
  focused = 0;
  closeCalls = 0;
  loads = new Set<() => void>();
  navigation = deferred();
  document = { URL: 'about:blank', readyState: 'complete', title: '',
    fonts: { ready: Promise.resolve() }, images: [{ naturalWidth: 100, decode: async () => {} }] };
  location = { href: 'about:blank', replace: (url: string) => {
    this.location.href = url;
    // A queued initial load can arrive after the next navigation was requested.
    this.load();
    this.navigation.resolve();
  } };
  addEventListener(_type: string, callback: () => void) { this.loads.add(callback); }
  removeEventListener(_type: string, callback: () => void) { this.loads.delete(callback); }
  load() { for (const callback of this.loads) callback(); }
  ready() { this.document.URL = this.location.href; this.document.readyState = 'complete'; this.load(); }
  focus() { this.focused++; }
  print() { this.printed++; }
  close() { this.closed = true; this.closeCalls++; }
}

function environment(t: TestContext, popup: PrintWindow | null) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let opened = 0;
  const created: { url: string; blob: Blob }[] = [];
  const revoked: string[] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    open: () => { opened++; return popup as unknown as Window | null; },
  } });
  const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => {
    const url = create(blob); created.push({ url, blob }); return url;
  });
  t.mock.method(URL, 'revokeObjectURL', (url: string) => { revoked.push(url); revoke(url); });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous); else Reflect.deleteProperty(globalThis, 'window');
    for (const item of created) revoke(item.url);
    clearMemoryAssetCache();
  });
  return { opened: () => opened, created, revoked };
}

test('print popup opens synchronously, embeds verified SVG and waits for the correct document, fonts and image decoding', async t => {
  const manuscript = await fixture(), popup = new PrintWindow();
  const fonts = deferred(), decoded = deferred(), decodeStarted = deferred();
  let decodes = 0;
  popup.document.fonts.ready = fonts.promise;
  popup.document.images[0]!.decode = () => { decodes++; decodeStarted.resolve(); return decoded.promise; };
  const state = environment(t, popup);
  const printing = openPdfPrintView(manuscript, 'interactive');
  assert.equal(state.opened(), 1, 'The popup must open before asynchronous asset reads.');
  assert.equal(popup.opener, null);
  await popup.navigation.promise;
  assert.equal(popup.printed, 0, 'about:blank must not consume the load listener.');
  const html = await state.created[0]!.blob.text();
  assert.ok(html.includes('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')));
  assert.doesNotMatch(html, /src="media\//);
  popup.document.URL = popup.location.href;
  popup.document.readyState = 'loading'; popup.load();
  assert.equal(popup.printed, 0);
  popup.ready(); popup.load();
  assert.equal(popup.printed, 0);
  fonts.resolve(); await decodeStarted.promise;
  assert.equal(popup.printed, 0);
  assert.equal(decodes, 1, 'Repeated loads must not start another print job.');
  decoded.resolve(); await printing;
  assert.equal(popup.printed, 1); assert.equal(popup.focused, 1);
  assert.equal(popup.document.title, manuscript.title + ' – interactive');
  assert.equal(popup.closeCalls, 0); assert.equal(popup.loads.size, 0);
  assert.deepEqual(state.revoked, [state.created[0]!.url]);
});

for (const payload of ['missing', 'corrupt'] as const) {
  test(`print popup closes without printing when SVG asset bytes are ${payload}`, async t => {
    const manuscript = await fixture(payload), popup = new PrintWindow(), state = environment(t, popup);
    await assert.rejects(openPdfPrintView(manuscript), payload === 'missing' ? /missing from local storage/ : /integrity check/);
    assert.equal(state.opened(), 1); assert.equal(popup.closeCalls, 1);
    assert.equal(popup.printed, 0); assert.equal(state.created.length, 0);
  });
}

test('print popup reports blocked opening without allocating an output URL', async t => {
  const manuscript = await fixture(), state = environment(t, null);
  await assert.rejects(openPdfPrintView(manuscript), /browser blocked/);
  assert.equal(state.created.length, 0);
});

test('closing the popup during asset preparation prevents navigation', async t => {
  const manuscript = await fixture(), popup = new PrintWindow(), state = environment(t, popup);
  const printing = openPdfPrintView(manuscript); popup.closed = true;
  await assert.rejects(printing, /print window was closed/);
  assert.equal(popup.printed, 0); assert.equal(state.created.length, 0);
});

test('closing a loading print popup rejects promptly and revokes its URL', async t => {
  const manuscript = await fixture(), popup = new PrintWindow(), state = environment(t, popup);
  const fonts = deferred(); popup.document.fonts.ready = fonts.promise;
  const printing = openPdfPrintView(manuscript);
  await popup.navigation.promise; popup.ready(); popup.closed = true;
  await assert.rejects(printing, /print window was closed/);
  fonts.resolve(); await Promise.resolve();
  assert.equal(popup.printed, 0); assert.equal(popup.loads.size, 0);
  assert.deepEqual(state.revoked, [state.created[0]!.url]);
});

test('image decoding failure closes the popup and cleans its listeners and URL', async t => {
  const manuscript = await fixture(), popup = new PrintWindow(), state = environment(t, popup);
  popup.document.images[0]!.decode = async () => { throw new Error('Image decode failed'); };
  const printing = openPdfPrintView(manuscript);
  await popup.navigation.promise; popup.ready();
  await assert.rejects(printing, /Image decode failed/);
  assert.equal(popup.printed, 0); assert.equal(popup.closeCalls, 1); assert.equal(popup.loads.size, 0);
  assert.deepEqual(state.revoked, [state.created[0]!.url]);
});

test('navigation failure does not leave readiness timers, listeners or a Blob URL', async t => {
  const manuscript = await fixture(), popup = new PrintWindow(), state = environment(t, popup);
  popup.location.replace = () => { throw new Error('Navigation failed'); };
  await assert.rejects(openPdfPrintView(manuscript), /Navigation failed/);
  assert.equal(popup.printed, 0); assert.equal(popup.closeCalls, 1); assert.equal(popup.loads.size, 0);
  assert.deepEqual(state.revoked, [state.created[0]!.url]);
});

const maskSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" id="omi-pdf-1">' +
  '<defs><linearGradient id="shared"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient>' +
  '<mask id="m" mask-type="luminance" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="50">' +
  '<rect width="100" height="50" fill="url(#shared)"/><circle cx="50" cy="25" r="10" fill="black"/></mask></defs>' +
  '<rect width="100" height="50" mask="url(#m)" fill="url(#shared)"/></svg>';

test('PDF mask projects only the image, preserves shared paint and cuts out opaque black upper layers', () => {
  const url = 'data:image/svg+xml;base64,' + Buffer.from(maskSvg).toString('base64');
  const html = '<a href="' + url + '"><img src="' + url + '"></a>';
  const result = projectPdfImages(html);
  assert.ok(result.includes('href="' + url + '"'));
  const body = Buffer.from(result.match(/<img src="data:image\/svg\+xml;base64,([^"]+)"/)![1]!, 'base64').toString();
  assert.match(body, /mask-type="alpha"/);
  assert.match(body, /clip-rule="evenodd" d="[^"]*A10 10/);
  assert.match(body, /linearGradient id="shared"><stop offset="0" stop-color="#000"/);
  assert.match(body, /mask="url\(#m\)" fill="url\(#shared\)"/);
  assert.match(body, /stop-color="#ffffff" stop-opacity="0"/);
  assert.equal(body.match(/id="omi-pdf-1"/g)?.length, 1);
  assert.equal(projectPdfImages(result), result);
});

test('unsupported mask paints, geometry and compositing retain the original SVG without partial conversion', () => {
  for (const layer of ['fill="#ff0000"', 'fill="#444" opacity="0.5"', 'fill="black" transform="scale(2)"',
    'fill="black" style="fill:white"']) {
    assert.equal(pdfSvgProjection(Buffer.from(maskSvg.replace('fill="black"', layer))), undefined);
  }
  assert.equal(pdfSvgProjection(Buffer.from(maskSvg.replace(/<circle[^>]+>/,
    '<path d="M0 0L50 50L0 50L50 0Z" fill="#000"/>'))), undefined);
  assert.throws(() => pdfSvgProjection(Buffer.from(maskSvg.replace('</svg>', '<script>invalid()</script></svg>'))));
});

function tiledShape(shape: string, attrs: string) {
  const master = applyVectorDocumentEdit('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80">' +
    '<rect id="omi-pdf-tile-1" width="8" height="8" fill="#004488"/>' +
    '<g transform="translate(2 3)"><' + shape + ' id="paper" stroke="#cc3300" fill="#ffee55" ' + attrs + '/></g></svg>',
  { type: 'symbol-save', ids: ['omi-pdf-tile-1'], name: 'Print' });
  const symbol = inspectVectorDocument(master).symbols[0]!.id;
  return applyVectorDocumentEdit(master, { type: 'pattern', id: 'paper',
    tile: { symbol, width: 8, gapX: 2, gapY: 2, x: -2, y: 3, angle: 0 } });
}

test('PDF tiles follow local shape bounds, holes, opacity, stroke, clipping and collision-free references', () => {
  const source = tiledShape('path', 'd="M8 3H38V23H8Z M12 7H20V17H12Z" fill-rule="evenodd" fill-opacity="0.6" transform="translate(5 7)"');
  const bytes = Buffer.from(source);
  const projected = pdfSvgProjection(bytes);
  assert.ok(projected);
  assert.equal(bytes.toString(), source);
  assert.equal(pdfSvgProjection(projected), undefined);
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(projected), 'image/svg+xml');
  const clip = doc.getElementsByTagName('clipPath');
  assert.equal(clip.length, 2);
  assert.equal(clip[0]!.getElementsByTagName('path')[0]!.getAttribute('clip-rule'), 'evenodd');
  assert.equal(clip[1]!.getElementsByTagName('rect')[0]!.getAttribute('width'), '10');
  const uses = Array.from(doc.getElementsByTagName('use')).filter(el => el.getAttribute('href')?.startsWith('#omi-pdf-tile-'));
  assert.deepEqual(uses.map(el => [Number(el.getAttribute('x')), Number(el.getAttribute('y'))]),
    [[10, 0], [20, 0], [30, 0], [10, 10], [20, 10], [30, 10]]);
  const layer = doc.getElementById('paper')!.previousSibling;
  assert.equal(layer?.nodeName, 'g');
  const group = Array.from(doc.getElementsByTagName('g')).find(g => g === layer)!;
  assert.equal(group.getAttribute('transform'), 'translate(5 7)');
  assert.equal(group.getAttribute('opacity'), '0.6');
  assert.equal(doc.getElementById('paper')!.getAttribute('stroke'), '#cc3300');
  assert.equal(doc.getElementById('paper')!.getAttribute('fill'), 'none');
});

test('PDF tiling keeps the original for ambiguous, imported, composited or excessive repeats', () => {
  const drawing = tiledShape('rect', 'width="80" height="60"');
  for (const source of [
    drawing.replace('data-omi-tile="1"', ''), drawing.replace('<pattern ', '<pattern x="3" '),
    drawing.replace('<g ', '<style>rect{fill:red}</style><g '),
    drawing.replace('</svg>', '<use href="#paper"/></svg>'),
    tiledShape('ellipse', 'cx="50" cy="40" rx="40" ry="25" opacity=".5"'),
    tiledShape('rect', 'width="600" height="400"'),
  ]) assert.equal(pdfSvgProjection(Buffer.from(source)), undefined);
});

test('saved SVG derivatives keep their crop and transform while masks and tiles are projected inside the original viewport', async () => {
  const { renderEditedSvg } = await import('../src/services/svgImageEditing.ts');
  const { DEFAULT_IMAGE_EDITS } = await import('../src/model/imageEditing.ts');
  for (const [source, marker] of [
    [maskSvg, /mask-type="alpha"/],
    [tiledShape('rect', 'width="80" height="60"'), /href="#omi-pdf-tile-/],
  ] as const) {
    const saved = renderEditedSvg(Buffer.from(source), { ...DEFAULT_IMAGE_EDITS,
      crop: { x: 0.1, y: 0, width: 0.8, height: 1 }, rotation: 90, outputWidth: 240 });
    const data = new Uint8Array(await saved.blob.arrayBuffer());
    const before = Buffer.from(data).toString();
    const result = pdfSvgProjection(data);
    assert.ok(result);
    const after = Buffer.from(result).toString();
    assert.match(after, marker);
    assert.equal(after.slice(0, after.indexOf('id="omi-vector-source"')), before.slice(0, before.indexOf('id="omi-vector-source"')));
    assert.match(after, /rotate\(90\)/);
    assert.doesNotMatch(before, marker);
  }
});

test('standalone artwork renders the current vector draft, without its editing attributes or original payload', async () => {
  const { DEFAULT_IMAGE_EDITS } = await import('../src/model/imageEditing.ts');
  const draft = { sourceBytes: Buffer.from('retained-file'), sourceMediaType: 'image/png',
    vectorSvg: svg.replace('<path', '<path data-omi-vector-locked="true"'), recipe: DEFAULT_IMAGE_EDITS };
  const signal = new AbortController().signal;
  assert.deepEqual(artworkPaints(draft.vectorSvg), ['#123456']);
  const plain = await renderArtwork(draft, 'svg', 96, signal);
  assert.equal(plain.type, 'image/svg+xml');
  assert.equal(await plain.text(), svg);
  const cropped = await renderArtwork({ ...draft, recipe: { ...draft.recipe,
    crop: { x: .2, y: 0, width: .6, height: 1 }, rotation: 90 } }, 'pdf', 96, signal);
  const { html, mm } = await artworkPdfDocument(cropped);
  assert.ok(Math.abs(mm.width - 50 * 25.4 / 96) < 1e-6);
  assert.ok(Math.abs(mm.height - 60 * 25.4 / 96) < 1e-6);
  assert.match(html, /@page \{ size: 13.229167mm 15.875000mm; margin: 0/);
  assert.equal(html.match(/<img /g)?.length, 1);
  assert.doesNotMatch(html, /<svg|<script|https?:/);
  assert.match(await cropped.text(), /rotate\(90\)/);
  assert.doesNotMatch(await cropped.text(), /data-omi-|retained-file/);
  await assert.rejects(artworkPdfDocument(new Blob(['<svg><script>alert()</script></svg>'], { type: plain.type })));
  await assert.rejects(renderArtwork({ ...draft, vectorSvg: undefined }, 'svg', 96, signal));
  await assert.rejects(renderArtwork(draft, 'png', 300, AbortSignal.abort()));
});

test('export bounds and sheet setup are independent of the publication', () => {
  assert.deepEqual(artworkPngSize(96, 48, 300), { width: 300, height: 150 });
  for (const ppi of [0, 35, 1201, 299.8, NaN]) assert.equal(artworkPngSize(96, 48, ppi), undefined);
  assert.equal(artworkPngSize(8193, 10, 96), undefined);
  assert.equal(artworkPngSize(4096, 4096, 96), undefined);
  assert.equal(artworkFileName('../path/Ábra 01.jpg', 'svg'), 'Ábra 01-edited.svg');
  assert.equal(artworkFileName('C:\\img\\test.svg', 'press'), 'test-press.zip');
  const original = { ...defaultPrintProductionSettings(), marks: defaultPrintControlMarks() };
  const settings = artworkPrintSettings(original);
  assert.equal(settings.bleedMm, 0); assert.equal(settings.cropMarks, false); assert.equal(settings.marks, undefined);
  assert.ok(original.cropMarks && original.marks && original.bleedMm > 0);
  assert.notEqual(settings.inks, original.inks);
  const size = { width: 110, height: 75 };
  const page = { trimMm: [109.9,75.2] as [number,number], bleedMm: 0 };
  assert.ok(matchesArtworkPage(size, [page]));
  assert.ok(!matchesArtworkPage(size, [page, page]));
  assert.ok(!matchesArtworkPage(size, [{ ...page, bleedMm: 3 }]));
  assert.ok(!matchesArtworkPage(size, [{ ...page, trimMm: [75,110] }]));
});

test('physical raster sheet dimensions preserve the exact PNG payload and aspect ratio', async () => {
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const png = new Blob([bytes], { type: 'image/png' });
  const page = await artworkPdfDocument(png, 210);
  assert.ok(page.html.includes('size: 210.000000mm 210.000000mm'));
  assert.ok(page.html.includes(bytes.toString('base64')));
  assert.ok(matchesArtworkPage(artworkMm({ width: 3363, height: 4756 }, 210), [{ trimMm: [210, 297], bleedMm: 0 }]));
  for (const invalid of [-1, 0, NaN, Infinity]) await assert.rejects(artworkPdfDocument(png, invalid));
});
