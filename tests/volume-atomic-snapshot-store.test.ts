import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState, Plugin } from '@tiptap/pm/state';
import { createVolumeSelection } from '../src/editor/volumeSelection';
import { createVolumeFormattingExecutor } from '../src/editor/volumeAtomicFormatting';
import { createDetachedVolumeAtomicStore } from '../src/editor/volumeAtomicSnapshotStore';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*' }, text: {} }, marks: { bold: {} } });
const identity = { tabId: 'tab', manuscriptId: 'volume' };
const command = { kind: 'mark', name: 'bold', enabled: true } as const;
function fixture(reject = false) {
  const owners = ['a', 'b'].map(rootSectionId => {
    const doc = schema.node('doc', null, [schema.node('paragraph', null, schema.text('abcd'))]);
    const plugins = reject && rootSectionId === 'b' ? [new Plugin({ filterTransaction: tr => !tr.docChanged })] : [];
    return { rootSectionId, identity: {}, doc, editable: true, state: EditorState.create({ schema, doc, plugins }) };
  });
  const store = createDetachedVolumeAtomicStore(identity, owners);
  const selection = () => createVolumeSelection(identity, store.port.readOwners(), { rootSectionId: 'a', position: 2 }, { rootSectionId: 'b', position: 3 })!;
  return { store, selection, executor: createVolumeFormattingExecutor(store.port) };
}
test('detached adapter publishes all staged states and undoes/redoes one group', () => {
  const { store, selection, executor } = fixture();
  const before = store.port.readOwners();
  assert.equal(executor.execute(selection(), command), 'applied');
  const after = store.port.readOwners();
  assert.equal(store.undoDepth, 1);
  assert.ok(after.every((owner, index) => !owner.doc.eq(before[index]!.doc)));
  assert.equal(store.undo(), true);
  assert.equal(store.port.readOwners(), before);
  assert.equal(store.redo(), true);
  assert.equal(store.port.readOwners(), after);
});
test('rejected second transaction publishes neither state nor history', () => {
  const { store, selection, executor } = fixture(true);
  const before = store.port.readOwners();
  assert.equal(executor.execute(selection(), command), 'blocked');
  assert.equal(store.port.readOwners(), before);
  assert.equal(store.undoDepth, 0);
});
test('new grouped edit after undo clears the redo branch', () => {
  const { store, selection, executor } = fixture();
  assert.equal(executor.execute(selection(), command), 'applied');
  assert.equal(store.undo(), true);
  assert.equal(store.redoDepth, 1);
  assert.equal(executor.execute(selection(), command), 'applied');
  assert.equal(store.redoDepth, 0);
  assert.equal(store.redo(), false);
});
