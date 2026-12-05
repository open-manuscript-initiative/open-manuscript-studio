import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { createVolumeSelection } from '../src/editor/volumeSelection';
import { createVolumePointerSelection, type VolumePointerHit } from '../src/editor/volumePointerSelection';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} } });
function fixture() {
  const identity = { tabId: 'tab', manuscriptId: 'volume' };
  const owners = ['a', 'b', 'c'].map(rootSectionId => ({ rootSectionId, identity: {}, doc: schema.node('doc', null, [schema.node('paragraph', null, schema.text('abcd'))]) }));
  let selection: ReturnType<typeof createVolumeSelection> = null;
  let stale = false;
  const controller = createVolumePointerSelection({
    hit(x, y) {
      const owner = owners[x];
      return owner ? { owner: owner.identity, doc: owner.doc, point: { rootSectionId: owner.rootSectionId, position: y } } : null;
    },
    isCurrent: (_hit: VolumePointerHit) => !stale,
    select(anchor, head) { return selection = createVolumeSelection(identity, owners, anchor, head); },
    clear() { selection = null; },
  });
  const event = (x: number, y = 2, extra: Partial<Parameters<typeof controller.start>[0]> = {}) => ({
    pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y,
    altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...extra,
  });
  return { controller, event, selected: () => selection, expire: () => { stale = true; } };
}
test('native within-owner motion is untouched; crossing creates a canonical selection', () => {
  const f = fixture();
  assert.equal(f.controller.start(f.event(0)), true);
  assert.equal(f.controller.move(f.event(0, 3)), false);
  assert.equal(f.selected(), null);
  assert.equal(f.controller.move(f.event(2)), true);
  assert.equal(f.selected()?.ranges.length, 3);
  assert.equal(f.controller.finish(f.event(2, 3, { buttons: 0 })), true);
  assert.equal(f.selected()?.head.position, 3);
});
test('backward crossing and return to the anchor owner clear the logical range', () => {
  const f = fixture(); f.controller.start(f.event(2));
  assert.equal(f.controller.move(f.event(0)), true);
  assert.equal(f.selected()?.direction, 'backward');
  assert.equal(f.controller.move(f.event(2)), true);
  assert.equal(f.selected(), null);
  f.controller.finish(f.event(2, 2, { buttons: 0 }));
  assert.equal(f.selected(), null);
});
test('foreign pointers, modifiers, stale anchors and cancellation cannot produce ranges', () => {
  const f = fixture();
  assert.equal(f.controller.start(f.event(0, 2, { ctrlKey: true })), false);
  assert.equal(f.controller.start(f.event(0, 2, { pointerType: 'touch' })), false);
  f.controller.start(f.event(0));
  assert.equal(f.controller.move(f.event(2, 2, { pointerId: 3 })), false);
  assert.equal(f.selected(), null);
  f.controller.move(f.event(2)); f.expire();
  assert.equal(f.controller.move(f.event(1)), false);
  assert.equal(f.selected(), null);
  f.controller.cancel();
});
