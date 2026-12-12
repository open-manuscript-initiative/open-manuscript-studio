import assert from 'node:assert/strict';
import test from 'node:test';
import { Schema, type Node } from '@tiptap/pm/model';
import { AllSelection, EditorState, NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { history, redo, redoDepth, undo, undoDepth } from '@tiptap/pm/history';
import { reconcileDeferredEditorHistory, synchronizeExternalEditorDocument } from '../src/editor/deferredEditorHistory';

const attrs = { omiBlockId: { default: null }, align: { default: null } };
const schema = new Schema({ nodes: {
  doc: { content: 'block+' }, text: { group: 'inline' },
  paragraph: { group: 'block', content: 'inline*', attrs },
  heading: { group: 'block', content: 'inline*', attrs },
  omiVisualBlock: { group: 'block', atom: true, attrs },
  figure: { group: 'block', atom: true, attrs },
  note: { group: 'inline', inline: true, atom: true, attrs: { noteId: {} } },
  quote: { group: 'block', content: 'block+', attrs },
  table: { group: 'block', content: 'row+', attrs },
  row: { content: 'cell+' }, cell: { content: 'block+' },
}, marks: { strong: {}, em: {} } });
const p = (id: string | null, text: string) => schema.node('paragraph', { omiBlockId: id }, text ? schema.text(text) : undefined);
const doc = (...nodes: Node[]) => schema.node('doc', null, nodes);
const fixture = () => EditorState.create({ schema, doc: doc(p('a', 'Alpha'), p('b', 'Beta'), p('c', 'Gamma')), plugins: [history()] });
function pos(state: EditorState, id: string): number {
  let result = -1;
  state.doc.forEach((node, offset) => { if (node.attrs.omiBlockId === id) result = offset + 1; });
  assert.notEqual(result, -1);
  return result;
}
function text(state: EditorState, id: string): string {
  return state.doc.nodeAt(pos(state, id) - 1)!.textContent;
}

test('distant publication edits preserve an intervening author undo and redo', () => {
  let state = fixture();
  state = state.apply(state.tr.insertText(' AUTHOR', pos(state, 'b') + 4));
  const incoming = doc(p('a', 'NEW Alpha'), p('b', 'Beta AUTHOR'), p('c', 'Gamma PRINT'));
  const tr = reconcileDeferredEditorHistory(state, incoming)!;
  assert.equal(tr.getMeta('addToHistory'), false);
  assert.equal(tr.getMeta('preventUpdate'), true);
  state = state.apply(tr);
  assert.ok(state.doc.eq(incoming));
  assert.equal(undoDepth(state), 1); // No publication batch added to local history.
  assert.equal(undo(state, tr => { state = state.apply(tr); }), true);
  assert.equal(text(state, 'b'), 'Beta');
  assert.equal(text(state, 'a'), 'NEW Alpha');
  assert.equal(text(state, 'c'), 'Gamma PRINT');
  assert.equal(redo(state, tr => { state = state.apply(tr); }), true);
  assert.ok(state.doc.eq(incoming));
});

test('an existing redo branch survives reconciliation', () => {
  let state = fixture();
  state = state.apply(state.tr.insertText('!', pos(state, 'b') + 4));
  undo(state, tr => { state = state.apply(tr); });
  state = state.apply(reconcileDeferredEditorHistory(state, doc(p('a', 'Publication'), p('b', 'Beta'), p('c', 'Gamma')))!);
  assert.equal(undoDepth(state), 0);
  assert.equal(redoDepth(state), 1);
  redo(state, tr => { state = state.apply(tr); });
  assert.equal(text(state, 'b'), 'Beta!');
});

test('typing after reconciliation starts a separate local history group', () => {
  let state = fixture();
  state = state.apply(state.tr.insertText('!', pos(state, 'b') + 4));
  state = state.apply(reconcileDeferredEditorHistory(state, doc(p('a', 'Publication'), p('b', 'Beta!'), p('c', 'Gamma')))!);
  state = state.apply(state.tr.insertText('?', pos(state, 'b') + 5));
  undo(state, tr => { state = state.apply(tr); });
  assert.equal(text(state, 'b'), 'Beta!');
  assert.equal(text(state, 'a'), 'Publication');
});

test('identical content produces no synchronization transaction', () => {
  const state = fixture();
  assert.equal(reconcileDeferredEditorHistory(state, schema.nodeFromJSON(state.doc.toJSON())), null);
  assert.equal(undoDepth(state), 0);
  assert.equal(redoDepth(state), 0);
});

test('insertions, deletion and reordering retain canonical content and semantic backward selection', () => {
  let state = fixture();
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos(state, 'b') + 4, pos(state, 'b') + 1)));
  const incoming = doc(p('new', 'Start'), p('c', 'Moved'), p('b', 'Beta'), schema.node('heading', { omiBlockId: 'title' }, schema.text('End')));
  state = state.apply(reconcileDeferredEditorHistory(state, incoming)!);
  assert.ok(state.doc.eq(incoming));
  assert.equal(state.selection.$anchor.node(1).attrs.omiBlockId, 'b');
  assert.ok(state.selection.anchor > state.selection.head);
  assert.equal(state.doc.textBetween(state.selection.from, state.selection.to), 'eta');
});

test('node and select-all selections survive reconciliation, with valid fallback after removal', () => {
  const image = schema.node('figure', { omiBlockId: 'image' });
  const source = doc(p('a', 'Text'), image);
  for (const selection of [NodeSelection.create(source, source.child(0).nodeSize), new AllSelection(source)]) {
    let state = EditorState.create({ schema, doc: source, selection, plugins: [history()] });
    state = state.apply(reconcileDeferredEditorHistory(state, doc(p('new', 'New'), p('a', 'Text'), image))!);
    if (selection instanceof NodeSelection) {
      assert.ok(state.selection instanceof NodeSelection);
      assert.equal(state.selection.node.attrs.omiBlockId, 'image');
    } else assert.ok(state.selection instanceof AllSelection);
    state = state.apply(reconcileDeferredEditorHistory(state, doc(p('new', 'Only')))!);
    assert.ok(state.selection.from >= 0 && state.selection.to <= state.doc.content.size);
  }
});

test('rich marks, inline note atoms, nested tables and block type changes reconcile exactly', () => {
  const cell = (value: string) => schema.node('cell', null, [p(null, value)]);
  const table = (value: string) => schema.node('table', { omiBlockId: 'table' }, [schema.node('row', null, [cell(value), cell('Stable')])]);
  let state = EditorState.create({ schema, doc: doc(p('a', 'Title'), table('Old'), p('b', 'Note')), plugins: [history()] });
  const incoming = doc(schema.node('heading', { omiBlockId: 'a' }, schema.text('Title', [schema.mark('strong')])), table('New cell'),
    schema.node('paragraph', { omiBlockId: 'b' }, [schema.text('Note ', [schema.mark('em')]), schema.node('note', { noteId: 'note-1' })]));
  state = state.apply(reconcileDeferredEditorHistory(state, incoming)!);
  assert.ok(state.doc.eq(incoming));
  assert.equal(undoDepth(state), 0);
});

test('overlapping deletion cannot resurrect a removed block through local undo', () => {
  let state = fixture();
  state = state.apply(state.tr.insertText(' AUTHOR', pos(state, 'b') + 4));
  const incoming = doc(p('a', 'Alpha'), p('c', 'Gamma'));
  state = state.apply(reconcileDeferredEditorHistory(state, incoming)!);
  undo(state, tr => { state = state.apply(tr); });
  assert.ok(state.doc.eq(incoming));
});

test('publication paragraph attributes and compatible node types retain interior text history', () => {
  let state = fixture();
  state = state.apply(state.tr.insertText(' AUTHOR', pos(state, 'b') + 4));
  const incoming = doc(p('a', 'Alpha'), schema.node('heading', { omiBlockId: 'b', align: 'right' }, schema.text('Beta AUTHOR')), p('c', 'Gamma'));
  state = state.apply(reconcileDeferredEditorHistory(state, incoming)!);
  assert.ok(state.doc.eq(incoming));
  undo(state, tr => { state = state.apply(tr); });
  assert.equal(text(state, 'b'), 'Beta');
  const heading = state.doc.nodeAt(pos(state, 'b') - 1)!;
  assert.equal(heading.type.name, 'heading');
  assert.equal(heading.attrs.align, 'right');
});

test('legacy and duplicate identities fall back safely; deterministic structural variants match canonical nodes', () => {
  let seed = 8723;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let iteration = 0; iteration < 200; iteration++) {
    const make = () => {
      const nodes = Array.from({ length: 1 + Math.floor(random() * 15) }, (_, index) => p(
        iteration % 7 === 0 ? null : iteration % 11 === 0 ? 'duplicate' : String(index),
        'x'.repeat(Math.floor(random() * 20))));
      for (let i = nodes.length - 1; i > 0; i--) {
        const other = Math.floor(random() * (i + 1));
        [nodes[i], nodes[other]] = [nodes[other]!, nodes[i]!];
      }
      return doc(...nodes);
    };
    const before = make(), after = make();
    const state = EditorState.create({ schema, doc: before, plugins: [history()] });
    const tr = reconcileDeferredEditorHistory(state, after);
    assert.ok((tr ? state.apply(tr).doc : state.doc).eq(after), `variant ${iteration}`);
  }
});

test('a 2000-block document reconciles two distant edits without replacing intervening history', () => {
  let state = EditorState.create({ schema, doc: doc(...Array.from({ length: 2000 }, (_, i) => p(String(i), `Paragraph ${i}`))), plugins: [history()] });
  state = state.apply(state.tr.insertText(' AUTHOR', pos(state, '1000') + 'Paragraph 1000'.length));
  const nodes: Node[] = [];
  state.doc.forEach((node, _offset, index) => nodes.push(index === 0 || index === 1999 ? p(String(index), node.textContent + ' PRINT') : node));
  const incoming = doc(...nodes);
  const tr = reconcileDeferredEditorHistory(state, incoming)!;
  assert.equal(tr.steps.length, 2);
  state = state.apply(tr);
  assert.ok(state.doc.eq(incoming));
  assert.equal(undoDepth(state), 1);
  undo(state, tr => { state = state.apply(tr); });
  assert.equal(text(state, '1000'), 'Paragraph 1000');
  assert.equal(text(state, '0'), 'Paragraph 0 PRINT');
  assert.equal(text(state, '1999'), 'Paragraph 1999 PRINT');
});

test('DTP formatting over author-inserted text preserves local native undo positions', () => {
  let state = fixture();
  state = state.apply(state.tr.insertText(' AUTHOR', pos(state, 'b') + 4));
  const formatted = schema.node('paragraph', { omiBlockId: 'b' }, schema.text('Beta AUTHOR', [schema.mark('strong')]));
  const incoming = doc(p('a', 'Alpha'), formatted, p('c', 'Gamma'));
  const tr = reconcileDeferredEditorHistory(state, incoming)!;
  assert.ok(tr.steps.every(step => step.getMap().map(1) === 1 && step.getMap().map(5) === 5 && step.toJSON().stepType !== 'replace'));
  state = state.apply(tr);
  assert.ok(state.doc.eq(incoming));
  assert.equal(undoDepth(state), 1);
  assert.equal(undo(state, tr => { state = state.apply(tr); }), true);
  assert.equal(text(state, 'b'), 'Beta');
  assert.ok(schema.mark('strong').isInSet(state.doc.nodeAt(pos(state, 'b') - 1)!.firstChild!.marks));
  assert.equal(redo(state, tr => { state = state.apply(tr); }), true);
  assert.equal(text(state, 'b'), 'Beta AUTHOR');
});
test('mark reconciliation splits runs and removes old marks without text replacement', () => {
  const strong = schema.mark('strong'), em = schema.mark('em');
  const before = doc(schema.node('paragraph', { omiBlockId: 'a' }, [schema.text('ab', [strong]), schema.text('cd')]));
  const after = doc(schema.node('paragraph', { omiBlockId: 'a' }, [schema.text('a'), schema.text('bc', [em]), schema.text('d', [strong])]));
  const state = EditorState.create({ schema, doc: before, plugins: [history()] });
  const tr = reconcileDeferredEditorHistory(state, after)!;
  assert.ok(state.apply(tr).doc.eq(after));
  assert.ok(tr.steps.every(step => step.getMap().map(1) === 1 && step.getMap().map(5) === 5 && step.toJSON().stepType !== 'replace'));
});

function externalView() {
  const view = {
    state: fixture(), isDestroyed: false, dispatched: 0,
    dispatch(transaction: Transaction) {
      this.dispatched++;
      assert.equal(transaction.getMeta('preventUpdate'), true);
      assert.equal(transaction.getMeta('addToHistory'), false);
      this.state = this.state.apply(transaction);
    },
  };
  return view;
}
const visual = (id: string) => schema.node('omiVisualBlock', { omiBlockId: id });

test('external text updates remain synchronous and equal content emits no transaction', () => {
  const view = externalView();
  const next = doc(p('a', 'New text'), p('b', 'Beta'), p('c', 'Gamma'));
  assert.equal(synchronizeExternalEditorDocument(view, next), undefined);
  assert.ok(view.state.doc.eq(next));
  synchronizeExternalEditorDocument(view, next);
  assert.equal(view.dispatched, 1);
});

test('a visual inside a nested block also waits for the React commit', async () => {
  const view = externalView();
  const next = doc(schema.node('quote', { omiBlockId: 'q' }, [p('a', 'Alpha'), visual('image')]));
  synchronizeExternalEditorDocument(view, next);
  assert.equal(view.dispatched, 0);
  await Promise.resolve();
  assert.ok(view.state.doc.eq(next));
  assert.equal(view.dispatched, 1);
});

test('queued visual updates map the latest selection and preserve author undo and redo', async () => {
  const view = externalView();
  view.state = view.state.apply(view.state.tr.insertText('!', pos(view.state, 'b') + 4));
  const next = doc(p('a', 'Alpha'), visual('table'), p('b', 'Beta!'), p('c', 'Gamma'));
  synchronizeExternalEditorDocument(view, next);
  assert.equal(view.dispatched, 0);
  const start = pos(view.state, 'b');
  view.state = view.state.apply(view.state.tr.setSelection(TextSelection.create(view.state.doc, start, start + 4)));
  await Promise.resolve();
  assert.equal(view.dispatched, 1);
  assert.ok(view.state.doc.eq(next));
  assert.equal(view.state.selection.from, pos(view.state, 'b'));
  assert.equal(view.state.selection.to, pos(view.state, 'b') + 4);
  assert.equal(undoDepth(view.state), 1);
  assert.ok(undo(view.state, tr => { view.state = view.state.apply(tr); }));
  assert.equal(text(view.state, 'b'), 'Beta');
  assert.equal(view.state.doc.child(1).attrs.omiBlockId, 'table');
  assert.ok(redo(view.state, tr => { view.state = view.state.apply(tr); }));
  assert.ok(view.state.doc.eq(next));
});

test('effect cleanup discards a superseded visual snapshot before dispatch', async () => {
  const view = externalView();
  const cancel = synchronizeExternalEditorDocument(view, doc(p('a', 'Old'), visual('figure')));
  assert.ok(cancel);
  cancel();
  const latest = doc(p('a', 'Current'), visual('table'));
  synchronizeExternalEditorDocument(view, latest);
  await Promise.resolve();
  assert.equal(view.dispatched, 1);
  assert.ok(view.state.doc.eq(latest));
});

test('visual synchronization cannot replace a newer edit or touch a destroyed view', async () => {
  for (const reason of ['edit', 'destroy', 'suspend']) {
    const view = externalView();
    const cancel = synchronizeExternalEditorDocument(view, doc(p('a', 'Old'), visual('figure')));
    if (reason === 'edit') view.state = view.state.apply(view.state.tr.insertText('!', pos(view.state, 'a')));
    if (reason === 'destroy') view.isDestroyed = true;
    if (reason === 'suspend') cancel?.();
    const current = view.state;
    await Promise.resolve();
    assert.equal(view.dispatched, 0, reason);
    assert.equal(view.state, current, reason);
  }
});
