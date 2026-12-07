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
import { selectSharedPublicationOwners } from '../src/workspace/sharedPublicationOwners';
import { createDocumentStructureProfile } from '../src/model/documentProfile';
import { shouldProgressivelyMountStudyEditors } from '../src/editor/progressiveStudyMounting';
import { partitionManuscriptStudies } from '../src/model/sectionStructure';
import { createInitialCollaborationDocument, projectCollaborationStudy, prepareCollaborationProjection } from '../src/editor/collaborationDocument';
import * as Y from 'yjs';
import { prepareCollaborationAcceptance } from '../src/editor/collaborationAcceptance';
import { readCollaborationAcceptanceEvidence } from '../src/editor/collaborationSessionEvidence';
import { publishConfirmedCollaborationAcceptance, acceptCurrentCollaborationContent } from '../src/app/collaborationAcceptanceActions';
import { useStudioStore } from '../src/app/useStudioStore';
import { useAuthStore } from '../src/store/authStore';
import { createVersionedTestManuscript } from './testManuscriptFixture';
import { createInitialVersioningEnvelope, extractManuscriptState } from '../src/model/versioning';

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

function surfaceFixture(rootSectionId?: string, count = 1, content?: string) {
  const sections: OmiSection[] = rootSectionId ? [{ id: rootSectionId, title: '', blocks: Array.from({ length: count }, (_, i) => ({
    id: `${rootSectionId}-block${count > 1 ? '-' + i : ''}`, type: 'paragraph', content: content ?? rootSectionId,
  })) }] : fixture;
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(buildContinuousManuscriptDocument(sections)), plugins: [history()] });
  const element = () => ({ isConnected: true, parentNode: null as unknown, appendChild(child: { parentNode: unknown; isConnected: boolean }) {
    child.parentNode = this; child.isConnected = this.isConnected; return child;
  } }) as unknown as HTMLElement;
  const home = element(), host = element(), destination = element();
  const editor = { isDestroyed: false, get state() { return state; }, view: { dispatch(tr: Transaction) { state = state.apply(tr); } } } as unknown as Editor;
  const owner: SharedStudyOwner = { blockId: rootSectionId ? `omi-study-${rootSectionId}` : 'document-a', editor, home, host,
    scope: rootSectionId ? { kind: 'study', rootSectionId } : { kind: 'document' } };
  const configuration: SharedStudyConfiguration = { editable: true, corrections: [], flowBreaks: [], textFlowBreaks: [], nextStyles: new Map([['body', 'body']]), defaultStyle: 'body' };
  const surface = createSharedStudySurface(identity);
  return { surface, owner, configuration, destination, sections, read: () => state, apply: (tr: Transaction) => { state = state.apply(tr); } };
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

test('study publication requires its explicit matching scope, including an already projected lease', () => {
  const editor = editorHarness({ scope: { kind: 'study', rootSectionId: 'study-a' } });
  const session = createWorkspaceDocumentSession(() => identity);
  const lease = session.attach(editor.port)!;
  assert.equal(session.switchWorkspace(lease, 'publication'), 'incompatible-scope');
  assert.equal(session.switchWorkspace(lease, 'publication', { kind: 'study', rootSectionId: 'study-b' }), 'incompatible-scope');
  assert.equal(session.switchWorkspace(lease, 'publication', { kind: 'study', rootSectionId: 'study-a' }), 'changed');
  assert.equal(session.switchWorkspace(lease, 'publication'), 'incompatible-scope');
  assert.equal(editor.writes(), 0);
  session.release(lease);
  assert.equal(session.switchWorkspace(lease, 'publication', { kind: 'study', rootSectionId: 'study-a' }), 'stale-session');
});

test('two study projections retain independent real histories and current owner identity', () => {
  const a = surfaceFixture('a'), b = surfaceFixture('b');
  a.apply(a.read().tr.insertText('AUTHOR ', 1));
  b.apply(b.read().tr.insertText('EDITOR ', 1));
  const stateA = a.read(), stateB = b.read();
  const releaseA = a.surface.register(a.owner)!, releaseB = a.surface.register(b.owner)!;
  const pa = a.surface.project(a.owner, a.destination, a.configuration)!;
  const pb = a.surface.project(b.owner, b.destination, b.configuration)!;
  assert.ok(pa && pb);
  assert.equal(a.surface.store.getState().projections.size, 2);
  assert.equal(a.read(), stateA); assert.equal(b.read(), stateB);
  assert.equal(undo(a.read(), a.apply), true);
  assert.equal(b.read(), stateB);
  assert.equal(redo(a.read(), a.apply), true);
  assert.ok(a.read().doc.eq(stateA.doc));
  pa.release(); pb.release(); releaseA(); releaseB();
  assert.equal(a.owner.host.parentNode, a.owner.home);
  assert.equal(b.owner.host.parentNode, b.owner.home);
});

test('releasing one study cannot change the other projection, and duplicate scopes cannot register', () => {
  const a = surfaceFixture('a'), b = surfaceFixture('b'), duplicate = surfaceFixture('a'), whole = surfaceFixture();
  const releaseA = a.surface.register(a.owner)!;
  a.surface.register(b.owner);
  assert.equal(a.surface.register(duplicate.owner), undefined);
  assert.equal(a.surface.register(whole.owner), undefined);
  const pa = a.surface.project(a.owner, a.destination, a.configuration)!;
  const pb = a.surface.project(b.owner, b.destination, b.configuration)!;
  releaseA(); pa.update({ ...a.configuration, editable: false }); pa.release();
  assert.equal(a.surface.store.getState().projections.size, 1);
  assert.equal(a.surface.store.getState().projections.get(b.owner.blockId)?.owner, b.owner);
  assert.equal(b.owner.host.parentNode, b.destination);
  pb.release();
});

test('volume owner planning follows canonical study order and requires every exact mounted scope', () => {
  const a = surfaceFixture('a'), b = surfaceFixture('b');
  const manuscript = { documentStructure: createDocumentStructureProfile('volume'), sections: [...b.sections, ...a.sections] };
  const owners = new Map([[a.owner.blockId, a.owner], [b.owner.blockId, b.owner]]);
  assert.deepEqual(selectSharedPublicationOwners(manuscript, owners), [b.owner, a.owner]);
  assert.equal(selectSharedPublicationOwners(manuscript, new Map([[a.owner.blockId, a.owner]])), null);
  const monograph = { ...manuscript, documentStructure: createDocumentStructureProfile('volume', 'monograph') };
  assert.deepEqual(selectSharedPublicationOwners(monograph, owners), [b.owner, a.owner]);
  assert.equal(selectSharedPublicationOwners(monograph, new Map([[a.owner.blockId, a.owner]])), null);
  assert.deepEqual(selectSharedPublicationOwners({ ...monograph, sections: a.sections }, new Map([[a.owner.blockId, a.owner]])), [a.owner]);
  Object.defineProperty(b.owner.host, 'isConnected', { value: false });
  assert.equal(selectSharedPublicationOwners(manuscript, owners), null);
});

test('a document-wide volume owner must cover the canonical section and block identities on entry', () => {
  const full = surfaceFixture();
  const owners = new Map([[full.owner.blockId, full.owner]]);
  const manuscript = {documentStructure: createDocumentStructureProfile('volume'), sections: full.sections};
  assert.deepEqual(selectSharedPublicationOwners(manuscript, owners), [full.owner]);
  const section = full.sections[0]!;
  assert.equal(selectSharedPublicationOwners({...manuscript, sections:[{...section, id:'foreign'}]}, owners), null);
  const extended = {...manuscript, sections:[{...section, blocks:[...section.blocks, {id:'missing',type:'paragraph',content:'new'}]}]};
  assert.equal(selectSharedPublicationOwners(extended, owners), null);
  assert.deepEqual(selectSharedPublicationOwners(extended, owners, {canonicalCoverage:false}), [full.owner]);
});

test('duplicate block identity across studies cannot enter shared volume pagination', () => {
  const a = surfaceFixture('a'), b = surfaceFixture('b');
  b.apply(b.read().tr.setNodeMarkup(0, undefined, { ...b.read().doc.child(0).attrs, omiBlockId: 'a-block' }));
  const manuscript = { documentStructure: createDocumentStructureProfile('volume'), sections: [...a.sections, ...b.sections] };
  assert.equal(selectSharedPublicationOwners(manuscript, new Map([[a.owner.blockId, a.owner], [b.owner.blockId, b.owner]])), null);
});

test('progressive volumes remain on the compatibility route without constructing missing owners', () => {
  const sections: OmiSection[] = Array.from({ length: 8 }, (_, index) => ({ id: `study-${index}`, title: '', blocks: [{ id: `body-${index}`, type: 'paragraph', content: 'text' }] }));
  const owners = new Map<string, SharedStudyOwner>();
  assert.equal(selectSharedPublicationOwners({ documentStructure: createDocumentStructureProfile('volume'), sections }, owners), null);
  assert.equal(owners.size, 0);
});

test('already-mounted progressive owners are reusable without changing mounting thresholds or editor states', () => {
  const units = Array.from({ length: 8 }, (_, i) => surfaceFixture(`ready-${i}`));
  const sections = units.flatMap(unit => unit.sections);
  assert.equal(shouldProgressivelyMountStudyEditors(partitionManuscriptStudies(sections)), true);
  const owners = new Map(units.map(unit => [unit.owner.blockId, unit.owner]));
  const before = units.map(unit => unit.read());
  const selected = selectSharedPublicationOwners({ documentStructure: createDocumentStructureProfile('volume'), sections }, owners);
  assert.deepEqual(selected, units.map(unit => unit.owner));
  assert.deepEqual(units.map(unit => unit.read()), before);
  for (let i = 0; i < units.length; i++) assert.equal(units[i]!.read(), before[i]);
  assert.equal(owners.size, 8);
});

test('block-heavy and model-heavy volumes can reuse complete resident owners', () => {
  for (const units of [
    [surfaceFixture('blocks-a', 300), surfaceFixture('blocks-b', 300)],
    [surfaceFixture('bytes-a', 1, 'x'.repeat(510_000)), surfaceFixture('bytes-b', 1, 'y'.repeat(510_000))],
  ]) {
    const sections = units.flatMap(unit => unit.sections);
    assert.equal(shouldProgressivelyMountStudyEditors(partitionManuscriptStudies(sections)), true);
    const owners = new Map(units.map(unit => [unit.owner.blockId, unit.owner]));
    assert.deepEqual(selectSharedPublicationOwners({ documentStructure: createDocumentStructureProfile('volume'), sections }, owners), units.map(unit => unit.owner));
  }
});

test('fresh print entry requires canonical block and section coverage, not just registered owner names', () => {
  const a = surfaceFixture('a'), b = surfaceFixture('b');
  const manuscript = { documentStructure: createDocumentStructureProfile('volume'), sections: [...a.sections, ...b.sections] };
  const owners = new Map([[a.owner.blockId, a.owner], [b.owner.blockId, b.owner]]);
  a.apply(a.read().tr.setNodeMarkup(0, undefined, { ...a.read().doc.child(0).attrs, omiBlockId: 'stale-block' }));
  assert.equal(selectSharedPublicationOwners(manuscript, owners), null);
  a.apply(a.read().tr.setNodeMarkup(0, undefined, { ...a.read().doc.child(0).attrs, omiBlockId: 'a-block', omiSectionId: 'foreign-section' }));
  assert.equal(selectSharedPublicationOwners(manuscript, owners), null);
});

test('a retained projection tolerates pending canonical inserts without weakening uniqueness or owner checks', () => {
  const a = surfaceFixture('a'), b = surfaceFixture('b');
  const sections = [...a.sections.map(section => ({ ...section, blocks: [...section.blocks, { id: 'incoming', type: 'paragraph', content: 'Pending canonical insert' }] })), ...b.sections];
  const manuscript = { documentStructure: createDocumentStructureProfile('volume'), sections };
  const owners = new Map([[a.owner.blockId, a.owner], [b.owner.blockId, b.owner]]);
  assert.equal(selectSharedPublicationOwners(manuscript, owners), null);
  assert.deepEqual(selectSharedPublicationOwners(manuscript, owners, { canonicalCoverage: false }), [a.owner, b.owner]);
  b.apply(b.read().tr.setNodeMarkup(0, undefined, { ...b.read().doc.child(0).attrs, omiBlockId: 'a-block' }));
  assert.equal(selectSharedPublicationOwners(manuscript, owners, { canonicalCoverage: false }), null);
});

test('volume history eligibility requires canonical and observed owners, editable views and complete projection', () => {
  const a = surfaceFixture('a'), b = surfaceFixture('b');
  const surface = a.surface;
  const manuscript = { documentStructure: createDocumentStructureProfile('volume'), sections: [...a.sections, ...b.sections] };
  for (const f of [a, b]) {
    Object.defineProperty(f.owner.editor, 'isEditable', { value: true, configurable: true });
    Object.defineProperty(f.owner.editor.view, 'dom', { value: { isConnected: true, closest: () => null } });
    surface.register(f.owner);
  }
  assert.equal(surface.canUseVolumeHistory(manuscript, a.owner.editor), false);
  for (const f of [a, b]) {
    assert.equal(surface.historyObservation.register({ identity: f.owner.editor, readState: f.read, dispatch: f.apply, usable: () => true }), true);
  }
  assert.equal(surface.canUseVolumeHistory(manuscript, a.owner.editor), true);
  assert.equal(surface.canUseVolumeHistory(manuscript, surfaceFixture('other').owner.editor), false);
  const pa = surface.project(a.owner, a.destination, a.configuration)!;
  assert.equal(surface.canUseVolumeHistory(manuscript, a.owner.editor), false);
  const pb = surface.project(b.owner, b.destination, b.configuration)!;
  assert.equal(surface.canUseVolumeHistory(manuscript, a.owner.editor), true);
  pb.update({ ...b.configuration, editable: false });
  assert.equal(surface.canUseVolumeHistory(manuscript, a.owner.editor), false);
  pb.release(); pa.release();
  Object.defineProperty(b.owner.editor, 'isEditable', { value: false });
  assert.equal(surface.canUseVolumeHistory(manuscript, a.owner.editor), false);
});

test('shared history surface is tied to its manuscript identity', () => {
  const surface = createSharedStudySurface(identity);
  assert.equal(surface.matchesManuscript(identity.manuscriptId), true);
  assert.equal(surface.matchesManuscript('other-manuscript'), false);
});

test('shared volume selection requires complete canonical coverage and current document identity', () => {
  const a = surfaceFixture('a'), b = surfaceFixture('b'), c = surfaceFixture('c');
  const surface = a.surface;
  const manuscript = { id: identity.manuscriptId, documentStructure: createDocumentStructureProfile('volume'), sections: [...a.sections, ...b.sections, ...c.sections] };
  const anchor = { rootSectionId: 'a', position: 1 }, head = { rootSectionId: 'c', position: 2 };
  for (const f of [a, b, c]) Object.defineProperty(f.owner.editor.view, 'dom', { value: { isConnected: true, closest: () => null } });
  surface.register(c.owner); surface.register(a.owner);
  assert.equal(surface.setVolumeSelection(manuscript, identity, anchor, head), null);
  const release = surface.register(b.owner)!;
  const selection = surface.setVolumeSelection(manuscript, identity, anchor, head)!;
  assert.ok(selection);
  assert.deepEqual(selection.ranges.map(range => range.rootSectionId), ['a', 'b', 'c']);
  assert.equal(surface.readVolumeSelection(manuscript, identity), selection);
  assert.equal(surface.readVolumeSelection(manuscript, { ...identity, tabId: 'foreign' }), null);
  assert.ok(surface.setVolumeSelection(manuscript, identity, anchor, head));
  release();
  assert.equal(surface.readVolumeSelection(manuscript, identity), null);
});
test('shared volume selection is read-only and expires on content changes or projection transitions', () => {
  const a = surfaceFixture('a'), b = surfaceFixture('b');
  const surface = a.surface;
  const manuscript = { id: identity.manuscriptId, documentStructure: createDocumentStructureProfile('volume'), sections: [...a.sections, ...b.sections] };
  for (const f of [a, b]) {
    Object.defineProperty(f.owner.editor.view, 'dom', { value: { isConnected: true, closest: () => null } });
    surface.register(f.owner);
  }
  const anchor = { rootSectionId: 'a', position: 1 }, head = { rootSectionId: 'b', position: 2 };
  const before = a.read();
  assert.ok(surface.setVolumeSelection(manuscript, identity, anchor, head));
  assert.equal(a.read(), before);
  a.apply(before.tr.insertText('X', 1));
  assert.equal(surface.readVolumeSelection(manuscript, identity), null);
  assert.ok(surface.setVolumeSelection(manuscript, identity, anchor, head));
  const pa = surface.project(a.owner, a.destination, a.configuration)!;
  assert.equal(surface.readVolumeSelection(manuscript, identity), null);
  assert.equal(surface.setVolumeSelection(manuscript, identity, anchor, head), null);
  const pb = surface.project(b.owner, b.destination, b.configuration)!;
  assert.ok(surface.setVolumeSelection(manuscript, identity, anchor, head));
  surface.clearVolumeSelection();
  assert.equal(surface.readVolumeSelection(manuscript, identity), null);
  pb.release(); pa.release();
});

test('live formatting preflight rejects locked owners and never dispatches', () => {
  const a = surfaceFixture('a'), b = surfaceFixture('b');
  const surface = a.surface;
  const manuscript = { id: identity.manuscriptId, documentStructure: createDocumentStructureProfile('volume'), sections: [...a.sections, ...b.sections] };
  for (const f of [a, b]) {
    Object.defineProperty(f.owner.editor, 'isEditable', { value: true, configurable: true });
    Object.defineProperty(f.owner.editor.view, 'dom', { value: { isConnected: true, closest: () => null } });
    surface.register(f.owner);
  }
  assert.ok(surface.setVolumeSelection(manuscript, identity, { rootSectionId: 'a', position: 1 }, { rootSectionId: 'b', position: 2 }));
  const before = [a.read(), b.read()];
  const command = { kind: 'paragraph', values: {} } as const;
  const prepared = surface.prepareVolumeFormatting(manuscript, identity, command);
  assert.ok(prepared);
  assert.equal(prepared.sections, manuscript.sections);
  assert.equal(prepared.plan.steps.length, 0);
  Object.defineProperty(b.owner.editor, 'isEditable', { value: false });
  assert.equal(surface.prepareVolumeFormatting(manuscript, identity, command), null);
  assert.equal(a.read(), before[0]);
  assert.equal(b.read(), before[1]);
});

test('unmounted collaboration study projects remote text without writing to Yjs or changing another study', () => {
  const studies = partitionManuscriptStudies(fixture.concat([{ id: 'section-b', title: '', blocks: [
    { id: 'block-c', type: 'paragraph', content: 'Remote text' },
  ] }]));
  const source = createInitialCollaborationDocument(studies, new Map());
  const replica = new Y.Doc();
  try {
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(source));
    const paragraph = source.getXmlFragment('section-b').get(0) as Y.XmlElement;
    const text = paragraph.get(0) as Y.XmlText;
    text.insert(text.length, ' updated');
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(source));
    const before = Y.encodeStateAsUpdate(replica);
    const projected = projectCollaborationStudy(replica, studies[1]!);
    assert.ok(projected);
    assert.equal(projected[0]!.id, 'section-b');
    assert.equal(projected[0]!.blocks[0]!.id, 'block-c');
    assert.match(projected[0]!.blocks[0]!.content, /Remote text updated/);
    assert.deepEqual(Y.encodeStateAsUpdate(replica), before);
    assert.equal(studies[0]!.sections[0], fixture[0]);
    assert.equal(studies[1]!.sections[0]!.blocks[0]!.content, 'Remote text');
    assert.equal(projectCollaborationStudy(replica, { rootSectionId: 'missing', sections: [] }), null);
    assert.equal(replica.share.has('missing'), false);
    paragraph.removeAttribute('omiBlockId');
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(source));
    assert.equal(projectCollaborationStudy(replica, studies[1]!), null);
  } finally { replica.destroy(); source.destroy(); }
});

test('collaboration projection is all-or-nothing and rejects stale delete-only updates', () => {
  const sections: OmiSection[] = [...fixture, { id: 'section-b', title: '', blocks: [
    { id: 'block-c', type: 'paragraph', content: 'Remote text' },
  ] }];
  const doc = createInitialCollaborationDocument(partitionManuscriptStudies(sections), new Map());
  try {
    const paragraph = doc.getXmlFragment('section-b').get(0) as Y.XmlElement;
    const text = paragraph.get(0) as Y.XmlText;
    text.insert(text.length, ' updated');
    const candidate = prepareCollaborationProjection(doc, sections);
    assert.ok(candidate);
    assert.equal(candidate.sections[1]!.id, 'section-b');
    assert.match(candidate.sections[1]!.blocks[0]!.content, /Remote text updated/);
    assert.ok(candidate.changedRoots.includes('section-b'));
    assert.equal(candidate.isCurrent(doc, sections), true);
    assert.equal(candidate.isCurrent(doc, [...sections]), false);
    const vector = Y.encodeStateVector(doc);
    text.delete(0, 1);
    assert.deepEqual(Y.encodeStateVector(doc), vector);
    assert.equal(candidate.isCurrent(doc, sections), false);
    paragraph.setAttribute('omiBlockId', 'block-a');
    assert.equal(prepareCollaborationProjection(doc, sections), null);
    paragraph.setAttribute('omiBlockId', 'block-c');
    doc.getXmlFragment('unknown-study');
    assert.equal(prepareCollaborationProjection(doc, sections), null);
    assert.equal(sections[1]!.blocks[0]!.content, 'Remote text');
  } finally { doc.destroy(); }
});

test('explicit collaborative acceptance creates one unattributed revision and rejects stale or unauthorized sessions', () => {
  const base = createVersionedTestManuscript();
  const state = { ...extractManuscriptState(base), sections: structuredClone(fixture) };
  const manuscript = { ...state, ...createInitialVersioningEnvelope(state, { summary: 'Fixture' }) };
  const doc = createInitialCollaborationDocument(partitionManuscriptStudies(manuscript.sections), new Map());
  try {
    const paragraph = doc.getXmlFragment('section-a').get(0) as Y.XmlElement;
    const text = paragraph.get(0) as Y.XmlText;
    text.insert(text.length, ' updated');
    const context = { accountId: 'account-a', tabId: 'tab-a', manuscript, pendingChangeSet: null,
      document: doc, synchronized: true, mayAccept: true };
    const candidate = prepareCollaborationAcceptance(context);
    assert.ok(candidate);
    assert.equal(candidate.accept(context, false), null);
    assert.equal(candidate.accept({ ...context, mayAccept: false }, true), null);
    assert.equal(candidate.accept({ ...context, tabId: 'tab-b' }, true), null);
    assert.equal(candidate.accept({ ...context, manuscript: { ...manuscript } }, true), null);
    const accepted = candidate.accept(context, true);
    assert.ok(accepted);
    assert.equal(accepted.revisionHistory.revisions.length, 2);
    assert.equal(accepted.revisionHistory.revisions.at(-1)!.actorAgentId, undefined);
    assert.equal(accepted.revisionHistory.revisions.at(-1)!.changeSet.actorAgentId, undefined);
    assert.match(accepted.sections[0]!.blocks[0]!.content, /Alpha beta updated/);
    assert.equal(manuscript.revisionHistory.revisions.length, 1);
    assert.equal(candidate.accept(context, true), null);
    const stale = prepareCollaborationAcceptance(context);
    assert.ok(stale);
    text.delete(0, 1);
    assert.equal(stale.accept(context, true), null);
  } finally { doc.destroy(); }
});

test('confirmed collaboration publication updates the actual store once without pending changes', () => {
  const prior = useStudioStore.getState(), priorAuth = useAuthStore.getState();
  const base = createVersionedTestManuscript();
  const state = { ...extractManuscriptState(base), sections: structuredClone(fixture) };
  const manuscript = { ...state, ...createInitialVersioningEnvelope(state, { summary: 'Fixture' }) };
  const doc = createInitialCollaborationDocument(partitionManuscriptStudies(manuscript.sections), new Map());
  try {
    const paragraph = doc.getXmlFragment('section-a').get(0) as Y.XmlElement;
    const text = paragraph.get(0) as Y.XmlText;
    text.insert(text.length, ' accepted');
    const evidence = { accountId: 'account-a', tabId: 'tab-a', document: doc, synchronized: true, mayAccept: true };
    const candidate = prepareCollaborationAcceptance({ ...evidence, manuscript, pendingChangeSet: null });
    assert.ok(candidate);
    useStudioStore.setState({ hasOpenDocument: true, manuscript, pendingChangeSet: null, selectedSectionId: 'section-a' });
    assert.equal(publishConfirmedCollaborationAcceptance(candidate, () => evidence, true), false);
    useAuthStore.setState({ users: [{ id: 'account-a' } as ReturnType<typeof useAuthStore.getState>['users'][number]],
      session: { userId: 'account-a', createdAt: '', lastActivityAt: '' } });
    assert.equal(publishConfirmedCollaborationAcceptance(candidate, () => evidence, false), false);
    assert.equal(publishConfirmedCollaborationAcceptance(candidate, () => ({ ...evidence, tabId: 'wrong' }), true), false);
    assert.equal(publishConfirmedCollaborationAcceptance(candidate, () => ({ ...evidence, mayAccept: false }), true), false);
    assert.equal(useStudioStore.getState().manuscript, manuscript);
    let writes = 0;
    const unsubscribe = useStudioStore.subscribe(() => { writes++; });
    try {
      assert.equal(publishConfirmedCollaborationAcceptance(candidate, () => evidence, true), true);
      assert.equal(writes, 1);
      const accepted = useStudioStore.getState().manuscript;
      assert.equal(accepted.revisionHistory.revisions.length, 2);
      assert.equal(accepted.revisionHistory.revisions.at(-1)!.actorAgentId, undefined);
      assert.match(accepted.sections[0]!.blocks[0]!.content, /Alpha beta accepted/);
      assert.equal(useStudioStore.getState().pendingChangeSet, null);
      assert.equal(useStudioStore.getState().selectedSectionId, 'section-a');
      assert.equal(publishConfirmedCollaborationAcceptance(candidate, () => evidence, true), false);
      assert.equal(writes, 1);
    } finally { unsubscribe(); }
  } finally { doc.destroy(); useStudioStore.setState(prior); useAuthStore.setState(priorAuth); }
});

test('live acceptance evidence rejects stale identities, expired tickets and unverified transport', () => {
  const doc = new Y.Doc();
  try {
    const identity = { accountId: 'account-a', tabId: 'tab-a', manuscriptId: 'doc-a' };
    const session = { ...identity, document: doc, synchronized: true, authenticated: true, role: 'OWNER' as const, expiresAt: 2000 };
    assert.equal(readCollaborationAcceptanceEvidence(session, identity, 1000)?.document, doc);
    for (const patch of [{ authenticated: false }, { synchronized: false }, { expiresAt: 1000 }, { expiresAt: NaN }, { role: 'VIEWER' as const }, { role: 'AUTHOR' as const }]) {
      assert.equal(readCollaborationAcceptanceEvidence({ ...session, ...patch }, identity, 1000), null);
    }
    for (const patch of [{ accountId: 'other' }, { tabId: 'other' }, { manuscriptId: 'other' }]) {
      assert.equal(readCollaborationAcceptanceEvidence(session, { ...identity, ...patch }, 1000), null);
    }
  } finally { doc.destroy(); }
});

test('collaboration acceptance rejects changes to externally annotated plain text', () => {
  const base = createVersionedTestManuscript();
  const state = { ...extractManuscriptState(base), sections: structuredClone(fixture),
    annotations: [{ id: 'comment-a', type: 'comment', targetBlockId: 'block-a', body: 'Review',
      renderingHint: 'popup' as const, targetRange: { from: 0, to: 5 } }] };
  const manuscript = { ...state, ...createInitialVersioningEnvelope(state, { summary: 'Fixture' }) };
  const doc = createInitialCollaborationDocument(partitionManuscriptStudies(manuscript.sections), new Map());
  try {
    const text = (doc.getXmlFragment('section-a').get(0) as Y.XmlElement).get(0) as Y.XmlText;
    text.insert(0, 'Shift ');
    assert.equal(prepareCollaborationAcceptance({ accountId: 'a', tabId: 't', manuscript,
      pendingChangeSet: null, document: doc, synchronized: true, mayAccept: true }), null);
  } finally { doc.destroy(); }
});

test('explicit collaboration command rechecks membership and rejects edits during authorization', async () => {
  const prior = useStudioStore.getState(), priorAuth = useAuthStore.getState();
  const base = createVersionedTestManuscript();
  const state = { ...extractManuscriptState(base), sections: structuredClone(fixture) };
  const manuscript = { ...state, ...createInitialVersioningEnvelope(state, { summary: 'Fixture' }) };
  const doc = createInitialCollaborationDocument(partitionManuscriptStudies(manuscript.sections), new Map());
  try {
    const text = (doc.getXmlFragment('section-a').get(0) as Y.XmlElement).get(0) as Y.XmlText;
    text.insert(text.length, ' accepted');
    useStudioStore.setState({ hasOpenDocument: true, manuscript, pendingChangeSet: null });
    useAuthStore.setState({ users: [{ id: 'a' } as ReturnType<typeof useAuthStore.getState>['users'][number]],
      session: { userId: 'a', createdAt: '', lastActivityAt: '' } });
    const read = () => ({ accountId: 'a', tabId: 't', document: doc, synchronized: true, mayAccept: true });
    const access = (role: 'OWNER' | 'VIEWER') => ({ members: [{ userId: 'a', email: '', displayName: '', role, acceptedAt: '' }], invitations: [] });
    assert.equal(await acceptCurrentCollaborationContent(read, false, false, async () => { throw Error('unexpected'); }), false);
    assert.equal(await acceptCurrentCollaborationContent(read, true, false, async () => access('VIEWER')), false);
    assert.equal(await acceptCurrentCollaborationContent(read, true, false, async () => {
      text.insert(text.length, ' later'); return access('OWNER');
    }), false);
    assert.equal(useStudioStore.getState().manuscript, manuscript);
    assert.equal(await acceptCurrentCollaborationContent(read, true, false, async () => access('OWNER')), true);
    assert.match(useStudioStore.getState().manuscript.sections[0]!.blocks[0]!.content, /accepted later/);
  } finally { doc.destroy(); useStudioStore.setState(prior); useAuthStore.setState(priorAuth); }
});


test('structured collaboration replicas preserve known block identities, marks, anchors and table payloads', () => {
  const anchors = [
    { type: 'omiNote', attrs: { noteId: 'foot', anchorId: 'anchor-foot', label: '1', noteType: 'footnote' } },
    { type: 'omiNote', attrs: { noteId: 'end', anchorId: 'anchor-end', label: '2', noteType: 'endnote' } },
    { type: 'omiCitation', attrs: { citationId: 'citation', anchorId: 'anchor-citation', label: '[1]' } },
    { type: 'omiCrossReference', attrs: { crossReferenceId: 'xref', anchorId: 'anchor-xref', label: 'Section 1' } },
  ];
  const table = { kind: 'table' as const, cells: [['A', 'B'], ['1', '2']], headerRows: 1 };
  const sections: OmiSection[] = [{ id: 'structured-root', title: 'Structured study', blocks: [
    { id: 'structured-heading', type: 'heading', content: JSON.stringify({ type: 'doc', content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Structured study' }] },
    ] }) },
    { id: 'structured-text', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Claim', marks: [{ type: 'bold' }] }, ...anchors] },
    ] }) },
    { id: 'structured-table', type: 'table', content: '', visual: table },
  ] }];
  const a = createInitialCollaborationDocument(partitionManuscriptStudies(sections), new Map());
  const b = new Y.Doc();
  const baseline = structuredClone(sections);
  try {
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    const aHeading = a.getXmlFragment('structured-root').get(0) as Y.XmlElement;
    const bTable = b.getXmlFragment('structured-root').get(2) as Y.XmlElement;
    const headingText = aHeading.get(0) as Y.XmlText;
    headingText.insert(headingText.length, ' revised');
    const changedTable = { ...table, cells: [['A', 'B'], ['1', 'updated']] };
    // OMI stores the visual table as one node attribute, not a per-cell CRDT.
    bTable.setAttribute('omiVisual', changedTable as unknown as string);
    const fromA = Y.encodeStateAsUpdate(a);
    const fromB = Y.encodeStateAsUpdate(b);
    Y.applyUpdate(a, fromB);
    Y.applyUpdate(b, fromA);
    const beforeA = Y.encodeStateAsUpdate(a);
    const beforeB = Y.encodeStateAsUpdate(b);
    const left = prepareCollaborationProjection(a, sections);
    const right = prepareCollaborationProjection(b, sections);
    assert.ok(left);
    assert.ok(right);
    assert.deepEqual(left.sections, right.sections);
    assert.deepEqual(left.changedRoots, ['structured-root']);
    assert.equal(left.sections[0]!.id, 'structured-root');
    assert.deepEqual(left.sections[0]!.blocks.map(block => block.id), [
      'structured-heading', 'structured-text', 'structured-table',
    ]);
    assert.match(left.sections[0]!.blocks[0]!.content, /Structured study revised/);
    const paragraph = JSON.parse(left.sections[0]!.blocks[1]!.content).content[0];
    assert.deepEqual(paragraph.content[0].marks, [{ type: 'bold' }]);
    for (const anchor of anchors) {
      const actual = paragraph.content.find((node: { type: string; attrs?: { anchorId?: string } }) =>
        node.type === anchor.type && node.attrs?.anchorId === anchor.attrs.anchorId);
      assert.ok(actual, anchor.attrs.anchorId);
      for (const [key, value] of Object.entries(anchor.attrs)) assert.equal(actual.attrs[key], value);
    }
    assert.deepEqual(left.sections[0]!.blocks[2]!.visual, changedTable);
    assert.deepEqual(sections, baseline);
    assert.deepEqual(Y.encodeStateAsUpdate(a), beforeA);
    assert.deepEqual(Y.encodeStateAsUpdate(b), beforeB);
    // Duplicate structural identities must fail closed instead of silently merging blocks.
    bTable.setAttribute('omiBlockId', 'structured-text');
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    assert.equal(prepareCollaborationProjection(a, sections), null);
  } finally { a.destroy(); b.destroy(); }
});


test('collaborative presentation transitions retain remote state, history ownership and tab isolation', () => {
  const local = createInitialCollaborationDocument(partitionManuscriptStudies(fixture), new Map());
  const remote = new Y.Doc();
  let activeIdentity = identity;
  const editor = editorHarness({ historyOwner: 'collaboration' });
  const session = createWorkspaceDocumentSession(() => activeIdentity);
  const lease = session.attach(editor.port);
  assert.ok(lease);
  try {
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(local));
    const initial = session.read(lease)!.state;
    assert.equal(session.switchWorkspace(lease, 'proofreading'), 'changed');
    assert.equal(session.read(lease)!.state, initial);
    assert.equal(editor.writes(), 0);

    // The existing owner receives a remote update while proofreading is active.
    const remoteText = (remote.getXmlFragment('section-a').get(0) as Y.XmlElement).get(0) as Y.XmlText;
    remoteText.insert(remoteText.length, ' remote');
    Y.applyUpdate(local, Y.encodeStateAsUpdate(remote));
    const projected = prepareCollaborationProjection(local, fixture);
    assert.ok(projected);
    assert.match(projected.sections[0]!.blocks[0]!.content, /Alpha beta remote/);
    const before = Y.encodeStateAsUpdate(local);
    // Model the owner applying the projected remote state, not a local command.
    editor.port.dispatch(initial.tr.insertText(' remote', 11));
    const updated = editor.port.readState();
    const writes = editor.writes();
    assert.notEqual(updated, initial);
    assert.equal(session.read(lease)!.state, updated);
    assert.equal(session.dispatch(lease, initial, initial.tr.insertText('stale', 1)), false);

    for (const mode of ['manuscript', 'proofreading', 'manuscript'] as const) {
      assert.equal(session.switchWorkspace(lease, mode), 'changed');
      assert.equal(session.read(lease)!.state, updated);
      assert.equal(session.read(lease)!.historyOwner, 'collaboration');
      assert.equal(session.switchWorkspace(lease, 'publication'), 'collaboration-publication-unverified');
      assert.equal(session.read(lease)!.mode, mode);
      assert.equal(session.read(lease)!.state, updated);
    }
    assert.equal(editor.writes(), writes);
    assert.deepEqual(Y.encodeStateAsUpdate(local), before);
    assert.equal(session.attach(editor.port, 'publication'), null);
    activeIdentity = { ...identity, tabId: 'other-tab' };
    assert.equal(session.switchWorkspace(lease, 'proofreading'), 'stale-session');
    assert.equal(session.read(lease), null);
    assert.equal(session.dispatch(lease, updated, updated.tr.insertText('wrong tab', 1)), false);
    assert.equal(editor.writes(), writes);
    assert.equal(session.release(lease), true);
  } finally { local.destroy(); remote.destroy(); }
});


test('collaborative DTP ownership contract keeps layout derived and refuses stale or unauthorized bindings', async () => {
  const { collaborativePublicationAuthority, createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  assert.equal(collaborativePublicationAuthority('text'), 'existing-text-owner');
  for (const domain of ['table-cell', 'style-property', 'frame-property'] as const) {
    assert.equal(collaborativePublicationAuthority(domain), 'future-granular-owner');
  }
  assert.equal(collaborativePublicationAuthority('page-topology'), 'future-coordinated-owner');
  assert.equal(collaborativePublicationAuthority('layout'), 'derived-read-only');
  assert.equal(collaborativePublicationAuthority('output'), 'revision-bound-output');
  const doc = new Y.Doc(), other = new Y.Doc();
  const identity = { accountId: 'owner', tabId: 'tab', manuscriptId: 'manuscript' };
  const initial = { ...identity, document: doc, synchronized: true, authenticated: true, role: 'OWNER' as const, expiresAt: 2000 };
  let session: import('../src/editor/collaborationSessionEvidence').CollaborationLiveSession = initial;
  let current = identity;
  let now = 1000;
  const registry = createCollaborativePublicationRegistry(() => current, () => session, () => now);
  try {
    const before = Y.encodeStateAsUpdate(doc);
    session = { ...initial, role: 'VIEWER' };
    assert.equal(registry.attach(), null);
    session = initial;
    const binding = registry.attach();
    assert.ok(binding);
    assert.equal(binding.document, doc);
    assert.equal(registry.attach(), null);
    assert.equal(registry.isCurrent(binding), true);
    for (const patch of [{ document: other }, { synchronized: false }, { authenticated: false }, { role: 'VIEWER' as const }]) {
      session = { ...initial, ...patch };
      assert.equal(registry.isCurrent(binding), false);
    }
    session = initial;
    now = 2000;
    assert.equal(registry.isCurrent(binding), false);
    now = 1000;
    current = { ...identity, tabId: 'other-tab' };
    assert.equal(registry.isCurrent(binding), false);
    current = identity;
    assert.equal(registry.release(binding), true);
    const next = registry.attach();
    assert.ok(next);
    assert.ok(next.generation > binding.generation);
    assert.equal(registry.release(binding), false);
    assert.equal(registry.isCurrent(next), true);
    assert.deepEqual(Y.encodeStateAsUpdate(doc), before);
    assert.equal(registry.release(next), true);
  } finally { doc.destroy(); other.destroy(); }
});


test('collaborative publication commands delegate once to the existing owner and reject stale state', async () => {
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const { createCollaborativePublicationTransactions } = await import('../src/workspace/collaborativePublicationTransactions');
  const doc = new Y.Doc(), other = new Y.Doc();
  const liveIdentity = { ...identity, accountId: 'owner' };
  const initial = { ...liveIdentity, document: doc, synchronized: true, authenticated: true, role: 'OWNER' as const, expiresAt: 2000 };
  let live: import('../src/editor/collaborationSessionEvidence').CollaborationLiveSession = initial;
  const registry = createCollaborativePublicationRegistry(() => liveIdentity, () => live, () => 1000);
  const binding = registry.attach();
  assert.ok(binding);
  const harness = editorHarness({ historyOwner: 'collaboration' });
  const owner = { ...harness.port, historyOwner: 'collaboration' as const, document: doc };
  let currentOwner: typeof owner | null = owner;
  const commands = createCollaborativePublicationTransactions(registry.isCurrent, () => currentOwner);
  try {
    const prepared = commands.prepare(binding);
    assert.ok(prepared);
    const transaction = prepared.state.tr.insertText('New ', 1);
    for (const domain of ['table-cell', 'style-property', 'frame-property', 'page-topology', 'layout', 'output'] as const) {
      assert.equal(commands.dispatch(prepared, domain, transaction), 'unsupported-domain');
    }
    assert.equal(harness.writes(), 0);
    assert.equal(commands.dispatch(prepared, 'text', transaction), 'dispatched');
    assert.equal(harness.writes(), 1);
    assert.equal(commands.dispatch(prepared, 'text', transaction), 'stale-binding');
    assert.equal(harness.writes(), 1);

    const stale = commands.prepare(binding)!;
    owner.dispatch(stale.state.tr.insertText('Remote ', 1));
    assert.equal(commands.dispatch(stale, 'text', stale.state.tr.insertText('Old ', 1)), 'stale-state');
    const replaced = commands.prepare(binding)!;
    currentOwner = { ...owner };
    assert.equal(commands.dispatch(replaced, 'text', replaced.state.tr.insertText('Wrong ', 1)), 'wrong-owner');
    currentOwner = { ...owner, document: other };
    assert.equal(commands.prepare(binding), null);
    currentOwner = owner;
    const revoked = commands.prepare(binding)!;
    live = { ...initial, role: 'VIEWER' };
    assert.equal(commands.dispatch(revoked, 'text', revoked.state.tr.insertText('Denied ', 1)), 'stale-binding');
    assert.equal(commands.prepare(binding), null);
    live = initial;
    const released = commands.prepare(binding)!;
    assert.equal(registry.release(binding), true);
    assert.equal(commands.dispatch(released, 'text', released.state.tr.insertText('Released ', 1)), 'stale-binding');
    assert.equal(harness.writes(), 2);
  } finally { registry.release(binding); doc.destroy(); other.destroy(); }
});


test('experimental style overlay merges independent properties and retains inheritance topology', async () => {
  const { createCollaborativeStyleOverlay } = await import('../src/workspace/collaborativePublicationStyles');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const baseline: import('../src/model/publicationParagraphStyles').PublicationParagraphStyleCollection = {
    defaultStyleId: 'body', items: [
      { id: 'body', name: 'Body', basedOnId: null, nextStyleId: 'body', properties: { fontSize: 10, fontFamily: 'Serif' } },
      { id: 'quote', name: 'Quote', basedOnId: 'body', nextStyleId: 'body', properties: { fontSize: 11 } },
    ],
  };
  const a = new Y.Doc(), b = new Y.Doc();
  const liveIdentity = { ...identity, accountId: 'owner' };
  const session = { ...liveIdentity, synchronized: true, authenticated: true, role: 'OWNER' as const, expiresAt: 2000 };
  const ra = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: a }), () => 1000);
  const rb = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: b }), () => 1000);
  const ba = ra.attach()!, bb = rb.attach()!;
  const oa = createCollaborativeStyleOverlay(ba, ra.isCurrent, baseline);
  const ob = createCollaborativeStyleOverlay(bb, rb.isCurrent, baseline);
  const sync = () => {
    const ua = Y.encodeStateAsUpdate(a), ub = Y.encodeStateAsUpdate(b);
    Y.applyUpdate(a, ub); Y.applyUpdate(b, ua);
  };
  try {
    assert.deepEqual(oa.project(), baseline);
    assert.equal(a.share.size, 0);
    assert.equal(oa.set('body', 'fontSize', 12), true);
    assert.equal(ob.set('body', 'alignment', 'justify'), true);
    assert.equal(ob.set('quote', 'fontSize', null), true);
    assert.equal(oa.set('unknown', 'fontSize', 12), false);
    assert.equal(oa.set('body', 'fontSize', NaN), false);
    sync();
    const merged = oa.project();
    assert.ok(merged);
    assert.deepEqual(merged, ob.project());
    assert.deepEqual(merged.items[0]!.properties, { fontSize: 12, fontFamily: 'Serif', alignment: 'justify' });
    assert.equal(merged.items[1]!.properties.fontSize, undefined);
    assert.equal(merged.items[1]!.basedOnId, 'body');
    assert.equal(baseline.items[0]!.properties.fontSize, 10);
    assert.equal(oa.set('body', 'fontSize', 13), true);
    assert.equal(ob.set('body', 'fontSize', 14), true);
    sync();
    assert.deepEqual(oa.project(), ob.project());
    assert.ok([13, 14].includes(oa.project()!.items[0]!.properties.fontSize!));
    const before = Y.encodeStateAsUpdate(a);
    oa.project();
    assert.deepEqual(Y.encodeStateAsUpdate(a), before);
    const invalid = structuredClone(baseline);
    invalid.items[0]!.basedOnId = 'quote';
    assert.equal(createCollaborativeStyleOverlay(ba, ra.isCurrent, invalid).project(), null);
    b.getMap('omi:publication-style-properties:v1').set(JSON.stringify(['body', 'fontSize']), 'invalid');
    sync();
    assert.equal(oa.project(), null);
    assert.equal(ra.release(ba), true);
    assert.equal(oa.set('body', 'fontSize', 15), false);
  } finally { a.destroy(); b.destroy(); }
});


test('experimental cell overlay merges distinct cell edits and protects rich and merged cells', async () => {
  const { createCollaborativeTableOverlay } = await import('../src/workspace/collaborativePublicationTables');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const baseline: import('../src/workspace/collaborativePublicationTables').CollaborativeTableBaseline[] = [
    { blockId: 'table-a', table: { kind: 'table', cells: [['A', 'B', 'C'], ['Merged', '', 'Rich']],
      headerRows: 1, columnWidths: [1, 2, 1], cellMerges: [{ row: 1, column: 0, rowSpan: 1, colSpan: 2 }],
      cellContent: { '1:2': '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Rich"}]}]}' },
      cellFormats: { '0:0': { horizontalAlign: 'right' } } } },
    { blockId: 'table-b', table: { kind: 'table', cells: [['Other']] } },
  ];
  const a = new Y.Doc(), b = new Y.Doc();
  const liveIdentity = { ...identity, accountId: 'owner' };
  const session = { ...liveIdentity, synchronized: true, authenticated: true, role: 'OWNER' as const, expiresAt: 2000 };
  const ra = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: a }), () => 1000);
  const rb = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: b }), () => 1000);
  const ba = ra.attach()!, bb = rb.attach()!;
  const oa = createCollaborativeTableOverlay(ba, ra.isCurrent, baseline);
  const ob = createCollaborativeTableOverlay(bb, rb.isCurrent, baseline);
  const sync = () => {
    const ua = Y.encodeStateAsUpdate(a), ub = Y.encodeStateAsUpdate(b);
    Y.applyUpdate(a, ub); Y.applyUpdate(b, ua);
  };
  try {
    assert.deepEqual(oa.project(), baseline);
    assert.equal(a.share.size, 0);
    assert.equal(oa.set('table-a', 0, 0, 'First'), true);
    assert.equal(ob.set('table-a', 0, 1, 'Second'), true);
    assert.equal(ob.set('table-b', 0, 0, 'Other changed'), true);
    assert.equal(oa.set('table-a', 1, 1, 'Covered'), false);
    assert.equal(oa.set('table-a', 1, 2, 'Overwrite rich'), false);
    assert.equal(oa.set('table-a', -1, 0, 'Invalid'), false);
    assert.equal(oa.set('table-a', 0, 1.5, 'Invalid'), false);
    assert.equal(oa.set('missing', 0, 0, 'Invalid'), false);
    sync();
    const merged = oa.project();
    assert.ok(merged);
    assert.deepEqual(merged, ob.project());
    assert.deepEqual(merged[0]!.table, { ...baseline[0]!.table, cells: [['First', 'Second', 'C'], ['Merged', '', 'Rich']] });
    assert.equal(merged[1]!.table.cells[0]![0], 'Other changed');
    assert.equal(baseline[0]!.table.cells[0]![0], 'A');
    assert.equal(oa.set('table-a', 0, 2, 'Concurrent A'), true);
    assert.equal(ob.set('table-a', 0, 2, 'Concurrent B'), true);
    sync();
    assert.deepEqual(oa.project(), ob.project());
    assert.ok(['Concurrent A', 'Concurrent B'].includes(oa.project()![0]!.table.cells[0]![2]!));
    assert.equal(oa.set('table-a', 0, 1, ''), true);
    sync();
    assert.equal(ob.project()![0]!.table.cells[0]![1], '');
    const before = Y.encodeStateAsUpdate(a);
    oa.project();
    assert.deepEqual(Y.encodeStateAsUpdate(a), before);
    const invalid = structuredClone(baseline);
    invalid[0]!.table.cells[1]!.pop();
    assert.equal(createCollaborativeTableOverlay(ba, ra.isCurrent, invalid).project(), null);
    b.getMap('omi:publication-table-cells:v1').set(JSON.stringify(['table-a', 1, 1]), 'Invalid covered cell');
    sync();
    assert.equal(oa.project(), null);
    assert.equal(ra.release(ba), true);
    assert.equal(oa.set('table-a', 0, 0, 'Denied'), false);
  } finally { a.destroy(); b.destroy(); }
});


test('experimental page master overlay converges independent properties and rejects invalid combined geometry', async () => {
  const { createCollaborativePageOverlay } = await import('../src/workspace/collaborativePublicationPages');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const { clonePublicationStyleTemplate } = await import('../src/services/publicationStyleExport');
  const { capturePublicationPageStyle } = await import('../src/model/publicationPageStyles');
  const style = clonePublicationStyleTemplate();
  const master = capturePublicationPageStyle(style, 'master-a', 'Master A');
  master.page.width = 120;
  master.page.height = 180;
  master.page.gutter = 0;
  master.page.margins = { top: 20, bottom: 20, inner: 20, outer: 20 };
  const baseline: import('../src/model/publicationPageStyles').PublicationPageStyleCollection = {
    version: 1, styles: [master], sections: [{ sectionId: 'section-a', styleId: 'master-a', startNewPage: true }],
    pages: [{ from: 1, to: 5, styleId: 'master-a' }],
    insertions: [{ id: 'blank-a', beforeBlockId: 'block-a', styleId: 'master-a' }],
  };
  const a = new Y.Doc(), b = new Y.Doc();
  const liveIdentity = { ...identity, accountId: 'owner' };
  const session = { ...liveIdentity, synchronized: true, authenticated: true, role: 'OWNER' as const, expiresAt: 2000 };
  const ra = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: a }), () => 1000);
  const rb = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: b }), () => 1000);
  const ba = ra.attach()!, bb = rb.attach()!;
  const oa = createCollaborativePageOverlay(ba, ra.isCurrent, baseline);
  const ob = createCollaborativePageOverlay(bb, rb.isCurrent, baseline);
  const sync = () => {
    const ua = Y.encodeStateAsUpdate(a), ub = Y.encodeStateAsUpdate(b);
    Y.applyUpdate(a, ub); Y.applyUpdate(b, ua);
  };
  try {
    assert.deepEqual(oa.project(), baseline);
    assert.equal(a.share.size, 0);
    assert.equal(oa.set('master-a', 'marginTop', 24), true);
    assert.equal(ob.set('master-a', 'headerOddRight', '{{sectionTitle}}'), true);
    assert.equal(oa.set('missing', 'marginTop', 10), false);
    assert.equal(oa.set('master-a', 'marginInner', 100), false);
    sync();
    const merged = oa.project();
    assert.ok(merged);
    assert.deepEqual(merged, ob.project());
    assert.equal(merged.styles[0]!.page.margins.top, 24);
    assert.equal(merged.styles[0]!.runningHeaders.odd.right, '{{sectionTitle}}');
    assert.deepEqual(merged.sections, baseline.sections);
    assert.deepEqual(merged.pages, baseline.pages);
    assert.deepEqual(merged.insertions, baseline.insertions);
    assert.equal(baseline.styles[0]!.page.margins.top, 20);
    const before = Y.encodeStateAsUpdate(a);
    oa.project();
    assert.deepEqual(Y.encodeStateAsUpdate(a), before);
    // Each change fits separately; the concurrent combination does not.
    assert.equal(oa.set('master-a', 'marginInner', 70), true);
    assert.equal(ob.set('master-a', 'marginOuter', 70), true);
    sync();
    assert.equal(oa.project(), null);
    assert.equal(ob.project(), null);
    assert.equal(oa.set('master-a', 'headerEnabled', true), false);
    assert.equal(oa.repair('master-a', { marginInner: 65 }), false);
    assert.equal(oa.repair('master-a', { marginInner: 25, marginOuter: 30 }), true);
    sync();
    assert.deepEqual(oa.project(), ob.project());
    assert.equal(oa.project()!.styles[0]!.page.margins.inner, 25);
    assert.equal(oa.project()!.styles[0]!.page.margins.outer, 30);
    assert.equal(oa.project()!.styles[0]!.runningHeaders.odd.right, '{{sectionTitle}}');
    assert.equal(oa.repair('master-a', { marginInner: 20 }), false);
    assert.equal(ra.release(ba), true);
    assert.equal(oa.repair('master-a', { marginInner: 20 }), false);
    assert.equal(oa.project(), null);
  } finally { a.destroy(); b.destroy(); }
});


test('experimental frame overlay converges independent geometry without changing story chains or graphic sources', async () => {
  const { createCollaborativeFrameOverlay } = await import('../src/workspace/collaborativePublicationFrames');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const { createFrameLayout, RECTANGLE_POINTS, validateFrameLayout } = await import('../src/model/publicationFrames');
  const baseline = createFrameLayout();
  baseline.stories.push({ id: 'story-a', name: 'Story', text: 'Preserved story text.' });
  const frame = { name: 'Frame', page: 0, xMm: 10, yMm: 10, widthMm: 50, heightMm: 60, rotation: 0,
    shape: 'rectangle' as const, points: structuredClone(RECTANGLE_POINTS), styleId: 'frame-style-default' };
  baseline.frames.push(
    { ...frame, id: 'text-a', kind: 'text', storyId: 'story-a', nextFrameId: 'text-b' },
    { ...frame, id: 'text-b', kind: 'text', storyId: 'story-a', autoGenerated: true },
    { ...frame, id: 'graphic-a', kind: 'graphic', sourceBlockId: 'image-a' },
  );
  validateFrameLayout(baseline);
  const a = new Y.Doc(), b = new Y.Doc();
  const liveIdentity = { ...identity, accountId: 'owner' };
  const session = { ...liveIdentity, synchronized: true, authenticated: true, role: 'OWNER' as const, expiresAt: 2000 };
  const ra = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: a }), () => 1000);
  const rb = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: b }), () => 1000);
  const ba = ra.attach()!, bb = rb.attach()!;
  const oa = createCollaborativeFrameOverlay(ba, ra.isCurrent, baseline);
  const ob = createCollaborativeFrameOverlay(bb, rb.isCurrent, baseline);
  const sync = () => {
    const ua = Y.encodeStateAsUpdate(a), ub = Y.encodeStateAsUpdate(b);
    Y.applyUpdate(a, ub); Y.applyUpdate(b, ua);
  };
  try {
    assert.deepEqual(oa.project(), baseline);
    assert.equal(a.share.size, 0);
    assert.equal(oa.set('text-a', 'xMm', 25), true);
    assert.equal(ob.set('text-a', 'heightMm', 80), true);
    assert.equal(ob.set('graphic-a', 'rotation', 90), true);
    assert.equal(oa.set('graphic-a', 'shape', 'ellipse'), true);
    assert.equal(oa.set('text-b', 'xMm', 15), false);
    assert.equal(oa.set('missing', 'xMm', 15), false);
    assert.equal(oa.set('text-a', 'widthMm', 0), false);
    assert.equal(oa.set('text-a', 'rotation', NaN), false);
    sync();
    const merged = oa.project();
    assert.ok(merged);
    assert.deepEqual(merged, ob.project());
    assert.deepEqual(merged.frames[0], { ...baseline.frames[0], xMm: 25, heightMm: 80 });
    assert.deepEqual(merged.frames[2], { ...baseline.frames[2], rotation: 90, shape: 'ellipse' });
    assert.deepEqual(merged.frames[1], baseline.frames[1]);
    assert.deepEqual(merged.stories, baseline.stories);
    assert.deepEqual(merged.styles, baseline.styles);
    assert.equal(baseline.frames[0]!.xMm, 10);
    assert.equal(oa.set('text-a', 'xMm', 30), true);
    assert.equal(ob.set('text-a', 'xMm', 35), true);
    sync();
    assert.deepEqual(oa.project(), ob.project());
    assert.ok([30, 35].includes(oa.project()!.frames[0]!.xMm));
    const before = Y.encodeStateAsUpdate(a);
    oa.project();
    assert.deepEqual(Y.encodeStateAsUpdate(a), before);
    b.getMap('omi:publication-frame-properties:v1').set(JSON.stringify(['text-a', 'nextFrameId']), 'text-a');
    sync();
    assert.equal(oa.project(), null);
    assert.equal(ob.project(), null);
    assert.equal(ra.release(ba), true);
    assert.equal(oa.set('text-a', 'xMm', 40), false);
  } finally { a.destroy(); b.destroy(); }
});


test('collaborative layout snapshots combine overlays and reject stale rendering results', async () => {
  const { createCollaborativeLayoutCoordinator } = await import('../src/workspace/collaborativePublicationLayout');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const { createCollaborativeStyleOverlay } = await import('../src/workspace/collaborativePublicationStyles');
  const { createCollaborativeTableOverlay } = await import('../src/workspace/collaborativePublicationTables');
  const { createCollaborativePageOverlay } = await import('../src/workspace/collaborativePublicationPages');
  const { createCollaborativeFrameOverlay } = await import('../src/workspace/collaborativePublicationFrames');
  const { createFrameLayout, RECTANGLE_POINTS } = await import('../src/model/publicationFrames');
  const { clonePublicationStyleTemplate } = await import('../src/services/publicationStyleExport');
  const { capturePublicationPageStyle } = await import('../src/model/publicationPageStyles');
  const style = clonePublicationStyleTemplate();
  const frames = createFrameLayout();
  frames.stories.push({ id: 'story', name: 'Story', text: 'Deterministic frame text.' });
  frames.frames.push({ id: 'frame', name: 'Frame', kind: 'text', storyId: 'story', page: 0,
    xMm: 10, yMm: 10, widthMm: 70, heightMm: 80, rotation: 0, shape: 'rectangle',
    points: structuredClone(RECTANGLE_POINTS), styleId: 'frame-style-default' });
  const baseline: import('../src/workspace/collaborativePublicationLayout').CollaborativeLayoutBaseline = {
    revisionId: 'revision-a', frames, paragraphStyles: { defaultStyleId: 'body', items: [
      { id: 'body', name: 'Body', basedOnId: null, nextStyleId: 'body', properties: { fontSize: 10 } },
    ] },
    tables: [{ blockId: 'table', table: { kind: 'table', cells: [['Original']] } }],
    pageStyles: { version: 1, styles: [capturePublicationPageStyle(style, 'master', 'Master')], sections: [], pages: [] },
  };
  const a = new Y.Doc(), b = new Y.Doc();
  const liveIdentity = { ...identity, accountId: 'owner' };
  const session = { ...liveIdentity, synchronized: true, authenticated: true, role: 'OWNER' as const, expiresAt: 2000 };
  const ra = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: a }), () => 1000);
  const rb = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: b }), () => 1000);
  const ba = ra.attach()!, bb = rb.attach()!;
  let environment = { revisionId: 'revision-a', renderingEnvironment: 'synthetic-metrics-v1' };
  const ca = createCollaborativeLayoutCoordinator(ba, ra.isCurrent, baseline, () => environment);
  const cb = createCollaborativeLayoutCoordinator(bb, rb.isCurrent, baseline, () => environment);
  const measure = (value: string) => value.length * 2;
  const sync = () => {
    const ua = Y.encodeStateAsUpdate(a), ub = Y.encodeStateAsUpdate(b);
    Y.applyUpdate(a, ub); Y.applyUpdate(b, ua);
  };
  try {
    const original = ca.prepare();
    assert.ok(original);
    assert.equal(a.share.size, 0);
    assert.equal(createCollaborativeStyleOverlay(ba, ra.isCurrent, baseline.paragraphStyles).set('body', 'fontSize', 12), true);
    assert.equal(createCollaborativeTableOverlay(bb, rb.isCurrent, baseline.tables).set('table', 0, 0, 'Updated'), true);
    assert.equal(createCollaborativePageOverlay(bb, rb.isCurrent, baseline.pageStyles).set('master', 'headerOddRight', 'Heading'), true);
    const frameOverlay = createCollaborativeFrameOverlay(ba, ra.isCurrent, frames);
    assert.equal(frameOverlay.set('frame', 'widthMm', 85), true);
    sync();
    assert.equal(original.isCurrent(), false);
    assert.equal(original.readInputs(), null);
    const left = ca.prepare(), right = cb.prepare();
    assert.ok(left && right);
    const before = Y.encodeStateAsUpdate(a);
    const inputs = left.readInputs()!;
    assert.deepEqual(inputs, right.readInputs());
    assert.equal(inputs.paragraphStyles.items[0]!.properties.fontSize, 12);
    assert.equal(inputs.tables[0]!.table.cells[0]![0], 'Updated');
    assert.equal(inputs.pageStyles.styles[0]!.runningHeaders.odd.right, 'Heading');
    assert.equal(inputs.frames.frames[0]!.widthMm, 85);
    inputs.frames.frames[0]!.widthMm = 1;
    assert.equal(left.readInputs()!.frames.frames[0]!.widthMm, 85);
    const flow = left.deriveFrameFlow(measure);
    assert.ok(flow);
    assert.deepEqual(flow, right.deriveFrameFlow(measure));
    assert.deepEqual(Y.encodeStateAsUpdate(a), before);
    // A remote update arriving during measurement invalidates the result.
    let changed = false;
    assert.equal(left.deriveFrameFlow(value => {
      if (!changed) {
        changed = true;
        assert.equal(createCollaborativeFrameOverlay(bb, rb.isCurrent, frames).set('frame', 'heightMm', 90), true);
        Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
      }
      return measure(value);
    }), null);
    assert.equal(changed, true);
    assert.equal(left.isCurrent(), false);
    const next = ca.prepare();
    assert.ok(next);
    environment = { ...environment, renderingEnvironment: 'other-metrics' };
    assert.equal(next.isCurrent(), false);
    environment = { ...environment, revisionId: 'other-revision' };
    assert.equal(ca.prepare(), null);
    environment = { revisionId: 'revision-a', renderingEnvironment: 'synthetic-metrics-v1' };
    b.getMap('omi:publication-frame-properties:v1').set(JSON.stringify(['frame', 'widthMm']), -1);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    assert.equal(ca.prepare(), null);
  } finally { a.destroy(); b.destroy(); }
});


test('publication overlay undo tracks local edits without undoing remote or text changes', async () => {
  const { createCollaborativePublicationUndo } = await import('../src/workspace/collaborativePublicationUndo');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const { createCollaborativeStyleOverlay } = await import('../src/workspace/collaborativePublicationStyles');
  const baseline: import('../src/model/publicationParagraphStyles').PublicationParagraphStyleCollection = {
    defaultStyleId: 'body', items: [{ id: 'body', name: 'Body', basedOnId: null, nextStyleId: 'body',
      properties: { fontSize: 10, alignment: 'left' } }],
  };
  const a = new Y.Doc(), b = new Y.Doc();
  const liveIdentity = { ...identity, accountId: 'owner' };
  const session = { ...liveIdentity, synchronized: true, authenticated: true, role: 'OWNER' as const, expiresAt: 2000 };
  let live: import('../src/editor/collaborationSessionEvidence').CollaborationLiveSession = { ...session, document: a };
  const ra = createCollaborativePublicationRegistry(() => liveIdentity, () => live, () => 1000);
  const rb = createCollaborativePublicationRegistry(() => liveIdentity, () => ({ ...session, document: b }), () => 1000);
  const ba = ra.attach()!, bb = rb.attach()!;
  const oa = createCollaborativeStyleOverlay(ba, ra.isCurrent, baseline);
  const ob = createCollaborativeStyleOverlay(bb, rb.isCurrent, baseline);
  const history = createCollaborativePublicationUndo(ba, ra.isCurrent);
  assert.ok(history);
  const sync = () => {
    const ua = Y.encodeStateAsUpdate(a), ub = Y.encodeStateAsUpdate(b);
    Y.applyUpdate(a, ub); Y.applyUpdate(b, ua);
  };
  try {
    assert.equal(history.canUndo(), false);
    assert.equal(oa.set('body', 'fontSize', 12), true);
    a.getText('untracked-authoring').insert(0, 'Text');
    assert.equal(ob.set('body', 'alignment', 'justify'), true);
    sync();
    assert.equal(history.canUndo(), true);
    assert.equal(history.undo(), true);
    sync();
    assert.deepEqual(oa.project(), ob.project());
    assert.deepEqual(oa.project()!.items[0]!.properties, { fontSize: 10, alignment: 'justify' });
    assert.equal(a.getText('untracked-authoring').toString(), 'Text');
    assert.equal(history.canUndo(), false);
    assert.equal(history.canRedo(), true);
    live = { ...live, role: 'VIEWER' };
    assert.equal(history.canRedo(), false);
    assert.equal(history.redo(), false);
    live = { ...live, role: 'OWNER' };
    assert.equal(history.redo(), true);
    sync();
    assert.equal(ob.project()!.items[0]!.properties.fontSize, 12);
    history.dispose();
    assert.equal(history.undo(), false);
    assert.equal(history.canUndo(), false);
  } finally { history.dispose(); a.destroy(); b.destroy(); }
});


test('UWS-22/4i four replica DTP convergence, late join, replay and deletion recovery', async () => {
  const { createCollaborativeLayoutCoordinator } = await import('../src/workspace/collaborativePublicationLayout');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const { createCollaborativeStyleOverlay } = await import('../src/workspace/collaborativePublicationStyles');
  const { createCollaborativeTableOverlay } = await import('../src/workspace/collaborativePublicationTables');
  const { createCollaborativePageOverlay } = await import('../src/workspace/collaborativePublicationPages');
  const { createCollaborativeFrameOverlay } = await import('../src/workspace/collaborativePublicationFrames');
  const { createCollaborativePublicationUndo } = await import('../src/workspace/collaborativePublicationUndo');
  const { createFrameLayout, RECTANGLE_POINTS } = await import('../src/model/publicationFrames');
  const { clonePublicationStyleTemplate } = await import('../src/services/publicationStyleExport');
  const { capturePublicationPageStyle } = await import('../src/model/publicationPageStyles');
  const frames = createFrameLayout();
  frames.stories.push({ id: 'story', name: 'Story', text: 'Shared frame text.' });
  frames.frames.push({ id: 'frame', name: 'Frame', kind: 'text', storyId: 'story', page: 0,
    xMm: 10, yMm: 10, widthMm: 70, heightMm: 80, rotation: 0, shape: 'rectangle',
    points: structuredClone(RECTANGLE_POINTS), styleId: 'frame-style-default' });
  const master = capturePublicationPageStyle(clonePublicationStyleTemplate(), 'master', 'Master');
  master.page.width = 120; master.page.height = 180; master.page.gutter = 0;
  master.page.margins = { top: 20, bottom: 20, inner: 20, outer: 20 };
  const baseline: import('../src/workspace/collaborativePublicationLayout').CollaborativeLayoutBaseline = {
    revisionId: 'integration-revision', frames,
    paragraphStyles: { defaultStyleId: 'body', items: [{ id: 'body', name: 'Body', basedOnId: null,
      nextStyleId: 'body', properties: { fontSize: 10 } }] },
    tables: [{ blockId: 'table', table: { kind: 'table', cells: [['A', 'B', 'C']] } }],
    pageStyles: { version: 1, styles: [master], sections: [], pages: [] },
  };
  const docs: Y.Doc[] = [];
  const histories: ReturnType<typeof createCollaborativePublicationUndo>[] = [];
  const environment = { revisionId: baseline.revisionId, renderingEnvironment: 'fixed-test-measure-v1' };
  const makePeer = (accountId: string, snapshot?: Uint8Array) => {
    const document = new Y.Doc();
    docs.push(document);
    if (snapshot) Y.applyUpdate(document, snapshot);
    const liveIdentity = { ...identity, accountId, tabId: 'tab-' + accountId };
    let session: import('../src/editor/collaborationSessionEvidence').CollaborationLiveSession = {
      ...liveIdentity, document, role: 'EDITOR', synchronized: true, authenticated: true, expiresAt: 2000,
    };
    const registry = createCollaborativePublicationRegistry(() => liveIdentity, () => session, () => 1000);
    const binding = registry.attach()!;
    const undoManager = createCollaborativePublicationUndo(binding, registry.isCurrent);
    assert.ok(undoManager);
    histories.push(undoManager);
    return {
      document, undoManager, revoke: () => { session = { ...session, role: 'VIEWER' }; },
      styles: createCollaborativeStyleOverlay(binding, registry.isCurrent, baseline.paragraphStyles),
      tables: createCollaborativeTableOverlay(binding, registry.isCurrent, baseline.tables),
      pages: createCollaborativePageOverlay(binding, registry.isCurrent, baseline.pageStyles),
      frames: createCollaborativeFrameOverlay(binding, registry.isCurrent, baseline.frames),
      layout: createCollaborativeLayoutCoordinator(binding, registry.isCurrent, baseline, () => environment),
    };
  };
  try {
    const a = makePeer('a'), b = makePeer('b'), c = makePeer('c');
    const original = a.layout.prepare()!;
    assert.equal(a.styles.set('body', 'fontSize', 12), true);
    assert.equal(a.tables.set('table', 0, 0, 'A1'), true);
    assert.equal(b.tables.set('table', 0, 1, 'B1'), true);
    assert.equal(b.pages.set('master', 'marginTop', 24), true);
    assert.equal(c.tables.set('table', 0, 2, 'C1'), true);
    assert.equal(c.frames.set('frame', 'widthMm', 85), true);
    const updates = [a, b, c].map(peer => Y.encodeStateAsUpdate(peer.document));
    // Deliver complete updates in different orders, including duplicate replay.
    for (const [peer, order] of [[a, [2, 1, 0, 2]], [b, [0, 2, 1, 0]], [c, [1, 0, 2, 1]]] as const) {
      for (const index of order) Y.applyUpdate(peer.document, updates[index]!);
    }
    const late = makePeer('late', Y.encodeStateAsUpdate(b.document));
    const peers = [a, b, c, late];
    const verify = () => {
      const expected = a.layout.prepare()?.readInputs();
      assert.ok(expected);
      const flow = a.layout.prepare()?.deriveFrameFlow(text => text.length * 2);
      assert.ok(flow);
      for (const peer of peers) {
        assert.deepEqual(peer.layout.prepare()?.readInputs(), expected);
        assert.deepEqual(peer.layout.prepare()?.deriveFrameFlow(text => text.length * 2), flow);
        assert.deepEqual(Y.encodeStateVector(peer.document), Y.encodeStateVector(a.document));
      }
      return expected;
    };
    const merged = verify();
    assert.equal(original.isCurrent(), false);
    assert.deepEqual(merged.tables[0]!.table.cells, [['A1', 'B1', 'C1']]);
    assert.equal(merged.paragraphStyles.items[0]!.properties.fontSize, 12);
    assert.equal(merged.pageStyles.styles[0]!.page.margins.top, 24);
    assert.equal(merged.frames.frames[0]!.widthMm, 85);
    assert.equal(late.undoManager.canUndo(), false);
    const old = late.layout.prepare()!;
    const vectorBefore = Y.encodeStateVector(a.document);
    assert.equal(a.undoManager.undo(), true);
    // Undo of an insertion is a deletion, which a state vector alone may miss.
    assert.deepEqual(Y.encodeStateVector(a.document), vectorBefore);
    const deletion = Y.encodeStateAsUpdate(a.document);
    for (const peer of peers.slice(1)) Y.applyUpdate(peer.document, deletion);
    assert.equal(old.isCurrent(), false);
    assert.deepEqual(verify().tables[0]!.table.cells, [['A', 'B1', 'C1']]);
    const fresh = new Y.Doc();
    docs.push(fresh);
    Y.applyUpdate(fresh, Y.encodeStateAsUpdate(late.document));
    assert.deepEqual(Y.encodeStateAsUpdate(fresh), Y.encodeStateAsUpdate(late.document));
    const stale = late.layout.prepare()!;
    late.revoke();
    assert.equal(stale.readInputs(), null);
    assert.equal(late.tables.set('table', 0, 0, 'Denied'), false);
    assert.equal(late.undoManager.undo(), false);
    assert.equal(late.layout.prepare(), null);
  } finally {
    for (const history of histories) history?.dispose();
    for (const document of docs) document.destroy();
  }
});


test('UWS-22/5a publication schema distinguishes legacy, versioned and unsupported roots', async () => {
  const { inspectPublicationRoots, initializePublicationMetadata, PUBLICATION_METADATA_ROOT,
    PUBLICATION_METADATA_SCHEMA, PUBLICATION_OVERLAY_ROOTS } = await import('../src/workspace/collaborativePublicationSchema');
  const studies = partitionManuscriptStudies(fixture);
  const roots = studies.map(study => study.rootSectionId);
  const a = createInitialCollaborationDocument(studies, new Map());
  const b = new Y.Doc(), invalid = new Y.Doc(), orphan = new Y.Doc(), wrongType = new Y.Doc();
  try {
    assert.deepEqual(inspectPublicationRoots(a, roots), { kind: 'legacy' });
    assert.ok(prepareCollaborationProjection(a, fixture));
    const before = Y.encodeStateAsUpdate(a);
    assert.equal(initializePublicationMetadata(a, roots, ' '), false);
    assert.deepEqual(Y.encodeStateAsUpdate(a), before);
    assert.equal(initializePublicationMetadata(a, roots, 'revision-a'), true);
    assert.equal(initializePublicationMetadata(a, roots, 'revision-b'), false);
    const expected = { kind: 'publication', manifest: { schema: PUBLICATION_METADATA_SCHEMA, baselineRevisionId: 'revision-a' } };
    assert.deepEqual(inspectPublicationRoots(a, roots), expected);
    a.getMap(PUBLICATION_OVERLAY_ROOTS.styles).set(JSON.stringify(['body', 'fontSize']), 12);
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    const snapshot = Y.encodeStateAsUpdate(b);
    assert.deepEqual(inspectPublicationRoots(b, roots), expected);
    assert.deepEqual(Y.encodeStateAsUpdate(b), snapshot);
    // The existing production text-only acceptance path must stay strict.
    assert.equal(prepareCollaborationProjection(a, fixture), null);
    assert.deepEqual(inspectPublicationRoots(b, [...roots, ...roots]), { kind: 'invalid' });
    Y.applyUpdate(invalid, Y.encodeStateAsUpdate(a));
    invalid.getMap(PUBLICATION_METADATA_ROOT).set('schema', 'omi:collaborative-publication:99');
    assert.deepEqual(inspectPublicationRoots(invalid, roots), { kind: 'invalid' });
    Y.applyUpdate(orphan, before);
    orphan.getMap(PUBLICATION_OVERLAY_ROOTS.tables).set('orphan', 'value');
    assert.deepEqual(inspectPublicationRoots(orphan, roots), { kind: 'invalid' });
    Y.applyUpdate(wrongType, before);
    wrongType.getText(PUBLICATION_METADATA_ROOT).insert(0, 'not a manifest');
    assert.deepEqual(inspectPublicationRoots(wrongType, roots), { kind: 'invalid' });
    b.getMap('omi:publication-style-properties:v2').set('unknown', true);
    assert.deepEqual(inspectPublicationRoots(b, roots), { kind: 'invalid' });
  } finally { a.destroy(); b.destroy(); invalid.destroy(); orphan.destroy(); wrongType.destroy(); }
});


test('UWS-22/5b requires agreement between authority, loaded baseline and shared manifest', async () => {
  const { createPublicationRevisionGuard, checkPublicationRevision } = await import('../src/workspace/collaborativePublicationRevision');
  const { initializePublicationMetadata, PUBLICATION_METADATA_SCHEMA, PUBLICATION_METADATA_ROOT } = await import('../src/workspace/collaborativePublicationSchema');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const { createCollaborativeStyleOverlay } = await import('../src/workspace/collaborativePublicationStyles');
  const studies = partitionManuscriptStudies(fixture);
  const studyRoots = studies.map(study => study.rootSectionId);
  const document = createInitialCollaborationDocument(studies, new Map());
  const liveIdentity = { ...identity, accountId: 'owner' };
  let session: import('../src/editor/collaborationSessionEvidence').CollaborationLiveSession = {
    ...liveIdentity, document, role: 'OWNER', synchronized: true, authenticated: true, expiresAt: 3000,
  };
  let now = 1000;
  const registry = createCollaborativePublicationRegistry(() => liveIdentity, () => session, () => now);
  const binding = registry.attach()!;
  const baseline = { manuscriptId: identity.manuscriptId, schema: PUBLICATION_METADATA_SCHEMA,
    revisionId: 'revision-a', baselineDigest: 'a'.repeat(64), studyRoots };
  let loaded = { ...baseline };
  const expected = { ...baseline, accountId: liveIdentity.accountId, expiresAt: 2000 };
  let authority: import('../src/workspace/collaborativePublicationRevision').PublicationRevisionAuthority | null = expected;
  const check = () => checkPublicationRevision(binding, registry.isCurrent, authority, loaded, now);
  const guard = () => createPublicationRevisionGuard(binding, registry.isCurrent, () => authority, () => loaded, () => now);
  try {
    assert.equal(check(), 'invalid-document');
    assert.equal(initializePublicationMetadata(document, studyRoots, baseline.revisionId), true);
    assert.equal(check(), 'ready');
    authority = null;
    assert.equal(check(), 'missing-authority');
    assert.equal(guard(), null);
    authority = { ...expected, accountId: 'other' };
    assert.equal(check(), 'wrong-identity');
    authority = { ...expected, manuscriptId: 'other' };
    assert.equal(check(), 'wrong-identity');
    authority = { ...expected, schema: 'unsupported' };
    assert.equal(check(), 'unsupported-schema');
    authority = expected;
    loaded = { ...baseline, baselineDigest: 'b'.repeat(64) };
    assert.equal(check(), 'baseline-mismatch');
    loaded = { ...baseline, revisionId: 'other' };
    assert.equal(check(), 'baseline-mismatch');
    loaded = { ...baseline, studyRoots: [...studyRoots, ...studyRoots] };
    assert.equal(check(), 'baseline-mismatch');
    loaded = baseline;
    document.getMap(PUBLICATION_METADATA_ROOT).set('baselineRevisionId', 'other');
    assert.equal(check(), 'manifest-mismatch');
    document.getMap(PUBLICATION_METADATA_ROOT).set('baselineRevisionId', baseline.revisionId);
    const agreement = guard();
    assert.ok(agreement);
    const overlay = createCollaborativeStyleOverlay(binding, agreement.isCurrent, {
      defaultStyleId: 'body', items: [{ id: 'body', name: 'Body', basedOnId: null, nextStyleId: 'body',
        properties: { fontSize: 10 } }],
    });
    assert.equal(overlay.set('body', 'fontSize', 12), true);
    now = 2000;
    assert.equal(check(), 'expired-authority');
    const before = Y.encodeStateAsUpdate(document);
    assert.equal(overlay.set('body', 'fontSize', 15), false);
    assert.deepEqual(Y.encodeStateAsUpdate(document), before);
    authority = { ...expected, expiresAt: 2500 };
    assert.equal(check(), 'ready');
    assert.equal(agreement.isCurrent(binding), false);
    const renewed = guard();
    assert.ok(renewed);
    session = { ...session, role: 'VIEWER' };
    assert.equal(check(), 'stale-session');
    assert.equal(renewed.isCurrent(binding), false);
    session = { ...session, role: 'OWNER' };
    assert.equal(renewed.isCurrent(binding), false);
    const latest = guard();
    assert.ok(latest);
    latest.invalidate();
    assert.equal(latest.isCurrent(binding), false);
  } finally { document.destroy(); }
});


test('UWS-22/5e publication session routes all supported DTP edits through one revision guard', async () => {
  const { createCollaborativePublicationSession } = await import('../src/workspace/collaborativePublicationSession');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const { initializePublicationMetadata, PUBLICATION_METADATA_SCHEMA } = await import('../src/workspace/collaborativePublicationSchema');
  const { createFrameLayout, RECTANGLE_POINTS } = await import('../src/model/publicationFrames');
  const { clonePublicationStyleTemplate } = await import('../src/services/publicationStyleExport');
  const { capturePublicationPageStyle } = await import('../src/model/publicationPageStyles');
  const studies = partitionManuscriptStudies(fixture);
  const studyRoots = studies.map(study => study.rootSectionId);
  const document = createInitialCollaborationDocument(studies, new Map());
  const liveIdentity = { ...identity, accountId: 'owner' };
  let live: import('../src/editor/collaborationSessionEvidence').CollaborationLiveSession = {
    ...liveIdentity, document, role: 'OWNER', synchronized: true, authenticated: true, expiresAt: 3000,
  };
  const registry = createCollaborativePublicationRegistry(() => liveIdentity, () => live, () => 1000);
  const binding = registry.attach()!;
  const loaded = { manuscriptId: identity.manuscriptId, schema: PUBLICATION_METADATA_SCHEMA,
    revisionId: 'revision-a', baselineDigest: 'a'.repeat(64), studyRoots };
  const authority = { ...loaded, accountId: liveIdentity.accountId, expiresAt: 2000 };
  const frames = createFrameLayout();
  frames.stories.push({ id: 'story', name: 'Story', text: 'Frame text.' });
  frames.frames.push({ id: 'frame', name: 'Frame', kind: 'text', storyId: 'story', page: 0,
    xMm: 10, yMm: 10, widthMm: 70, heightMm: 80, rotation: 0, shape: 'rectangle',
    points: structuredClone(RECTANGLE_POINTS), styleId: 'frame-style-default' });
  const master = capturePublicationPageStyle(clonePublicationStyleTemplate(), 'master', 'Master');
  const layoutBaseline: import('../src/workspace/collaborativePublicationLayout').CollaborativeLayoutBaseline = {
    revisionId: loaded.revisionId, frames,
    paragraphStyles: { defaultStyleId: 'body', items: [{ id: 'body', name: 'Body', basedOnId: null,
      nextStyleId: 'body', properties: { fontSize: 10 } }] },
    tables: [{ blockId: 'table', table: { kind: 'table', cells: [['A']] } }],
    pageStyles: { version: 1, styles: [master], sections: [], pages: [] },
  };
  const options = { binding, isCurrent: registry.isCurrent, readAuthority: () => authority,
    readBaseline: () => loaded, layoutBaseline, now: () => 1000,
    readEnvironment: () => ({ revisionId: loaded.revisionId, renderingEnvironment: 'test-metrics' }) };
  let session: ReturnType<typeof createCollaborativePublicationSession> = null;
  try {
    assert.equal(createCollaborativePublicationSession(options), null);
    assert.equal(initializePublicationMetadata(document, studyRoots, loaded.revisionId), true);
    assert.equal(createCollaborativePublicationSession({ ...options, layoutBaseline: { ...layoutBaseline, revisionId: 'wrong' } }), null);
    session = createCollaborativePublicationSession(options);
    assert.ok(session);
    assert.equal(session.status(), 'ready');
    const old = session.prepareLayout()!;
    assert.equal(session.setStyle('body', 'fontSize', 12), true);
    assert.equal(session.setCell('table', 0, 0, 'B'), true);
    assert.equal(session.setPage('master', 'headerOddRight', 'Heading'), true);
    assert.equal(session.setFrame('frame', 'widthMm', 85), true);
    assert.equal(old.isCurrent(), false);
    const projected = session.prepareLayout()!.readInputs()!;
    assert.equal(projected.paragraphStyles.items[0]!.properties.fontSize, 12);
    assert.equal(projected.tables[0]!.table.cells[0]![0], 'B');
    assert.equal(projected.pageStyles.styles[0]!.runningHeaders.odd.right, 'Heading');
    assert.equal(projected.frames.frames[0]!.widthMm, 85);
    assert.equal(session.undo(), true);
    assert.equal(session.prepareLayout()!.readInputs()!.frames.frames[0]!.widthMm, 70);
    assert.equal(session.redo(), true);
    live = { ...live, role: 'VIEWER' };
    const before = Y.encodeStateAsUpdate(document);
    assert.equal(session.status(), 'stale');
    assert.equal(session.setStyle('body', 'fontSize', 14), false);
    assert.equal(session.setCell('table', 0, 0, 'Denied'), false);
    assert.equal(session.setPage('master', 'headerOddRight', 'Denied'), false);
    assert.equal(session.setFrame('frame', 'widthMm', 90), false);
    assert.equal(session.repairPage('master', { marginTop: 20 }), false);
    assert.equal(session.undo(), false);
    assert.equal(session.prepareLayout(), null);
    assert.deepEqual(Y.encodeStateAsUpdate(document), before);
    live = { ...live, role: 'OWNER' };
    assert.equal(session.status(), 'stale');
    session.dispose();
    assert.equal(session.status(), 'closed');
    assert.equal(session.redo(), false);
  } finally { session?.dispose(); document.destroy(); }
});


test('UWS-22/5f reactive publication feedback caches snapshots and requires a new session after disconnect', async () => {
  const { createPublicationFeedback } = await import('../src/workspace/collaborativePublicationFeedback');
  const document = new Y.Doc();
  let connection = { connected: true, synchronized: true, mayEdit: true, expiresAt: 2000 };
  let clock = 1000;
  let status: 'ready' | 'invalid-layout' | 'stale' | 'closed' = 'ready';
  let undo = false, disposed = 0, unsubscribed = 0, notifications = 0;
  let notify = () => {};
  const feedback = createPublicationFeedback(document, {
    status: () => status,
    canUndo: () => undo,
    canRedo: () => false,
    dispose: () => { disposed++; status = 'closed'; },
  }, () => connection, listener => {
    notify = listener;
    return () => { unsubscribed++; };
  }, () => clock);
  const unsubscribe = feedback.subscribe(() => { notifications++; });
  try {
    const initial = feedback.getSnapshot();
    assert.deepEqual(initial, { state: 'editable', canEdit: true, canUndo: false, canRedo: false });
    notify();
    assert.equal(feedback.getSnapshot(), initial);
    assert.equal(notifications, 0);
    undo = true;
    document.getMap('test').set('edit', 1);
    assert.equal(feedback.getSnapshot().canUndo, true);
    assert.equal(notifications, 1);
    status = 'invalid-layout';
    document.getMap('test').set('conflict', 1);
    assert.deepEqual(feedback.getSnapshot(), { state: 'layout-blocked', canEdit: false, canUndo: true, canRedo: false });
    status = 'ready';
    notify();
    connection = { ...connection, connected: false };
    notify();
    assert.equal(feedback.getSnapshot().state, 'connecting');
    assert.equal(feedback.getSnapshot().canEdit, false);
    assert.equal(disposed, 1);
    connection = { ...connection, connected: true, synchronized: false };
    notify();
    assert.equal(feedback.getSnapshot().state, 'synchronizing');
    connection = { ...connection, synchronized: true };
    notify();
    assert.equal(feedback.getSnapshot().state, 'revision-required');
    connection = { ...connection, mayEdit: false };
    notify();
    assert.equal(feedback.getSnapshot().state, 'unauthorized');
    connection = { ...connection, mayEdit: true };
    clock = 2000;
    notify();
    assert.equal(feedback.getSnapshot().state, 'expired');
    feedback.dispose();
    assert.equal(feedback.getSnapshot().state, 'closed');
    assert.equal(unsubscribed, 1);
    const count = notifications;
    document.getMap('test').set('late', 1);
    notify();
    assert.equal(notifications, count);
  } finally { unsubscribe(); feedback.dispose(); document.destroy(); }
});


test('UWS-22/5g geometry conflict review rejects stale or reused confirmations', async () => {
  const { createPublicationConflictReview } = await import('../src/workspace/collaborativePublicationConflict');
  const { createCollaborativePageOverlay } = await import('../src/workspace/collaborativePublicationPages');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const { PUBLICATION_OVERLAY_ROOTS } = await import('../src/workspace/collaborativePublicationSchema');
  const { clonePublicationStyleTemplate } = await import('../src/services/publicationStyleExport');
  const { capturePublicationPageStyle } = await import('../src/model/publicationPageStyles');
  const document = new Y.Doc();
  const liveIdentity = { ...identity, accountId: 'owner' };
  let live: import('../src/editor/collaborationSessionEvidence').CollaborationLiveSession = {
    ...liveIdentity, document, role: 'OWNER', synchronized: true, authenticated: true, expiresAt: 3000,
  };
  const registry = createCollaborativePublicationRegistry(() => liveIdentity, () => live, () => 1000);
  const binding = registry.attach()!;
  const master = capturePublicationPageStyle(clonePublicationStyleTemplate(), 'master', 'Master');
  master.page.width = 120; master.page.height = 180; master.page.gutter = 0;
  master.page.margins = { top: 20, bottom: 20, inner: 20, outer: 20 };
  const pages = createCollaborativePageOverlay(binding, registry.isCurrent, {
    version: 1, styles: [master], sections: [], pages: [],
  });
  const review = createPublicationConflictReview(binding, registry.isCurrent, pages);
  try {
    assert.equal(review.prepare(), null);
    const map = document.getMap(PUBLICATION_OVERLAY_ROOTS.pages);
    map.set(JSON.stringify(['master', 'marginInner']), 70);
    map.set(JSON.stringify(['master', 'marginOuter']), 70);
    const first = review.prepare()!;
    assert.deepEqual(first.readConflicts(), [{ masterId: 'master', masterName: 'Master',
      availableWidth: -20, availableHeight: 140, minimum: 10 }]);
    const before = Y.encodeStateAsUpdate(document);
    const rejected = review.prepare()!;
    assert.equal(rejected.confirm('master', { marginInner: 65 }), 'invalid-repair');
    assert.equal(rejected.confirm('master', { marginInner: 20 }), 'stale');
    assert.deepEqual(Y.encodeStateAsUpdate(document), before);
    map.set(JSON.stringify(['master', 'headerOddRight']), 'Concurrent heading');
    assert.equal(first.confirm('master', { marginInner: 20 }), 'stale');
    const canceled = review.prepare()!;
    canceled.cancel();
    assert.equal(canceled.confirm('master', { marginInner: 20 }), 'stale');
    const revoked = review.prepare()!;
    live = { ...live, role: 'VIEWER' };
    assert.equal(revoked.confirm('master', { marginInner: 20 }), 'stale');
    live = { ...live, role: 'OWNER' };
    const accepted = review.prepare()!;
    assert.equal(accepted.confirm('master', { marginInner: 20 }), 'repaired');
    assert.equal(accepted.confirm('master', { marginInner: 21 }), 'stale');
    assert.equal(pages.project()!.styles[0]!.runningHeaders.odd.right, 'Concurrent heading');
    assert.equal(review.prepare(), null);
  } finally { document.destroy(); }
});


test('UWS-22/5h asynchronous layout jobs reject superseded, changed and closed results', async () => {
  const { createPublicationLayoutJobs } = await import('../src/workspace/collaborativePublicationLayoutJobs');
  const { createFrameLayout } = await import('../src/model/publicationFrames');
  const document = new Y.Doc();
  let permitted = true, environment = 'renderer-a';
  const inputs: import('../src/workspace/collaborativePublicationLayout').CollaborativeLayoutInputs = {
    revisionId: 'revision-a', renderingEnvironment: environment, frames: createFrameLayout(),
    paragraphStyles: { defaultStyleId: 'body', items: [{ id: 'body', name: 'Body', basedOnId: null,
      nextStyleId: 'body', properties: {} }] },
    tables: [], pageStyles: { version: 1, styles: [], sections: [], pages: [] },
  };
  const prepare = () => {
    if (!permitted) return null;
    const captured = environment;
    return {
      isCurrent: () => permitted && captured === environment,
      readInputs: () => structuredClone({ ...inputs, renderingEnvironment: captured }),
      deriveFrameFlow: () => null,
    };
  };
  const pending: { signal: AbortSignal; resolve: (value: { pages: number[] }) => void; reject: (error: Error) => void }[] = [];
  const jobs = createPublicationLayoutJobs(document, prepare, (_inputs, signal) =>
    new Promise<{ pages: number[] }>((resolve, reject) => { pending.push({ signal, resolve, reject }); }));
  try {
    const first = jobs.run(), second = jobs.run();
    assert.equal(pending[0]!.signal.aborted, true);
    pending[1]!.resolve({ pages: [1, 2] });
    const latest = await second;
    assert.equal(latest.kind, 'ready');
    if (latest.kind !== 'ready') throw new Error('Expected layout');
    latest.read()!.pages.push(3);
    assert.deepEqual(latest.read(), { pages: [1, 2] });
    pending[0]!.resolve({ pages: [9] });
    assert.equal((await first).kind, 'stale');
    const third = jobs.run();
    assert.equal(latest.read(), null);
    document.getMap('test').set('remote', true);
    assert.equal(pending[2]!.signal.aborted, true);
    pending[2]!.resolve({ pages: [3] });
    assert.equal((await third).kind, 'stale');
    const fourth = jobs.run();
    environment = 'renderer-b';
    pending[3]!.resolve({ pages: [4] });
    assert.equal((await fourth).kind, 'stale');
    const fifth = jobs.run();
    pending[4]!.reject(new Error('renderer failed'));
    assert.equal((await fifth).kind, 'failed');
    permitted = false;
    assert.equal((await jobs.run()).kind, 'blocked');
    permitted = true;
    const sixth = jobs.run();
    jobs.dispose();
    assert.equal(pending[5]!.signal.aborted, true);
    pending[5]!.resolve({ pages: [6] });
    assert.equal((await sixth).kind, 'stale');
    assert.equal((await jobs.run()).kind, 'closed');
  } finally { jobs.dispose(); document.destroy(); }
});


test('UWS-22/5i independent publication sessions converge, recover conflicts and invalidate disconnected work', async () => {
  const { createCollaborativePublicationSession } = await import('../src/workspace/collaborativePublicationSession');
  const { createPublicationFeedback } = await import('../src/workspace/collaborativePublicationFeedback');
  const { createCollaborativePublicationRegistry } = await import('../src/workspace/collaborativePublicationContract');
  const { initializePublicationMetadata, PUBLICATION_METADATA_SCHEMA } = await import('../src/workspace/collaborativePublicationSchema');
  const { createFrameLayout, RECTANGLE_POINTS } = await import('../src/model/publicationFrames');
  const { clonePublicationStyleTemplate } = await import('../src/services/publicationStyleExport');
  const { capturePublicationPageStyle } = await import('../src/model/publicationPageStyles');
  const studies = partitionManuscriptStudies(fixture);
  const studyRoots = studies.map(study => study.rootSectionId);
  const seed = createInitialCollaborationDocument(studies, new Map());
  assert.equal(initializePublicationMetadata(seed, studyRoots, 'revision-a'), true);
  const seedUpdate = Y.encodeStateAsUpdate(seed);
  const frames = createFrameLayout();
  frames.stories.push({ id: 'story', name: 'Story', text: 'Frame text.' });
  frames.frames.push({ id: 'frame', name: 'Frame', kind: 'text', storyId: 'story', page: 0,
    xMm: 10, yMm: 10, widthMm: 70, heightMm: 80, rotation: 0, shape: 'rectangle',
    points: structuredClone(RECTANGLE_POINTS), styleId: 'frame-style-default' });
  const master = capturePublicationPageStyle(clonePublicationStyleTemplate(), 'master', 'Master');
  master.page.width = 120; master.page.height = 180; master.page.gutter = 0;
  master.page.margins = { top: 20, bottom: 20, inner: 20, outer: 20 };
  const layoutBaseline: import('../src/workspace/collaborativePublicationLayout').CollaborativeLayoutBaseline = {
    revisionId: 'revision-a', frames,
    paragraphStyles: { defaultStyleId: 'body', items: [{ id: 'body', name: 'Body', basedOnId: null,
      nextStyleId: 'body', properties: { fontSize: 10 } }] },
    tables: [{ blockId: 'table', table: { kind: 'table', cells: [['A', 'B']] } }],
    pageStyles: { version: 1, styles: [master], sections: [], pages: [] },
  };
  const cleanup: (() => void)[] = [];
  const peer = (name: string, update: Uint8Array) => {
    const document = new Y.Doc();
    cleanup.push(() => document.destroy());
    Y.applyUpdate(document, update);
    const liveIdentity = { ...identity, accountId: name, tabId: 'tab-' + name };
    let live: import('../src/editor/collaborationSessionEvidence').CollaborationLiveSession = {
      ...liveIdentity, document, role: 'EDITOR', synchronized: true, authenticated: true, expiresAt: 3000,
    };
    const registry = createCollaborativePublicationRegistry(() => liveIdentity, () => live, () => 1000);
    const binding = registry.attach()!;
    const loaded = { manuscriptId: identity.manuscriptId, schema: PUBLICATION_METADATA_SCHEMA,
      revisionId: 'revision-a', baselineDigest: 'a'.repeat(64), studyRoots };
    const session = createCollaborativePublicationSession({ binding, isCurrent: registry.isCurrent,
      readAuthority: () => ({ ...loaded, accountId: name, expiresAt: 2000 }),
      readBaseline: () => loaded, layoutBaseline, now: () => 1000,
      readEnvironment: () => ({ revisionId: 'revision-a', renderingEnvironment: 'synthetic-renderer' }) });
    assert.ok(session);
    cleanup.push(() => session.dispose());
    let connected = true;
    let notify = () => {};
    const feedback = createPublicationFeedback(document, session, () => ({
      connected, synchronized: live.synchronized, mayEdit: live.role === 'EDITOR', expiresAt: 2000,
    }), listener => { notify = listener; return () => { notify = () => {}; }; }, () => 1000);
    cleanup.push(() => feedback.dispose());
    return { document, session, feedback, disconnect() {
      connected = false; live = { ...live, synchronized: false }; notify();
    }, reconnect() {
      connected = true; live = { ...live, synchronized: true }; notify();
    }, revoke() { live = { ...live, role: 'VIEWER' }; notify(); } };
  };
  const sync = (peers: ReturnType<typeof peer>[]) => {
    const updates = peers.map(p => Y.encodeStateAsUpdate(p.document));
    for (const p of peers) for (const update of updates) Y.applyUpdate(p.document, update);
  };
  try {
    const a = peer('a', seedUpdate), b = peer('b', seedUpdate);
    assert.equal(a.feedback.getSnapshot().state, 'editable');
    assert.equal(a.session.setStyle('body', 'fontSize', 12), true);
    assert.equal(b.session.setCell('table', 0, 1, 'Edited'), true);
    assert.equal(a.session.setPage('master', 'marginInner', 70), true);
    assert.equal(b.session.setPage('master', 'marginOuter', 70), true);
    sync([a, b]);
    assert.equal(a.feedback.getSnapshot().state, 'layout-blocked');
    assert.equal(b.feedback.getSnapshot().state, 'layout-blocked');
    assert.equal(a.session.setFrame('frame', 'widthMm', 85), false);
    const review = a.session.prepareConflictReview()!;
    assert.equal(review.readConflicts()![0]!.availableWidth, -20);
    assert.equal(review.confirm('master', { marginInner: 20 }), 'repaired');
    sync([a, b]);
    const c = peer('c', Y.encodeStateAsUpdate(b.document));
    const read = (p: ReturnType<typeof peer>) => p.session.prepareLayout()!.readInputs();
    assert.deepEqual(read(a), read(b));
    assert.deepEqual(read(a), read(c));
    assert.equal(c.feedback.getSnapshot().state, 'editable');
    assert.equal(read(c)!.paragraphStyles.items[0]!.properties.fontSize, 12);
    assert.equal(read(c)!.tables[0]!.table.cells[0]![1], 'Edited');
    const pending: { signal: AbortSignal; resolve: (value: number) => void }[] = [];
    const jobs = a.session.createLayoutJobs((_inputs, signal) =>
      new Promise<number>(resolve => { pending.push({ signal, resolve }); }))!;
    const result = jobs.run();
    assert.equal(b.session.setFrame('frame', 'widthMm', 85), true);
    sync([a, b, c]);
    assert.equal(pending[0]!.signal.aborted, true);
    pending[0]!.resolve(1);
    assert.equal((await result).kind, 'stale');
    assert.deepEqual(read(a), read(c));
    const disconnected = jobs.run();
    a.disconnect();
    assert.equal(pending[1]!.signal.aborted, true);
    pending[1]!.resolve(2);
    assert.equal((await disconnected).kind, 'stale');
    a.reconnect();
    assert.equal(a.feedback.getSnapshot().state, 'revision-required');
    assert.equal(a.session.setCell('table', 0, 0, 'Denied'), false);
    c.revoke();
    assert.equal(c.feedback.getSnapshot().state, 'unauthorized');
    assert.equal(c.session.undo(), false);
    assert.equal(c.session.prepareLayout(), null);
    assert.equal(b.feedback.getSnapshot().state, 'editable');
    const renewed = peer('a', Y.encodeStateAsUpdate(b.document));
    assert.equal(renewed.feedback.getSnapshot().state, 'editable');
    assert.deepEqual(read(renewed), read(b));
  } finally {
    for (const dispose of cleanup.reverse()) dispose();
    seed.destroy();
  }
});


test('equivalent publication configuration does not notify shared surface subscribers again', () => {
  const f = surfaceFixture();
  const unregister = f.surface.register(f.owner)!;
  const lease = f.surface.project(f.owner, f.destination, f.configuration)!;
  let notifications = 0;
  const unsubscribe = f.surface.store.subscribe(() => { notifications++; });
  const state = f.surface.store.getState();
  try {
    for (let i = 0; i < 100; i++) lease.update({ ...f.configuration,
      corrections: [...f.configuration.corrections], flowBreaks: [...f.configuration.flowBreaks],
      textFlowBreaks: [...f.configuration.textFlowBreaks], nextStyles: new Map(f.configuration.nextStyles) });
    assert.equal(notifications, 0);
    assert.equal(f.surface.store.getState(), state);
    lease.update({ ...f.configuration, editable: false });
    assert.equal(notifications, 1);
    assert.equal(f.surface.store.getState().projection?.configuration.editable, false);
    lease.update({ ...f.configuration, editable: false });
    assert.equal(notifications, 1);
    lease.update({ ...f.configuration, editable: false, onProofingSelection: () => {} });
    assert.equal(notifications, 2);
    lease.update({ ...f.configuration, editable: true });
    assert.equal(notifications, 3);
    assert.equal(f.surface.store.getState().projection?.configuration.editable, true);
  } finally { unsubscribe(); lease.release(); unregister(); }
});
