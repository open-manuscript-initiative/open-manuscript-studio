import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import { history, closeHistory } from '@tiptap/pm/history';
import { createVolumeHistorySession, type VolumeHistoryGroupCommit } from '../src/editor/volumeHistorySession';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} } });
function fixture(session: ReturnType<typeof createVolumeHistorySession>) {
  let state = EditorState.create({ schema, doc: schema.node('doc', null, [schema.node('paragraph')]), plugins: [history()] });
  let visible = true;
  const owner = {
    identity: {},
    readState: () => state,
    usable: () => visible,
    dispatch(tr: Transaction) {
      const before = state;
      const result = state.applyTransaction(tr);
      state = result.state;
      session.observe(owner, before, state, result.transactions);
    },
  };
  assert.equal(session.register(owner), true);
  return { owner, text: () => state.doc.textContent, hide: () => { visible = false; },
    edit: (value: string) => owner.dispatch(closeHistory(state.tr.insertText(value, 1))),
    type: (value: string, time: number) => owner.dispatch(state.tr.insertText(value, state.doc.content.size - 1).setTime(time)) };
}
test('session routes native history to the latest owner and redoes in global order', () => {
  const s = createVolumeHistorySession(), a = fixture(s), b = fixture(s);
  a.edit('A'); b.edit('B');
  assert.equal(s.execute('undo'), true); assert.equal(b.text(), ''); assert.equal(a.text(), 'A');
  assert.equal(s.execute('undo'), true); assert.equal(a.text(), '');
  assert.equal(s.execute('redo'), true); assert.equal(a.text(), 'A');
  assert.equal(s.execute('redo'), true); assert.equal(b.text(), 'B');
});
test('unavailable latest owner cannot redirect undo to another study', () => {
  const s = createVolumeHistorySession(), a = fixture(s), b = fixture(s);
  a.edit('A'); b.edit('B'); b.hide();
  assert.equal(s.execute('undo'), false); assert.equal(a.text(), 'A'); assert.equal(b.text(), 'B');
  s.unregister(b.owner); assert.equal(s.valid, false);
});
test('external reconciliation invalidates global routing', () => {
  const s = createVolumeHistorySession(), a = fixture(s);
  a.edit('A'); a.owner.dispatch(a.owner.readState().tr.insertText('X', 1).setMeta('addToHistory', false));
  assert.equal(s.valid, false); assert.equal(s.execute('undo'), false); assert.equal(a.text(), 'XA');
});

test('command availability is read-only and an inaccessible target blocks rather than redirects', () => {
  const s = createVolumeHistorySession(), a = fixture(s), b = fixture(s);
  a.edit('A'); b.edit('B');
  assert.equal(s.canExecute('undo'), true);
  assert.equal(s.canExecute('redo'), false);
  assert.equal(b.text(), 'B');
  b.hide();
  assert.equal(s.canExecute('undo'), false);
  assert.equal(s.executeDetailed('undo'), 'blocked');
  assert.equal(a.text(), 'A');
  assert.equal(b.text(), 'B');
});
test('a command that throws after dispatch is uncertain, not safe to retry', () => {
  const s = createVolumeHistorySession(), a = fixture(s);
  a.edit('A');
  const dispatch = a.owner.dispatch;
  a.owner.dispatch = tr => { dispatch(tr); throw new Error('after dispatch'); };
  assert.equal(s.executeDetailed('undo'), 'uncertain');
  assert.equal(a.text(), '');
  assert.equal(s.valid, false);
  assert.equal(s.executeDetailed('undo'), 'blocked');
});
test('owner loss during a native command invalidates its result', () => {
  const s = createVolumeHistorySession(), a = fixture(s);
  a.edit('A');
  const dispatch = a.owner.dispatch;
  a.owner.dispatch = tr => { dispatch(tr); s.unregister(a.owner); };
  assert.equal(s.executeDetailed('undo'), 'uncertain');
  assert.equal(s.valid, false);
});

test('consecutive typing in one study preserves the native group', () => {
  const s = createVolumeHistorySession(), a = fixture(s), b = fixture(s);
  a.type('A', 1000); a.type('B', 1001); b.type('C', 1002);
  assert.equal(s.valid, true);
  assert.equal(s.execute('undo'), true); assert.equal(b.text(), '');
  assert.equal(s.execute('undo'), true); assert.equal(a.text(), '');
});
test('a native group that spans another study is not globally orderable', () => {
  const s = createVolumeHistorySession(), a = fixture(s), b = fixture(s);
  a.type('A', 1000); b.type('B', 1001); a.type('C', 1002);
  assert.equal(s.valid, false);
  assert.equal(s.executeDetailed('undo'), 'blocked');
  assert.equal(a.text(), 'AC'); assert.equal(b.text(), 'B');
});
test('the conservative native depth cap disables global routing before default pruning', () => {
  const s = createVolumeHistorySession(), a = fixture(s);
  for (let i = 0; i < 50; i++) a.edit('x');
  assert.equal(s.valid, false);
  assert.equal(s.canExecute('undo'), false);
  assert.equal(a.text().length, 50);
});

test('coverage requires the exact set of independently observed owners', () => {
  const s = createVolumeHistorySession(), a = fixture(s), b = fixture(s);
  assert.equal(s.covers([a.owner.identity, b.owner.identity]), true);
  assert.equal(s.covers([a.owner.identity]), false);
  assert.equal(s.covers([a.owner.identity, a.owner.identity]), false);
  assert.equal(s.covers([a.owner.identity, {}]), false);
  s.unregister(b.owner);
  assert.equal(s.covers([a.owner.identity, b.owner.identity]), false);
});

test('native command must be confirmed by the exact observed transaction', () => {
  const s = createVolumeHistorySession(), a = fixture(s);
  a.edit('A');
  a.owner.dispatch = () => {};
  assert.equal(s.executeDetailed('undo'), 'uncertain');
  assert.equal(a.text(), 'A');
  assert.equal(s.valid, false);
});
test('another owner changing during dispatch invalidates the command', () => {
  const s = createVolumeHistorySession(), a = fixture(s), b = fixture(s);
  a.edit('A'); b.edit('B');
  const dispatch = b.owner.dispatch;
  b.owner.dispatch = tr => { dispatch(tr); a.edit('X'); };
  assert.equal(s.executeDetailed('undo'), 'uncertain');
  assert.equal(s.valid, false);
  assert.equal(s.canExecute('redo'), false);
  assert.equal(a.text(), 'XA'); assert.equal(b.text(), '');
});
test('a command observed with additional transactions cannot be confirmed', () => {
  const s = createVolumeHistorySession(), a = fixture(s);
  a.edit('A');
  const dispatch = a.owner.dispatch;
  a.owner.dispatch = tr => {
    dispatch(tr);
    a.owner.dispatch = dispatch;
    a.edit('X');
  };
  assert.equal(s.executeDetailed('undo'), 'uncertain');
  assert.equal(s.valid, false);
  assert.equal(a.text(), 'X');
});

test('registration uses the actual mounted state even before the editor accessor is ready', () => {
  const s = createVolumeHistorySession();
  const state = EditorState.create({ schema, doc: schema.node('doc', null, [schema.node('paragraph')]), plugins: [history()] });
  const owner = { readState: () => { throw new Error('view not assigned'); }, dispatch: () => {}, usable: () => false };
  assert.equal(s.register(owner, state), true);
  assert.equal(s.valid, true);
});
test('mounted native history cannot be hidden by a stale empty editor state', () => {
  const s = createVolumeHistorySession();
  const empty = EditorState.create({ schema, doc: schema.node('doc', null, [schema.node('paragraph')]), plugins: [history()] });
  const edited = empty.apply(empty.tr.insertText('A', 1));
  assert.equal(s.register({ readState: () => empty, dispatch: () => {}, usable: () => true }, edited), false);
  assert.equal(s.valid, false);
});

test('external initialization before the first history event establishes a clean baseline', () => {
  const s = createVolumeHistorySession(), a = fixture(s), b = fixture(s);
  a.owner.dispatch(a.owner.readState().tr.insertText('Initial', 1).setMeta('addToHistory', false));
  assert.equal(s.valid, true);
  assert.equal(s.canExecute('undo'), false);
  a.edit('A'); b.edit('B');
  assert.equal(s.execute('undo'), true);
  assert.equal(b.text(), '');
  assert.equal(s.execute('undo'), true);
  assert.equal(a.text(), 'Initial');
  a.owner.dispatch(a.owner.readState().tr.insertText('X', 1).setMeta('addToHistory', false));
  assert.equal(s.valid, false);
  assert.equal(s.invalidationReason, 'native-observation:ambiguous');
});

test('explicit group adapter records and reverses the complete native history group', () => {
  const s = createVolumeHistorySession(), a = fixture(s), b = fixture(s);
  // Test-only synchronous dispatcher. Not an atomic production adapter.
  const commit: VolumeHistoryGroupCommit = (members, validate) => {
    assert.equal(validate(), true);
    for (const member of members) member.owner.dispatch(member.transaction);
    return 'applied';
  };
  const members = [a.owner, b.owner].map(owner => {
    const before = owner.readState();
    return { owner, before, transaction: closeHistory(before.tr.insertText('X', 1)) };
  });
  assert.equal(s.executeGroupEdit(members, commit), 'applied');
  assert.equal(s.executeDetailed('undo'), 'blocked');
  assert.equal(s.executeGroupHistory('undo', commit), 'applied');
  assert.equal(a.text(), ''); assert.equal(b.text(), '');
  assert.equal(s.executeGroupHistory('redo', commit), 'applied');
  assert.equal(a.text(), 'X'); assert.equal(b.text(), 'X');
});
test('partial group observation invalidates routing rather than accepting success', () => {
  const s = createVolumeHistorySession(), a = fixture(s), b = fixture(s);
  const members = [a.owner, b.owner].map(owner => {
    const before = owner.readState();
    return { owner, before, transaction: closeHistory(before.tr.insertText('X', 1)) };
  });
  assert.equal(s.executeGroupEdit(members, group => {
    group[0]!.owner.dispatch(group[0]!.transaction);
    return 'applied';
  }), 'uncertain');
  assert.equal(s.valid, false);
  assert.equal(s.executeGroupHistory('undo', () => 'applied'), 'blocked');
});
