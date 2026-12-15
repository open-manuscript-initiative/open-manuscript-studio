import assert from 'node:assert/strict';
import test from 'node:test';
import { DOMParser } from '@xmldom/xmldom';
import { applyVectorDocumentEdit, copyVectorObjects, pasteVectorObjects, resizeVectorArtboard, inspectVectorDocument } from '../src/services/vectorDocumentEditing.ts';
import { applyVectorDefinitionEdit, defaultVectorGradient } from '../src/services/vectorDefinitions.ts';
import { readSwatches, sameSwatches, solidRgb, SWATCHES_KEY, SWATCH_LIMIT, validSwatches } from '../src/model/publicationSwatches.ts';
import { defaultShape, readShape, shapeKinds, shapePathData } from '../src/services/vectorShapes.ts';
import { simplifyVectorPath } from '../src/services/vectorSimplify.ts';
import { vectorMarqueeSelection, collectVectorSnapTargets, snapVectorPoint, snapVectorTranslation } from '../src/services/vectorDrawingTools.ts';
import { frameArtboard, drawingScale, rulerTicks, paperMapping } from '../src/services/vectorMeasurements.ts';

const svg = (body: string, attrs = 'width="200" height="100"') =>
  '<svg xmlns="http://www.w3.org/2000/svg" ' + attrs + '>' + body + '</svg>';
const rect = '<rect id="a" x="30" y="12" width="15" height="10"/>';
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b);

test('artboards keep absolute geometry across SVG unit scales and CSS dimensions', () => {
  const size = frameArtboard({ widthMm: 85, heightMm: 120 });
  for (const alignment of ['xMidYMid meet', 'xMaxYMin slice', 'none']) {
    const source = svg(rect, 'style="width:2in;height:96px;fill:navy" viewBox="10 -5 100 80" preserveAspectRatio="' + alignment + '"');
    const before = inspectVectorDocument(source), resized = inspectVectorDocument(resizeVectorArtboard(source, size));
    close(resized.width, 85 * 96 / 25.4); close(resized.height, 120 * 96 / 25.4);
    const old = paperMapping(before), next = paperMapping(resized);
    for (const k of ['sx', 'sy', 'x', 'y'] as const) close(old[k], next[k]);
    assert.equal(resized.elements[0]!.attributes.fill, 'navy');
    const scale = drawingScale(resized, 'mm');
    close(scale.display('width', resized.viewBox.width), 85);
    close(drawingScale(resized, 'pt').display('height', resized.viewBox.height), 120 * 72 / 25.4);
    close(scale.local('x', scale.display('x', 30)), 30);
  }
});
test('artboard rejects invalid, locked and excessive dimensions', () => {
  for (const width of [0, -1, NaN, Infinity, 17000, 5000])
    assert.throws(() => resizeVectorArtboard(svg(rect), { width, height: 4000 }));
  assert.throws(() => resizeVectorArtboard(svg('<g data-omi-vector-locked="true">' + rect + '</g>'), { width: 100, height: 50 }));
});
test('ruler labels and ticks stay aligned with the sheet at different zoom and scroll positions', () => {
  assert.deepEqual(rulerTicks(200, 2000, -500, 300).filter(tick => tick.label).map(t => t.label), ['50', '60', '70', '80']);
  assert.ok(rulerTicks(200, 4000, -1000, 300).some(t => t.at === 100 && t.label === '55'));
  assert.equal(rulerTicks(1, 0, 0, 50).length, 0);
});
test('a square physical grid uses separate snap distances under nonuniform viewBox scaling', () => {
  const view = inspectVectorDocument(svg(rect, 'width="200" height="100" viewBox="0 0 100 100" preserveAspectRatio="none"'));
  const paper = drawingScale(view, 'px');
  const grid = { spacing: paper.local('width', 10), spacingY: paper.local('height', 10), origin: { x: 0, y: 0 } };
  const context = { enabled: true, tolerancePx: 3, scaleX: 2, scaleY: 1, grid };
  assert.deepEqual(snapVectorPoint({ x: 6, y: 8 }, context).point, { x: 5, y: 10 });
  assert.throws(() => snapVectorPoint({ x: 6, y: 8 }, { ...context, grid: { ...grid, spacingY: 0 } }));
});
test('clipboard preserves visual order, inherited colours, physical size and active layer placement', () => {
  const source = svg('<style>.a{fill:#151515}</style><g transform="translate(6 4)" class="a">' + rect +
    '<path id="p" d="M3 8L10 15"/></g><text id="omit">private unrelated caption</text>');
  const part = copyVectorObjects(source, ['p', 'a']);
  assert.doesNotMatch(part, /private|<style/);
  const target = svg('<g id="layer" data-omi-vector-layer="true" transform="translate(-10 7) scale(2)"/>',
    'width="400" height="200" viewBox="10 10 200 100"');
  const pasted = pasteVectorObjects(target, part, 'layer');
  const view = inspectVectorDocument(pasted.svg), info = view.elements[1]!;
  assert.equal(info.id, pasted.ids[0]); assert.equal(info.tag, 'rect'); assert.equal(info.parentId, 'layer');
  assert.equal(info.attributes.fill, '#151515');
  const scale = drawingScale(view, 'px');
  close(scale.display('width', info.bounds.width), 15); close(scale.display('x', info.bounds.x), 36);
  close(scale.display('y', info.bounds.y), 16);
});
test('shared gradients, clip paths and masks transfer once with independent local references on each paste', () => {
  const source = svg('<defs><linearGradient id="base"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>' +
    '<linearGradient id="paint" href="#base"/><mask id="m"><rect width="100" height="100" fill="white"/></mask>' +
    '<clipPath id="c"><circle r="50"/></clipPath></defs>' +
    '<g id="g" fill="url(#paint)" mask="url(#m)" clip-path="url(#c)">' + rect + '<circle id="b" fill="url(#paint)" r="4"/></g>');
  const part = copyVectorObjects(source, ['a', 'g']);
  const one = pasteVectorObjects(source, part, null), two = pasteVectorObjects(one.svg, part, null);
  const doc = new DOMParser().parseFromString(two.svg, 'image/svg+xml');
  assert.notEqual(one.ids[0], two.ids[0]); assert.equal(one.ids.length, 1);
  assert.equal(doc.getElementsByTagName('linearGradient').length, 6);
  for (const id of [one.ids[0]!, two.ids[0]!]) {
    const group = doc.getElementById(id)!;
    for (const attr of ['mask', 'clip-path', 'fill']) {
      const ref = group.getAttribute(attr)!.slice(5, -1);
      assert.match(ref, /-copy-/); assert.ok(doc.getElementById(ref));
      if (attr === 'fill') assert.match(doc.getElementById(ref)!.getAttribute('href')!, /^#base-copy-/);
    }
  }
});
test('clipboard rejects active content, indirect clipping loss and protected layers', () => {
  const part = copyVectorObjects(svg(rect), ['a']);
  assert.throws(() => pasteVectorObjects(svg(''), svg('<script>alert(1)</script>'), null));
  assert.throws(() => copyVectorObjects(svg('<g opacity=".5">' + rect + '</g>'), ['a']));
  assert.throws(() => copyVectorObjects(svg('<g data-omi-vector-locked="true">' + rect + '</g>'), ['a']));
  assert.throws(() => pasteVectorObjects(svg('<g id="l" data-omi-vector-layer="true" data-omi-vector-locked="true"/>'), part, 'l'));
});

test('clipboard resolves relative shape geometry and stylesheet gradient stops without exporting CSS', () => {
  const part = copyVectorObjects(svg('<style>.red{stop-color:#cc2211;stop-opacity:.5}</style>' +
    '<defs><linearGradient id="p"><stop offset="0" class="red"/><stop offset="1" stop-color="navy"/></linearGradient></defs>' +
    '<rect x="10%" width="25%" height="30%" id="r" fill="url(#p)"/>'), ['r']);
  const next = pasteVectorObjects(svg('', 'width="800" height="600"'), part, null);
  const rect = inspectVectorDocument(next.svg).elements[0]!;
  assert.equal(rect.bounds.width, 50); assert.equal(rect.bounds.x, 20); assert.equal(rect.bounds.height, 30);
  assert.match(next.svg, /stop-color:#cc2211 !important/);
  assert.match(next.svg, /stop-opacity:.5 !important/);
  assert.doesNotMatch(next.svg, /<style/);
});

test('selected forward clone references are remapped without duplicating their selected source', () => {
  const part = copyVectorObjects(svg('<use href="#a" id="u"/>' + rect), ['u', 'a']);
  const next = pasteVectorObjects(svg(rect), part, null);
  assert.equal(next.ids.length, 2);
  assert.equal(inspectVectorDocument(next.svg).elements.find(e => e.id === next.ids[0])!.attributes.href, '#' + next.ids[1]);
});

test('only explicit opaque RGB colors become inventory swatches', () => {
  assert.equal(solidRgb(' #AbC '), '#aabbcc');
  assert.equal(solidRgb('rgb(31, 97, 255)'), '#1f61ff');
  for (const paint of [undefined, 'url(#paint)', 'none', '#0000', '#123456ff', 'rgb(256,0,0)', 'red;display:none']) {
    assert.equal(solidRgb(paint), undefined);
  }
});

test('named publication swatches validate atomically, preserve foreign versions and compare by value', () => {
  const item = { name: 'Árvíz', rgb: '#AC1234' };
  const read = (items: unknown, version = 1) => readSwatches({ extensions: { [SWATCHES_KEY]: { version, items } } });
  assert.deepEqual(readSwatches({}), []);
  assert.equal(read([item], 2), null);
  assert.equal(readSwatches({ extensions: { [SWATCHES_KEY]: { version: 1, items: [], extra: 'preserve' } } }), null);
  const items = read([item])!;
  assert.deepEqual(items, [{ name: 'Árvíz', rgb: '#ac1234' }]);
  assert.equal(item.rgb, '#AC1234');
  assert.ok(sameSwatches(items, read([item])));
  assert.ok(!sameSwatches(items, read([{ ...item, name: 'Cover' }])));
  assert.ok(!sameSwatches(null, []));
  for (const bad of [null, { name: ' ', rgb: '#112233' }, { name: 'Missing' }, { ...item, name: 'Other' },
    { name: 'Bad\nname', rgb: '#010203' }, { name: 'Test', rgb: 'url(#ink)' },
    { name: 'árvíz'.normalize('NFD'), rgb: '#000000' }, { name: 'Long'.repeat(20), rgb: '#001122' }]) {
    assert.equal(read([item, bad]), null);
  }
  const full = Array.from({ length: SWATCH_LIMIT }, (_, n) => ({ name: String(n), rgb: '#' + n.toString(16).padStart(6, '0') }));
  assert.ok(validSwatches(full));
  assert.ok(!validSwatches([...full, item]));
});

test('solid paint edits a selection together while protecting locked objects and existing alpha', () => {
  const second = '<circle id="b" cx="70" cy="50" r="20" fill-opacity="0.5"/>';
  const paint = { type: 'paint' as const, ids: ['a', 'b'], channel: 'fill' as const, rgb: '#345abc' };
  const source = svg(rect + second);
  const target = inspectVectorDocument(applyVectorDocumentEdit(source, paint));
  assert.deepEqual(target.elements.map(item => item.attributes.fill), ['#345abc', '#345abc']);
  assert.equal(target.elements[1]!.attributes['fill-opacity'], '0.5');
  const locked = applyVectorDocumentEdit(source, { type: 'lock', id: 'b', locked: true });
  assert.throws(() => applyVectorDocumentEdit(locked, paint));
  assert.throws(() => applyVectorDocumentEdit(source, { ...paint, ids: ['a'], rgb: 'url(#ref)' }));
});

test('six native shapes respect the physical page and active layer, remain adjustable, then detach on node editing', () => {
  const source = svg('<g id="layer" data-omi-vector-layer="true" transform="translate(21,5) scale(2)"/>',
    'width="300" height="100" viewBox="0 0 100 100" preserveAspectRatio="none"');
  for (const kind of shapeKinds) {
    const settings = { ...defaultShape, kind, sides: 7 };
    const artwork = applyVectorDocumentEdit(source, { type: 'add', kind: 'shape', settings, parentId: 'layer' });
    const view = inspectVectorDocument(artwork);
    const item = view.elements[1]!;
    const shape = readShape(item.attributes)!;
    assert.equal(item.parentId, 'layer');
    assert.equal(shape.kind, kind);
    assert.deepEqual(item.matrix, [1, 0, 0, 1, 0, 0]);
    close(shape.box.width * 3, shape.box.height);
    if (kind === 'star') assert.equal(item.path!.length, 15);
    if (kind === 'arc') assert.equal(item.attributes.fill, 'none');
    if (kind === 'ring') assert.deepEqual(item.path!.filter(p => p.command === 'A').map(p => p.sweep), [1, 1, 0, 0]);
    const id = item.id;
    const updated = applyVectorDocumentEdit(artwork, { type: 'reshape', id, settings: { ...settings, sides: 8, inner: 65, corner: 50, sweep: 265 } });
    assert.notEqual(inspectVectorDocument(updated).elements[1]!.attributes.d, item.attributes.d);
    const moved = applyVectorDocumentEdit(updated, { type: 'path-node', id, index: 0, point: 'end', x: 7, y: 9 });
    assert.equal(readShape(inspectVectorDocument(moved).elements[1]!.attributes), undefined);
    assert.throws(() => applyVectorDocumentEdit(moved, { type: 'reshape', id, settings }));
  }
});

test('out-of-range shape parameters and locked destination layers are rejected', () => {
  const box = { x: 0, y: 0, width: 100, height: 100 };
  for (const changes of [{ sides: 65 }, { sides: 2.5 }, { inner: 0 }, { corner: -1 }, { sweep: Infinity }, { angle: NaN }]) {
    assert.throws(() => shapePathData({ ...defaultShape, box, ...changes }));
  }
  assert.throws(() => applyVectorDocumentEdit(svg('<g id="g" data-omi-vector-locked="true"/>'),
    { type: 'add', kind: 'shape', settings: defaultShape, parentId: 'g' }));
});

test('arrow ends use independent stroke-scaled markers, shared safely across copies and recoloured on demand', () => {
  const source = svg('<line id="a" x1="20" y1="30" x2="150" y2="30" stroke="#abc" stroke-opacity="0.6"/>');
  const settings = { start: 'open', end: 'triangle', size: 6 } as const;
  const marked = applyVectorDocumentEdit(source, { type: 'arrows', id: 'a', settings });
  assert.equal(inspectVectorDocument(marked).svg, marked);
  const markedAgain = applyVectorDocumentEdit(marked, { type: 'arrows', id: 'a', settings });
  assert.equal((markedAgain.match(/<marker /g) ?? []).length, 2);
  assert.match(marked, /markerUnits="strokeWidth"/);
  assert.match(marked, /orient="auto"/);
  assert.match(marked, /opacity="0.6"/);
  const duplicated = applyVectorDocumentEdit(marked, { type: 'duplicate', ids: ['a'] });
  const recoloured = applyVectorDocumentEdit(duplicated, { type: 'paint', ids: ['a'], channel: 'stroke', rgb: '#721a3b' });
  const [a, b] = inspectVectorDocument(recoloured).elements;
  assert.equal(a!.arrows?.start?.kind, 'open');
  assert.equal(b!.arrows?.end?.kind, 'triangle');
  assert.notEqual(a!.attributes['marker-end'], b!.attributes['marker-end']);
  const pasted = pasteVectorObjects(svg(''), copyVectorObjects(recoloured, ['a']), null);
  const copy = inspectVectorDocument(pasted.svg).elements[0]!;
  assert.deepEqual(copy.arrows, a!.arrows);
  assert.match(pasted.svg, /#721a3b/);
  const cleared = applyVectorDocumentEdit(recoloured, { type: 'arrows', id: 'a', settings: { ...settings, start: 'none', end: 'none' } });
  assert.equal((cleared.match(/<marker /g) ?? []).length, 2);
  assert.doesNotMatch(cleared, /#721a3b 0.6/);
  assert.equal(inspectVectorDocument(cleared).elements[0]!.attributes['marker-end'], 'none');
  assert.equal(inspectVectorDocument(cleared).elements[1]!.attributes['marker-end'], b!.attributes['marker-end']);
});

test('an imported marker stays intact, including when another endpoint changes', () => {
  const source = svg('<defs><marker id="m"><circle cx="2" cy="2" r="2"/></marker></defs>' +
    '<path id="a" d="M1 1L30 30" stroke="#654321" marker-start="url(#m)"/>');
  const settings = { start: 'keep', end: 'diamond', size: 7 } as const;
  const draft = applyVectorDocumentEdit(source, { type: 'arrows', id: 'a', settings });
  assert.match(draft, /<marker id="m"><circle/);
  assert.equal(inspectVectorDocument(draft).elements[0]!.attributes['marker-start'], 'url(#m)');
  const locked = applyVectorDocumentEdit(draft, { type: 'lock', id: 'a', locked: true });
  assert.throws(() => applyVectorDocumentEdit(locked, { type: 'arrows', id: 'a', settings }));
  assert.throws(() => applyVectorDocumentEdit(source, { type: 'arrows', id: 'a', settings: { ...settings, size: 31 } }));
});

test('simplification is measured in page pixels, keeps curves and arcs, and separates closed counters', () => {
  const view = inspectVectorDocument(svg('<path id="a" transform="scale(2)" d="M0 0 L2 .2 L4 0 Q7 8 10 0 A3 3 0 0 1 16 0 L17 0 L18 0 M2 2 L3 2 L4 2 L4 4 L2 4 Z"/>',
    'width="200" height="300" viewBox="0 0 100 100" preserveAspectRatio="none"'));
  const item = view.elements[0]!;
  const fine = simplifyVectorPath(view, item, 1), rough = simplifyVectorPath(view, item, 1.3);
  assert.equal(fine.before, 12);
  assert.equal(fine.after, 10);
  assert.equal(rough.after, 9);
  assert.deepEqual(rough.segments.filter(segment => ['M','Q','A','Z'].includes(segment.command)),
    item.path!.filter(segment => ['M','Q','A','Z'].includes(segment.command)));
  const tiny = inspectVectorDocument(svg('<path id="a" d="M0 0L1 0L1 1L0 1Z M.4 .4L.4 .5L.5 .5Z"/>'));
  assert.equal(simplifyVectorPath(tiny, tiny.elements[0]!, 100).after, 7);
  assert.throws(() => simplifyVectorPath(view, item, NaN));
});

test('simplification keeps reversals and marker tangents, and bounds work on a long polyline', () => {
  const many = Array.from({ length: 10000 }, (_, i) => i + ',0').join(' ');
  const view = inspectVectorDocument(svg('<polyline id="a" points="' + many + '"/>'));
  const item = view.elements[0]!;
  assert.equal(simplifyVectorPath(view, item, .25).after, 2);
  const marked = { ...item, attributes: { ...item.attributes, 'marker-start': 'url(#a)', 'marker-end': 'url(#b)' } };
  assert.equal(simplifyVectorPath(view, marked, .25).after, 4);
  assert.throws(() => simplifyVectorPath(view, { ...item, locked: true }, .5));
  const reversed = inspectVectorDocument(svg('<path id="a" d="M0 0 L5 0 L1 0 L8 0"/>'));
  assert.equal(simplifyVectorPath(reversed, reversed.elements[0]!, 1).after, 4);
});

const shadow = { x: 7, y: -4, blur: 2, opacity: .64, color: '#2c3742' };
const effects = { filter: { blur: 1.5, shadow }, blend: 'multiply' as const };
const withEffects = (body: string) => applyVectorDocumentEdit(svg(body), { type: 'effects', id: 'a', settings: effects });

test('native blur and drop shadow are ordered, independent of geometry, and portable across drawings', () => {
  const drawing = withEffects('<g transform="scale(2 1.5)">' + rect + '</g>');
  const item = inspectVectorDocument(drawing).elements.find(el => el.id === 'a')!;
  assert.deepEqual(item.effects, effects.filter);
  assert.equal(item.attributes['mix-blend-mode'], 'multiply');
  assert.match(drawing, /<feGaussianBlur[^>]*stdDeviation="1.5".*<feDropShadow[^>]*dx="7" dy="-4"/);
  assert.deepEqual(item.bounds, { x: 60, y: 18, width: 30, height: 15 });
  const pasted = pasteVectorObjects(withEffects(rect), copyVectorObjects(drawing, ['a']), null);
  const items = inspectVectorDocument(pasted.svg).elements;
  assert.equal(items.length, 2);
  assert.notEqual(items[0]!.attributes.filter, items[1]!.attributes.filter);
  assert.deepEqual(items[1]!.effects, effects.filter);
  assert.equal(items[1]!.attributes['mix-blend-mode'], 'multiply');
  assert.deepEqual(items[1]!.bounds, item.bounds);
  const line = withEffects('<line id="a" x1="20" y1="50" x2="130" y2="50" stroke="blue" stroke-width="2"/>');
  assert.match(line, /filterUnits="userSpaceOnUse"/);
  const large = withEffects('<rect id="a" width="160" height="90"/>');
  assert.match(large, /filterUnits="objectBoundingBox"/);
});

test('shared filters split on write and only unreferenced editor definitions are reclaimed', () => {
  const copy = applyVectorDocumentEdit(withEffects(rect), { type: 'duplicate', ids: ['a'] });
  const second = inspectVectorDocument(copy).elements[1]!;
  const locked = applyVectorDocumentEdit(copy, { type: 'lock', id: second.id, locked: true });
  const update = (source: string, blur: number) =>
    applyVectorDocumentEdit(source, { type: 'effects', id: 'a', settings: { filter: { blur } } });
  let changed = locked;
  for (let i = 1; i < 36; i++) changed = update(changed, i / 10);
  assert.equal(changed.match(/<filter /g)?.length, 2);
  assert.deepEqual(inspectVectorDocument(changed).elements[1]!.effects, effects.filter);
  assert.throws(() => applyVectorDocumentEdit(changed, { type: 'effects', id: second.id, settings: effects }));
  const cleared = update(changed, 0);
  assert.equal(cleared.match(/<filter /g)?.length, 1);
  const unlocked = applyVectorDocumentEdit(cleared, { type: 'lock', id: second.id, locked: false });
  const removed = applyVectorDocumentEdit(unlocked, { type: 'delete', ids: [second.id] });
  assert.doesNotMatch(removed, /<filter |data-omi-effects/);
});

test('imported single filters can be read and replaced without modifying CSS or other references', () => {
  const original = '<filter id="soft"><feGaussianBlur stdDeviation="3"/></filter>';
  const styles = '<style>rect{filter:url(#soft) !important;mix-blend-mode:screen !important}</style>';
  const drawing = svg('<defs>' + original + '</defs>' + styles + rect + rect.replace('id="a"', 'id="b"'));
  const items = (value: string) => inspectVectorDocument(value).elements;
  assert.deepEqual(items(drawing)[0]!.effects, { blur: 3 });
  const edited = applyVectorDocumentEdit(drawing, { type: 'effects', id: 'a', settings: effects });
  assert.ok(edited.includes(original) && edited.includes(styles));
  assert.deepEqual(items(edited)[0]!.effects, effects.filter);
  assert.equal(items(edited)[0]!.attributes['mix-blend-mode'], 'multiply');
  assert.deepEqual(items(edited)[1]!.effects, { blur: 3 });
  assert.equal(items(edited)[1]!.attributes['mix-blend-mode'], 'screen');
  for (const primitive of ['<feGaussianBlur stdDeviation="1 3"/>', '<feGaussianBlur in="SourceAlpha" stdDeviation="2"/>',
    '<feOffset dx="2"/>', '<feDropShadow/><feGaussianBlur stdDeviation="1"/>']) {
    const complex = drawing.replace(original, '<filter id="soft">' + primitive + '</filter>');
    assert.equal(items(complex)[0]!.effects, undefined);
    const blend = applyVectorDocumentEdit(complex, { type: 'effects', id: 'a', settings: { blend: 'overlay' } });
    assert.ok(blend.includes(primitive));
    assert.equal(items(blend)[0]!.attributes.filter, 'url(#soft)');
  }
});

test('group isolation cannot be lost through ungroup, layer moves or copying only a child', () => {
  const layer = svg('<g id="layer" data-omi-vector-layer="true">' + rect + '</g>');
  const isolated = applyVectorDocumentEdit(layer, { type: 'effects', id: 'layer', settings: { isolate: true } });
  assert.equal(inspectVectorDocument(isolated).elements[0]!.attributes.isolation, 'isolate');
  assert.throws(() => applyVectorDocumentEdit(isolated, { type: 'ungroup', id: 'layer' }));
  assert.throws(() => applyVectorDocumentEdit(isolated, { type: 'move-to-layer', ids: ['a'], layerId: null }));
  assert.throws(() => copyVectorObjects(isolated, ['a']));
  assert.match(copyVectorObjects(isolated, ['layer']), /isolation:isolate/);
  const locked = applyVectorDocumentEdit(layer, { type: 'lock', id: 'a', locked: true });
  assert.throws(() => applyVectorDocumentEdit(locked, { type: 'effects', id: 'layer', settings: effects }));
  for (const body of ['<g visibility="hidden">' + rect + '</g>', '<g data-omi-vector-locked="true">' + rect + '</g>',
    rect + '<use href="#a" data-omi-vector-locked="true"/>']) assert.throws(() => withEffects(body));
});

test('effects reject invalid modes, malformed shadows, nonfinite input and excess filter work', () => {
  for (const setting of [{ blend: 'multiply;opacity:0' }, { isolate: 'yes' }, { filter: { blur: 129 } },
    { filter: { blur: -1 } }, { filter: { blur: NaN } }, { filter: { blur: 1, shadow: null } },
    ...[{ opacity: 1.1 }, { blur: -2 }, { color: 'url(#a)' }, { x: Infinity }, { y: 10001 }].map(patch =>
      ({ filter: { blur: 0, shadow: { ...shadow, ...patch } } }))]) {
    assert.throws(() => applyVectorDocumentEdit(svg(rect), { type: 'effects', id: 'a', settings: setting as typeof effects }));
  }
  for (const declaration of ['mix-blend-mode:url(#a)', 'mix-blend-mode:arbitrary', 'isolation:all'])
    assert.throws(() => inspectVectorDocument(svg('<rect id="a" style="' + declaration + '"/>')));
  assert.throws(() => applyVectorDocumentEdit(svg(rect, 'width="100" height="100"'), {
    type: 'effects', id: 'a', settings: { filter: { blur: 128, shadow } },
  }), /filter region/);
});

test('align to the physical sheet through a letterboxed viewBox and a transformed parent', () => {
  const drawing = svg('<g transform="translate(30 20) scale(2)">' + rect + '</g>',
    'width="300" height="100" viewBox="0 0 100 100"');
  const moved = applyVectorDocumentEdit(drawing, { type: 'arrange', ids: ['a'],
    rule: { reference: 'artboard', action: 'align', axis: 'x', fraction: 0 } });
  assert.deepEqual(inspectVectorDocument(moved).elements.find(el => el.id === 'a')!.bounds,
    { x: -100, y: 44, width: 30, height: 20 });
});

const row = svg('<rect id="a" width="10" height="10"/><rect id="b" x="30" y="2" width="30" height="10"/>' +
  '<rect id="c" x="100" y="5" width="20" height="10"/>');
test('edge spacing accounts for mixed widths, key position, centre distribution and physical edges', () => {
  const ids = ['c', 'a', 'b'];
  const arrange = (rule: import('../src/services/vectorArrangement.ts').Arrangement) =>
    inspectVectorDocument(applyVectorDocumentEdit(row, { type: 'arrange', ids, rule })).elements.map(item => item.bounds[rule.axis]);
  assert.deepEqual(arrange({ reference: 'selection', axis: 'x', action: 'gaps' }), [0, 40, 100]);
  assert.deepEqual(arrange({ reference: 'selection', axis: 'x', action: 'centres' }), [0, 42.5, 100]);
  assert.deepEqual(arrange({ reference: 'artboard', axis: 'x', action: 'gaps' }), [0, 80, 180]);
  assert.deepEqual(arrange({ reference: 'key', key: 'b', axis: 'x', action: 'gaps', gap: 5 }), [15, 30, 65]);
  assert.deepEqual(arrange({ reference: 'key', key: 'b', axis: 'y', action: 'align', fraction: 1 }), [2, 2, 2]);
  assert.throws(() => arrange({ reference: 'key', key: 'b', axis: 'x', action: 'gaps' }));
  assert.throws(() => arrange({ reference: 'selection', axis: 'y', action: 'gaps' }));
  assert.throws(() => arrange({ reference: 'artboard', axis: 'x', action: 'gaps', gap: -1 }));
  for (const attr of ['data-omi-vector-locked="true"', 'display="none"'])
    assert.throws(() => applyVectorDocumentEdit(row.replace('id="c"', 'id="c" ' + attr), {
      type: 'arrange', ids, rule: { reference: 'selection', axis: 'x', action: 'align', fraction: 0 } }));
});

test('smart gaps extend a row on both sides, honour zoom, manual guides and excluded objects', () => {
  const objects = inspectVectorDocument(row.replace('</svg>', '<rect x="70" width="8" height="10" display="none"/>' +
    '<rect x="65" width="8" height="10" data-omi-vector-locked="true"/></svg>')).elements;
  const targets = collectVectorSnapTargets(objects, { excludeIds: ['c'], spacing: true, bounds: false, nodes: false });
  assert.equal(targets.boxes?.length, 2);
  const context = { targets, enabled: true, tolerancePx: 5, scaleX: 2, scaleY: 2 };
  const box = objects.find(o => o.id === 'c')!.bounds;
  const delta = { x: -18, y: 0 };
  const right = snapVectorTranslation(box, delta, context);
  assert.equal(right.delta.x, -20);
  assert.deepEqual(right.indicators, [{ kind: 'gap', axis: 'x', cross: 7.5, length: 20, starts: [10, 60] }]);
  assert.equal(snapVectorTranslation(box, { x: -139, y: 0 }, context).delta.x, -140);
  assert.equal(snapVectorTranslation(box, delta, { ...context, scaleX: 3 }).delta.x, delta.x);
  assert.equal(snapVectorTranslation(box, delta, { ...context, bypass: true }).indicators.length, 0);
  assert.equal(snapVectorTranslation(box, { ...delta, y: 15 }, context).indicators.length, 0);
  assert.equal(snapVectorTranslation(box, delta, { ...context, guides: [{ id: 'm', axis: 'x', position: 84 }] }).delta.x, -16);
});

function libraryFixture() {
  const source = svg('<defs><linearGradient id="tint"><stop stop-color="#f30"/></linearGradient></defs>' +
    '<style>.logo{fill:#111999}</style><g transform="translate(4 5) scale(2)" class="logo">' + rect + '</g>' +
    '<g id="layer" data-omi-vector-layer="true" transform="translate(23 4) scale(2)"/>' +
    '<rect id="b" fill="url(#tint)" width="100" height="60"/><rect id="c" width="50" height="50" fill="#809080"/>');
  const saved = applyVectorDocumentEdit(source, { type: 'symbol-save', ids: ['a'], name: 'Folyóirat' });
  const symbol = inspectVectorDocument(saved).symbols[0]!.id;
  return { saved, symbol, tile: { symbol, width: 30, gapX: 4, gapY: 2, angle: -20, x: -2, y: 5 } };
}

test('library snapshot retains inherited paint and placement across layers and detachment', () => {
  const { saved, symbol } = libraryFixture();
  const removed = applyVectorDocumentEdit(saved, { type: 'delete', ids: ['a'] });
  const renamed = applyVectorDocumentEdit(removed, { type: 'symbol-rename', symbol, name: 'Fejléc' });
  const placed = applyVectorDocumentEdit(renamed, { type: 'symbol-place', parentId: 'layer', symbol });
  const view = inspectVectorDocument(placed);
  const instance = view.elements.find(el => el.symbolId === symbol)!;
  assert.equal(view.symbols[0]!.name, 'Fejléc');
  assert.equal(instance.parentId, 'layer');
  assert.deepEqual(instance.bounds, { x: 85, y: 40, width: 30, height: 20 });
  assert.throws(() => applyVectorDocumentEdit(placed, { type: 'symbol-delete', symbol }));
  const detached = applyVectorDocumentEdit(placed, { type: 'symbol-detach', id: instance.id });
  const final = inspectVectorDocument(applyVectorDocumentEdit(detached, { type: 'symbol-delete', symbol }));
  assert.equal(final.symbols.length, 0);
  const part = final.elements.find(el => el.parentId === instance.id)!;
  assert.equal(part.attributes.fill, '#111999');
  assert.deepEqual(part.bounds, instance.bounds);
});

test('locked direct and indirect clients protect the master and cycles cannot be created', () => {
  const { saved, symbol, tile } = libraryFixture();
  const linked = applyVectorDocumentEdit(saved, { type: 'symbol-place', symbol });
  const id = inspectVectorDocument(linked).elements.find(el => el.symbolId === symbol)!.id;
  const pattern = applyVectorDocumentEdit(linked, { type: 'pattern', tile, id: 'b' });
  for (const client of [id, 'b']) {
    const locked = applyVectorDocumentEdit(pattern, { type: 'lock', id: client, locked: true });
    assert.throws(() => applyVectorDocumentEdit(locked, { type: 'symbol-save', replace: symbol, name: 'Logo', ids: ['c'] }));
    assert.throws(() => applyVectorDocumentEdit(pattern, { type: 'symbol-save', replace: symbol, name: 'Logo', ids: [client] }));
  }
  assert.throws(() => applyVectorDocumentEdit(saved, { type: 'symbol-save', name: ' ', ids: ['a'] }));
});

test('pattern edits stay local and restore prior gradients even across clipboard ID collisions', () => {
  const { saved, tile, symbol } = libraryFixture();
  const first = applyVectorDocumentEdit(saved, { type: 'pattern', id: 'b', tile });
  const both = applyVectorDocumentEdit(first, { type: 'pattern', id: 'c', tile });
  const edited = applyVectorDocumentEdit(both, { type: 'pattern', id: 'b', tile: { ...tile, gapX: 13 } });
  assert.equal(new DOMParser().parseFromString(edited, 'image/svg+xml').getElementsByTagName('pattern').length, 2);
  assert.deepEqual(inspectVectorDocument(edited).elements.find(el => el.id === 'c')!.tile, tile);
  const pasted = pasteVectorObjects(first, copyVectorObjects(edited, ['b']), null);
  const copy = inspectVectorDocument(pasted.svg).elements.find(el => el.tile?.gapX === 13)!;
  assert.notEqual(copy.tile!.symbol, symbol);
  assert.ok(inspectVectorDocument(pasted.svg).symbols.some(entry => entry.id === copy.tile!.symbol));
  const restored = applyVectorDocumentEdit(pasted.svg, { type: 'pattern', id: copy.id, tile: null });
  assert.match(inspectVectorDocument(restored).elements.find(el => el.id === copy.id)!.attributes.fill!, /^url\(#tint-copy-\d+\)$/);
  assert.throws(() => applyVectorDocumentEdit(first, { type: 'symbol-delete', symbol }));
  const plain = applyVectorDocumentEdit(first, { type: 'paint', ids: ['b'], channel: 'fill', rgb: '#448844' });
  assert.doesNotMatch(plain, /data-omi-before-pattern|<pattern/);
  assert.equal(inspectVectorDocument(plain).symbols[0]!.referenced, false);
  for (const width of [0, -1, NaN, 1e-8])
    assert.throws(() => applyVectorDocumentEdit(saved, { type: 'pattern', id: 'b', tile: { ...tile, width, gapX: 0, gapY: 0 } }));
});

test('imported top-level symbols with viewBox are insertable but their definition remains intact', () => {
  const drawing = svg('<defs><symbol id="mark" viewBox="0 0 18 10"><path d="M1 1L12 8"/></symbol>' +
    '<symbol id="noBox"><circle r="2"/></symbol></defs>' + rect);
  const placed = applyVectorDocumentEdit(drawing, { type: 'symbol-place', symbol: 'mark' });
  const view = inspectVectorDocument(placed);
  assert.equal(view.symbols.length, 1);
  assert.equal(view.symbols[0]!.managed, false);
  assert.throws(() => applyVectorDocumentEdit(placed, { type: 'symbol-rename', symbol: 'mark', name: 'Updated' }));
  assert.throws(() => applyVectorDocumentEdit(placed, { type: 'symbol-detach', id: view.elements.find(el => el.symbolId)!.id }));
});

test('switching a patterned fill to a gradient releases unused tiles without affecting stroke or shared fills', () => {
  const { saved, tile, symbol } = libraryFixture();
  const first = applyVectorDocumentEdit(saved, { type: 'pattern', id: 'b', tile });
  const stroke = applyVectorDefinitionEdit(first, { type: 'gradient', ids: ['b'], paint: 'stroke', gradient: defaultVectorGradient() });
  assert.deepEqual(inspectVectorDocument(stroke).elements.find(item => item.id === 'b')!.tile, tile);
  const updated = applyVectorDefinitionEdit(stroke, { type: 'gradient', ids: ['b'], paint: 'fill', gradient: defaultVectorGradient() });
  assert.doesNotMatch(updated, /data-omi-before-pattern|<pattern/);
  const clean = applyVectorDocumentEdit(updated, { type: 'symbol-delete', symbol });
  assert.equal(inspectVectorDocument(clean).symbols.length, 0);
  const shared = applyVectorDocumentEdit(first, { type: 'duplicate', ids: ['b'] });
  const changed = applyVectorDefinitionEdit(shared, { type: 'gradient', ids: ['b'], paint: 'fill', gradient: defaultVectorGradient() });
  assert.deepEqual(inspectVectorDocument(changed).elements.filter(item => item.tile).map(item => item.tile), [tile]);
  assert.throws(() => applyVectorDocumentEdit(changed, { type: 'symbol-delete', symbol }));
});

test('select all skips hidden and locked descendants without moving their parents', () => {
  const view = inspectVectorDocument(svg('<g id="mixed">' + rect +
    '<rect width="15" height="10" data-omi-vector-locked="true"/></g>' +
    '<g id="hidden"><circle id="b" r="10"/><circle display="none" r="5"/></g>' +
    '<g id="free"><circle id="c" r="10"/></g>'));
  assert.deepEqual(vectorMarqueeSelection(view.elements), ['a', 'b', 'free']);
});

test('two-axis skew preserves area and the world-space pivot under transformed parents', () => {
  const source = svg('<g transform="translate(20 30) scale(2)">' + rect + '</g>');
  const command = { type: 'transform' as const, ids: ['a'], skewX: 45, skewY: 45, centerX: 95, centerY: 64 };
  const result = inspectVectorDocument(applyVectorDocumentEdit(source, command));
  const [a,b,c,d,e,f] = result.elements.find(item => item.id === 'a')!.matrix;
  close(a, 2); close(b, 2); close(c, 2); close(d, 4); close(a*d-b*c, 4);
  close(a*37.5+c*17+e, 95); close(b*37.5+d*17+f, 64);
  for (const skewX of [NaN, -86, 90, Infinity]) assert.throws(() => applyVectorDocumentEdit(source, { ...command, skewX }));
  assert.throws(() => applyVectorDocumentEdit(svg('<g data-omi-vector-locked="true">' + rect + '</g>'), command));
});
