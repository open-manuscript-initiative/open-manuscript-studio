import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState, Plugin } from '@tiptap/pm/state';
import { history, undo, redo, closeHistory } from '@tiptap/pm/history';
import { observeNativeHistory } from '../src/editor/nativeHistoryObserver';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} } });
const fixture = () => EditorState.create({ schema, doc: schema.node('doc', null, [schema.node('paragraph')]), plugins: [history()] });

test('native history events and last redo are distinguished', () => {
  let state = fixture();
  const apply = (tr: Parameters<EditorState['apply']>[0]) => {
    const before = state;
    const result = state.applyTransaction(tr);
    state = result.state;
    return observeNativeHistory(before, state, result.transactions);
  };
  assert.equal(apply(closeHistory(state.tr.insertText('a', 1))), 'event');
  assert.equal(apply(state.tr.setMeta('test', true)), 'none');
  undo(state, tr => assert.equal(apply(tr), 'undo'));
  redo(state, tr => assert.equal(apply(tr), 'redo'));
});

test('grouped edits are candidates; external reconciliation remains ambiguous', () => {
  const before = fixture();
  const first = before.apply(before.tr.insertText('a', 1).setTime(1000));
  const grouped = first.applyTransaction(first.tr.insertText('b', 2).setTime(1001));
  assert.equal(observeNativeHistory(first, grouped.state, grouped.transactions), 'group-candidate');
  const external = first.applyTransaction(first.tr.insertText('x', 1).setMeta('addToHistory', false));
  assert.equal(observeNativeHistory(first, external.state, external.transactions), 'ambiguous');
});

test('native normalization appended to an edit is one observed event', () => {
  const append = new Plugin({ appendTransaction: (transactions, _old, next) =>
    transactions.some(tr => tr.getMeta('normalize-test')) ? next.tr.insertText('!', 1) : null });
  const before = EditorState.create({ schema, doc: schema.node('doc', null, [schema.node('paragraph')]), plugins: [history(), append] });
  const batch = before.applyTransaction(before.tr.insertText('A', 1).setMeta('normalize-test', true));
  assert.equal(batch.transactions.length, 2);
  assert.equal(observeNativeHistory(before, batch.state, batch.transactions), 'event');
});
test('unrelated transactions cannot masquerade as an appended history event', () => {
  const before = fixture();
  const first = before.tr.insertText('A', 1);
  const mid = before.apply(first);
  const second = mid.tr.insertText('B', 2);
  assert.equal(observeNativeHistory(before, mid.apply(second), [first, second]), 'ambiguous');
});
