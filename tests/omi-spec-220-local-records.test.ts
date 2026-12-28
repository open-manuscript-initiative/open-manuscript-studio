import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { stageAddBibliographicRecords, stageUpdateBibliographicRecord } from '../src/app/citationActions.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';
import {
  createBibliographicRecord, createCitationOccurrence, findConfirmedDuplicateRecord,
  findLikelyDuplicateRecord,
} from '../src/model/citations.ts';
import { createInitialVersioningEnvelope, extractManuscriptState } from '../src/model/versioning.ts';
import { serializeOmiJson } from '../src/services/exportOmi.ts';
import { parseOmiJson } from '../src/services/omiPortableFormat.ts';
import type { OmiBibliographicRecord } from '../src/types/omi.ts';
import { createTestManuscript } from './testManuscriptFixture.ts';

const timestamp = '2026-01-02T03:04:05.000Z';
function record(id: string, doi?: string): OmiBibliographicRecord {
  const item = createBibliographicRecord({ type: 'book', title: 'Local edition', issued: '1936' }, timestamp);
  // Preserve the supplied spelling at the boundary of the comparison under test.
  return { ...item, id, identifiers: doi ? [{ scheme: 'doi', value: doi }] : [] };
}

function manuscript(records: OmiBibliographicRecord[]) {
  const state = extractManuscriptState(createTestManuscript());
  state.bibliographicRecords = records;
  const block = state.sections[0]!.blocks[0]!;
  state.citations = records.map(({id}, i) => createCitationOccurrence({
    id: 'cit-' + i, anchorId: 'anchor-' + i, target: id, targetBlockId: block.id,
    locator: { type: 'page', value: String(21 + i) },
  }, timestamp));
  block.content = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph',
    content: state.citations.map(c => ({ type: 'omiCitation',
      attrs: { citationId: c.id, anchorId: c.anchorId, label: '[source]' } })) }] });
  state.sourceAttributions = [{ id: 'source-1', sourceObjectId: block.id,
    targetBibliographicRecordId: records[0]!.id, predicate: 'prov:wasDerivedFrom', assertionStatus: 'author-declared' }];
  return { ...state, ...createInitialVersioningEnvelope(state, { timestamp, summary: 'Cited editions', completeness: 'complete' }) };
}

function load(t: TestContext, records: OmiBibliographicRecord[]) {
  const previous = useStudioStore.getState();
  // Automatic idle checkpoints must not leak into another test's store.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => useStudioStore.setState(previous, true));
  const source = manuscript(records);
  useStudioStore.setState({ manuscript: source, pendingChangeSet: null });
  return structuredClone(source);
}

const get = useStudioStore.getState;
const reopen = (value: ReturnType<typeof manuscript>) => parseOmiJson(serializeOmiJson(value));

test('REQ-BIB-004, REQ-BIB-007: DOI aliases identify the other local record without changing either assertion', () => {
  const first = record('bib-A', '10.1234/Item.X');
  for (const spelling of ['10.1234/item.x', 'doi: 10.1234/ITEM.X', 'https://doi.org/10.1234/Item.X']) {
    const other = { ...record('bib-B', spelling), title: 'An incompatible title' };
    const before = structuredClone([first, other]);
    assert.equal(findConfirmedDuplicateRecord([first], other)?.id, first.id);
    assert.equal(findLikelyDuplicateRecord([other], first)?.id, other.id);
    assert.deepEqual([first, other], before);
  }
});

test('REQ-BIB-002, REQ-BIB-007: an exact identifier match outranks a similar title in any candidate order', () => {
  const suggestion = record('bib-similar');
  const actual = { ...record('bib-match', '10.1234/A'), title: 'Corrected local title' };
  const incoming = record('bib-import', '10.1234/a');
  for (const rows of [[suggestion, actual], [actual, suggestion]]) {
    assert.equal(findLikelyDuplicateRecord(rows, incoming)?.id, actual.id);
    assert.equal(findConfirmedDuplicateRecord(rows, incoming)?.id, actual.id);
  }
  assert.equal(findLikelyDuplicateRecord([suggestion], incoming)?.id, suggestion.id);
  assert.equal(findConfirmedDuplicateRecord([suggestion], incoming), undefined);
  assert.equal(findLikelyDuplicateRecord([record('bib-B', '10.1234/B')], incoming), undefined);
});

test('REQ-BIB-007, REQ-BIB-009, REQ-BIB-017: an incoming DOI collision cannot replace a corrected work or move its citation', t => {
  const original = load(t, [{ ...record('bib-first', '10.1234/A'), title: 'Corrected local title' }]);
  const incoming = record('bib-second', 'https://doi.org/10.1234/a');
  const before = structuredClone(incoming);
  assert.deepEqual(stageAddBibliographicRecords([incoming]), { added: 0, skipped: 1 });
  assert.equal(get().pendingChangeSet, null);
  assert.deepEqual(get().manuscript, original);
  assert.deepEqual(incoming, before);
});

test('REQ-BIB-001, REQ-BIB-009: a reused local ID cannot overwrite a different edition even with a new DOI', t => {
  const original = load(t, [record('bib-local', '10.1234/A')]);
  const revision = { ...record('bib-local', '10.1234/B'), issued: '1973' };
  assert.deepEqual(stageAddBibliographicRecords([revision]), { added: 0, skipped: 1 });
  assert.deepEqual(get().manuscript, original);
  assert.equal(get().pendingChangeSet, null);
});

test('REQ-BIB-002, REQ-BIB-017: mixed import checkpoints only accepted records and reopens the original targets', t => {
  const original = load(t, [record('bib-A', '10.1234/A')]);
  const batch = [record('bib-B', '10.1234/B'), record('bib-C', 'doi:10.1234/b'),
    record('bib-D'), record('bib-E', '10.1234/a')];
  const before = structuredClone(batch);
  assert.deepEqual(stageAddBibliographicRecords(batch), { added: 2, skipped: 2 });
  get().checkpoint('manual');
  const saved = reopen(get().manuscript);
  assert.deepEqual(batch, before);
  assert.deepEqual(saved.bibliographicRecords?.map(row => row.id), ['bib-A', 'bib-B', 'bib-D']);
  assert.deepEqual(saved.revisionHistory.revisions.at(-1)?.changeSet.events.map(e => e.targetId), ['bib-B', 'bib-D']);
  assert.deepEqual(saved.citations, reopen(original).citations);
  assert.deepEqual(saved.sourceAttributions, original.sourceAttributions);
});

test('REQ-BIB-001, REQ-BIB-016, REQ-BIB-017, REQ-BIB-022: two conflicted records with the same DOI retain distinct citations and locators', () => {
  const source = manuscript(['bib-A', 'bib-B'].map(id => ({ ...record(id, '10.1234/A'), status: 'conflicted' })));
  const saved = reopen(reopen(source));
  assert.deepEqual(saved.bibliographicRecords?.map(r => [r.id, r.status]), [['bib-A', 'conflicted'], ['bib-B', 'conflicted']]);
  assert.deepEqual(saved.bibliographicRecords?.map(r => r.identifiers), source.bibliographicRecords?.map(r => r.identifiers));
  assert.deepEqual(saved.citations.map(c => [c.target, c.locator?.value]), [['bib-A', '21'], ['bib-B', '22']]);
  assert.ok(saved.bibliographicRecords?.every(r => !Object.hasOwn(r, 'locator')));
  assert.equal(saved.sourceAttributions?.[0]?.targetBibliographicRecordId, 'bib-A');
});

test('REQ-BIB-001, REQ-BIB-017: explicit metadata edits keep the old revision and stable citation identities', t => {
  const original = load(t, [record('bib-A', '10.1234/A')]);
  const incoming = { ...record('bib-other', '10.1234/B'), title: 'Edited title' };
  assert.equal(stageUpdateBibliographicRecord('bib-A', incoming), true);
  get().checkpoint('manual');
  const saved = reopen(get().manuscript);
  assert.notEqual(saved.headRevisionId, original.headRevisionId);
  assert.equal(saved.bibliographicRecords?.[0]?.id, 'bib-A');
  assert.equal(saved.bibliographicRecords?.[0]?.title, incoming.title);
  assert.deepEqual(saved.citations, reopen(original).citations);
  assert.deepEqual(saved.revisionHistory.revisions[0], reopen(original).revisionHistory.revisions[0]);
  assert.equal(saved.revisionHistory.revisions.at(-1)?.changeSet.events[0]?.targetId, 'bib-A');
});
