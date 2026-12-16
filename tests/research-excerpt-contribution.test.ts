import assert from 'node:assert/strict';
import test from 'node:test';
import { buildResearchExcerptContribution, MAX_RESEARCH_EXCERPT_LENGTH } from '../src/modules/researchExcerptContribution.ts';
import { reconcileContinuousSourceAttributions } from '../src/model/continuousSourceAttributions.ts';
import { buildContinuousManuscriptDocument, projectContinuousManuscriptDocument } from '../src/editor/continuousManuscriptDocument.ts';
import { commitManuscriptRevision, extractManuscriptState } from '../src/model/versioning.ts';
import { stagePendingChanges } from '../src/model/workingState.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
import type { OmiManuscript, OmiSection } from '../src/types/omi.ts';

const timestamp = '2026-12-16T08:00:00.000Z';
const excerpt = { id: 'local-id', moduleId: 'org.omi.palaeography', label: 'Reviewed excerpt',
  text: 'First line\r\n\r\nSecond line', source: 'Original suggestion' };
function contribution(text = excerpt.text, source = ' Reviewed source, fol. 2r ') {
  let index = 0;
  return buildResearchExcerptContribution({ ...excerpt, text }, source, 'Source', timestamp, () => `generated-${++index}`);
}

test('projection stores the approved source and separately addressable editable paragraphs', () => {
  const result = contribution();
  const nodes = result.blocks.map(block => JSON.parse(block.content).content[0]);
  assert.deepEqual(nodes.map(node => node.content?.[0]?.text ?? ''), [
    'Reviewed excerpt', 'First line', '', 'Second line', 'Source: Reviewed source, fol. 2r',
  ]);
  assert.ok(nodes.every(node => node.type === 'paragraph'));
  assert.deepEqual(nodes[0].content[0].marks, [{ type: 'bold' }]);
  assert.equal(nodes[2].content, undefined);
  const [record] = result.bibliographicRecords;
  assert.equal(record!.title, 'Reviewed source, fol. 2r');
  assert.equal(record!.status, 'provisional');
  assert.deepEqual(record!.identifiers, []);
  assert.deepEqual(record!.contributors, []);
  assert.deepEqual(result.sourceAttributions.map(relation => relation.sourceObjectId),
    [result.blocks[0]!.id, result.blocks[1]!.id, result.blocks[3]!.id]);
  assert.ok(result.sourceAttributions.every(relation =>
    relation.targetBibliographicRecordId === record!.id
    && relation.assertionStatus === 'author-confirmed' && relation.predicate === 'prov:wasDerivedFrom'));
  assert.ok(!JSON.stringify(result).includes('Original suggestion'));
  assert.ok(!JSON.stringify(result).includes('local-id'));
  assert.ok(!JSON.stringify(result).includes('org.omi.palaeography'));
});

test('rejects blank source, empty excerpt, and overlong excerpt', () => {
  assert.throws(() => contribution('text', '  '));
  assert.throws(() => contribution(' \n '));
  assert.throws(() => contribution('x'.repeat(MAX_RESEARCH_EXCERPT_LENGTH + 1)));
});

function manuscriptWithExcerpt() {
  const manuscript = createVersionedTestManuscript();
  const result = contribution();
  const next = {
    ...manuscript,
    sections: manuscript.sections.map(section => ({ ...section, blocks: [...section.blocks, ...result.blocks] })),
    bibliographicRecords: result.bibliographicRecords,
    sourceAttributions: result.sourceAttributions,
  };
  return { manuscript: commitManuscriptRevision(manuscript, extractManuscriptState(next), {
    summary: 'Insert excerpt',
    events: [{ operation: 'manuscript.structure.set', targetId: manuscript.id, path: '/sections',
      previousValue: manuscript.sections, nextValue: next.sections }],
    timestamp,
  }), result };
}

test('continuous editor round trip keeps the excerpt in its original section with stable target IDs', () => {
  const { manuscript, result } = manuscriptWithExcerpt();
  const projected = projectContinuousManuscriptDocument(
    buildContinuousManuscriptDocument(manuscript.sections), manuscript.sections,
  );
  assert.equal(projected.length, manuscript.sections.length);
  assert.equal(projected[0]!.id, manuscript.sections[0]!.id);
  for (const block of result.blocks) {
    assert.ok(projected[0]!.blocks.some(candidate => candidate.id === block.id));
  }
  assert.equal(reconcileContinuousSourceAttributions(manuscript, projected, null), manuscript.sourceAttributions);
});

test('deleting a paragraph prunes just its relation; undo restores its link within and across checkpoints', () => {
  const { manuscript, result } = manuscriptWithExcerpt();
  const deletedBlock = result.blocks[1]!;
  const deletedRelation = result.sourceAttributions.find(relation => relation.sourceObjectId === deletedBlock.id)!;
  const nextSections: OmiSection[] = manuscript.sections.map(section => ({
    ...section, blocks: section.blocks.filter(block => block.id !== deletedBlock.id),
  }));
  const pruned = reconcileContinuousSourceAttributions(manuscript, nextSections, null)!;
  assert.deepEqual(pruned, manuscript.sourceAttributions!.filter(relation => relation.id !== deletedRelation.id));
  const pending = stagePendingChanges(null, {
    baseRevisionId: manuscript.headRevisionId, summary: 'Delete excerpt paragraph', timestamp,
    events: [{ operation: 'manuscript.structure.set', targetId: manuscript.id, path: '/sourceAttributions',
      previousValue: manuscript.sourceAttributions, nextValue: pruned }],
  });
  const removed: OmiManuscript = { ...manuscript, sections: nextSections, sourceAttributions: pruned };
  assert.deepEqual(reconcileContinuousSourceAttributions(removed, manuscript.sections, pending)?.map(relation => relation.id).sort(),
    manuscript.sourceAttributions!.map(relation => relation.id).sort());
  const committed = commitManuscriptRevision(manuscript, extractManuscriptState(removed),
    { summary: 'Delete excerpt paragraph', events: pending.events, timestamp });
  assert.deepEqual(reconcileContinuousSourceAttributions(committed, manuscript.sections, null)?.map(relation => relation.id).sort(),
    manuscript.sourceAttributions!.map(relation => relation.id).sort());
  const unavailable = { ...committed, bibliographicRecords: [] };
  assert.ok(!reconcileContinuousSourceAttributions(unavailable, manuscript.sections, null)?.some(relation => relation.id === deletedRelation.id));
  // Normal insertion of a new paragraph must never inherit a historical link.
  const newSections = nextSections.map(section => ({ ...section, blocks: [...section.blocks, { ...deletedBlock, id: 'new-id' }] }));
  assert.equal(reconcileContinuousSourceAttributions(committed, newSections, null), committed.sourceAttributions);
});

test('undo before the first checkpoint restores a source and never revives an explicitly removed object', () => {
  const base = createVersionedTestManuscript();
  const result = contribution();
  const allSections = base.sections.map(section => ({ ...section, blocks: [...section.blocks, ...result.blocks] }));
  const withExcerpt = { ...base, sections: allSections, bibliographicRecords: result.bibliographicRecords,
    sourceAttributions: result.sourceAttributions };
  const id = result.blocks[1]!.id;
  const reducedSections = allSections.map(section => ({ ...section, blocks: section.blocks.filter(block => block.id !== id) }));
  const related = result.sourceAttributions.find(relation => relation.sourceObjectId === id)!;
  const reduced = reconcileContinuousSourceAttributions(withExcerpt, reducedSections, null)!;
  const pending = stagePendingChanges(null, { baseRevisionId: base.headRevisionId, summary: 'Insert known source', timestamp,
    events: [{ operation: 'manuscript.structure.set', targetId: base.id, path: '/bibliography-and-source-attributions',
      previousValue: { bibliographicRecords: [], sourceAttributions: [] },
      nextValue: { bibliographicRecords: result.bibliographicRecords, sourceAttributions: result.sourceAttributions } }],
  });
  const deleted = { ...withExcerpt, sections: reducedSections, sourceAttributions: reduced };
  assert.ok(reconcileContinuousSourceAttributions(deleted, allSections, pending)?.some(relation => relation.id === related.id));
  const explicitRemoval = stagePendingChanges(pending, { baseRevisionId: base.headRevisionId,
    summary: 'Explicit removal', timestamp, events: [{ operation: 'block.remove', targetId: id }] });
  assert.equal(reconcileContinuousSourceAttributions(deleted, allSections, explicitRemoval), reduced);
});
