import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState, Plugin } from '@tiptap/pm/state';
import { history } from '@tiptap/pm/history';
import type { EditorView } from '@tiptap/pm/view';
import { createVolumeHistoryObservationPlugin } from '../src/editor/volumeHistoryObservationPlugin';
import { createVolumeHistorySession } from '../src/editor/volumeHistorySession';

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

test('plugin view recreation retains observed history and actual removal invalidates it', async () => {
  const session = createVolumeHistorySession();
  let state: EditorState;
  let lifecycle: ReturnType<NonNullable<Plugin['spec']['view']>>;
  const fake = { get state() { return state; } } as EditorView;
  const owner = { readState: () => state, usable: () => true, dispatch: (tr: Parameters<EditorState['apply']>[0]) => {
    const before = state; state = state.apply(tr); lifecycle.update?.(fake, before);
  } };
  const observer = createVolumeHistoryObservationPlugin(session, owner);
  const native = history();
  state = EditorState.create({ schema, doc: schema.node('doc', null, [schema.node('paragraph')]), plugins: [native, observer] });
  lifecycle = observer.spec.view!(fake);
  owner.dispatch(state.tr.insertText('A', 1));
  assert.equal(session.canExecute('undo'), true);
  lifecycle.destroy?.();
  state = state.reconfigure({ plugins: [native, observer, new Plugin({})] });
  lifecycle = observer.spec.view!(fake);
  await Promise.resolve();
  assert.equal(session.valid, true);
  assert.equal(session.execute('undo'), true);
  assert.equal(state.doc.textContent, '');
  lifecycle.destroy?.();
  await Promise.resolve();
  assert.equal(session.valid, false);
  assert.equal(session.invalidationReason, 'editor-view-removed');
});
