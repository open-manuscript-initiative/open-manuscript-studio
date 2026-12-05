import test from 'node:test';
import assert from 'node:assert/strict';
import { createVolumeHistoryJournal } from '../src/editor/volumeHistoryJournal';

test('native events are ordered across independent owners', () => {
  const a = {}, b = {}, j = createVolumeHistoryJournal();
  j.register(a, 0); j.register(b, 0);
  assert.equal(j.record(a, 1, true), true);
  assert.equal(j.record(b, 1, true), true);
  assert.equal(j.peek('undo', () => 1), b);
  assert.equal(j.commit('undo', b, 0), true);
  assert.equal(j.peek('undo', () => 1), a);
  assert.equal(j.commit('undo', a, 0), true);
  assert.equal(j.peek('redo', () => 0), a);
  assert.equal(j.commit('redo', a, 1), true);
  assert.equal(j.peek('redo', () => 0), b);
});
test('stale depth and removed owners fail closed', () => {
  const a = {}, b = {}, j = createVolumeHistoryJournal();
  j.register(a, 0); j.register(b, 0); j.record(a, 1, true); j.record(b, 1, true);
  assert.equal(j.peek('undo', () => 0), null);
  j.unregister(b);
  assert.equal(j.peek('undo', () => 1), null);
});
test('new events discard redo and ambiguous grouping invalidates chronology', () => {
  const a = {}, b = {}, j = createVolumeHistoryJournal();
  j.register(a, 0); j.register(b, 0); j.record(a, 1, true); j.commit('undo', a, 0);
  j.record(b, 1, true);
  assert.equal(j.peek('redo', () => 0), null);
  assert.equal(j.record(b, 1, true), false);
  assert.equal(j.peek('undo', () => 1), null);
});

test('grouped native events retain chronology with ordinary edits', () => {
  const a = {}, b = {}, j = createVolumeHistoryJournal();
  j.register(a, 0); j.register(b, 0);
  assert.equal(j.record(a, 1, true), true);
  assert.equal(j.recordGroup([{ owner: a, depth: 2 }, { owner: b, depth: 1 }]), true);
  const depths = new Map([[a, 2], [b, 1]]);
  const read = (owner: object) => depths.get(owner) ?? null;
  assert.equal(j.peek('undo', read), null);
  assert.deepEqual(j.peekGroup('undo', read), [{ owner: a, depth: 2 }, { owner: b, depth: 1 }]);
  assert.equal(j.commitGroup('undo', [{ owner: a, depth: 1 }, { owner: b, depth: 0 }]), true);
  depths.set(a, 1); depths.set(b, 0);
  assert.equal(j.peek('undo', read), a);
  assert.equal(j.peek('redo', read), null);
  assert.equal(j.commitGroup('redo', [{ owner: a, depth: 2 }, { owner: b, depth: 1 }]), true);
});
test('group depth mismatch and partial commit fail closed', () => {
  const a = {}, b = {}, j = createVolumeHistoryJournal();
  j.register(a, 0); j.register(b, 0);
  j.recordGroup([{ owner: a, depth: 1 }, { owner: b, depth: 1 }]);
  assert.equal(j.peekGroup('undo', owner => owner === a ? 1 : 0), null);
  assert.equal(j.commit('undo', a, 0), false);
  assert.equal(j.peekGroup('undo', () => 1), null);
});
test('native grouping cannot extend just one member of a grouped event', () => {
  const a = {}, b = {}, j = createVolumeHistoryJournal();
  j.register(a, 0); j.register(b, 0);
  j.recordGroup([{ owner: a, depth: 1 }, { owner: b, depth: 1 }]);
  assert.equal(j.extendLatest(a, 1), false);
  assert.equal(j.peekGroup('undo', () => 1), null);
});
