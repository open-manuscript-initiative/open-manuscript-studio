import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { createVolumeSelection, volumeSelectionIsCurrent } from '../src/editor/volumeSelection';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} } });
const doc = (text: string) => schema.node('doc', null, [schema.node('paragraph', null, schema.text(text))]);
const owners = ['a', 'b', 'c'].map(rootSectionId => ({ rootSectionId, identity: {}, doc: doc('abcd') }));
const identity = { tabId: 'tab', manuscriptId: 'volume' };
const a = { rootSectionId: 'a', position: 2 }, c = { rootSectionId: 'c', position: 3 };

test('forward and backward ranges use canonical study order', () => {
  const forward = createVolumeSelection(identity, owners, a, c)!;
  const backward = createVolumeSelection(identity, owners, c, a)!;
  assert.equal(forward.direction, 'forward'); assert.equal(backward.direction, 'backward');
  assert.deepEqual(forward.ranges.map(r => [r.rootSectionId, r.from, r.to]), [['a', 2, 6], ['b', 0, 6], ['c', 0, 3]]);
  assert.deepEqual(backward.ranges, forward.ranges);
});
test('invalid endpoints and duplicate owners fail closed', () => {
  assert.equal(createVolumeSelection(identity, owners, a, a), null);
  assert.equal(createVolumeSelection(identity, owners, { ...a, position: -1 }, c), null);
  assert.equal(createVolumeSelection(identity, owners, a, { ...c, position: 7 }), null);
  assert.equal(createVolumeSelection(identity, owners, a, { ...c, position: 1.5 }), null);
  assert.equal(createVolumeSelection(identity, [owners[0]!, owners[0]!, owners[2]!], a, c), null);
  assert.equal(createVolumeSelection(identity, owners.slice(0, 2), a, c), null);
});
test('selection expires on tab change, document edit, owner replacement or reordering', () => {
  const selection = createVolumeSelection(identity, owners, a, c)!;
  assert.equal(volumeSelectionIsCurrent(selection, identity, owners), true);
  assert.equal(volumeSelectionIsCurrent(selection, { ...identity, tabId: 'other' }, owners), false);
  assert.equal(volumeSelectionIsCurrent(selection, identity, owners.map(o => o.rootSectionId === 'b' ? { ...o, doc: doc('abcd') } : o)), false);
  assert.equal(volumeSelectionIsCurrent(selection, identity, owners.map(o => o.rootSectionId === 'b' ? { ...o, identity: {} } : o)), false);
  assert.equal(volumeSelectionIsCurrent(selection, identity, [owners[0]!, owners[2]!, owners[1]!]), false);
});
