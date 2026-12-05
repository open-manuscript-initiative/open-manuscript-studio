import test from 'node:test';
import assert from 'node:assert/strict';
import { createSampleManuscript } from '../src/document/sampleManuscript';
import { prepareVolumeWorkingFormatting, prepareVolumeWorkingPublication, reduceVolumeWorkingPublication } from '../src/editor/volumeWorkingFormatting';
import { createCheckpointDescriptor } from '../src/model/workingState';

function fixture() {
  const base = createSampleManuscript();
  const sections = ['a', 'b'].map(id => ({ id, title: '', blocks: [{ id: id + '-block', type: 'paragraph', content: 'abcd' }] }));
  const manuscript = { ...base, sections, proofing: undefined };
  const input = { manuscriptId: manuscript.id, baseRevisionId: manuscript.headRevisionId, beforeSections: sections,
    sections: sections.map(section => ({ ...section, blocks: section.blocks.map(block => ({ ...block,
      content: '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"abcd","marks":[{"type":"bold"}]}]}]}',
      paragraphStyleId: 'body' })) })) };
  return { manuscript, input };
}
test('one working batch retains standard block operations and the committed revision', () => {
  const { manuscript, input } = fixture();
  const result = prepareVolumeWorkingFormatting(manuscript, null, input, 'agent')!;
  assert.ok(result);
  assert.equal(result.manuscript.headRevisionId, manuscript.headRevisionId);
  assert.equal(result.manuscript.revisionHistory, manuscript.revisionHistory);
  assert.equal(result.events.length, 4);
  const checkpoint = createCheckpointDescriptor(result.pendingChangeSet!);
  assert.equal(checkpoint.events.length, 4);
  assert.equal(checkpoint.actorAgentId, 'agent');
  assert.equal(manuscript.sections[0]!.blocks[0]!.content, 'abcd');
});
test('stale base, changed section array and structural changes fail closed', () => {
  const { manuscript, input } = fixture();
  assert.equal(prepareVolumeWorkingFormatting(manuscript, null, { ...input, baseRevisionId: 'stale' }), null);
  assert.equal(prepareVolumeWorkingFormatting(manuscript, null, { ...input, beforeSections: [...input.beforeSections] }), null);
  assert.equal(prepareVolumeWorkingFormatting(manuscript, null, { ...input, sections: input.sections.slice(0, 1) }), null);
  assert.equal(prepareVolumeWorkingFormatting(manuscript, null, { ...input, sections: input.sections.map(s => ({ ...s, title: 'changed' })) }), null);
});
test('unchanged projection retains original working state without a new event', () => {
  const { manuscript, input } = fixture();
  const result = prepareVolumeWorkingFormatting(manuscript, null, { ...input, sections: manuscript.sections })!;
  assert.equal(result.manuscript, manuscript);
  assert.equal(result.pendingChangeSet, null);
  assert.equal(result.events.length, 0);
});

test('canonical reducer publishes manuscript and pending changes as one patch', () => {
  const { manuscript, input } = fixture();
  const publication = prepareVolumeWorkingPublication(manuscript, null, input)!;
  assert.ok(publication);
  const current = { hasOpenDocument: true, manuscript, pendingChangeSet: null };
  const patch = reduceVolumeWorkingPublication(current, publication)!;
  assert.ok(patch);
  assert.equal(patch.manuscript, publication.manuscript);
  assert.equal(patch.pendingChangeSet, publication.pendingChangeSet);
  assert.equal(reduceVolumeWorkingPublication({ ...current, ...patch }, publication), null);
  assert.equal(reduceVolumeWorkingPublication({ ...current, hasOpenDocument: false }, publication), null);
  assert.equal(reduceVolumeWorkingPublication({ ...current, manuscript: { ...manuscript, title: 'edited' } }, publication), null);
  assert.equal(reduceVolumeWorkingPublication({ ...current, pendingChangeSet: publication.pendingChangeSet }, publication), null);
});
