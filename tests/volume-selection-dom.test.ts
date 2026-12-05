import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { createVolumeSelection } from '../src/editor/volumeSelection';
import { buildVolumeDOMRanges, resolveVolumePointerHit, volumePointerHitIsCurrent } from '../src/editor/volumeSelectionDOM';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} } });
function fixture(rootSectionId: string) {
  const doc = schema.node('doc', null, [schema.node('paragraph', null, schema.text('abcd'))]);
  const target = { closest: () => null } as unknown as Element;
  const node = {} as Node;
  const calls: number[] = [];
  const dom = { isConnected: true, closest: () => null, contains: (value: unknown) => value === target || value === node,
    ownerDocument: { createRange: () => ({ collapsed: false, setStart: (_node: Node, offset: number) => calls.push(offset),
      setEnd: (_node: Node, offset: number) => calls.push(offset) }) } };
  const state = { doc };
  const view = { dom, state, posAtCoords: () => ({ pos: 2, inside: 0 }), domAtPos: (pos: number) => ({ node, offset: pos }) } as unknown as EditorView;
  return { owner: { rootSectionId, identity: {}, view }, doc, target, dom, state, calls };
}
test('coordinate hit belongs to exactly one connected view and exact document', () => {
  const a = fixture('a'), b = fixture('b');
  const owners = [a.owner, b.owner];
  const hit = resolveVolumePointerHit(owners, a.target, 10, 20)!;
  assert.equal(hit.point.position, 2);
  assert.equal(hit.point.rootSectionId, 'a');
  assert.equal(volumePointerHitIsCurrent(hit, owners), true);
  assert.equal(resolveVolumePointerHit(owners, null, 10, 20), null);
  assert.equal(resolveVolumePointerHit(owners, a.target, NaN, 20), null);
  assert.equal(resolveVolumePointerHit([a.owner, a.owner], a.target, 10, 20), null);
  a.dom.isConnected = false;
  assert.equal(volumePointerHitIsCurrent(hit, owners), false);
  assert.equal(resolveVolumePointerHit(owners, a.target, 10, 20), null);
});
test('DOM ranges follow canonical order without native selection dispatch', () => {
  const a = fixture('a'), b = fixture('b');
  const owners = [a.owner, b.owner];
  const selection = createVolumeSelection({ tabId: 'tab', manuscriptId: 'volume' },
    [a, b].map(f => ({ rootSectionId: f.owner.rootSectionId, identity: f.owner.identity, doc: f.doc })),
    { rootSectionId: 'b', position: 3 }, { rootSectionId: 'a', position: 2 })!;
  assert.equal(buildVolumeDOMRanges(selection, owners)?.length, 2);
  assert.deepEqual(a.calls, [2, 6]); assert.deepEqual(b.calls, [0, 3]);
  b.dom.isConnected = false;
  assert.equal(buildVolumeDOMRanges(selection, owners), null);
});
