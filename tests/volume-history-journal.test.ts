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
