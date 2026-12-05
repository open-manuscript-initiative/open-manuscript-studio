import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { adjacentStudyPoint, extendVolumeSelectionByStudy, volumeSelectionKeyDirection } from '../src/editor/volumeKeyboardSelection';
import { createVolumeSelection } from '../src/editor/volumeSelection';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} } });
const owners = ['a', 'b', 'c'].map(rootSectionId => ({ rootSectionId, identity: {}, doc: schema.node('doc', null, [schema.node('paragraph', null, schema.text('abcd'))]) }));
const identity = { tabId: 'tab', manuscriptId: 'volume' };
const anchor = { rootSectionId: 'a', position: 2 };
const select = (a: typeof anchor, h: typeof anchor) => createVolumeSelection(identity, owners, a, h);

test('study navigation resolves native text boundaries in canonical order', () => {
  assert.deepEqual(adjacentStudyPoint(owners, anchor, 1), { rootSectionId: 'b', position: 1 });
  assert.deepEqual(adjacentStudyPoint(owners, { rootSectionId: 'b', position: 2 }, -1), { rootSectionId: 'a', position: 5 });
  assert.equal(adjacentStudyPoint(owners, anchor, -1), null);
  assert.equal(adjacentStudyPoint(owners, { ...anchor, position: 99 }, 1), null);
});
test('repeated extension preserves the original anchor and reverses across studies', () => {
  const first = extendVolumeSelectionByStudy(owners, anchor, null, 1, select)!;
  const second = extendVolumeSelectionByStudy(owners, anchor, first, 1, select)!;
  assert.equal(second.ranges.length, 3);
  assert.deepEqual(second.anchor, anchor);
  const reverse = extendVolumeSelectionByStudy(owners, anchor, second, -1, select)!;
  assert.equal(reverse.ranges.length, 2);
  assert.equal(extendVolumeSelectionByStudy(owners, anchor, reverse, -1, select), null);
});
test('only explicit non-composing keyboard preview shortcuts are recognized', () => {
  const event = { key: 'PageDown', altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, isComposing: false, repeat: false };
  assert.equal(volumeSelectionKeyDirection(event), 1);
  assert.equal(volumeSelectionKeyDirection({ ...event, key: 'PageUp' }), -1);
  for (const extra of [{ altKey: false }, { shiftKey: false }, { ctrlKey: true }, { metaKey: true }, { isComposing: true }, { repeat: true }, { key: 'ArrowRight' }]) {
    assert.equal(volumeSelectionKeyDirection({ ...event, ...extra }), null);
  }
});
