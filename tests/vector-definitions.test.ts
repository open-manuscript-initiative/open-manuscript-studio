import assert from 'node:assert/strict';
import test from 'node:test';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import {
  applyVectorDefinitionEdit as edit, inspectVectorDefinitions as inspect, defaultVectorGradient, reverseVectorGradient,
  DEFAULT_VECTOR_MASK, type VectorGradient, type VectorDefinitionEdit,
} from '../src/services/vectorDefinitions.ts';
import {
  applyVectorDocumentEdit, inspectVectorDocument, multiplyVectorMatrices, parseVectorTransform, readVectorPath,
} from '../src/services/vectorDocumentEditing.ts';
import { inspectSvgImage, resolveSvgPresentations } from '../src/services/svgImageEditing.ts';
import { checkEffectCanvas, effectHandlePoint, moveEffectPoint, translatedEffectPath } from '../src/services/vectorEffectGeometry.ts';
import { changeGradientStop, gradientGeometry, gradientOffset, gradientSpace, moveGradientHandle } from '../src/services/vectorGradientGeometry.ts';
import { getVectorDefinitionsCopy } from '../src/i18n/vectorDefinitions.ts';

const svg = (body: string, root = '') => '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100" ' + root + '>' + body + '</svg>';
const doc = (source: string) => new DOMParser().parseFromString(source, 'image/svg+xml');
const node = (source: string, id: string) => Array.from(doc(source).getElementsByTagName('*')).find(element => element.getAttribute('id') === id)!;
const xml = (element: ReturnType<typeof node>) => new XMLSerializer().serializeToString(element);
const object = (source: string, id: string) => inspectVectorDocument(source).elements.find(element => element.id === id)!;
const paint = (source: string, id: string, name: string) => object(source, id).attributes[name];
const base = svg('<rect id="a" x="10" y="10" width="60" height="40" fill="#ff0000"/><rect id="b" x="100" y="20" width="50" height="30" fill="#00ff00"/>');
function sameMatrix(actual: number[], expected: number[]) {
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]!) < 1e-8, String(actual) + ' differs from ' + String(expected)));
}

test('managed path text selection follows its transformed curve and font size instead of the removed x/y position', () => {
  const source = svg('<path id="curve" d="M80 60L160 60" transform="translate(10 5)"/>' +
    '<text id="label" x="5" y="10" font-size="10" transform="translate(20 10)">Label</text>');
  const attached = edit(source, { type: 'text-path', id: 'label', pathId: 'curve', startOffset: 0, offsetUnit: 'percent', anchor: 'start' });
  const bounds = object(attached, 'label').bounds;
  assert.deepEqual(bounds, { x: 78, y: 53, width: 104, height: 24 });
  const moved = applyVectorDocumentEdit(attached, { type: 'transform', ids: ['label'], translateX: 15, translateY: 7 });
  assert.deepEqual(object(moved, 'label').bounds, { ...bounds, x: bounds.x + 15, y: bounds.y + 7 });
  const larger = applyVectorDocumentEdit(attached, { type: 'attributes', id: 'label', attributes: { 'font-size': 20 } });
  assert.equal(object(larger, 'label').bounds.height, 48);
  assert.ok(object(larger, 'label').bounds.x < bounds.x);
});

test('gradient assignment forks a shared definition and never changes a locked instance', () => {
  const source = svg('<defs><linearGradient id="shared"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>' +
    '<rect id="a" width="40" height="40" fill="url(#shared)"/><rect id="b" x="60" width="40" height="40" fill="url(#shared)" data-omi-vector-locked="true"/>');
  const gradient = defaultVectorGradient(), output = edit(source, { type: 'gradient', ids: ['a'], paint: 'fill', gradient });
  assert.notEqual(paint(output, 'a', 'fill'), 'url(#shared)');
  assert.equal(paint(output, 'b', 'fill'), 'url(#shared)');
  assert.equal(xml(node(output, 'shared')), xml(node(source, 'shared')));
  const current = inspect(output), assigned = current.gradients.find(item => item.id === current.objects.a!.fillGradient)!;
  assert.deepEqual(assigned.gradient, gradient);
  assert.throws(() => edit(output, { type: 'gradient', ids: ['b'], paint: 'stroke', gradient }), /locked|Unlock/);
});

test('radial geometry, transformed user-space gradients, opacity and CSS stop colors round-trip', () => {
  const gradient: VectorGradient = { ...defaultVectorGradient('radial'), kind: 'radial', units: 'userSpaceOnUse', spread: 'reflect',
    transform: 'translate(3 5) rotate(25)', cx: 40, cy: 20, r: 30, fx: 35, fy: 18, fr: 2,
    stops: [{ offset: 0, color: '#123456', opacity: .25 }, { offset: .4, color: 'rgb(20, 40, 60)', opacity: .75 }, { offset: 1, color: 'white', opacity: 1 }] };
  const output = edit(base, { type: 'gradient', ids: ['a'], paint: 'stroke', gradient });
  const definition = inspect(output).gradients[0]!.gradient!;
  assert.equal(definition.kind, 'radial'); assert.equal(definition.units, 'userSpaceOnUse'); assert.equal(definition.spread, 'reflect');
  assert.deepEqual(definition.stops, gradient.stops);
  sameMatrix(parseVectorTransform(definition.transform), parseVectorTransform(gradient.transform));
  const rendered = resolveSvgPresentations(new TextEncoder().encode(output));
  const appliedId = inspect(output).objects.a!.strokeGradient!;
  sameMatrix(parseVectorTransform(rendered[appliedId]!.transform!), parseVectorTransform(gradient.transform));
  assert.equal(paint(output, 'a', 'fill'), '#ff0000');
  const inherited = svg('<style>.cool { stop-color: #0000ff !important; stop-opacity: .5 }</style><defs>' +
    '<linearGradient id="original" x1="20%"><stop class="cool" offset="0"/><stop offset="1" stop-color="white"/></linearGradient>' +
    '<linearGradient id="derived" href="#original" x2="80%"/></defs><rect id="a" width="30" height="30" fill="url(#derived)"/>');
  const resolved = inspect(inherited).gradients.find(item => item.id === 'derived')!.gradient!;
  assert.equal(resolved.kind, 'linear');
  if (resolved.kind === 'linear') { assert.equal(resolved.x1, '20%'); assert.equal(resolved.x2, '80%'); }
  assert.deepEqual(resolved.stops[0], { offset: 0, color: '#0000ff', opacity: .5 });
  const applied = edit(inherited, { type: 'gradient', ids: ['a'], paint: 'fill', gradient: resolved });
  assert.equal(inspect(applied).gradients.find(item => item.id === inspect(applied).objects.a!.fillGradient)!.gradient!.stops[0]!.color, '#0000ff');
});

test('definition cleanup respects stylesheets and quoted retained metadata without accumulating edits', () => {
  let source = edit(base, { type: 'gradient', ids: ['a'], paint: 'fill', gradient: defaultVectorGradient() });
  const protectedId = inspect(source).objects.a!.fillGradient!, document = doc(source), root = document.documentElement!;
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = '.kept { fill: url("#' + protectedId + '") !important }'; root.appendChild(style);
  const b = Array.from(root.getElementsByTagName('*')).find(element => element.getAttribute('id') === 'b')!;
  b.setAttribute('class', 'kept'); b.setAttribute('data-omi-retained-href', JSON.stringify({ href: '#' + protectedId }));
  source = new XMLSerializer().serializeToString(document);
  for (let index = 0; index < 12; index++) {
    const gradient = defaultVectorGradient(); gradient.stops[0]!.color = index % 2 ? '#112233' : '#332211';
    source = edit(source, { type: 'gradient', ids: ['a'], paint: 'fill', gradient });
  }
  assert.ok(node(source, protectedId));
  assert.equal(paint(source, 'b', 'fill'), 'url("#' + protectedId + '")');
  assert.equal(doc(source).getElementsByTagName('linearGradient').length, 2);
});

test('gradient and mask inputs reject nonfinite, external, malformed, oversized and unordered data atomically', () => {
  for (const change of [
    { x1: Number.NaN }, { x2: Infinity }, { x1: 'url(https://outside.example)' },
    { transform: 'translate(Infinity)' }, { transform: 'url(#x)' },
    { stops: [{ offset: 0, color: 'url(https://outside.example)', opacity: 1 }, { offset: 1, color: 'blue', opacity: 1 }] },
    { stops: [{ offset: .8, color: 'red', opacity: 1 }, { offset: .2, color: 'blue', opacity: 1 }] },
    { stops: [{ offset: 0, color: 'red', opacity: NaN }, { offset: 1, color: 'blue', opacity: 1 }] },
    { stops: Array.from({ length: 33 }, (_, index) => ({ offset: index / 32, color: 'red', opacity: 1 })) },
  ]) {
    assert.throws(() => edit(base, { type: 'gradient', ids: ['a'], paint: 'fill',
      gradient: { ...defaultVectorGradient(), ...change } as VectorGradient }));
  }
  for (const settings of [{ ...DEFAULT_VECTOR_MASK, width: 0 }, { ...DEFAULT_VECTOR_MASK, x: Infinity }])
    assert.throws(() => edit(base, { type: 'mask', ids: ['a'], sourceId: 'b', settings }));
  assert.equal(paint(base, 'a', 'fill'), '#ff0000');
  assert.throws(() => edit(svg('<script>alert(1)</script><rect id="a" width="10" height="10"/>'),
    { type: 'gradient', ids: ['a'], paint: 'fill', gradient: defaultVectorGradient() }));
});

test('clipping copies transformed geometry into each target space and retains the editable source', () => {
  const source = svg('<style>clipPath { transform: scale(9) !important }</style>' +
    '<g transform="translate(15 8) rotate(20)"><rect id="source" x="5" y="8" width="30" height="20" fill-rule="evenodd"/></g>' +
    '<g transform="translate(80 10) scale(2 3)"><rect id="target" width="40" height="40" fill="blue"/></g>');
  const output = edit(source, { type: 'clip', ids: ['target'], sourceId: 'source' });
  assert.equal(node(output, 'source').localName, 'rect'); assert.equal(xml(node(output, 'source')), xml(node(source, 'source')));
  const clip = node(output, inspect(output).objects.target!.clip!.id), path = clip.getElementsByTagName('path')[0]!;
  assert.equal(clip.getAttribute('clipPathUnits'), 'userSpaceOnUse');
  sameMatrix(multiplyVectorMatrices(object(source, 'target').matrix, parseVectorTransform(path.getAttribute('transform')!)),
    object(source, 'source').matrix);
  assert.match(path.getAttribute('style')!, /clip-rule:evenodd/);
  assert.match(clip.getAttribute('style')!, /transform:none !important/);
  const released = edit(output, { type: 'release-clip', ids: ['target'] });
  assert.equal(paint(released, 'target', 'clip-path'), undefined);
  assert.equal(doc(released).getElementsByTagName('clipPath').length, 0);
});

test('reapplying and releasing clips restores the previous effect while retaining later paint edits', () => {
  const source = svg('<defs><clipPath id="old"><circle id="old-circle" r="30"/></clipPath></defs>' +
    '<rect id="source" width="60" height="40"/><rect id="target" width="80" height="80" style="fill:red;clip-path:url(#old) !important"/>');
  const original = xml(node(source, 'old'));
  let output = edit(source, { type: 'clip', ids: ['target'], sourceId: 'source' });
  output = applyVectorDocumentEdit(output, { type: 'attributes', id: 'target', attributes: { fill: '#00ff00' } });
  output = applyVectorDocumentEdit(output, { type: 'transform', ids: ['source'], translateX: 4 });
  output = edit(output, { type: 'clip', ids: ['target'], sourceId: 'source' });
  assert.equal(doc(output).getElementsByTagName('clipPath').length, 2);
  const released = edit(output, { type: 'release-clip', ids: ['target'] });
  assert.equal(paint(released, 'target', 'clip-path'), 'url(#old)');
  assert.equal(paint(released, 'target', 'fill'), '#00ff00');
  assert.equal(xml(node(released, 'old')), original);
});

test('masks preserve source paint and opacity, isolate target definitions and expose editable regions', () => {
  const source = svg('<defs><linearGradient id="paint"><stop offset="0" stop-color="white"/><stop offset="1" stop-color="black"/></linearGradient></defs>' +
    '<g transform="translate(5 8)"><rect id="source" width="50" height="30" fill="url(#paint)" opacity=".6"/></g>' +
    '<rect id="a" x="10" y="10" width="70" height="60"/><rect id="b" x="100" width="40" height="40"/>');
  const settings = { mode: 'alpha' as const, x: -.2, y: -.3, width: 1.4, height: 1.6 };
  const output = edit(source, { type: 'mask', ids: ['a', 'b'], sourceId: 'source', settings });
  const view = inspect(output), a = view.objects.a!.mask!, b = view.objects.b!.mask!;
  assert.notEqual(a.id, b.id); assert.deepEqual(a.settings, settings);
  const path = node(output, a.id).getElementsByTagName('path')[0]!;
  assert.match(path.getAttribute('style')!, /fill:url\(#paint\) !important/);
  assert.match(path.getAttribute('style')!, /opacity:.?0?\.6 !important/);
  sameMatrix(multiplyVectorMatrices(object(source, 'a').matrix, parseVectorTransform(path.getAttribute('transform')!)),
    object(source, 'source').matrix);
  const changed = edit(output, { type: 'mask', ids: ['a'], sourceId: 'source', settings: { ...settings, mode: 'luminance' } });
  assert.equal(xml(node(changed, b.id)), xml(node(output, b.id)));
  const released = edit(changed, { type: 'release-mask', ids: ['a'] });
  assert.equal(paint(released, 'a', 'mask'), undefined); assert.equal(inspect(released).objects.b!.mask!.id, b.id);
});

test('complex source compositing and protected objects fail before any definition is changed', () => {
  const effect = svg('<defs><filter id="blur"><feGaussianBlur stdDeviation="1"/></filter></defs>' +
    '<g filter="url(#blur)"><rect id="source" width="20" height="20"/></g><rect id="target" width="40" height="40"/>');
  assert.throws(() => edit(effect, { type: 'mask', ids: ['target'], sourceId: 'source' }), /compositing/);
  const protectedSource = svg('<g data-omi-vector-locked="true"><rect id="source" width="20" height="20"/></g><rect id="target" width="40" height="40"/>');
  assert.throws(() => edit(protectedSource, { type: 'clip', ids: ['target'], sourceId: 'source' }), /locked|Unlock/);
  const hidden = svg('<rect id="source" width="20" height="20"/><g display="none"><rect id="target" width="40" height="40"/></g>');
  assert.throws(() => edit(hidden, { type: 'mask', ids: ['target'], sourceId: 'source' }), /show|visible/);
  const protectedChild = svg('<g id="parent"><rect id="child" width="20" height="20" data-omi-vector-locked="true"/></g>');
  assert.throws(() => edit(protectedChild, { type: 'gradient', ids: ['parent'], paint: 'fill', gradient: defaultVectorGradient() }), /locked|Unlock/);
});

test('large multi-target source copies are rejected before materializing an oversized definition graph', () => {
  const d = 'M0 0 ' + 'L123456.123456789 234567.234567891 '.repeat(8000) + 'Z';
  const ids = Array.from({ length: 32 }, (_, index) => 'target-' + index);
  const source = svg('<path id="source" d="' + d + '"/>' + ids.map(id => '<rect id="' + id + '" width="10" height="10"/>').join(''));
  assert.throws(() => edit(source, { type: 'mask', ids, sourceId: 'source' }),
    error => !!error && typeof error === 'object' && 'code' in error && error.code === 'output-limit' && /copied source/.test(String(error)));
});

const textSource = svg('<g transform="translate(5 9) rotate(12)"><path id="curve" d="M0 30 Q60 0 100 30" fill="none" stroke="black"/></g>' +
  '<g transform="translate(40 20) scale(2)"><text id="title" x="3" y="20" dx="2" fill="blue" font-size="12">Árvíz &amp; text</text></g>');
const attach: VectorDefinitionEdit = { type: 'text-path', id: 'title', pathId: 'curve', startOffset: 50, offsetUnit: 'percent', anchor: 'middle' };

test('path text uses a separate transformed path and restores original positioning when released', () => {
  let output = edit(textSource, attach);
  const attached = inspect(output).objects.title!.textPath!;
  assert.equal(attached.text, 'Árvíz & text'); assert.equal(attached.startOffset, 50); assert.equal(attached.anchor, 'middle');
  assert.ok(attached.restorable); assert.equal(attached.sourceId, 'curve');
  assert.notEqual(attached.pathId, 'curve');
  sameMatrix(multiplyVectorMatrices(object(textSource, 'title').matrix, parseVectorTransform(node(output, attached.pathId).getAttribute('transform')!)),
    object(textSource, 'curve').matrix);
  assert.equal(node(output, 'title').getAttribute('x'), null);
  assert.equal(xml(node(output, 'curve')), xml(node(textSource, 'curve')));
  output = edit(output, { type: 'update-text-path', id: 'title', text: 'Updated <script>& literal', startOffset: 8, offsetUnit: 'distance', anchor: 'end' });
  assert.equal(doc(output).getElementsByTagName('script').length, 0);
  assert.equal(inspect(output).objects.title!.textPath!.text, 'Updated <script>& literal');
  const released = edit(output, { type: 'release-text-path', id: 'title' }), title = node(released, 'title');
  assert.equal(title.getAttribute('x'), '3'); assert.equal(title.getAttribute('y'), '20'); assert.equal(title.getAttribute('dx'), '2');
  assert.equal(title.textContent, 'Updated <script>& literal');
  assert.equal(title.getElementsByTagName('textPath').length, 0);
  assert.equal(doc(released).getElementsByTagName('path').length, 1);
});

test('owned path text continues to inherit parent font and paint edits, including gradients', () => {
  let output = edit(textSource, attach);
  output = applyVectorDocumentEdit(output, { type: 'attributes', id: 'title', attributes: { 'font-size': 28, fill: '#123456', stroke: '#abcdef' } });
  output = edit(output, { type: 'gradient', ids: ['title'], paint: 'fill', gradient: defaultVectorGradient() });
  const document = doc(output), title = Array.from(document.getElementsByTagName('*')).find(element => element.getAttribute('id') === 'title')!;
  const child = title.getElementsByTagName('textPath')[0]!; child.setAttribute('id', 'text-on-path-probe');
  const resolved = resolveSvgPresentations(new TextEncoder().encode(new XMLSerializer().serializeToString(document)));
  assert.equal(resolved['text-on-path-probe']!['font-size'], '28px');
  assert.equal(resolved['text-on-path-probe']!.fill, paint(output, 'title', 'fill'));
  assert.equal(resolved['text-on-path-probe']!.stroke, '#abcdef');
});

test('plain imported path text can update and release explicitly, while rich spans are preserved', () => {
  const imported = svg('<defs><path id="p" d="M0 30 L100 30"/></defs><text id="t"><textPath href="#p" startOffset="10%">Original</textPath></text>');
  const updated = edit(imported, { type: 'update-text-path', id: 't', text: 'Changed', startOffset: 25, offsetUnit: 'percent', anchor: 'middle' });
  assert.throws(() => edit(updated, { type: 'release-text-path', id: 't' }), /position/);
  const released = edit(updated, { type: 'release-text-path', id: 't', position: { x: 25, y: 40 } });
  assert.equal(node(released, 't').textContent, 'Changed'); assert.equal(node(released, 't').getAttribute('x'), '25');
  const rich = svg('<path id="p" d="M0 30 L100 30"/><text id="t">A<tspan fill="red">B</tspan></text>');
  assert.throws(() => edit(rich, { ...attach, id: 't', pathId: 'p' }), /separately formatted/);
  const richPath = svg('<defs><path id="p" d="M0 30 L100 30"/></defs><text id="t"><textPath href="#p"><tspan fill="red">B</tspan></textPath></text>');
  assert.equal(inspect(richPath).objects.t!.textPath!.supported, false);
  assert.throws(() => edit(richPath, { type: 'update-text-path', id: 't', text: 'B', startOffset: 0, offsetUnit: 'percent', anchor: 'start' }), /separately formatted/);
});

test('reattaching text retains shared original paths and rejects nonfinite offsets, malicious backups and locked text', () => {
  const first = edit(textSource, attach), originalPath = inspect(first).objects.title!.textPath!.pathId;
  const second = edit(first, { ...attach, startOffset: 30 });
  assert.notEqual(inspect(second).objects.title!.textPath!.pathId, originalPath);
  assert.equal(doc(second).getElementsByTagName('path').length, 2);
  assert.throws(() => edit(first, { type: 'update-text-path', id: 'title', text: 'Text', startOffset: NaN, offsetUnit: 'percent', anchor: 'start' }));
  const document = doc(first), title = Array.from(document.getElementsByTagName('*')).find(element => element.getAttribute('id') === 'title')!;
  title.setAttribute('data-omi-text-layout', JSON.stringify({ x: 'url(https://outside.example)', y: null, dx: null, dy: null }));
  assert.throws(() => edit(new XMLSerializer().serializeToString(document), { type: 'release-text-path', id: 'title' }));
  const locked = applyVectorDocumentEdit(first, { type: 'lock', id: 'title', locked: true });
  assert.throws(() => edit(locked, { type: 'release-text-path', id: 'title' }), /locked|Unlock/);
});

test('an imported ownership marker cannot authorize flattening path-text formatting', () => {
  const source = svg('<path id="source" d="M0 30 L100 30"/><defs><path id="old" d="M0 20 L100 20"/></defs>' +
    '<text id="text"><textPath href="#old" data-omi-text-path="1" style="fill:red;font-size:30px">Kept</textPath></text>');
  assert.throws(() => edit(source, { type: 'text-path', id: 'text', pathId: 'source', startOffset: 0, offsetUnit: 'percent', anchor: 'start' }),
    /additional formatting/);
  const updated = edit(source, { type: 'update-text-path', id: 'text', text: 'Still styled', startOffset: 15, offsetUnit: 'percent', anchor: 'middle' });
  const path = node(updated, 'text').getElementsByTagName('textPath')[0]!;
  assert.match(path.getAttribute('style')!, /fill:red/); assert.match(path.getAttribute('style')!, /font-size:30px/);
});

test('reattaching and releasing retain path-text metadata and release rejects injected style declarations', () => {
  const document = doc(edit(textSource, attach)), parent = Array.from(document.getElementsByTagName('*')).find(element => element.getAttribute('id') === 'title')!;
  const path = parent.getElementsByTagName('textPath')[0]!;
  path.setAttribute('aria-label', 'Path label');
  const description = document.createElementNS('http://www.w3.org/2000/svg', 'desc');
  description.setAttribute('id', 'path-description'); description.textContent = 'Retained description'; path.appendChild(description);
  const updated = edit(new XMLSerializer().serializeToString(document), { ...attach, startOffset: 20 });
  assert.equal(node(updated, 'title').getElementsByTagName('textPath')[0]!.getAttribute('aria-label'), 'Path label');
  const released = edit(updated, { type: 'release-text-path', id: 'title' });
  assert.equal(node(released, 'path-description').textContent, 'Retained description');
  const poison = doc(base), target = Array.from(poison.getElementsByTagName('*')).find(element => element.getAttribute('id') === 'a')!;
  target.setAttribute('data-omi-clip-before', JSON.stringify({ attribute: null, inline: 'none;fill:red' }));
  assert.throws(() => edit(new XMLSerializer().serializeToString(poison), { type: 'release-clip', ids: ['a'] }), /retained effect declaration/);
});

test('complete edit strings remain independently reopenable and undo restores the exact former drawing', () => {
  const history = [base];
  history.push(edit(history.at(-1)!, { type: 'gradient', ids: ['a'], paint: 'fill', gradient: defaultVectorGradient() }));
  history.push(edit(history.at(-1)!, { type: 'mask', ids: ['a'], sourceId: 'b' }));
  for (const current of history) {
    assert.ok(inspectSvgImage(new TextEncoder().encode(current)).svg);
    assert.ok(inspect(current).elements.some(element => element.id === 'a'));
  }
  history.pop();
  assert.equal(inspect(history.at(-1)!).objects.a!.mask, undefined);
  history.pop();
  assert.equal(history[0], base);
  for (const locale of ['en', 'hu', 'de']) {
    const copy = getVectorDefinitionsCopy(locale);
    assert.equal(Object.keys(copy).length, Object.keys(getVectorDefinitionsCopy('en')).length);
    assert.ok(Object.values(copy).every(value => typeof value === 'string' && value.trim()));
  }
});

test('gradient reversal mirrors unequal spacing and reverses the order of sharp transitions', () => {
  for (const kind of ['linear', 'radial'] as const) {
    const input = defaultVectorGradient(kind);
    input.stops.splice(1, 0, { color: 'red', opacity: .8, offset: .2 }, { color: 'blue', opacity: .3, offset: .2 });
    const output = reverseVectorGradient(input);
    assert.deepEqual(output.stops.slice(1, 3), [
      { color: 'blue', opacity: .3, offset: .8 }, { color: 'red', opacity: .8, offset: .8 },
    ]);
    assert.deepEqual(reverseVectorGradient(output), input);
  }
});

test('reverse attachment changes only the private text baseline, keeping the source and offsets intact', () => {
  const output = edit(textSource, { ...attach, reverse: true });
  const path = inspect(output).objects.title!.textPath!;
  assert.equal(path.startOffset, 50);
  assert.equal(node(output, path.pathId).getAttribute('d'), 'M100 30 Q60 0 0 30');
  assert.equal(node(output, 'curve').getAttribute('d'), node(textSource, 'curve').getAttribute('d'));
  assert.equal(node(edit(output, { type: 'release-text-path', id: 'title' }), 'title').getAttribute('x'), '3');
});

for (const effect of ['clip', 'mask'] as const) {
  test('editing shared imported ' + effect + ' geometry forks, translates and releases only one target', () => {
    const tag = effect === 'clip' ? 'clipPath' : 'mask', attribute = effect === 'clip' ? 'clip-path' : 'mask';
    const source = svg('<defs><' + tag + ' id="shared"><path id="original" transform="scale(2)" fill="white" d="M1 2 L3 4 Z"/></' + tag + '></defs>' +
      ['a', 'b'].map(id => '<rect id="' + id + '" width="30" height="35" ' + attribute + '="url(#shared)"/>').join(''));
    const command = { type: 'effect-path', id: 'a', effect, dx: 5, dy: -2, d: 'M1 2 C3 4 5 6 7 8 A9 5 30 0 1 2 3 Z' } as const;
    const updated = edit(source, command), view = inspect(updated).objects;
    assert.equal(view.b![effect]!.id, 'shared');
    assert.equal(view.b![effect]!.pathData, 'M1 2 L3 4 Z');
    const changed = view.a![effect]!;
    assert.notEqual(changed.id, 'shared');
    assert.equal(changed.pathData, 'M6 0 C8 2 10 4 12 6 A9 5 30 0 1 7 1 Z');
    const fork = node(updated, changed.id).getElementsByTagName('path')[0]!;
    assert.equal(fork.getAttribute('transform'), 'scale(2)');
    assert.equal(fork.getAttribute('fill'), 'white');
    assert.notEqual(fork.getAttribute('id'), 'original');
    const again = edit(updated, { ...command, dx: 0 });
    const released = edit(again, { type: effect === 'clip' ? 'release-clip' : 'release-mask', ids: ['a'] });
    assert.equal(paint(released, 'a', attribute), 'url(#shared)');
    assert.equal(doc(released).getElementsByTagName(tag).length, 1);
    assert.throws(() => edit(source, { ...command, dx: NaN }));
    assert.throws(() => edit(source, { ...command, d: 'M0 0' }));
    assert.throws(() => edit(applyVectorDocumentEdit(source, { type: 'lock', id: 'a', locked: true }), command));
    assert.throws(() => edit(source.replace('<defs>', '<style>#original{fill:red}</style><defs>'), command));
    assert.throws(() => edit(source.replace('<path ', '<path d="M0 0 L1 1"/><path '), command));
  });
}

for (const effect of ['clip', 'mask'] as const) {
  const clip = effect === 'clip', tag = clip ? 'clipPath' : 'mask';
  const attr = clip ? 'clip-path' : 'mask', units = clip ? 'clipPathUnits' : 'maskContentUnits';
  const source = svg('<defs><' + tag + ' id="both" ' + units + '="objectBoundingBox">' +
    '<path id="left" d="M0 0 L.2 .1 V.9 Z" fill="white"/>' +
    '<path id="right" d="M.6 .1 C.7 .1 .8 .4 .8 .8 Z" transform="translate(.1 .2)" opacity=".8"/>' +
    '</' + tag + '></defs><g transform="translate(130 5) rotate(90)">' +
    '<rect id="a" x="10" y="20" width="60" height="40" ' + attr + '="url(#both)"/></g>' +
    '<rect id="b" x="2" width="30" height="25" ' + attr + '="url(#both)"/>');
  test('canvas maps ' + effect + ' using the local shape box before rotation and respects per-target size', () => {
    const view = inspect(source).objects;
    assert.equal(view.a![effect]!.pathData, undefined);
    const paths = view.a![effect]!.canvasPaths!;
    assert.equal(paths.length, 2);
    sameMatrix(paths[0]!.matrix, [0, 60, -40, 0, 110, 15]);
    sameMatrix(paths[1]!.matrix, [0, 60, -40, 0, 102, 21]);
    sameMatrix(view.b![effect]!.canvasPaths![1]!.matrix, [30, 0, 0, 25, 5, 5]);
    const d = moveEffectPoint(readVectorPath(paths[1]!.d), paths[1]!.matrix, { index: 1, point: 'control1' }, { x: 90, y: 51 }, false);
    assert.equal(d, 'M0.6 0.1 C0.5 0.3 0.8 0.4 0.8 0.8 Z');
  });
  test('editing one path in a shared ' + effect + ' keeps sibling order, references, original IDs and release history', () => {
    const command = { type: 'effect-path', effect, id: 'a', pathIndex: 1, d: 'M.45 .2 Q.8 .6 .9 .3 Z', dx: 0, dy: 0 } as const;
    const updated = edit(source, command), defs = inspect(updated).objects;
    const selected = defs.a![effect]!, peer = defs.b![effect]!;
    assert.notEqual(selected.id, peer.id);
    assert.equal(peer.id, 'both');
    assert.equal(xml(node(updated, 'both')), xml(node(source, 'both')));
    const paths = Array.from(node(updated, selected.id).getElementsByTagName('path'));
    assert.equal(paths.length, 2);
    assert.equal(paths[0]!.getAttribute('d'), node(source, 'left').getAttribute('d'));
    assert.equal(paths[0]!.getAttribute('fill'), 'white');
    assert.equal(paths[1]!.getAttribute('d'), 'M0.45 0.2 Q0.8 0.6 0.9 0.3 Z');
    assert.equal(paths[1]!.getAttribute('opacity'), '.8');
    assert.equal(paths[1]!.getAttribute('transform'), 'translate(.1 .2)');
    const ids = Array.from(doc(updated).getElementsByTagName('*')).map(n => n.getAttribute('id')).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length);
    const again = edit(updated, { ...command, pathIndex: 0 });
    assert.equal(doc(again).getElementsByTagName(tag).length, 2);
    const restored = edit(again, { type: clip ? 'release-clip' : 'release-mask', ids: ['a'] });
    assert.equal(paint(restored, 'a', attr), 'url(#both)');
    assert.equal(doc(restored).getElementsByTagName(tag).length, 1);
    for (const pathIndex of [undefined, -1, 0.5, 2, NaN]) assert.throws(() => edit(source, { ...command, pathIndex }));
    for (const invalid of [source.replace('id="left"', 'id="left" data-omi-vector-locked="true"'),
      source.replace('<defs>', '<defs data-omi-vector-locked="true">'), source.replace('<defs>', '<style>path {fill:red}</style><defs>'),
      source.replace('<path id="left"', '<circle r="1"/><path id="left"')]) {
      assert.throws(() => edit(invalid, command));
      assert.ok(!inspect(invalid).objects.a![effect]!.canvasPaths?.length);
    }
  });
  test('canvas withholds ' + effect + ' handles for zero area and singular transforms', () => {
    assert.equal(inspect(source.replace('width="60"', 'width="0"')).objects.a![effect]!.canvasPaths!.length, 0);
    assert.equal(inspect(source.replace('rotate(90)', 'scale(0)')).objects.a![effect]!.canvasPaths!.length, 0);
  });
}

test('world movement preserves control handles, arc parameters, closure and the unmodified snapshot', () => {
  const d = 'M0 5 C2 0 4 5 7 8 A6 4 30 1 0 0 5 Z', segments = readVectorPath(d);
  assert.equal(moveEffectPoint(segments, [0, 2, -3, 0, 30, 0], { index: 0, point: 'end' }, { x: 12, y: 4 }, true),
    'M2 6 C4 1 6 6 9 9 A6 4 30 1 0 2 6 Z');
  assert.equal(translatedEffectPath(segments, 0, 0), d);
  assert.throws(() => effectHandlePoint(segments, { index: 0, point: 'control1' }));
  assert.throws(() => checkEffectCanvas(segments, [10_000_000, 0, 0, 1, 0, 0]));
  assert.throws(() => checkEffectCanvas(readVectorPath('M0 0 ' + 'L1 2 '.repeat(2048)), [1, 0, 0, 1, 0, 0]));
});

test('clipPath and shape transforms compose after the selected target matrix', () => {
  const source = svg('<defs><clipPath id="local" transform="translate(4 9)"><path transform="scale(2 3)" d="M1 1L4 5Z"/></clipPath></defs>' +
    '<rect id="a" width="33" height="20" transform="scale(2)" clip-path="url(#local)"/>');
  sameMatrix(inspect(source).objects.a!.clip!.canvasPaths![0]!.matrix, [4, 0, 0, 6, 8, 18]);
});

test('text baseline edits preserve the label, original curve, text layout and adjusted offset on release', () => {
  const source = svg('<path id="curve" transform="translate(20 30)" d="M1 1L70 20" pathLength="120"/>' +
    '<text id="a" x="30" y="12" transform="scale(2)" fill="red">Árvíz — OMI</text>');
  const attached = edit(source, { type: 'text-path', id: 'a', pathId: 'curve', startOffset: 25, offsetUnit: 'percent', anchor: 'middle' });
  const original = inspect(attached).objects.a!.textPath!;
  sameMatrix(original.canvasPath!.matrix, [1, 0, 0, 1, 20, 30]);
  const d = 'M5 5 C12 13 14 15 50 40';
  const after = edit(attached, { type: 'text-baseline', id: 'a', d });
  const current = inspect(after).objects.a!.textPath!;
  assert.equal(current.canvasPath!.d, d);
  assert.notEqual(current.pathId, original.pathId);
  assert.equal(current.sourceId, 'curve');
  assert.equal(node(after, current.pathId).getAttribute('pathLength'), '120');
  assert.equal(current.startOffset, 25);
  assert.equal(current.anchor, 'middle');
  assert.equal(current.offsetUnit, 'percent');
  assert.equal(current.text, 'Árvíz — OMI');
  assert.equal(node(after, 'curve').getAttribute('d'), 'M1 1L70 20');
  const released = edit(after, { type: 'release-text-path', id: 'a' });
  assert.equal(node(released, 'a').getAttribute('x'), '30');
  assert.equal(node(released, 'a').getAttribute('y'), '12');
  assert.equal(doc(released).getElementsByTagName('path').length, 1);
});

test('imported labels sharing an xlink baseline can diverge without rewriting the other label', () => {
  const source = svg('<defs><path id="shared" d="M0 50 L100 50"/></defs>' +
    ['a', 'b'].map(id => '<text id="' + id + '"><textPath xlink:href="#shared">' + id + '</textPath></text>').join(''),
  'xmlns:xlink="http://www.w3.org/1999/xlink"');
  const change = { type: 'text-baseline', id: 'a', d: 'M0 10 Q40 50 100 40' } as const;
  const after = edit(source, change), view = inspect(after).objects;
  assert.equal(view.b!.textPath!.pathId, 'shared');
  assert.equal(view.b!.textPath!.canvasPath!.d, 'M0 50 L100 50');
  assert.equal(view.a!.textPath!.canvasPath!.d, change.d);
  assert.notEqual(view.a!.textPath!.pathId, 'shared');
  assert.throws(() => edit(source, { ...change, d: 'M0 0' }));
  assert.throws(() => edit(source.replace('<defs>', '<style>text {fill:blue}</style><defs>'), change));
  assert.throws(() => edit(source.replace('<path ', '<path data-omi-vector-locked="true" '), change));
  assert.throws(() => edit(source.replace('<text id="a"', '<text data-omi-vector-locked="true" id="a"'), change));
});

test('gradient handles resolve a transformed paint inside a rotated geometric box, then invert a canvas drag', () => {
  const shape = object(svg('<g transform="translate(120 0) rotate(90)"><rect id="a" x="10" y="20" width="60" height="40"/></g>'), 'a');
  const g = { ...defaultVectorGradient(), transform: 'translate(.1 .2) scale(.5)' };
  const space = gradientSpace(shape, g);
  sameMatrix(space.matrix, [0, 30, -20, 0, 92, 16]);
  const { axis: [a, b] } = gradientGeometry(space, g);
  sameMatrix([a.x, a.y, b.x, b.y], [92, 16, 92, 46]);
  const result = moveGradientHandle(space, g, 'end', { x: 82, y: 31 });
  assert.equal(result.kind, 'linear');
  assert.equal(result.x2, '50%'); assert.equal(result.y2, '50%');
  assert.equal(result.x1, '0%');
  assert.equal(g.transform, 'translate(.1 .2) scale(.5)');
});

test('moving an entire gradient retains mixed units and its vector in a nested viewport', () => {
  const shape = object(svg('<svg x="20" y="10" width="100" height="50" viewBox="0 0 400 200">' +
    '<rect id="a" width="400" height="200"/></svg>'), 'a');
  const g: VectorGradient = { ...defaultVectorGradient(), kind: 'linear', units: 'userSpaceOnUse',
    x1: '25.4mm', y1: '50%', x2: '75%', y2: '72pt' };
  const space = gradientSpace(shape, g);
  const { axis: [a, b] } = gradientGeometry(space, g);
  sameMatrix([a.x, a.y, b.x, b.y], [44, 35, 95, 34]);
  const moved = moveGradientHandle(space, g, 'move', { x: 68, y: 23 });
  assert.equal(moved.kind, 'linear');
  assert.deepEqual([moved.x1, moved.y1, moved.x2, moved.y2], ['50.8mm', '26%', '99%', '36pt']);
  const output = edit(base, { type: 'gradient', ids: ['a'], paint: 'stroke', gradient: moved });
  assert.deepEqual(inspect(output).gradients[0]!.gradient, moved);
});

test('non-square radial gradients have independent inner and outer handles and translate their focus with the centre', () => {
  const g: VectorGradient = { ...defaultVectorGradient(), kind: 'radial',
    cx: '50%', cy: '.5', fx: '25%', fy: '25%', r: '50%', fr: '10%' };
  const space = gradientSpace(object(base, 'a'), g);
  const { handles, axis } = gradientGeometry(space, g);
  assert.deepEqual(handles.centre, { x: 40, y: 30 });
  assert.deepEqual(handles.focus, { x: 25, y: 20 });
  assert.deepEqual(handles.inner, { x: 25, y: 16 });
  assert.deepEqual(axis, [{ x: 31, y: 20 }, { x: 70, y: 30 }]);
  const shifted = moveGradientHandle(space, g, 'centre', { x: 46, y: 34 });
  assert.equal(shifted.kind, 'radial');
  assert.deepEqual([shifted.cx, shifted.cy, shifted.fx, shifted.fy], ['60%', '0.6', '35%', '35%']);
  const focused = moveGradientHandle(space, shifted, 'focus', { x: 22, y: 18 });
  assert.equal(focused.kind, 'radial');
  assert.deepEqual([focused.cx, focused.cy, focused.fx, focused.fy], ['60%', '0.6', '20%', '20%']);
  const resized = moveGradientHandle(space, moveGradientHandle(space, g, 'radius', { x: 40, y: 40 }), 'inner', { x: 25, y: 12 });
  assert.equal(resized.kind, 'radial');
  assert.equal(resized.r, '25%'); assert.equal(resized.fr, '20%');
});

test('percentage radii in SVG units use the normalized viewport diagonal', () => {
  const g: VectorGradient = { ...defaultVectorGradient('radial'), units: 'userSpaceOnUse' };
  const space = gradientSpace(object(base, 'b'), g);
  const { handles, circles } = gradientGeometry(space, g);
  sameMatrix([handles.radius!.x, handles.radius!.y, circles[0]!.r], [100 + Math.sqrt(6250), 50, Math.sqrt(6250)]);
  assert.deepEqual(gradientGeometry(space, moveGradientHandle(space, g, 'inner', { x: 100, y: 50 })).handles.focus, { x: 100, y: 50 });
});

test('dragging stops projects on a slanted rail and preserves hard edges, alpha, neighbours and input identity', () => {
  const g = defaultVectorGradient();
  g.stops.splice(1, 0, { offset: .25, color: 'blue', opacity: .5 }, { offset: .7, color: 'red', opacity: 0 });
  const axis: [{ x: number; y: number }, { x: number; y: number }] = [{ x: 5, y: 10 }, { x: 25, y: 30 }];
  assert.equal(gradientOffset(axis, { x: 10, y: 25 }), .5);
  assert.equal(gradientOffset(axis, { x: 0, y: 0 }), 0);
  assert.equal(gradientOffset(axis, { x: 70, y: 80 }), 1);
  const next = changeGradientStop(g, 1, { offset: .9 });
  assert.deepEqual(next.stops[1], { offset: .7, color: 'blue', opacity: .5 });
  assert.deepEqual(next.stops[2], g.stops[2]);
  assert.equal(g.stops[1]!.offset, .25);
  assert.throws(() => changeGradientStop(g, 1, { color: 'url(#paint)' }));
  assert.throws(() => changeGradientStop(g, 1, { opacity: NaN }));
  assert.throws(() => gradientOffset([axis[0], axis[0]], axis[0]));
});

test('gradient geometry rejects locked, hidden, singular, estimated and nonfinite targets', () => {
  const g = defaultVectorGradient(), a = object(base, 'a');
  for (const shape of [{ ...a, locked: true }, { ...a, hidden: true }, { ...a, geometryBox: undefined },
    object(svg('<line id="a" x2="20"/>'), 'a'), object(svg('<text id="a">Text</text>'), 'a')])
    assert.throws(() => gradientSpace(shape, g));
  assert.doesNotThrow(() => gradientSpace(object(svg('<line id="a" x2="20"/>'), 'a'), { ...g, units: 'userSpaceOnUse' }));
  assert.throws(() => gradientSpace(a, { ...g, transform: 'scale(0)' }));
  const space = gradientSpace(a, g);
  assert.throws(() => moveGradientHandle(space, g, 'start', { x: Infinity, y: 0 }));
  assert.throws(() => moveGradientHandle(space, g, 'focus', { x: 30, y: 10 }));
  assert.throws(() => moveGradientHandle(space, defaultVectorGradient('radial'), 'radius', { x: 40, y: 30 }));
});
