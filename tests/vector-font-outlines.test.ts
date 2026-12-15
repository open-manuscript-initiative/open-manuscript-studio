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

test('letter positions use cumulative dx, individual rises and SVG repeated rotation, retaining titles and neighbouring placements', () => {
  const source = svg('<text id="letters" x="30" y="40" dx="2px,3" dy="-1 2" rotate="15 20">OÓA<title>Label</title></text>');
  const item = inspectVectorDocument(source).elements[0]!;
  assert.deepEqual(item.letters?.characters, ['O', 'Ó', 'A']);
  assert.deepEqual(item.letters?.positions, [
    { dx: 2, rise: 1, angle: 15 }, { dx: 3, rise: -1, angle: 20 }, { dx: 0, rise: -1, angle: 20 },
  ]);
  const updated = applyVectorDocumentEdit(source, { type: 'letter', id: 'letters', index: 1, position: { dx: -4, rise: 7, angle: 30 } });
  const result = inspectVectorDocument(updated).elements[0]!;
  assert.equal(result.attributes.dx, '2 -4');
  assert.equal(result.attributes.dy, '-1 -6 8');
  assert.equal(result.attributes.rotate, '15 30 20');
  assert.deepEqual(result.letters?.positions[2], item.letters?.positions[2]);
  assert.match(updated, /<title>Label<\/title>/);
  const reset = applyVectorDocumentEdit(updated, { type: 'letter', id: 'letters', index: 0, position: null });
  assert.doesNotMatch(reset, /\b(dx|dy|rotate)=/);
  assert.match(reset, /x="30" y="40"/);
});

test('outlining rotates control points at each shifted origin and anchors using internal gap widths', () => {
  const result = buildVectorFontOutlines(request({
    x: 100, anchor: 'middle',
    positions: [{ dx: 3, rise: 5, angle: 0 }, { dx: 8, rise: -4, angle: 90 }],
  }));
  const first = readVectorPath(result.glyphs[0]!.d), second = readVectorPath(result.glyphs[1]!.d);
  // Total advance is 12 + 8 + 12, the initial dx shifts both letters.
  assert.deepEqual(first[0], { command: 'M', x: 87, y: 45 });
  assert.deepEqual(second[0], { command: 'M', x: 107, y: 54 });
  assert.deepEqual(second[1], { command: 'C', x1: 121, y1: 56, x2: 121, y2: 62, x: 107, y: 64 });
});

test('placed glyphs restore to live text with original typography even after moving the outlined group', async () => {
  const source = svg('<style>.headline{font-size:15pt;font-style:italic;letter-spacing:1px;word-spacing:3px;text-anchor:middle}</style>' +
    '<text id="letters" class="headline" x="45" y="50" dx="2 3" dy="0 -6 6" rotate="0 30 0" fill="#345679">' +
    '<title>Accessible label</title>O A</text>');
  const { factory, state } = workerFactory();
  const outlined = await outlineVectorText(source, 'letters', fontBytes, { workerFactory: factory });
  assert.deepEqual(state.posted[0]!.positions, [
    { dx: 2, rise: 0, angle: 0 }, { dx: 3, rise: 6, angle: 30 }, { dx: 0, rise: 0, angle: 0 },
  ]);
  const glyphs = inspectVectorDocument(outlined.svg).elements.filter(item => item.tag === 'path');
  assert.deepEqual(glyphs.map(item => item.attributes['data-omi-character-index']), ['1', '3']);
  assert.deepEqual(glyphs.map(item => item.attributes['data-omi-character']), ['O', 'A']);
  const moved = applyVectorDocumentEdit(outlined.svg, { type: 'transform', ids: ['letters'], translateX: 10, translateY: 3 });
  const restored = applyVectorDocumentEdit(moved, { type: 'restore-text', id: 'letters' });
  assert.match(restored, /<title>Accessible label<\/title>/);
  assert.doesNotMatch(restored, /data-omi-(outline|glyph|font-file|source-text)|<path/);
  const recovered = inspectVectorDocument(restored).elements[0]!, before = inspectVectorDocument(source).elements[0]!;
  assert.equal(recovered.text, 'O A');
  assert.deepEqual(recovered.letters, before.letters);
  assert.deepEqual(recovered.matrix, [1, 0, 0, 1, 10, 3]);
  for (const key of ['x', 'y', 'font-size', 'font-style', 'text-anchor', 'letter-spacing', 'word-spacing', 'fill'])
    assert.equal(recovered.attributes[key], before.attributes[key], key);
  const again = await outlineVectorText(restored, 'letters', fontBytes, { workerFactory: factory });
  assert.deepEqual(inspectVectorDocument(again.svg).elements.filter(el => el.tag === 'path').map(el => el.attributes.d),
    glyphs.map(el => el.attributes.d));
});

test('invalid worker placements, complex runs, protected glyphs and malformed recovery metadata fail closed', async () => {
  const position = { dx: 0, rise: 0, angle: 0 };
  for (const positions of [new Array<typeof position>(2), [position], [position, { ...position, angle: Infinity }], [position, { ...position, rise: 1e9 }]])
    assert.throws(() => validateVectorFontRequest(request({ positions })));
  for (const body of ['<text id="letters" x="0 30">OA</text>', '<text id="letters"><tspan>OA</tspan></text>',
    '<text id="letters" direction="rtl">OA</text>', '<text id="letters">नमस्ते</text>',
    '<text id="letters" data-omi-vector-locked="true">OA</text>']) {
    assert.throws(() => applyVectorDocumentEdit(svg(body), { type: 'letter', id: 'letters', index: 0, position }));
  }
  const outlined = await outlineVectorText(svg('<text id="letters" x="10" y="30">OA</text>'), 'letters', fontBytes,
    { workerFactory: workerFactory().factory });
  const locked = applyVectorDocumentEdit(outlined.svg, { type: 'lock', id: 'letters-glyph-1', locked: true });
  const hidden = applyVectorDocumentEdit(outlined.svg, { type: 'visibility', id: 'letters-glyph-1', visible: false });
  const layer = outlined.svg.replace('<g ', '<g data-omi-vector-layer="true" ');
  for (const value of [locked, hidden, layer, outlined.svg.replace('data-omi-outline-x="10"', 'data-omi-outline-x="url(#letters)"'),
    outlined.svg.replace('</g>', '<rect id="extra" width="1" height="1"/></g>')]) {
    assert.throws(() => applyVectorDocumentEdit(value, { type: 'restore-text', id: 'letters' }));
  }
});
