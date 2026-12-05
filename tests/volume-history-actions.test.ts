import test from 'node:test';
import assert from 'node:assert/strict';
import { createVolumeHistoryActions, type VolumeHistoryCommandPort } from '../src/editor/volumeHistoryActions';

function fixture() {
  const calls: string[] = [];
  let allowed = true, eligible = true;
  const port: VolumeHistoryCommandPort = {
    canExecute: () => allowed,
    executeDetailed: kind => { calls.push(kind); return 'uncertain'; },
  };
  let current: VolumeHistoryCommandPort | null = port;
  const actions = createVolumeHistoryActions(port, () => current, () => eligible);
  const event = (extra: Partial<Parameters<typeof actions.handleShortcut>[0]> = {}) => ({
    key: 'z', ctrlKey: true, metaKey: false, altKey: true, shiftKey: false,
    isComposing: false, repeat: false, preventDefault: () => { calls.push('prevent'); }, ...extra,
  });
  return { actions, calls, event, block: () => { allowed = false; },
    changeScope: () => { current = null; }, disable: () => { eligible = false; } };
}
test('explicit command never falls through after an uncertain dispatch', () => {
  const f = fixture();
  assert.equal(f.actions.execute('undo'), 'uncertain');
  assert.deepEqual(f.calls, ['undo']);
  assert.equal(f.actions.handleShortcut(f.event({ shiftKey: true })), true);
  assert.deepEqual(f.calls, ['undo', 'prevent', 'redo']);
});
test('blocked volume shortcut is consumed without dispatch', () => {
  const f = fixture(); f.block();
  assert.equal(f.actions.handleShortcut(f.event()), true);
  assert.deepEqual(f.calls, ['prevent']);
  assert.equal(f.actions.execute('undo'), 'blocked');
});
test('ordinary local undo, composition, repeats and stale scopes are untouched', () => {
  const f = fixture();
  for (const extra of [{ altKey: false }, { isComposing: true }, { repeat: true }]) {
    assert.equal(f.actions.handleShortcut(f.event(extra)), false);
  }
  f.changeScope();
  assert.equal(f.actions.execute('undo'), 'blocked');
  assert.equal(f.actions.handleShortcut(f.event()), false);
  assert.deepEqual(f.calls, []);
});
test('ineligible presentation cannot dispatch volume history', () => {
  const f = fixture(); f.disable();
  assert.equal(f.actions.available('undo'), false);
  assert.equal(f.actions.execute('redo'), 'blocked');
  assert.equal(f.actions.handleShortcut(f.event()), false);
  assert.deepEqual(f.calls, []);
});
