import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState, Plugin } from '@tiptap/pm/state';
import { history } from '@tiptap/pm/history';
import { createSampleManuscript } from '../src/document/sampleManuscript';
import { buildContinuousManuscriptDocument } from '../src/editor/continuousManuscriptDocument';
import { createVolumeSelection } from '../src/editor/volumeSelection';
import { createDetachedVolumeExecution } from '../src/editor/volumeDetachedExecution';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*', attrs: {
  omiBlockId: { default: null }, omiSectionId: { default: null }, omiBlockType: { default: null }, omiAnchorId: { default: null },
  omiParagraphStyleId: { default: null }, omiNextParagraphStyleId: { default: null },
} }, text: {} }, marks: { bold: {} } });
function fixture(reject = false, missingHistory = false) {
  const sections = ['a', 'b'].map(id => ({ id, title: '', blocks: [{ id: id + '-block', type: 'paragraph', content: 'abcd' }] }));
  const manuscript = { ...createSampleManuscript(), sections, proofing: undefined };
  const identity = { tabId: 'tab', manuscriptId: manuscript.id };
  const studies = sections.map(section => ({
    rootSectionId: section.id,
    state: EditorState.create({ schema, doc: schema.nodeFromJSON(buildContinuousManuscriptDocument([section])),
      plugins: [...(missingHistory && section.id === 'b' ? [] : [history()]), ...(reject && section.id === 'b' ? [new Plugin({ filterTransaction: tr => !tr.docChanged })] : [])] }),
  }));
  const execution = createDetachedVolumeExecution(identity, { hasOpenDocument: true, manuscript, pendingChangeSet: null }, studies);
  const selection = createVolumeSelection(identity, execution.readOwners(), { rootSectionId: 'a', position: 2 }, { rootSectionId: 'b', position: 3 })!;
  return { execution, selection };
}
const command = { kind: 'mark', name: 'bold', enabled: true } as const;
test('group formatting, native undo and redo update canonical working state together', () => {
  const { execution, selection } = fixture();
  const original = execution.readOwners().map(owner => owner.doc);
  assert.equal(execution.format(selection, command), 'applied');
  const formatted = execution.readOwners().map(owner => owner.doc);
  assert.ok(execution.readWorking().manuscript.sections.every(s => s.blocks[0]!.content.includes('bold')));
  assert.equal(execution.readWorking().pendingChangeSet?.events.length, 2);
  assert.equal(execution.history('undo'), 'applied');
  assert.ok(execution.readOwners().every((owner, i) => owner.doc.eq(original[i]!)));
  assert.ok(execution.readWorking().manuscript.sections.every(s => !s.blocks[0]!.content.includes('bold')));
  assert.equal(execution.history('redo'), 'applied');
  assert.ok(execution.readOwners().every((owner, i) => owner.doc.eq(formatted[i]!)));
  assert.equal(execution.confirmedCheckpointRequests, 3);
});
test('second study rejection leaves the complete working snapshot unchanged', () => {
  const { execution, selection } = fixture(true);
  const before = execution.readWorking();
  const owners = execution.readOwners();
  assert.equal(execution.format(selection, command), 'blocked');
  assert.equal(execution.readWorking(), before);
  assert.ok(execution.readOwners().every((owner, i) => owner.state === owners[i]!.state));
  assert.equal(execution.confirmedCheckpointRequests, 0);
});

test('missing native history in a second study blocks before publishing any editor or canonical state', () => {
  const { execution, selection } = fixture(false, true);
  const before = execution.readWorking();
  const owners = execution.readOwners();
  assert.equal(execution.format(selection, command), 'blocked');
  assert.equal(execution.readWorking(), before);
  assert.ok(execution.readOwners().every((owner, i) => owner.state === owners[i]!.state));
  assert.equal(execution.confirmedCheckpointRequests, 0);
  assert.equal(execution.valid, true);
});
