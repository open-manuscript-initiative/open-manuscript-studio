import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import type { OmiSection } from '../src/types/omi';
import { buildContinuousManuscriptDocument } from '../src/editor/continuousManuscriptDocument';
import { projectVolumeFormattingSections } from '../src/editor/volumeCanonicalFormatting';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*', attrs: {
  omiBlockId: { default: null }, omiSectionId: { default: null }, omiBlockType: { default: null }, omiAnchorId: { default: null },
  omiParagraphStyleId: { default: null }, omiNextParagraphStyleId: { default: null }, omiAlign: { default: null },
} }, text: {} }, marks: { bold: {}, link: { attrs: { href: {} } } } });
function fixture() {
  const sections: OmiSection[] = ['a', 'b', 'c'].map(id => ({ id, title: '', blocks: [{ id: id + '-block', type: 'paragraph', content: 'abcd' }] }));
  const changes = sections.slice(0, 2).map(section => {
    const before = schema.nodeFromJSON(buildContinuousManuscriptDocument([section]));
    const state = EditorState.create({ schema, doc: before });
    const after = state.tr.addMark(1, 3, schema.marks.bold!.create()).doc;
    return { rootSectionId: section.id, before, after };
  });
  return { sections, changes };
}
test('canonical projection stages multiple studies while retaining untouched section identity', () => {
  const { sections, changes } = fixture();
  const next = projectVolumeFormattingSections(sections, changes)!;
  assert.ok(next);
  assert.equal(next[2], sections[2]);
  assert.deepEqual(next.map(s => s.id), ['a', 'b', 'c']);
  assert.ok(next[0]!.blocks[0]!.content.includes('bold'));
  assert.ok(next[1]!.blocks[0]!.content.includes('bold'));
  assert.equal(sections[0]!.blocks[0]!.content, 'abcd');
});
test('stale canonical content or changed structural identifiers rejects the entire projection', () => {
  const { sections, changes } = fixture();
  const stale = sections.map(section => section.id === 'b' ? { ...section, blocks: [{ ...section.blocks[0]!, content: 'changed' }] } : section);
  assert.equal(projectVolumeFormattingSections(stale, changes), null);
  const change = changes[1]!;
  const state = EditorState.create({ schema, doc: change.after });
  const after = state.tr.setNodeMarkup(0, undefined, { ...change.after.child(0).attrs, omiBlockId: 'foreign' }).doc;
  assert.equal(projectVolumeFormattingSections(sections, [changes[0]!, { ...change, after }]), null);
});
test('duplicate changes and text edits cannot be accepted as formatting', () => {
  const { sections, changes } = fixture();
  const change = changes[0]!;
  assert.equal(projectVolumeFormattingSections(sections, [change, change]), null);
  const state = EditorState.create({ schema, doc: change.after });
  assert.equal(projectVolumeFormattingSections(sections, [{ ...change, after: state.tr.insertText('X', 1).doc }]), null);
});

test('semantic marks cannot be silently removed by a formatting projection', () => {
  const { sections } = fixture();
  const linked = { ...sections[0]!, blocks: [{ ...sections[0]!.blocks[0]!,
    content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'abcd', marks: [{ type: 'link', attrs: { href: 'https://example.org' } }] },
    ] }] }) }] };
  const canonical = [linked, ...sections.slice(1)];
  const before = schema.nodeFromJSON(buildContinuousManuscriptDocument([linked]));
  const state = EditorState.create({ schema, doc: before });
  const after = state.tr.removeMark(1, 5, schema.marks.link!).doc;
  assert.equal(projectVolumeFormattingSections(canonical, [{ rootSectionId: 'a', before, after }]), null);
  const formatted = state.tr.addMark(1, 3, schema.marks.bold!.create()).doc;
  assert.ok(projectVolumeFormattingSections(canonical, [{ rootSectionId: 'a', before, after: formatted }]));
});
