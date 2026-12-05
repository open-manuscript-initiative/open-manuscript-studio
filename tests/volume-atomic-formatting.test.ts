import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { createVolumeSelection } from '../src/editor/volumeSelection';
import { createVolumeFormattingExecutor, type VolumeAtomicPort } from '../src/editor/volumeAtomicFormatting';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} }, marks: { bold: {} } });
const identity = { tabId: 'tab', manuscriptId: 'volume' };
const command = { kind: 'mark', name: 'bold', enabled: true } as const;
function fixture() {
  const owners = ['a', 'b'].map(rootSectionId => {
    const doc = schema.node('doc', null, [schema.node('paragraph', null, schema.text('abcd'))]);
    return { rootSectionId, identity: {}, doc, editable: true, state: EditorState.create({ schema, doc }) };
  });
  const selection = createVolumeSelection(identity, owners, { rootSectionId: 'a', position: 2 }, { rootSectionId: 'b', position: 3 })!;
  return { owners, selection };
}
test('executor submits one complete request, never individual editor dispatches', () => {
  const { owners, selection } = fixture();
  let calls = 0;
  const executor = createVolumeFormattingExecutor({
    readIdentity: () => identity, readOwners: () => owners,
    commit(request) {
      calls++;
      assert.equal(request.validate(), true);
      assert.equal(request.members.length, 2);
      assert.deepEqual(request.members.map(m => m.rootSectionId), ['a', 'b']);
      return 'applied';
    },
  });
  assert.equal(executor.execute(selection, command), 'applied');
  assert.equal(calls, 1);
});
test('stale or locked selection never reaches commit', () => {
  const { owners, selection } = fixture();
  const executor = createVolumeFormattingExecutor({
    readIdentity: () => identity, readOwners: () => owners.map(o => ({ ...o, editable: false })),
    commit() { assert.fail('must not commit'); },
  });
  assert.equal(executor.execute(selection, command), 'blocked');
});
test('uncertain or throwing commit quarantines the executor without retries', () => {
  for (const commit of [() => 'uncertain' as const, () => { throw new Error('partial publication unknown'); }]) {
    const { owners, selection } = fixture();
    let calls = 0;
    const port: VolumeAtomicPort = { readIdentity: () => identity, readOwners: () => owners,
      commit() { calls++; return commit(); } };
    const executor = createVolumeFormattingExecutor(port);
    assert.equal(executor.execute(selection, command), 'uncertain');
    assert.equal(executor.quarantined, true);
    assert.equal(executor.execute(selection, command), 'blocked');
    assert.equal(calls, 1);
  }
});
test('adapter validation rejects identity or state changes at commit boundary', () => {
  const { owners, selection } = fixture();
  let current = identity;
  const executor = createVolumeFormattingExecutor({
    readIdentity: () => current, readOwners: () => owners,
    commit(request) {
      current = { ...identity, tabId: 'other' };
      assert.equal(request.validate(), false);
      return 'blocked';
    },
  });
  assert.equal(executor.execute(selection, command), 'blocked');
  assert.equal(executor.quarantined, false);
});
