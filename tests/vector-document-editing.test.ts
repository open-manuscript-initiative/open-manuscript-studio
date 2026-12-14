import assert from 'node:assert/strict';
import test from 'node:test';
import { DOMParser } from '@xmldom/xmldom';
import {
  applyVectorDocumentEdit as edit, inspectVectorDocument as inspect, readVectorPath as path,
  serializeVectorPath, editVectorPathNode, insertVectorPathNode, deleteVectorPathNode, shapeVectorPathNode,
  parseVectorTransform, transformVectorPoint, invertVectorMatrix, multiplyVectorMatrices,
} from '../src/services/vectorDocumentEditing.ts';

const svg = (body: string, root = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100" ${root}>${body}</svg>`;
const element = (source: string, id: string) => inspect(source).elements.find(item => item.id === id)!;
function close(actual: number, expected: number, tolerance = 1e-8) { assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`); }

test('SVG paths normalize relative, implicit, reflected, and compact arc commands without merging counters', () => {
  const result = path('m10 20 5-5 h5 v10 c2 0 3 2 4 2 s3-2 4 0 q2 2 4 0 t4 0 a5 6 30 0110 0 z m30 0 l0 5 5 0 z');
  assert.deepEqual(result.slice(0, 4), [{ command: 'M', x: 10, y: 20 }, { command: 'L', x: 15, y: 15 },
    { command: 'L', x: 20, y: 15 }, { command: 'L', x: 20, y: 25 }]);
  assert.deepEqual(result[5], { command: 'C', x1: 25, y1: 27, x2: 27, y2: 25, x: 28, y: 27 });
  assert.deepEqual(result[7], { command: 'Q', x1: 34, y1: 25, x: 36, y: 27 });
  assert.deepEqual(result[8], { command: 'A', rx: 5, ry: 6, rotation: 30, largeArc: 0, sweep: 1, x: 46, y: 27 });
  assert.deepEqual(result[10], { command: 'M', x: 40, y: 20 });
  assert.equal(result.filter(segment => segment.command === 'Z').length, 2);
  assert.deepEqual(path(serializeVectorPath(result)), result);
  for (const malformed of ['L0 0', 'M0', 'M0 0 R1 1', 'M0 0 A-1 2 0 0 1 4 4', 'M0 0 A1 1 0 2 1 2 2', 'M0 0 Z1 1', 'M0 Infinity'])
    assert.throws(() => path(malformed));
});

test('stable identifiers, nested viewBoxes, percentages and ancestor transforms match root coordinates', () => {
  const source = svg('<g transform="translate(10 5)"><svg x="20" y="10" width="80" height="40" viewBox="10 20 40 20"><rect x="10" y="20" width="50%" height="50%"/></svg></g>');
  const view = inspect(source), rect = view.elements.find(item => item.tag === 'rect')!;
  assert.deepEqual(rect.matrix, [2, 0, 0, 2, 10, -25]);
  assert.deepEqual(rect.bounds, { x: 30, y: 15, width: 40, height: 20 });
  assert.deepEqual(inspect(view.svg).elements.map(item => item.id), view.elements.map(item => item.id));
  const converted = element(edit(view.svg, { type: 'convert-to-path', ids: [rect.id] }), rect.id);
  assert.deepEqual(converted.bounds, rect.bounds);
  assert.equal(converted.path?.filter(segment => segment.command === 'Z').length, 1);
  const alignment = inspect(svg('<rect id="r" width="10" height="10"/>', 'preserveAspectRatio="none"'));
  assert.equal(alignment.preserveAspectRatio, 'none');
});

test('matrix inverses, SVG transform order and root-coordinate object edits agree', () => {
  const matrix = parseVectorTransform('translate(10 5) rotate(90) scale(2 3)');
  const point = transformVectorPoint(matrix, 4, 6), original = transformVectorPoint(invertVectorMatrix(matrix), point.x, point.y);
  close(point.x, -8); close(point.y, 13); close(original.x, 4); close(original.y, 6);
  multiplyVectorMatrices(matrix, invertVectorMatrix(matrix)).forEach((value, index) => close(value, [1, 0, 0, 1, 0, 0][index]!));
  const source = svg('<g id="g" transform="translate(10 10) scale(2)"><rect id="r" x="2" y="3" width="10" height="5"/></g>');
  const translated = edit(source, { type: 'transform', ids: ['g', 'r'], translateX: 8, translateY: -4 });
  assert.deepEqual(element(translated, 'r').bounds, { x: 22, y: 12, width: 20, height: 10 });
  const movedChild = edit(source, { type: 'transform', ids: ['r'], translateX: 8, translateY: -4 });
  assert.deepEqual(element(movedChild, 'r').bounds, element(translated, 'r').bounds);
  assert.throws(() => edit(source, { type: 'transform', ids: ['r'], scaleX: 0 }));
});

test('outermost physical transforms are conjugated through the viewBox and new objects land at canvas coordinates', () => {
  const source = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" viewBox="10 20 40 20" transform="translate(10 5)"><rect id="r" x="10" y="20" width="10" height="5"/></svg>';
  const view = inspect(source);
  assert.deepEqual(view.rootMatrix, [1, 0, 0, 1, 5, 2.5]);
  assert.deepEqual(element(source, 'r').bounds, { x: 15, y: 22.5, width: 10, height: 5 });
  const moved = edit(source, { type: 'transform', ids: ['r'], translateX: 4, translateY: -2 });
  assert.deepEqual(element(moved, 'r').bounds, { x: 19, y: 20.5, width: 10, height: 5 });
  const centered = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 100 100" transform="scale(2)"><rect id="r" width="10" height="10"/></svg>';
  assert.deepEqual(inspect(centered).rootMatrix, [2, 0, 0, 2, 50, 0]);
  const added = edit(centered, { type: 'add', kind: 'rect', attributes: { x: 30, y: 20, width: 10, height: 5 } });
  assert.deepEqual(inspect(added).elements.find(item => item.id !== 'r')!.bounds, { x: 30, y: 20, width: 10, height: 5 });
});

test('computed class transforms and font metrics govern handles and freeze as valid CSS on conversion', () => {
  const source = svg('<style>.shift{transform:translateX(10px) rotate(90deg);fill:green !important}text{font-size:30px;text-anchor:middle}path{fill:red !important;opacity:.5}</style><rect class="shift" id="r" width="20" height="10"/><text id="t" x="60" y="50" fill="blue">AB</text>');
  const rect = element(source, 'r'), text = element(source, 't');
  close(rect.bounds.x, 0); close(rect.bounds.y, 0); close(rect.bounds.width, 10); close(rect.bounds.height, 20);
  assert.equal(text.attributes['font-size'], '30px'); assert.deepEqual(text.bounds, { x: 42, y: 20, width: 36, height: 36 });
  const converted = element(edit(source, { type: 'convert-to-path', ids: ['r'] }), 'r');
  assert.equal(converted.attributes.fill, 'green'); assert.equal(converted.attributes.opacity, '1');
  assert.match(converted.attributes.style!, /transform:matrix\([^)]*,[^)]*\) !important/);
  close(converted.bounds.x, rect.bounds.x); close(converted.bounds.width, rect.bounds.width);
});

test('inline transform precedence remains true after moving and duplicating an object', () => {
  const source = svg('<rect id="r" width="10" height="10" transform="translate(1 1)" style="transform:matrix(1,0,0,1,20,30) !important"/>');
  assert.deepEqual(element(source, 'r').bounds, { x: 20, y: 30, width: 10, height: 10 });
  const moved = edit(source, { type: 'transform', ids: ['r'], translateX: 5 });
  assert.deepEqual(element(moved, 'r').bounds, { x: 25, y: 30, width: 10, height: 10 });
  assert.match(element(moved, 'r').attributes.style!, /transform:matrix\(1,0,0,1,25,30\) !important/);
  const duplicate = inspect(edit(source, { type: 'duplicate', ids: ['r'] })).elements.find(item => item.id !== 'r')!;
  assert.deepEqual(duplicate.bounds, { x: 30, y: 40, width: 10, height: 10 });
});

test('explicit paint controls override authored inline and important class rules safely', () => {
  const source = svg('<style>.art{fill:red !important;stroke:blue}</style><rect class="art" id="r" width="10" height="10" style="fill:green;stroke-width:3"/>');
  const changed = edit(source, { type: 'attributes', id: 'r', attributes: { fill: '#112233', stroke: 'none', 'stroke-width': 4 } });
  assert.equal(element(changed, 'r').attributes.fill, '#112233');
  assert.equal(element(changed, 'r').attributes['stroke-width'], '4');
  assert.match(changed, /fill:#112233 !important/);
  assert.match(changed, /stroke:none !important/);
  assert.throws(() => edit(source, { type: 'attributes', id: 'r', attributes: { onclick: 'alert(1)' } }));
  assert.throws(() => edit(source, { type: 'attributes', id: 'r', attributes: { fill: 'url(https://attacker.invalid/paint.svg)' } }));
  assert.throws(() => edit(source, { type: 'attributes', id: 'r', attributes: { fill: 'red;filter:url(https://attacker.invalid/)' } }));
  assert.match(source, /fill:green/);
});

test('objects can be created, updated, reordered, grouped, ungrouped and deleted without changing geometry', () => {
  let source = svg('');
  for (const kind of ['rect', 'ellipse', 'line', 'path', 'text'] as const) source = edit(source, { type: 'add', kind, text: kind === 'text' ? 'Árvíz' : undefined });
  const view = inspect(source), [rect, ellipse, line, , text] = view.elements;
  assert.equal(view.elements.length, 5); assert.equal(text!.text, 'Árvíz');
  source = edit(source, { type: 'attributes', id: text!.id, attributes: { 'font-size': 24 }, text: 'Tűrő' });
  assert.equal(element(source, text!.id).text, 'Tűrő');
  source = edit(source, { type: 'reorder', id: rect!.id, direction: 'front' });
  assert.equal(inspect(source).elements.at(-1)!.id, rect!.id);
  const before = element(source, ellipse!.id).bounds;
  source = edit(source, { type: 'group', ids: [ellipse!.id, line!.id] });
  const group = inspect(source).elements.find(item => item.tag === 'g')!;
  source = edit(source, { type: 'ungroup', id: group.id });
  assert.deepEqual(element(source, ellipse!.id).bounds, before);
  source = edit(source, { type: 'delete', ids: [line!.id, text!.id] });
  assert.equal(inspect(source).elements.length, 3);
});

test('ungroup preserves inherited paint and transforms and refuses compositing that cannot be distributed', () => {
  const source = svg('<g id="g" fill="red" stroke="blue" transform="translate(20 30)"><rect id="r" width="10" height="5"/><ellipse id="e" cx="20" cy="10" rx="4" ry="2" fill="green"/></g>');
  const ungrouped = edit(source, { type: 'ungroup', id: 'g' });
  assert.deepEqual(element(ungrouped, 'r').bounds, element(source, 'r').bounds);
  assert.deepEqual(element(ungrouped, 'e').bounds, element(source, 'e').bounds);
  assert.equal(element(ungrouped, 'r').attributes.fill, 'red');
  assert.equal(element(ungrouped, 'e').attributes.fill, 'green');
  for (const attribute of ['opacity="0.5"', 'style="opacity:.5"'])
    assert.throws(() => edit(svg(`<g id="g" ${attribute}><rect width="10" height="10"/></g>`), { type: 'ungroup', id: 'g' }), /compositing/);
  assert.throws(() => edit(svg('<g id="g"><defs><linearGradient id="gr"/></defs><rect width="10" height="10" fill="url(#gr)"/></g>'), { type: 'ungroup', id: 'g' }), /definitions/);
});

test('deep duplication remaps every internal reference while retaining the original identifiers', () => {
  const source = svg('<g id="group"><defs><linearGradient id="gradient"><stop offset="0" stop-color="red"/></linearGradient><clipPath id="clip"><rect id="clipRect" width="10" height="10"/></clipPath></defs><rect id="shape" width="20" height="20" fill="url(#gradient)" clip-path="url(#clip)"/></g>');
  const duplicated = edit(source, { type: 'duplicate', ids: ['group'] });
  assert.match(duplicated, /id="group-copy-1"/);
  assert.match(duplicated, /fill="url\(#gradient-copy-1\)"/);
  assert.match(duplicated, /clip-path="url\(#clip-copy-1\)"/);
  const document = new DOMParser().parseFromString(duplicated, 'image/svg+xml');
  const ids = Array.from(document.getElementsByTagName('*')).map(item => item.getAttribute('id')).filter(Boolean);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('shape')); assert.ok(ids.includes('shape-copy-1'));
});

test('node editing retains independent counters and moves attached Bézier handles with the endpoint', () => {
  const source = path('M0 0 C0 10 10 10 10 0 C20 0 20 20 30 20 Z M5 5 L5 7 L7 7 Z');
  const moved = editVectorPathNode(source, 1, 'end', 12, 3);
  assert.deepEqual(moved[1], { command: 'C', x1: 0, y1: 10, x2: 12, y2: 13, x: 12, y: 3 });
  assert.deepEqual(moved[2], { command: 'C', x1: 22, y1: 3, x2: 20, y2: 20, x: 30, y: 20 });
  assert.deepEqual(moved.slice(3), source.slice(3));
  const handle = editVectorPathNode(source, 1, 'control1', -3, 5);
  assert.equal(handle[1]!.x1, -3); assert.equal(handle[1]!.x, 10);
  const deleted = deleteVectorPathNode(source, 5);
  assert.equal(deleted.filter(segment => segment.command === 'M').length, 2);
  assert.equal(deleted.filter(segment => segment.command === 'Z').length, 2);
  assert.deepEqual(source[1], { command: 'C', x1: 0, y1: 10, x2: 10, y2: 10, x: 10, y: 0 });
});

test('moving a closed Bézier glyph junction keeps its coincident start and end joined', () => {
  const source = path('M0 0 C0 10 10 10 10 0 C10 -10 0 -10 0 0 Z M2 2 L4 2 L3 4 Z');
  for (const index of [0, 2]) {
    const moved = editVectorPathNode(source, index, 'end', 2, 1);
    assert.deepEqual(moved[0], { command: 'M', x: 2, y: 1 });
    assert.equal(moved[1]!.x1, 2); assert.equal(moved[1]!.y1, 11);
    assert.equal(moved[2]!.x, 2); assert.equal(moved[2]!.y, 1);
    assert.equal(moved[2]!.x2, 2); assert.equal(moved[2]!.y2, -9);
    assert.deepEqual(moved.slice(3), source.slice(3));
  }
});

test('inserting nodes subdivides cubic, quadratic, arc, line and close segments without flattening', () => {
  const cubic = insertVectorPathNode(path('M0 0 C0 10 10 10 10 0'), 1);
  assert.deepEqual(cubic[1], { command: 'C', x1: 0, y1: 5, x2: 2.5, y2: 7.5, x: 5, y: 7.5 });
  assert.deepEqual(cubic[2], { command: 'C', x1: 7.5, y1: 7.5, x2: 10, y2: 5, x: 10, y: 0 });
  const quadratic = insertVectorPathNode(path('M0 0 Q10 20 20 0'), 1);
  assert.deepEqual(quadratic[1], { command: 'Q', x1: 5, y1: 10, x: 10, y: 10 });
  const arc = insertVectorPathNode(path('M10 0 A10 10 0 0 1 -10 0'), 1);
  assert.equal(arc[1]!.command, 'A'); assert.equal(arc[2]!.command, 'A');
  close(arc[1]!.x!, 0); close(arc[1]!.y!, 10);
  const closure = insertVectorPathNode(path('M0 0 L10 0 L10 10 Z'), 3);
  assert.deepEqual(closure.slice(-2), [{ command: 'L', x: 5, y: 5 }, { command: 'Z' }]);
});

test('smooth and corner nodes use real Bézier handles while unsupported arc edits retain source', () => {
  const source = path('M0 0 L10 10 L20 0');
  const smooth = shapeVectorPathNode(source, 1, 'smooth');
  assert.equal(smooth[1]!.command, 'C'); assert.equal(smooth[2]!.command, 'C');
  close(smooth[1]!.y2!, 10); close(smooth[2]!.y1!, 10);
  const corner = shapeVectorPathNode(smooth, 1, 'corner');
  assert.equal(corner[1]!.x2, 10); assert.equal(corner[2]!.x1, 10);
  assert.throws(() => shapeVectorPathNode(path('M0 0 A10 10 0 0 1 20 0 L30 10'), 1, 'smooth'));
});

test('whole-path replacement converts shapes and node edits refuse unsafe or missing targets', () => {
  const source = svg('<rect id="r" width="20" height="10" rx="2" fill="red"/>');
  const converted = edit(source, { type: 'path', id: 'r', segments: path('M1 2 L3 4 L8 2 Z') });
  assert.equal(element(converted, 'r').tag, 'path');
  assert.equal(element(converted, 'r').attributes.fill, 'red');
  assert.deepEqual(element(converted, 'r').bounds, { x: 1, y: 2, width: 7, height: 2 });
  assert.throws(() => edit(source, { type: 'path-node', id: 'missing', index: 1, point: 'end', x: 4, y: 4 }));
  assert.throws(() => inspect(svg('<script>alert(1)</script><rect width="10" height="10"/>')));
});
