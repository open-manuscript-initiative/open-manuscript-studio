import assert from 'node:assert/strict';
import test from 'node:test';
import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { history, undo, redo, undoDepth, redoDepth } from '@tiptap/pm/history';
import type { Transaction } from '@tiptap/pm/state';
import { createWorkspaceDocumentSession, type WorkspaceDocumentIdentity, type WorkspaceEditorPort } from '../src/workspace/documentSession';
import { buildContinuousManuscriptDocument, projectContinuousManuscriptDocument } from '../src/editor/continuousManuscriptDocument';
import type { OmiSection } from '../src/types/omi';

const schema = new Schema({ nodes: {
  doc: { content: 'block+' }, text: { group: 'inline' },
  paragraph: { group: 'block', content: 'text*', attrs: {
    omiBlockId: { default: null }, omiSectionId: { default: null },
    omiBlockType: { default: 'paragraph' }, omiAnchorId: { default: null },
    omiParagraphStyleId: { default: null }, omiNextParagraphStyleId: { default: null },
  } },
} });
const identity = { tabId: 'tab-a', manuscriptId: 'manuscript-a' };
const fixture: OmiSection[] = [{ id: 'section-a', title: '', blocks: [
  { id: 'block-a', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Alpha beta' }] }] }) },
  { id: 'block-b', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Gamma' }] }] }) },
] }];
function editorHarness(options: Partial<Pick<WorkspaceEditorPort, 'scope' | 'historyOwner' | 'identity'>> = {}) {
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(buildContinuousManuscriptDocument(fixture)), plugins: [history()] });
  let writes = 0;
  const port: WorkspaceEditorPort = {
    identity, scope: { kind: 'document' }, historyOwner: 'prosemirror',
    readState: () => state,
    dispatch(transaction: Transaction) { writes++; state = state.apply(transaction); },
    ...options,
  };
  return { port, writes: () => writes };
}

test('UWS-02 switches all three presentations without a state replacement or transaction', () => {
  const editor = editorHarness();
  const session = createWorkspaceDocumentSession(() => identity);
  const lease = session.attach(editor.port);
  assert.ok(lease);
  const state = editor.port.readState();
  assert.ok(session.dispatch(lease, state, state.tr.setSelection(TextSelection.create(state.doc, 8, 2))));
  const selected = editor.port.readState();
  assert.equal(selected.selection.anchor, 8);
  assert.equal(selected.selection.head, 2);
  const writes = editor.writes();
  for (const mode of ['proofreading', 'publication', 'manuscript'] as const) {
    assert.equal(session.switchWorkspace(lease, mode), 'changed');
    assert.equal(session.read(lease)?.mode, mode);
    assert.equal(session.read(lease)?.state, selected);
    assert.equal(editor.writes(), writes);
  }
  assert.equal(session.switchWorkspace(lease, 'manuscript'), 'unchanged');
});

test('real ProseMirror undo and redo survive mode changes on the same state owner', () => {
  const editor = editorHarness();
  const session = createWorkspaceDocumentSession(() => identity);
  const lease = session.attach(editor.port)!;
  const original = editor.port.readState();
  assert.ok(session.dispatch(lease, original, original.tr.insertText('New ', 1)));
  assert.equal(undoDepth(editor.port.readState()), 1);
  assert.equal(session.switchWorkspace(lease, 'publication'), 'changed');
  const edited = editor.port.readState();
  assert.equal(undoDepth(edited), 1);
  assert.ok(undo(edited, transaction => { assert.ok(session.dispatch(lease, edited, transaction)); }));
  assert.ok(editor.port.readState().doc.eq(original.doc));
  assert.equal(redoDepth(editor.port.readState()), 1);
  assert.equal(session.switchWorkspace(lease, 'proofreading'), 'changed');
  const undone = editor.port.readState();
  assert.ok(redo(undone, transaction => { assert.ok(session.dispatch(lease, undone, transaction)); }));
  assert.ok(editor.port.readState().doc.eq(edited.doc));
});

test('mode changes preserve OMI projection identity and block structure', () => {
  const editor = editorHarness();
  const session = createWorkspaceDocumentSession(() => identity);
  const lease = session.attach(editor.port)!;
  const state = editor.port.readState();
  assert.ok(session.dispatch(lease, state, state.tr.insertText('Edited ', 1)));
  const project = () => projectContinuousManuscriptDocument(editor.port.readState().doc.toJSON(), fixture);
  const expected = project();
  assert.deepEqual(expected.flatMap(section => section.blocks.map(block => block.id)), ['block-a', 'block-b']);
  assert.match(expected[0]!.blocks[0]!.content, /Edited Alpha beta/);
  for (const mode of ['proofreading', 'publication', 'manuscript'] as const) {
    assert.equal(session.switchWorkspace(lease, mode), 'changed');
    assert.deepEqual(project(), expected);
  }
});

test('a second editor cannot silently replace the existing history owner', () => {
  const editor = editorHarness();
  const session = createWorkspaceDocumentSession(() => identity);
  const first = session.attach(editor.port)!;
  assert.equal(session.attach(editorHarness().port), null);
  assert.equal(session.read(first)?.state, editor.port.readState());
  assert.equal(session.release(first), true);
  const second = session.attach(editor.port)!;
  assert.notEqual(first, second);
  assert.equal(session.release(first), false);
  assert.equal(session.read(first), null);
  assert.equal(session.read(second)?.state, editor.port.readState());
});

test('stale tab, closed document and stale state reject dispatch without writes', () => {
  let current: WorkspaceDocumentIdentity | null = identity;
  const editor = editorHarness();
  const session = createWorkspaceDocumentSession(() => current);
  const lease = session.attach(editor.port)!;
  const state = editor.port.readState();
  const stale = state.tr.insertText('Wrong ', 1);
  assert.ok(session.dispatch(lease, state, state.tr.setSelection(TextSelection.create(state.doc, 2))));
  assert.equal(session.dispatch(lease, state, stale), false);
  const after = editor.port.readState();
  current = { ...identity, tabId: 'reopened-tab' };
  assert.equal(session.switchWorkspace(lease, 'proofreading'), 'stale-session');
  assert.equal(session.dispatch(lease, after, after.tr.insertText('Wrong ', 1)), false);
  current = null;
  assert.equal(session.read(lease), null);
  assert.equal(editor.writes(), 1);
  assert.equal(session.release(lease), true);
  assert.equal(session.attach(editor.port), null);
});

test('study-scoped volume editors cannot impersonate full-document DTP', () => {
  const editor = editorHarness({ scope: { kind: 'study', rootSectionId: 'section-a' } });
  const session = createWorkspaceDocumentSession(() => identity);
  assert.equal(session.attach(editor.port, 'publication'), null);
  const lease = session.attach(editor.port)!;
  assert.equal(session.switchWorkspace(lease, 'proofreading'), 'changed');
  assert.equal(session.switchWorkspace(lease, 'publication'), 'incompatible-scope');
  assert.equal(session.read(lease)?.mode, 'proofreading');
  assert.equal(editor.writes(), 0);
});

test('collaboration ownership is not replaced by a local DTP history', () => {
  const editor = editorHarness({ historyOwner: 'collaboration' });
  const session = createWorkspaceDocumentSession(() => identity);
  assert.equal(session.attach(editor.port, 'publication'), null);
  const lease = session.attach(editor.port)!;
  assert.equal(session.switchWorkspace(lease, 'proofreading'), 'changed');
  assert.equal(session.switchWorkspace(lease, 'publication'), 'collaboration-publication-unverified');
  assert.equal(session.read(lease)?.historyOwner, 'collaboration');
  assert.equal(session.read(lease)?.state, editor.port.readState());
  assert.equal(editor.writes(), 0);
});
