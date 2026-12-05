import assert from 'node:assert/strict';
import test from 'node:test';
import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { history, undo, redo, undoDepth, redoDepth } from '@tiptap/pm/history';
import { createWorkspaceDocumentSession, type WorkspaceDocumentIdentity, type WorkspaceEditorPort } from '../src/workspace/documentSession';
import { buildContinuousManuscriptDocument, projectContinuousManuscriptDocument } from '../src/editor/continuousManuscriptDocument';
import type { OmiSection } from '../src/types/omi';
import type { Editor } from '@tiptap/core';
import { createSharedStudySurface, type SharedStudyOwner, type SharedStudyConfiguration } from '../src/workspace/sharedStudySurface';
import { getContinuousPublicationPolicy, setContinuousPublicationPolicy } from '../src/editor/continuousPublicationPolicy';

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

function surfaceFixture() {
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(buildContinuousManuscriptDocument(fixture)), plugins: [history()] });
  const element = () => ({ isConnected: true, parentNode: null as unknown, appendChild(child: { parentNode: unknown; isConnected: boolean }) {
    child.parentNode = this; child.isConnected = this.isConnected; return child;
  } }) as unknown as HTMLElement;
  const home = element(), host = element(), destination = element();
  const editor = { isDestroyed: false, get state() { return state; }, view: { dispatch(tr: Transaction) { state = state.apply(tr); } } } as unknown as Editor;
  const owner: SharedStudyOwner = { blockId: 'document-a', editor, home, host };
  const configuration: SharedStudyConfiguration = { editable: true, corrections: [], flowBreaks: [], textFlowBreaks: [], nextStyles: new Map([['body', 'body']]), defaultStyle: 'body' };
  const surface = createSharedStudySurface(identity);
  return { surface, owner, configuration, destination, read: () => state, apply: (tr: Transaction) => { state = state.apply(tr); } };
}

test('mounted document projection retains its exact real state and undo owner without transactions', () => {
  const f = surfaceFixture();
  f.apply(f.read().tr.insertText('AUTHOR ', 1));
  const edited = f.read();
  const unregister = f.surface.register(f.owner)!;
  for (let i = 0; i < 3; i++) {
    const lease = f.surface.project(f.owner, f.destination, f.configuration)!;
    assert.ok(lease);
    assert.equal(f.owner.host.parentNode, f.destination);
    assert.equal(f.read(), edited);
    lease.update({ ...f.configuration, editable: false });
    assert.equal(f.read(), edited);
    lease.release();
    assert.equal(f.owner.host.parentNode, f.owner.home);
    assert.equal(f.read(), edited);
  }
  assert.equal(undo(f.read(), f.apply), true);
  assert.equal(f.read().doc.textContent.includes('AUTHOR'), false);
  assert.equal(redo(f.read(), f.apply), true);
  assert.ok(f.read().doc.eq(edited.doc));
  unregister();
});

test('projection rejects a competing owner/destination and ignores released callbacks', () => {
  const f = surfaceFixture(), other = surfaceFixture();
  const unregister = f.surface.register(f.owner)!;
  assert.equal(f.surface.register(other.owner), undefined);
  assert.equal(f.surface.project(other.owner, f.destination, f.configuration), null);
  const a = f.surface.project(f.owner, f.destination, f.configuration)!;
  assert.equal(f.surface.project(f.owner, other.destination, f.configuration), null);
  a.release();
  const b = f.surface.project(f.owner, other.destination, f.configuration)!;
  a.update({ ...f.configuration, editable: false });
  a.release();
  assert.equal(f.owner.host.parentNode, other.destination);
  assert.equal(f.surface.store.getState().projection?.configuration.editable, true);
  b.release(); unregister();
});

test('owner release restores the live host and prevents stale projection in another document scope', () => {
  const f = surfaceFixture();
  const unregister = f.surface.register(f.owner)!;
  const lease = f.surface.project(f.owner, f.destination, f.configuration)!;
  unregister(); unregister(); lease.release();
  assert.equal(f.owner.host.parentNode, f.owner.home);
  assert.equal(f.surface.store.getState().owner, null);
  assert.equal(f.surface.project(f.owner, f.destination, f.configuration), null);
  const next = createSharedStudySurface({ tabId: 'other-tab', manuscriptId: 'other-document' });
  assert.equal(next.project(f.owner, f.destination, f.configuration), null);
});

test('unmounted and destroyed views cannot start a projection', () => {
  for (const kind of ['host', 'destination', 'destroyed'] as const) {
    const f = surfaceFixture();
    f.surface.register(f.owner);
    if (kind === 'destroyed') Object.defineProperty(f.owner.editor, 'isDestroyed', { value: true });
    else Object.defineProperty(kind === 'host' ? f.owner.host : f.destination, 'isConnected', { value: false });
    assert.equal(f.surface.project(f.owner, f.destination, f.configuration), null);
    assert.equal(f.surface.store.getState().projection, null);
  }
});

test('publication next-style policy is owner-scoped and stale cleanup cannot remove a newer policy', () => {
  const a = {}, b = {};
  const first = { nextStyles: new Map([['heading', 'body']]), defaultStyle: 'body' };
  const second = { nextStyles: new Map([['heading', 'quote']]), defaultStyle: 'quote' };
  const clearFirst = setContinuousPublicationPolicy(a, first);
  const clearSecond = setContinuousPublicationPolicy(a, second);
  clearFirst();
  assert.equal(getContinuousPublicationPolicy(a), second);
  assert.equal(getContinuousPublicationPolicy(b), undefined);
  clearSecond();
  assert.equal(getContinuousPublicationPolicy(a), undefined);
});
