import assert from 'node:assert/strict';
import test from 'node:test';
import { stageInsertBlocks, stageRemoveBlock } from '../src/app/visualBlockActions.ts';
import { stageContinuousDocumentChange } from '../src/app/continuousDocumentActions.ts';
import { buildResearchExcerptContribution } from '../src/modules/researchExcerptContribution.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
import { parseOmiJson, toPortableOmiManuscript } from '../src/services/omiPortableFormat.ts';
import { renderHtmlArticle } from '../src/services/exportHtml.ts';
import { renderJatsArticle } from '../src/services/exportJats.ts';
import type { OmiSourceAttribution } from '../src/types/omi.ts';
const relation = (id: string, sourceObjectId: string): OmiSourceAttribution => ({ id, sourceObjectId, targetBibliographicRecordId: 'synthetic-source', predicate: 'prov:wasDerivedFrom', assertionStatus: 'author-confirmed' });

test('insert → delete subtree → checkpoint → save/reopen retains prior source history and unrelated relationships', () => {
  const previous = useStudioStore.getState();
  try {
    useStudioStore.setState({ manuscript: createVersionedTestManuscript(), pendingChangeSet: null });
    const m = useStudioStore.getState().manuscript;
    const sectionId = m.sections[0].id;
    assert.ok(stageInsertBlocks(sectionId, m.sections[0].blocks.length,
      [{ id: 'synthetic-parent', type: 'paragraph', content: 'Synthetic', children: [{ id: 'synthetic-child', type: 'paragraph', content: 'Child' }] }, { id: 'synthetic-unrelated', type: 'paragraph', content: 'Unrelated' }],
      'Synthetic source import', [], [relation('parent-link', 'synthetic-parent'), relation('child-link', 'synthetic-child'), relation('unrelated-link', 'synthetic-unrelated')],
      [{ id: 'synthetic-source', type: 'dataset', title: 'Synthetic source', contributors: [], identifiers: [], status: 'provisional' }]));
    useStudioStore.getState().checkpoint();
    const insertedRevision = useStudioStore.getState().manuscript.headRevisionId;
    assert.ok(stageRemoveBlock('synthetic-parent'));
    assert.deepEqual(useStudioStore.getState().manuscript.sourceAttributions?.map(r => r.id), ['unrelated-link']);
    assert.ok(useStudioStore.getState().pendingChangeSet?.events.some(event => event.path === '/sourceAttributions'));
    useStudioStore.getState().checkpoint();
    const reopened = parseOmiJson(JSON.stringify(toPortableOmiManuscript(useStudioStore.getState().manuscript)));
    assert.deepEqual(reopened.sourceAttributions?.map(r => r.id), ['unrelated-link']);
    const historical = reopened.revisionHistory.revisions.find(r => r.id === insertedRevision);
    assert.deepEqual(historical?.snapshot.state.sourceAttributions?.map(r => r.id), ['parent-link', 'child-link', 'unrelated-link']);
    assert.ok(reopened.bibliographicRecords?.some(record => record.id === 'synthetic-source'));
    useStudioStore.setState({ manuscript: reopened, pendingChangeSet: null });
    useStudioStore.getState().revertRevision(insertedRevision);
    const restored = parseOmiJson(JSON.stringify(toPortableOmiManuscript(useStudioStore.getState().manuscript)));
    assert.deepEqual(restored.sourceAttributions?.map(r => r.id), ['parent-link', 'child-link', 'unrelated-link']);
    assert.ok(restored.sections[0].blocks.some(block => block.id === 'synthetic-parent'));
  } finally { useStudioStore.setState(previous); }
});

test('HTML/JATS explicitly report unsupported source relationships without fabricating citations or mutating OMI', () => {
  const manuscript = createVersionedTestManuscript();
  manuscript.sourceAttributions = [relation('synthetic-link', manuscript.sections[0].blocks[0].id)];
  manuscript.bibliographicRecords = [{ id: 'synthetic-source', type: 'dataset', title: 'Synthetic source', contributors: [], identifiers: [], status: 'provisional' }];
  const before = JSON.stringify(manuscript);
  for (const renderer of [renderHtmlArticle, renderJatsArticle]) {
    const result = renderer(manuscript);
    const warnings = result.diagnostics.filter(d => d.code === 'source-attribution-not-preserved');
    assert.equal(warnings.length, 1); assert.equal(warnings[0].severity, 'warning');
    assert.equal(warnings[0].targetId, 'synthetic-link'); assert.ok(result.validForExport);
    assert.equal(JSON.stringify(manuscript), before);
    const clean = { ...manuscript, sourceAttributions: [] };
    assert.equal(renderer(clean).diagnostics.some(d => d.code === 'source-attribution-not-preserved'), false);
  }
});

test('reviewed research contribution survives canonical insertion, continuous edit, checkpoint and portable reopening', () => {
  const previous = useStudioStore.getState();
  try {
    useStudioStore.setState({ manuscript: createVersionedTestManuscript(), pendingChangeSet: null });
    const m = useStudioStore.getState().manuscript;
    const contribution = buildResearchExcerptContribution({
      id: 'local-excerpt', moduleId: 'org.omi.palaeography', label: 'Synthetic excerpt',
      text: 'First paragraph.\nSecond paragraph.', source: 'Unconfirmed',
    }, 'Reviewed source, p. 12', 'Source', '2026-12-16T08:00:00.000Z');
    assert.ok(stageInsertBlocks(m.sections[0].id, m.sections[0].blocks.length,
      contribution.blocks, 'Import reviewed excerpt', [], contribution.sourceAttributions, contribution.bibliographicRecords));
    useStudioStore.getState().checkpoint();
    const inserted = useStudioStore.getState().manuscript;
    const removedId = contribution.blocks[1]!.id;
    const editedSections = inserted.sections.map(section => ({
      ...section, blocks: section.blocks.filter(block => block.id !== removedId),
    }));
    assert.ok(stageContinuousDocumentChange(editedSections));
    assert.ok(useStudioStore.getState().pendingChangeSet?.events.some(event => event.path === '/sourceAttributions'));
    useStudioStore.getState().checkpoint();
    const reopened = parseOmiJson(JSON.stringify(toPortableOmiManuscript(useStudioStore.getState().manuscript)));
    assert.deepEqual(reopened.sourceAttributions?.map(relation => relation.id),
      contribution.sourceAttributions.filter(relation => relation.sourceObjectId !== removedId).map(relation => relation.id));
    assert.equal(reopened.bibliographicRecords?.find(record => record.id === contribution.bibliographicRecords[0]!.id)?.title, 'Reviewed source, p. 12');
    assert.ok(reopened.sections[0].blocks.some(block => block.content.includes('Source: Reviewed source, p. 12')));
    assert.ok(reopened.revisionHistory.revisions.find(revision => revision.id === inserted.headRevisionId)
      ?.snapshot.state.sourceAttributions?.some(relation => relation.sourceObjectId === removedId));
  } finally { useStudioStore.setState(previous); }
});
