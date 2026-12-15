import assert from 'node:assert/strict';
import test from 'node:test';
import opentype from 'opentype.js';
import { ImageEditingError } from '../src/model/imageEditing.ts';
import { inspectVectorDocument, applyVectorDocumentEdit, readVectorPath } from '../src/services/vectorDocumentEditing.ts';
import { outlineVectorText } from '../src/services/vectorFontOutlines.ts';
import { buildVectorFontOutlines } from '../src/services/vectorFontOutlineKernel.ts';
import { validateVectorFontBytes, validateVectorFontRequest, decodeVectorFontReply,
  type VectorFontOutlineRequest, type VectorFontOutlineReply } from '../src/services/vectorFontOutlineProtocol.ts';
import type { LocalWorkerPort } from '../src/services/boundedLocalWorker.ts';

const { Font, Glyph, Path } = opentype;
function fixtureFont(): Uint8Array {
  const o = new Path();
  o.moveTo(0, 0); o.lineTo(500, 0); o.lineTo(500, 700); o.lineTo(0, 700); o.closePath();
  o.moveTo(100, 100); o.lineTo(100, 600); o.lineTo(400, 600); o.lineTo(400, 100); o.closePath();
  const a = new Path(); a.moveTo(0, 0); a.curveTo(100, 700, 400, 700, 500, 0); a.lineTo(300, 100); a.closePath();
  const glyphs = [new Glyph({ name: '.notdef', advanceWidth: 600, path: new Path() }),
    new Glyph({ name: 'O', unicode: 79, advanceWidth: 600, path: o }),
    new Glyph({ name: 'A', unicode: 65, advanceWidth: 600, path: a }),
    new Glyph({ name: 'space', unicode: 32, advanceWidth: 300, path: new Path() }),
    new Glyph({ name: 'Oacute', unicode: 211, advanceWidth: 600, path: o })];
  return new Uint8Array(new Font({ familyName: 'OMI Outline Test', styleName: 'Regular', unitsPerEm: 1000,
    ascender: 800, descender: -200, glyphs }).toArrayBuffer());
}
const fontBytes = fixtureFont();
const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">${body}</svg>`;
const request = (change: Partial<VectorFontOutlineRequest> = {}): VectorFontOutlineRequest => ({
  kind: 'vector-font-outline/1', fontBytes, text: 'OA', x: 10, y: 50, fontSize: 20,
  letterSpacing: 0, wordSpacing: 0, anchor: 'start', ...change,
});
function workerFactory(reply?: (request: VectorFontOutlineRequest) => unknown) {
  const state = { started: 0, terminated: 0, posted: [] as VectorFontOutlineRequest[] };
  const factory = (): LocalWorkerPort<VectorFontOutlineRequest> => {
    state.started++;
    const port: LocalWorkerPort<VectorFontOutlineRequest> = { onmessage: null, onerror: null, onmessageerror: null,
      terminate() { state.terminated++; },
      postMessage(value) {
        state.posted.push(value);
        queueMicrotask(() => {
          if (!port.onmessage) return;
          let data: unknown;
          if (reply) data = reply(value);
          else {
            try { data = { kind: 'vector-font-outline/1', status: 'completed', result: buildVectorFontOutlines(value) }; }
            catch (error) { const failure = error as ImageEditingError; data = { kind: 'vector-font-outline/1', status: 'failed', code: failure.code, message: failure.message }; }
          }
          port.onmessage?.({ data } as MessageEvent);
        });
      },
    };
    return port;
  };
  return { factory, state };
}

test('locked and hidden text cannot be outlined through the service or through a shared source reference', async () => {
  for (const body of [
    '<text id="t" x="10" y="40" data-omi-vector-locked="true">OA</text>',
    '<g data-omi-vector-locked="true"><text id="t" x="10" y="40">OA</text></g>',
    '<g display="none"><text id="t" x="10" y="40">OA</text></g>',
    '<text id="t" x="10" y="40">OA</text><use id="copy" href="#t" data-omi-vector-locked="true"/>',
  ]) {
    const { factory, state } = workerFactory();
    await assert.rejects(outlineVectorText(svg(body), 't', fontBytes, { workerFactory: factory }), /lock|show/i);
    assert.equal(state.started, 0);
  }
});

test('real OpenType outlines retain counters, cubic curves, accents, and independently editable glyphs', () => {
  const originalBytes = fontBytes.slice(), outlined = buildVectorFontOutlines(request({ text: 'O A Ó' }));
  assert.equal(outlined.fontFamily, 'OMI Outline Test Regular');
  assert.equal(outlined.glyphs.length, 5);
  const o = readVectorPath(outlined.glyphs[0]!.d), a = readVectorPath(outlined.glyphs[2]!.d);
  assert.equal(o.filter(segment => segment.command === 'M').length, 2);
  assert.equal(o.filter(segment => segment.command === 'Z').length, 2);
  assert.ok(a.some(segment => segment.command === 'C'));
  assert.equal(outlined.glyphs[1]!.d, '');
  assert.equal(outlined.glyphs[3]!.d, '');
  assert.deepEqual(fontBytes, originalBytes);
  const normalized = buildVectorFontOutlines(request({ text: 'O\u0301' }));
  assert.equal(normalized.glyphs.length, 1);
});

test('text anchoring and spacing use the uploaded font metrics rather than generic substitutes', () => {
  const start = buildVectorFontOutlines(request({ text: 'O O', letterSpacing: 2, wordSpacing: 5 }));
  const middle = buildVectorFontOutlines(request({ text: 'O O', letterSpacing: 2, wordSpacing: 5, anchor: 'middle' }));
  const end = buildVectorFontOutlines(request({ text: 'O O', letterSpacing: 2, wordSpacing: 5, anchor: 'end' }));
  assert.equal(readVectorPath(start.glyphs[0]!.d)[0]!.x, 10);
  assert.equal(readVectorPath(start.glyphs[2]!.d)[0]!.x, 37);
  assert.equal(readVectorPath(middle.glyphs[0]!.d)[0]!.x, -9.5);
  assert.equal(readVectorPath(end.glyphs[0]!.d)[0]!.x, -29);
});

test('font admission rejects unsupported containers, invalid table ranges, overlaps, and mutable fonts before parsing', () => {
  assert.ok(validateVectorFontBytes(fontBytes).has('CFF '));
  assert.throws(() => validateVectorFontBytes(new Uint8Array([0, 1, 0])));
  const webfont = fontBytes.slice(); webfont.set([0x77, 0x4f, 0x46, 0x46]);
  assert.throws(() => validateVectorFontBytes(webfont), /standalone/);
  const invalidRange = fontBytes.slice(); new DataView(invalidRange.buffer).setUint32(20, invalidRange.length + 32);
  assert.throws(() => validateVectorFontBytes(invalidRange), /ranges/);
  const overlap = fontBytes.slice(), overlapView = new DataView(overlap.buffer);
  overlapView.setUint32(36, overlapView.getUint32(20));
  assert.throws(() => validateVectorFontBytes(overlap), /overlapping/);
  const variable = fontBytes.slice(); variable.set(new TextEncoder().encode('fvar'), 12);
  assert.throws(() => validateVectorFontBytes(variable), /static outline/);
  assert.throws(() => validateVectorFontBytes(new Uint8Array(16 * 1024 * 1024 + 1)), /16 MiB/);
});

test('missing glyphs and unimplemented complex shaping produce explicit errors rather than .notdef outlines', () => {
  assert.throws(() => buildVectorFontOutlines(request({ text: 'X' })), /U\+0058/);
  assert.throws(() => validateVectorFontRequest(request({ text: 'שלום' })), /complex text shaping/);
  assert.throws(() => validateVectorFontRequest(request({ text: 'A'.repeat(257) })), /256/);
  assert.throws(() => validateVectorFontRequest(request({ text: 'A\nO' })), /256/);
  assert.throws(() => validateVectorFontRequest(request({ fontSize: 0 })));
  assert.equal(decodeVectorFontReply({ kind: 'vector-font-outline/1', status: 'completed', result: { fontFamily: 'Test', glyphs: [{ d: 'M0 0', glyphIndex: 0 }] } }), undefined);
});

test('font worker results replace text with a metadata-bearing group and editable real glyph paths', async () => {
  const source = svg('<g transform="translate(10 5)"><text id="letters" x="10" y="50" fill="red" stroke="blue" font-size="20">O A<title>Accessible label</title></text></g>');
  const { factory, state } = workerFactory();
  const result = await outlineVectorText(source, 'letters', fontBytes, { fileName: 'My Font.otf', workerFactory: factory });
  assert.equal(result.glyphs, 2); assert.equal(result.fontFamily, 'OMI Outline Test Regular');
  assert.equal(state.started, 1); assert.equal(state.terminated, 1);
  assert.equal(state.posted[0]!.text, 'O A');
  assert.match(result.svg, /data-omi-source-text="O A"/);
  assert.match(result.svg, /data-omi-font-family="OMI Outline Test Regular"/);
  assert.match(result.svg, /data-omi-font-file="My Font.otf"/);
  const objects = inspectVectorDocument(result.svg).elements, letter = objects.find(item => item.tag === 'path')!;
  assert.equal(objects.filter(item => item.tag === 'text').length, 0);
  assert.equal(letter.attributes.fill, 'red'); assert.equal(letter.attributes.stroke, 'blue');
  assert.equal(letter.path?.filter(segment => segment.command === 'Z').length, 2);
  const changed = applyVectorDocumentEdit(result.svg, { type: 'path-node', id: letter.id, index: 1, point: 'end', x: 28, y: 50 });
  assert.equal(inspectVectorDocument(changed).elements.find(item => item.id === letter.id)!.path![1]!.x, 28);
  assert.match(source, /<text/);
});

test('stylesheet font size and important paint survive text-to-path replacement without inherited opacity being doubled', async () => {
  const source = svg('<style>.caption{font-size:30px;fill:green !important}path{fill:red !important;opacity:.5}g{opacity:.8}</style><g id="frame" opacity=".6"><text class="caption" id="letters" x="10" y="50" style="fill:blue">OA</text></g>');
  const { factory, state } = workerFactory();
  const result = await outlineVectorText(source, 'letters', fontBytes, { workerFactory: factory });
  assert.equal(state.posted[0]!.fontSize, 30);
  const objects = inspectVectorDocument(result.svg).elements;
  assert.equal(objects.find(item => item.id === 'frame')!.attributes.opacity, '.8');
  assert.equal(objects.find(item => item.id === 'letters')!.attributes.opacity, '1');
  for (const glyph of objects.filter(item => item.tag === 'path')) {
    assert.equal(glyph.attributes.fill, 'green'); assert.equal(glyph.attributes.opacity, '1');
  }
});

test('outlined strokes retain non-scaling geometry and shared user-space paint, while whole-text paint bounds are explicit', async () => {
  const solid = svg('<text id="letters" x="10" y="50" font-size="20" stroke="blue" vector-effect="non-scaling-stroke" transform="scale(2)">OA<title>Accessible letters</title></text>');
  const outlined = await outlineVectorText(solid, 'letters', fontBytes, { workerFactory: workerFactory().factory });
  assert.match(outlined.svg, /<title>Accessible letters<\/title>/);
  assert.match(outlined.svg, /transform:matrix\(2,0,0,2,0,0\) !important/);
  for (const glyph of inspectVectorDocument(outlined.svg).elements.filter(item => item.tag === 'path'))
    assert.equal(glyph.attributes['vector-effect'], 'non-scaling-stroke');
  const paint = (units: string) => svg(`<defs><linearGradient id="paint" ${units}><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs><text id="letters" x="10" y="50" font-size="20" fill="url(#paint)">OA</text>`);
  const rejected = workerFactory();
  await assert.rejects(outlineVectorText(paint(''), 'letters', fontBytes, { workerFactory: rejected.factory }), /whole bounding box/);
  assert.equal(rejected.state.started, 0);
  const supported = await outlineVectorText(paint('gradientUnits="userSpaceOnUse"'), 'letters', fontBytes, { workerFactory: workerFactory().factory });
  for (const glyph of inspectVectorDocument(supported.svg).elements.filter(item => item.tag === 'path')) assert.equal(glyph.attributes.fill, 'url(#paint)');
});

test('unsupported text positioning is rejected before a worker can change the artwork', async () => {
  for (const body of [
    '<text id="letters" x="10 20" y="30">OA</text>',
    '<text id="letters" textLength="20">OA</text>',
    '<text id="letters"><tspan>O</tspan>A</text>',
    '<text id="letters" writing-mode="vertical-rl">OA</text>',
    '<text id="letters" dominant-baseline="middle">OA</text>',
  ]) {
    const { factory, state } = workerFactory();
    await assert.rejects(outlineVectorText(svg(body), 'letters', fontBytes, { workerFactory: factory }));
    assert.equal(state.started, 0);
  }
});

test('pattern-painted letters retain their original text bounds and never start an outline worker', async () => {
  for (const units of ['userSpaceOnUse', 'objectBoundingBox']) {
    const extent = units === 'userSpaceOnUse' ? 40 : 1;
    const source = svg(`<defs><pattern id="paint" patternUnits="${units}" patternContentUnits="objectBoundingBox" width="${extent}" height="${extent}"><rect width=".5" height=".5"/></pattern></defs><text id="letters" x="10" y="50" fill="url(#paint)">OA</text>`);
    const { factory, state } = workerFactory();
    await assert.rejects(outlineVectorText(source, 'letters', fontBytes, { workerFactory: factory }), /Pattern-painted text/);
    assert.equal(state.started, 0);
    assert.equal(inspectVectorDocument(source).elements.find(element => element.id === 'letters')?.tag, 'text');
  }
});

test('outlining follows SVG whitespace while retaining the exact source text metadata', async () => {
  for (const [attribute, expected] of [['', 'O A'], ['xml:space="preserve"', ' O  A ']]) {
    const { factory, state } = workerFactory();
    const result = await outlineVectorText(svg(`<text id="letters" ${attribute}> O  A </text>`), 'letters', fontBytes, { workerFactory: factory });
    assert.equal(state.posted[0]!.text, expected);
    assert.match(result.svg, /data-omi-source-text=" O {2}A "/);
    assert.equal(result.glyphs, 2);
  }
});

test('invalid worker replies cannot inject SVG and the one-shot worker terminates on failure', async () => {
  const source = svg('<text id="letters">OA</text>');
  const { factory, state } = workerFactory(() => ({ kind: 'vector-font-outline/1', status: 'completed', result: {
    fontFamily: 'Injected', glyphs: [{ d: '<script>alert(1)</script>', glyphIndex: 1 }],
  } } satisfies VectorFontOutlineReply));
  await assert.rejects(outlineVectorText(source, 'letters', fontBytes, { workerFactory: factory }));
  assert.equal(state.terminated, 1); assert.match(source, /<text/);
  const malformed = workerFactory(() => ({ kind: 'vector-font-outline/1', status: 'completed', result: null }));
  await assert.rejects(outlineVectorText(source, 'letters', fontBytes, { workerFactory: malformed.factory }));
  assert.equal(malformed.state.terminated, 1);
});

test('cancellation owns the font worker lifetime and cannot publish a stale replacement', async () => {
  const source = svg('<text id="letters">OA</text>'), controller = new AbortController();
  const { factory, state } = workerFactory();
  const operation = outlineVectorText(source, 'letters', fontBytes, { signal: controller.signal, workerFactory: factory });
  controller.abort();
  await assert.rejects(operation, (error: unknown) => error instanceof ImageEditingError && error.code === 'cancelled');
  assert.equal(state.terminated, 1);
  const already = workerFactory();
  await assert.rejects(outlineVectorText(source, 'letters', fontBytes, { signal: controller.signal, workerFactory: already.factory }));
  assert.equal(already.state.started, 0);
});
