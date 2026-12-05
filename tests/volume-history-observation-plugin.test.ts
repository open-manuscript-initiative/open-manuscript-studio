import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState, Plugin } from '@tiptap/pm/state';
import { history } from '@tiptap/pm/history';
import { createVolumeHistoryObservationPlugin } from '../src/editor/volumeHistoryObservationPlugin';
import type { createVolumeHistorySession } from '../src/editor/volumeHistorySession';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} } });
test('observer retains root and appended transactions as one applied batch', () => {
  const calls: unknown[] = [];
  const session = {
    register: () => true,
    unregister: () => { calls.push('unregister'); },
    observe: (...args: unknown[]) => { calls.push(args); },
  } as unknown as ReturnType<typeof createVolumeHistorySession>;
  const owner = { readState: () => state, dispatch: () => {}, usable: () => true };
  const observer = createVolumeHistoryObservationPlugin(session, owner);
  const append = new Plugin({ appendTransaction: (transactions, _old, next) =>
    transactions.some(tr => tr.getMeta('append-test')) ? next.tr.insertText('!', 1) : null });
  let state = EditorState.create({ schema, doc: schema.node('doc', null, [schema.node('paragraph')]), plugins: [history(), observer, append] });
  const result = state.applyTransaction(state.tr.insertText('A', 1).setMeta('append-test', true));
  state = result.state;
  const batch = observer.getState(state);
  assert.equal(batch?.previousToken, null);
  assert.equal(batch?.transactions.length, 2);
  assert.deepEqual(batch?.transactions, result.transactions);
  assert.equal(calls.length, 0);
});

test('synchronous plugin view recreation preserves registration but real destruction releases it', async () => {
  const calls: string[] = [];
  const session = { register: () => { calls.push('register'); return true; }, unregister: () => { calls.push('unregister'); }, observe: () => {} } as unknown as ReturnType<typeof createVolumeHistorySession>;
  const state = EditorState.create({ schema, doc: schema.node('doc', null, [schema.node('paragraph')]), plugins: [history()] });
  const owner = { readState: () => state, dispatch: () => {}, usable: () => true };
  const plugin = createVolumeHistoryObservationPlugin(session, owner);
  const mounted = state.reconfigure({ plugins: [...state.plugins, plugin] });
  const view = { state: mounted } as Parameters<NonNullable<typeof plugin.spec.view>>[0];
  const first = plugin.spec.view!(view);
  first.destroy?.();
  const second = plugin.spec.view!(view);
  await Promise.resolve();
  assert.deepEqual(calls, ['register']);
  second.destroy?.();
  await Promise.resolve();
  assert.deepEqual(calls, ['register', 'unregister']);
});
