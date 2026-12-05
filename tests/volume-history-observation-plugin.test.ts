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
  const previous = state;
  const result = state.applyTransaction(state.tr.insertText('A', 1).setMeta('append-test', true));
  state = result.state;
  const batch = observer.getState(state);
  assert.equal(batch?.before, previous);
  assert.equal(batch?.transactions.length, 2);
  assert.deepEqual(batch?.transactions, result.transactions);
  assert.equal(calls.length, 0);
});
