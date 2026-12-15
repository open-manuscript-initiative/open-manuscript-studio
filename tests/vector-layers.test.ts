import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyVectorDocumentEdit as edit, inspectVectorDocument as inspect, assertVectorElementsEditable,
  type VectorDocumentEdit,
} from '../src/services/vectorDocumentEditing.ts';

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">${body}</svg>`;
const item = (source: string, id: string) => inspect(source).elements.find(element => element.id === id)!;
const twoLayers = svg('<g id="a" data-omi-vector-layer="true" transform="translate(10 20) scale(2)" fill="red" stroke="green"><rect id="r" x="5" y="4" width="12" height="9"/></g><g id="b" data-omi-vector-layer="true" transform="translate(90 15) rotate(30)" fill="blue"/>');
function sameBounds(actual: ReturnType<typeof item>, expected: ReturnType<typeof item>) {
  for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(actual.bounds[key] - expected.bounds[key]) < 1e-8, key);
}

test('named layers and object names survive SVG round trips with safe XML escaping and distinct identifiers', () => {
  let source = svg('');
  source = edit(source, { type: 'layer-add', name: 'Ábrák & feliratok' });
  source = edit(source, { type: 'layer-add', name: 'Második réteg' });
  const layers = inspect(source).elements;
  assert.equal(layers.length, 2);
  assert.ok(layers.every(layer => layer.isLayer && !layer.locked && !layer.hidden));
  assert.notEqual(layers[0]!.id, layers[1]!.id);
  assert.equal(layers[0]!.label, 'Ábrák & feliratok');
  source = edit(source, { type: 'rename', id: layers[0]!.id, name: '<rajz> "A"' });
  assert.equal(item(inspect(source).svg, layers[0]!.id).label, '<rajz> "A"');
  assert.doesNotMatch(source, /<rajz>/);
  for (const name of ['', ' ', '\u0001', 'a'.repeat(121)]) assert.throws(() => edit(source, { type: 'layer-add', name }));
});

test('new layers do not inherit an imported group selector’s hidden state or opacity', () => {
  const result = edit(svg('<style>g{display:none;visibility:hidden;opacity:.2}</style>'), { type: 'layer-add', name: 'Visible' });
  const layer = inspect(result).elements[0]!;
  assert.equal(layer.hidden, false);
  assert.equal(layer.attributes.opacity, '1');
});

test('layer locks propagate and cannot be bypassed through child selection or another operation', () => {
  const locked = edit(twoLayers, { type: 'lock', id: 'a', locked: true });
  assert.equal(item(locked, 'a').ownLocked, true);
  assert.equal(item(locked, 'r').ownLocked, false);
  assert.equal(item(locked, 'r').locked, true);
  const commands: VectorDocumentEdit[] = [
    { type: 'transform', ids: ['r'], translateX: 2 }, { type: 'attributes', id: 'r', attributes: { fill: 'pink' } },
    { type: 'delete', ids: ['r'] }, { type: 'duplicate', ids: ['r'] }, { type: 'convert-to-path', ids: ['r'] },
    { type: 'reorder', id: 'r', direction: 'front' }, { type: 'move-to-layer', ids: ['r'], layerId: 'b' },
    { type: 'rename', id: 'r', name: 'Changed' }, { type: 'add', kind: 'rect', parentId: 'a' },
  ];
  for (const command of commands) assert.throws(() => edit(locked, command), /lock/i, command.type);
  assert.throws(() => assertVectorElementsEditable(locked, ['r']), /lock/i);
  assert.equal(item(edit(locked, { type: 'lock', id: 'r', locked: false }), 'r').locked, true);
  assert.equal(item(edit(locked, { type: 'lock', id: 'a', locked: false }), 'r').locked, false);
});

test('a locked descendant prevents destructive container edits but does not prevent adding an unrelated sibling', () => {
  const locked = edit(twoLayers, { type: 'lock', id: 'r', locked: true });
  for (const command of [{ type: 'delete', ids: ['a'] }, { type: 'transform', ids: ['a'], translateX: 1 },
    { type: 'attributes', id: 'a', attributes: { fill: 'pink' } }] as VectorDocumentEdit[])
    assert.throws(() => edit(locked, command), /locked/i);
  const added = edit(locked, { type: 'add', kind: 'ellipse', parentId: 'a' });
  assert.ok(inspect(added).elements.some(element => element.tag === 'ellipse' && element.parentId === 'a'));
});

test('visibility controls preserve the child state and hidden ancestors block indirect geometry edits', () => {
  let source = edit(twoLayers, { type: 'visibility', id: 'a', visible: false });
  assert.equal(item(source, 'a').ownHidden, true);
  assert.equal(item(source, 'r').hidden, true);
  assert.throws(() => edit(source, { type: 'transform', ids: ['r'], translateX: 1 }), /show/i);
  source = edit(source, { type: 'visibility', id: 'r', visible: false });
  source = edit(source, { type: 'visibility', id: 'a', visible: true });
  assert.equal(item(source, 'a').hidden, false);
  assert.equal(item(source, 'r').hidden, true);
  source = edit(source, { type: 'visibility', id: 'r', visible: true });
  assert.equal(item(source, 'r').hidden, false);
  assert.doesNotThrow(() => assertVectorElementsEditable(source, ['r']));
});

test('moving an object between transformed layers preserves canvas geometry and inherited presentation', () => {
  const before = item(twoLayers, 'r');
  const moved = edit(twoLayers, { type: 'move-to-layer', ids: ['r'], layerId: 'b' });
  const after = item(moved, 'r');
  assert.equal(after.parentId, 'b'); sameBounds(after, before);
  assert.equal(after.attributes.fill, before.attributes.fill);
  assert.equal(after.attributes.stroke, before.attributes.stroke);
  const root = edit(moved, { type: 'move-to-layer', ids: ['r'], layerId: null });
  sameBounds(item(root, 'r'), before);
  assert.equal(item(root, 'r').attributes.fill, 'red');
});

test('layer movement rejects cycles, locked destinations and changes to ancestor compositing or viewport units', () => {
  for (const layerId of ['r', 'missing', 'a']) {
    assert.throws(() => edit(twoLayers, { type: 'move-to-layer', ids: ['a'], layerId }));
  }
  const locked = edit(twoLayers, { type: 'lock', id: 'b', locked: true });
  assert.throws(() => edit(locked, { type: 'move-to-layer', ids: ['r'], layerId: 'b' }), /lock/i);
  for (const effect of ['opacity=".5"', 'style="opacity:.5 !important"']) {
    const composited = twoLayers.replace('id="a"', `id="a" ${effect}`);
    assert.throws(() => edit(composited, { type: 'move-to-layer', ids: ['r'], layerId: 'b' }), /compositing/i);
  }
  const nested = svg('<svg width="100" height="50" viewBox="0 0 10 5"><rect id="r" width="50%" height="50%"/></svg><g id="b" data-omi-vector-layer="true"/>');
  assert.throws(() => edit(nested, { type: 'move-to-layer', ids: ['r'], layerId: 'b' }), /viewport/i);
});

test('shared use references cannot bypass locks or silently change when their source changes parent', () => {
  const source = svg('<g id="layer" data-omi-vector-layer="true"/><g id="parent" transform="translate(20 10)"><rect id="r" width="10" height="10"/></g><use id="copy" href="#r" x="50" data-omi-vector-locked="true"/>');
  assert.throws(() => edit(source, { type: 'transform', ids: ['r'], translateX: 1 }), /locked object/i);
  assert.throws(() => assertVectorElementsEditable(source, ['r']), /locked object/i);
  const unlocked = edit(source, { type: 'lock', id: 'copy', locked: false });
  assert.throws(() => edit(unlocked, { type: 'move-to-layer', ids: ['r'], layerId: 'layer' }), /external uses/i);
});

test('adding or moving into a referenced container cannot change a locked instance', () => {
  const source = svg('<g id="source" data-omi-vector-layer="true"/><rect id="r" width="10" height="10"/><use id="copy" href="#source" data-omi-vector-locked="true"/>');
  assert.throws(() => edit(source, { type: 'add', kind: 'rect', parentId: 'source' }), /locked object/i);
  assert.throws(() => edit(source, { type: 'move-to-layer', ids: ['r'], layerId: 'source' }), /locked object/i);
  const unlocked = edit(source, { type: 'lock', id: 'copy', locked: false });
  assert.doesNotThrow(() => edit(unlocked, { type: 'add', kind: 'rect', parentId: 'source' }));
});

test('locked CSS paint and clipping references protect their indirect source geometry', () => {
  const source = svg('<style>.cut{clip-path:url(#clip)}</style><defs><clipPath id="clip"><use href="#shape"/></clipPath></defs><path id="shape" d="M0 0H20V20Z"/><rect id="r" class="cut" width="50" height="50" data-omi-vector-locked="true"/>');
  assert.throws(() => edit(source, { type: 'transform', ids: ['shape'], translateX: 1 }), /locked object/i);
  assert.throws(() => assertVectorElementsEditable(source, ['shape']), /locked object/i);
});

test('equal viewBox dimensions do not permit reparenting across a nested SVG clipping viewport', () => {
  const source = svg('<svg width="100" height="50" viewBox="0 0 200 100"><rect id="r" x="150" y="90" width="80" height="30"/><g id="inside" data-omi-vector-layer="true"/></svg><g id="outside" data-omi-vector-layer="true"/>');
  assert.throws(() => edit(source, { type: 'move-to-layer', ids: ['r'], layerId: 'outside' }), /viewport/i);
  assert.throws(() => edit(source, { type: 'move-to-layer', ids: ['r'], layerId: null }), /viewport/i);
  assert.doesNotThrow(() => edit(source, { type: 'move-to-layer', ids: ['r'], layerId: 'inside' }));
});

test('converting a group into a drawing layer and back leaves the hierarchy, paint and transforms intact', () => {
  const promote = { type: 'layer-role', id: 'group', enabled: true } as const;
  const source = svg('<g id="group" transform="translate(5 8)" fill="blue"><rect id="r" width="12" height="9"/></g>');
  const layer = edit(source, promote);
  assert.ok(item(layer, 'group').isLayer);
  assert.equal(item(layer, 'r').attributes.fill, 'blue');
  sameBounds(item(layer, 'r'), item(source, 'r'));
  const added = edit(layer, { type: 'add', kind: 'rect', parentId: 'group' });
  assert.equal(inspect(added).elements.at(-1)!.parentId, 'group');
  const group = edit(added, { ...promote, enabled: false });
  assert.equal(item(group, 'group').isLayer, false);
  assert.equal(item(group, 'r').parentId, 'group');
  assert.throws(() => edit(source, { ...promote, id: 'r' }));
  assert.throws(() => edit(edit(source, { type: 'lock', id: 'r', locked: true }), promote), /lock/i);
});
