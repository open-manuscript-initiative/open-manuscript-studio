import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { history, undoDepth } from '@tiptap/pm/history';
import { createVolumeSelection } from '../src/editor/volumeSelection';
import { planVolumeFormatting, volumeFormattingPlanIsCurrent } from '../src/editor/volumeSelectionFormatting';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*', attrs: { omiAlign: { default: null }, omiSpaceAfter: { default: null }, omiParagraphStyleId: { default: null }, omiNextParagraphStyleId: { default: null }, omiBlockId: { default: 'stable' } } }, text: {} }, marks: { bold: {}, italic: {} } });
const identity = { tabId: 'tab', manuscriptId: 'volume' };
function fixture() {
  const owners = ['a', 'b', 'c'].map(rootSectionId => {
    const doc = schema.node('doc', null, [schema.node('paragraph', null, schema.text('abcd'))]);
    return { rootSectionId, identity: {}, doc, editable: true, state: EditorState.create({ schema, doc, plugins: [history()] }) };
  });
  const selection = createVolumeSelection(identity, owners, { rootSectionId: 'a', position: 3 }, { rootSectionId: 'c', position: 3 })!;
  return { owners, selection };
}
test('formatting plans exact partial and intermediate study ranges without dispatch', () => {
  const { owners, selection } = fixture();
  const plan = planVolumeFormatting(selection, identity, owners, { kind: 'mark', name: 'bold', enabled: true })!;
  assert.equal(plan.steps.length, 3);
  assert.equal(volumeFormattingPlanIsCurrent(plan, identity, owners), true);
  assert.deepEqual(plan.steps.map(step => {
    let marked = '';
    step.transaction.doc.descendants(node => { if (node.isText && node.marks.some(mark => mark.type.name === 'bold')) marked += node.text; });
    return marked;
  }), ['cd', 'abcd', 'ab']);
  for (const owner of owners) { assert.equal(owner.state.doc, owner.doc); assert.equal(undoDepth(owner.state), 0); }
});
test('read-only, missing schema marks and stale snapshots reject the entire plan', () => {
  const { owners, selection } = fixture();
  const command = { kind: 'mark', name: 'bold', enabled: true } as const;
  const plan = planVolumeFormatting(selection, identity, owners, command)!;
  const locked = owners.map(o => o.rootSectionId === 'b' ? { ...o, editable: false } : o);
  assert.equal(planVolumeFormatting(selection, identity, locked, command), null);
  assert.equal(volumeFormattingPlanIsCurrent(plan, identity, locked), false);
  assert.equal(planVolumeFormatting(selection, identity, owners, { ...command, name: 'underline' }), null);
  const stale = owners.map(o => o.rootSectionId === 'b' ? { ...o, state: o.state.apply(o.state.tr.setMeta('test', true)) } : o);
  assert.equal(volumeFormattingPlanIsCurrent(plan, identity, stale), false);
});
test('explicit removal uses one uniform command and skips unchanged owners', () => {
  const { owners, selection } = fixture();
  const plan = planVolumeFormatting(selection, identity, owners, { kind: 'mark', name: 'bold', enabled: false })!;
  assert.equal(plan.steps.length, 0);
});

test('paragraph formatting normalizes existing OMI attributes and preserves structural identity', () => {
  const { owners, selection } = fixture();
  const plan = planVolumeFormatting(selection, identity, owners, { kind: 'paragraph', values: { omiAlign: 'justify', omiSpaceAfter: '6.25' } })!;
  assert.equal(plan.steps.length, 3);
  for (const step of plan.steps) {
    const node = step.transaction.doc.child(0);
    assert.equal(node.attrs.omiAlign, 'justify');
    assert.equal(node.attrs.omiSpaceAfter, 6.25);
    assert.equal(node.attrs.omiBlockId, 'stable');
    assert.equal(node.textContent, 'abcd');
  }
  assert.equal(planVolumeFormatting(selection, identity, owners, { kind: 'paragraph', values: { omiSpaceAfter: -1 } }), null);
  assert.equal(planVolumeFormatting(selection, identity, owners, { kind: 'paragraph', values: { omiKeepNext: true } }), null);
});
test('named style requires an explicit current style mapping and preserves next style', () => {
  const { owners, selection } = fixture();
  const availableStyles = new Map([['body', 'body-next']]);
  const plan = planVolumeFormatting(selection, identity, owners, { kind: 'paragraph-style', styleId: 'body', availableStyles })!;
  assert.equal(plan.steps.length, 3);
  for (const step of plan.steps) {
    assert.equal(step.transaction.doc.child(0).attrs.omiParagraphStyleId, 'body');
    assert.equal(step.transaction.doc.child(0).attrs.omiNextParagraphStyleId, 'body-next');
  }
  assert.equal(planVolumeFormatting(selection, identity, owners, { kind: 'paragraph-style', styleId: 'missing', availableStyles }), null);
  assert.equal(planVolumeFormatting(selection, identity, owners, { kind: 'paragraph-style', styleId: null, availableStyles })?.steps.length, 0);
});
