import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DifferenceSummary } from '../src/modules/researchPublication/DifferenceSummary.tsx';
import { publicationCopy } from '../src/modules/researchPublication/copy.ts';
import { recordDifference } from '../src/modules/researchPublication/recordDifference.ts';
import { syntheticPublicationPairs } from './fixtures/studio-publication-pairs.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { rowBatch } from '../src/modules/researchPublication/rowSelection.ts';
import { canKeepRows, previewChart, previewPage, previewSize } from '../src/modules/researchPublication/previewPage.ts';
import { outputDifference } from '../src/modules/researchPublication/outputDifference.ts';
import { keyComparison } from '../src/modules/researchPublication/keyComparison.ts';
import { compareResult, runDigest, sourceDigest, type SourceUnit } from '../src/editor/codeDocument.ts';
import { linkedResultBinding } from '../src/components/code/linkedPublication.ts';
import { runRecord } from '../src/model/runRecord.ts';
import { createGraphWorkspace, newGraphNode, newGraphEdge } from '../src/modules/genealogy/model.ts';
import { createResearchProjectFile } from '../src/modules/genealogy/projectFile.ts';
import { createMechanicsProject } from '../src/modules/mechanics/project.ts';
import { example, presets } from '../src/modules/mechanics/model.ts';
import {
  bindPublicationSource, privateReviewSource, privateSourceFingerprint, checkSourceFingerprint, inspectSourceFingerprint, codePublicationSource, inspectPublication, verifyPublication, privateEvidenceText, evidenceLimit, type PublicationSelection, type PublicationSource,
  approvePublication, emptySelection, graphMetadataPublicationSource, graphPublicationSource, mechanicsMetadataPublicationSource, mechanicsPublicationSource, previewPublication,
  resultTableFromMechanicsCsv, toggleGraphNode, type GraphSelection, type TableSelection,
} from '../src/modules/researchPublication/review.ts';

const now = '2026-12-22T00:00:00Z';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
function graphFixture() {
  const graph = { ...createGraphWorkspace(), projectId: 'private-project', title: 'Private project title' };
  graph.nodes = [
    { ...newGraphNode('private-person-1'), label: 'Ágnes', notes: 'SYNTHETIC PRIVATE NOTE' },
    { ...newGraphNode('private-person-2'), label: 'Márton', source: 'SYNTHETIC PRIVATE SOURCE' },
    { ...newGraphNode('private-person-3'), label: 'Excluded person' },
  ];
  graph.edges = [
    { ...newGraphEdge('private-edge-1', 'private-person-1', 'private-person-2'), label: 'szülő',
      certainty: 'uncertain', pedigree: 'adopted' },
    newGraphEdge('private-edge-2', 'private-person-1', 'private-person-3'),
  ];
  graph.imports = [{ id: 'private-import', fileName: 'private.ged', format: 'gedcom', originalText: 'SYNTHETIC RAW DATA' }];
  const project = createResearchProjectFile(graph, now);
  project.resources.push({ resourceId: 'private-extension', resourceType: 'org.example.future',
    schemaVersion: '1', mediaType: 'application/json', inline: { secret: 'SYNTHETIC PRIVATE RESOURCE' } });
  return project;
}
const graphSelection: GraphSelection = { kind: 'graph',
  nodes: [{ id: 'private-person-2', includeLabel: false }, { id: 'private-person-1', includeLabel: true }],
  edges: [{ id: 'private-edge-1', includeLabel: false }] };
function mechanicsFixture(preset: typeof presets[number] = 'beam') {
  const study = example(preset, 'private-case', 'Private case title');
  study.source = 'SYNTHETIC PRIVATE SOURCE';
  return createMechanicsProject({ selected: study.id, cases: [study] }, 'private-mechanics', 'Private mechanics title', now);
}

test('SPEC-360: the graph publication selection starts empty and labels require explicit consent', async () => {
  const project = graphFixture(), source = graphPublicationSource(project);
  if (source.kind !== 'graph') assert.fail();
  assert.deepEqual(emptySelection(source), { kind: 'graph', nodes: [], edges: [] });
  const selected = toggleGraphNode(emptySelection(source) as GraphSelection, source.graph, 'private-person-1', true);
  assert.deepEqual(selected.nodes, [{ id: 'private-person-1', includeLabel: false }]);
  assert.deepEqual(selected.edges, []);
  await assert.rejects(() => previewPublication(source, emptySelection(source)));
});

test('SPEC-360: the exact graph preview excludes unselected nodes, edges, source IDs, notes and imports', async () => {
  const project = graphFixture(), before = JSON.stringify(project), source = graphPublicationSource(project);
  const review = await previewPublication(source, graphSelection);
  assert.deepEqual(JSON.parse(review.outputText), { format: 'omi-public-project-resource', version: '0.1.0', projection: {
    kind: 'graph', nodes: [{ id: 'n1', kind: 'person' }, { id: 'n2', kind: 'person', label: 'Ágnes' }],
    edges: [{ id: 'e1', from: 'n2', to: 'n1', kind: 'parent', directed: true, pedigree: 'adopted', certainty: 'uncertain' }],
  } });
  for (const privateValue of ['private-', 'Márton', 'Excluded person', 'SYNTHETIC', 'szülő'])
    assert.ok(!review.outputText.includes(privateValue), privateValue);
  assert.equal(JSON.stringify(project), before);
  assert.equal(review.sourceSha256, hash(source.sourceText)); assert.equal(review.outputSha256, hash(review.outputText));
});

test('SPEC-360: exact approval is mandatory; a changed source, changed selection or unchecked consent cannot export', async () => {
  const project = graphFixture(), source = graphPublicationSource(project);
  assert.equal(source.kind, 'graph');
  const review = await previewPublication(source, graphSelection);
  assert.throws(() => approvePublication(review, source, graphSelection, false));
  const otherSelection = structuredClone(graphSelection);
  otherSelection.nodes[0].includeLabel = true;
  assert.throws(() => approvePublication(review, source, otherSelection, true));
  const changed = structuredClone(project);
  (changed.resources[1].inline as { secret: string }).secret = 'updated private field';
  assert.throws(() => approvePublication(review, graphPublicationSource(changed), graphSelection, true));
  const approved = approvePublication(review, source, graphSelection, true);
  assert.equal(approved.outputText, review.outputText);
  assert.deepEqual(JSON.parse(approved.decisionText), {
    profile: 'urn:omi:profile:project-resource-publication-review:0.1.0', projectId: project.projectId,
    sourceSha256: hash(source.sourceText), outputSha256: hash(review.outputText),
    audience: 'public', disposition: 'approve', resource: source.resource, selection: graphSelection,
  });
  assert.ok(!approved.outputText.includes('sourceSha256'));
  assert.ok(!approved.outputText.includes('disposition'));
});

test('SPEC-360: deselecting a node removes its selected edges and never silently adds endpoints', async () => {
  const source = graphPublicationSource(graphFixture());
  if (source.kind !== 'graph') assert.fail();
  const narrowed = toggleGraphNode(graphSelection, source.graph, 'private-person-2', false);
  assert.deepEqual(narrowed.edges, []);
  await assert.rejects(() => previewPublication(source, { ...graphSelection, nodes: narrowed.nodes }));
  await assert.rejects(() => previewPublication(source, { ...graphSelection,
    nodes: [...graphSelection.nodes, graphSelection.nodes[0]] }));
  await assert.rejects(() => previewPublication(source, { ...graphSelection, edges: [{ id: 'private-edge-2', includeLabel: false }] }));
});

test('SPEC-360: reviewed graph labels are text only; recognizable provider URL requires omission', async () => {
  const project = graphFixture();
  const graph = project.resources[0].inline;
  assert.ok(graph && typeof graph === 'object' && 'nodes' in graph);
  (graph as { nodes: { label: string }[] }).nodes[0].label = 'https://storage.invalid/?token=SYNTHETIC';
  const source = graphPublicationSource(project);
  await assert.rejects(() => previewPublication(source, graphSelection));
  const omitted = { ...graphSelection, nodes: graphSelection.nodes.map(item => ({ ...item, includeLabel: false })) };
  const review = await previewPublication(source, omitted);
  assert.ok(!review.outputText.includes('SYNTHETIC'));
});

test('SPEC-360: a mechanics result snapshot is temporary, with only explicit rows, units and values exported', async () => {
  const project = mechanicsFixture(), before = JSON.stringify(project);
  const source = mechanicsPublicationSource(project);
  if (source.kind !== 'result-table') assert.fail();
  assert.deepEqual(emptySelection(source), { kind: 'result-table', columns: [], rows: [] });
  const columns = source.table.columns.filter(column => ['x', 'N', 'V', 'M'].includes(column.label));
  assert.deepEqual(columns.map(column => column.unit), ['m', 'kN', 'kN', 'kNm']);
  const chosenRows = source.table.rows.slice(0, 3);
  const selection: TableSelection = { kind: 'result-table', columns: columns.map(column => column.id),
    rows: chosenRows.map(row => row.id) };
  const review = await previewPublication(source, selection);
  const projection = JSON.parse(review.outputText).projection;
  assert.deepEqual(projection.columns, columns.map(({ label, unit }) => ({ label, unit })));
  assert.deepEqual(projection.rows, chosenRows.map(row => columns.map(column => row.values[column.id])));
  assert.ok(projection.rows.flat().includes(null));
  for (const hidden of ['private-', 'Private mechanics', 'SYNTHETIC', 'sourceCaseId', 'sourceResource', 'org.example.result-table'])
    assert.ok(!review.outputText.includes(hidden), hidden);
  assert.equal(JSON.stringify(project), before);
  const decision = JSON.parse(approvePublication(review, source, selection, true).decisionText);
  assert.equal(decision.sourceSha256, hash(source.sourceText));
  assert.equal(decision.resource.resourceType, 'org.example.result-table');
  assert.equal(JSON.parse(source.sourceText).resources.length, project.resources.length + 1);
});

test('SPEC-360: actual supported mechanics presets can produce bounded result snapshot matrices', () => {
  for (const preset of presets) {
    const source = mechanicsPublicationSource(mechanicsFixture(preset));
    if (source.kind !== 'result-table') assert.fail(preset);
    assert.ok(source.table.columns.length && source.table.rows.length, preset);
  }
});

test('SPEC-360: missing or duplicate result rows and columns are rejected, not filled implicitly', async () => {
  const source = mechanicsPublicationSource(mechanicsFixture());
  if (source.kind !== 'result-table') assert.fail();
  const valid: TableSelection = { kind: 'result-table', columns: [source.table.columns[0].id], rows: [source.table.rows[0].id] };
  await assert.rejects(() => previewPublication(source, { ...valid, rows: ['missing'] }));
  await assert.rejects(() => previewPublication(source, { ...valid, columns: [...valid.columns, ...valid.columns] }));
  await assert.rejects(() => previewPublication(source, { ...valid, rows: [] }));
  const review = await previewPublication(source, valid);
  assert.throws(() => approvePublication(review, source, { ...valid, rows: [source.table.rows[1].id] }, true));
});

test('SPEC-360: result conversion retains numeric tokens and nulls, never invents units from index suffixes', () => {
  const table = resultTableFromMechanicsCsv('kind,node_i,Fx_kN\r\nreaction,1,1e-7\r\nreaction,2,');
  assert.deepEqual(table.columns.map(({ label, unit }) => [label, unit]), [['kind', ''], ['node_i', ''], ['Fx', 'kN']]);
  assert.deepEqual(Object.values(table.rows[0].values), ['reaction', 1, 1e-7]);
  assert.deepEqual(Object.values(table.rows[1].values), ['reaction', 2, null]);
  for (const raw of ['x\n1.00000000000000001', 'x\n1.0', 'x\n1e1000', 'x\nNaN', 'x,x\n1,2',
    'x,y\n1', 'kind\nhttps://private.invalid'])
    assert.throws(() => resultTableFromMechanicsCsv(raw), raw);
});

test('SPEC-360: metadata has a separate default-deny approval and outputs only reviewed fields', async () => {
  const project = graphFixture();
  project.description = 'Kutatási összefoglaló';
  project.language = 'hu-HU';
  project.keywords = ['Sárospatak', 'történelem'];
  const source = graphMetadataPublicationSource(project);
  assert.deepEqual(emptySelection(source), { kind: 'metadata', fields: [] });
  const selection = { kind: 'metadata', fields: ['description', 'keywords'] } as const;
  const chosen = { kind: selection.kind, fields: [...selection.fields] };
  const review = await previewPublication(source, chosen);
  assert.deepEqual(JSON.parse(review.outputText), { format: 'omi-public-project-metadata', version: '0.1.0',
    metadata: { description: project.description, keywords: project.keywords } });
  assert.equal(approvePublication(review, source, chosen, true).outputText, review.outputText);
  assert.deepEqual(JSON.parse(approvePublication(review, source, chosen, true).decisionText), {
    profile: 'urn:omi:profile:project-metadata-publication-review:0.1.0',
    projectId: project.projectId, sourceSha256: hash(source.sourceText), outputSha256: hash(review.outputText),
    audience: 'public', disposition: 'approve', fields: chosen.fields,
  });
  assert.ok(!review.outputText.includes('Private project title'));
  await assert.rejects(() => previewPublication(source, { kind: 'metadata', fields: [] }));
  project.description = 'https://storage.invalid/?token=SYNTHETIC';
  await assert.rejects(() => previewPublication(graphMetadataPublicationSource(project), chosen));
  assert.throws(() => approvePublication(review, graphMetadataPublicationSource(project), chosen, true));
});

test('SPEC-360: metadata of the current mechanics project does not disclose the calculation', async () => {
  const project = mechanicsFixture();
  const source = mechanicsMetadataPublicationSource(project);
  const review = await previewPublication(source, { kind: 'metadata', fields: ['title'] });
  assert.deepEqual(JSON.parse(review.outputText).metadata, { title: project.title });
  assert.ok(!review.outputText.includes('private-case'));
  assert.ok(!review.outputText.includes('SYNTHETIC'));
});

test('SPEC-360: reviewed metadata rejects every C0/DEL character and URL marker without excluding Unicode text', async () => {
  const project = graphFixture();
  const selection = { kind: 'metadata', fields: ['description'] } as const;
  const chosen = { kind: selection.kind, fields: [...selection.fields] };
  for (const code of [...Array.from({ length: 32 }, (_, i) => i), 127]) {
    project.description = 'before' + String.fromCharCode(code) + 'after';
    const source = graphMetadataPublicationSource(project);
    await assert.rejects(() => previewPublication(source, chosen), 'Control character ' + code);
  }
  for (const value of ['https://private.invalid', '//private.invalid', 'see //private.invalid',
    'www.private.invalid', 'MAILTO:private@example.invalid', 'file:private', 'data:private']) {
    project.description = value;
    await assert.rejects(() => previewPublication(graphMetadataPublicationSource(project), chosen), value);
  }
  project.description = 'Árvíztűrő tükörfúrógép — 研究 🔎';
  const review = await previewPublication(graphMetadataPublicationSource(project), chosen);
  assert.equal(JSON.parse(review.outputText).metadata.description, project.description);
});

test('SPEC-360: the resource projection refuses identifiers outside the reference profile without blocking metadata or edits', async () => {
  const project = graphFixture();
  project.resources[0].resourceId = '😀'.repeat(129);
  const before = JSON.stringify(project);
  const source = graphPublicationSource(project);
  await assert.rejects(() => previewPublication(source, graphSelection));
  const metadata = await previewPublication(graphMetadataPublicationSource(project), { kind: 'metadata', fields: ['title'] });
  assert.equal(JSON.parse(metadata.outputText).metadata.title, project.title);
  assert.equal(JSON.stringify(project), before);
});

async function savedPair(source: PublicationSource, selection: PublicationSelection) {
  const preview = await previewPublication(source, selection);
  const approved = approvePublication(preview, source, selection, true);
  const record = privateEvidenceText(source.sourceText, approved.decisionText);
  return { output: new Blob([approved.outputText]), evidence: new Blob([record]), record, approved };
}

test('SPEC-360: saved pairs verify against the active graph, mechanics and both metadata sources', async () => {
  const graph = graphFixture(), mechanics = mechanicsFixture();
  const graphSource = () => graphPublicationSource(graph), graphMeta = () => graphMetadataPublicationSource(graph);
  const tableSource = () => mechanicsPublicationSource(mechanics), tableMeta = () => mechanicsMetadataPublicationSource(mechanics);
  for (const [resource, metadata] of [[graphSource, graphMeta], [tableSource, tableMeta]]) {
    const source = resource();
    const pairs = [
      await savedPair(source, source.kind === 'graph' ? graphSelection : { kind: 'result-table', columns: ['column-1'], rows: ['row-1'] }),
      await savedPair(metadata(), { kind: 'metadata', fields: ['title'] }),
    ];
    for (const { output, evidence } of pairs) {
      assert.equal(await verifyPublication(output, evidence, resource, metadata), 'match');
      assert.equal(await verifyPublication(new Blob([output, '\n']), evidence, resource, metadata), 'differentOutput');
      assert.equal(await verifyPublication(new Blob(['\ufeff', output]), evidence, resource, metadata), 'differentOutput');
      assert.equal(await verifyPublication(output, evidence, () => { throw Error(); }, () => { throw Error(); }), 'unavailable');
    }
    assert.equal(await verifyPublication(pairs[0].output, pairs[1].evidence, resource, metadata), 'differentOutput');
  }
});

test('SPEC-360: a private edit invalidates even an unchanged public projection', async () => {
  const project = graphFixture();
  const resource = () => graphPublicationSource(project), metadata = () => graphMetadataPublicationSource(project);
  const { output, evidence } = await savedPair(resource(), graphSelection);
  (project.resources[1].inline as { secret: string }).secret = 'revised';
  assert.equal(await verifyPublication(output, evidence, resource, metadata), 'differentSource');
  const next = await savedPair(resource(), graphSelection);
  assert.equal(await output.text(), await next.output.text());
});

test('SPEC-360: malformed, ambiguous or forged evidence cannot validate a modified projection', async () => {
  const project = graphFixture();
  const resource = () => graphPublicationSource(project), metadata = () => graphMetadataPublicationSource(project);
  const { output, evidence, record, approved } = await savedPair(resource(), graphSelection);
  const decision = JSON.parse(approved.decisionText);
  const fake = approved.outputText.replace('Ágnes', 'Magda');
  const amend = (change: object) => new Blob([privateEvidenceText(resource().sourceText,
    JSON.stringify({ ...decision, ...change }, null, 2))]);
  const cases = [
    new Blob(['{"version":"0.1.0",' + record.slice(1)]), new Blob(['{"extra":true,' + record.slice(1)]),
    new Blob([record.replace('0.1.0', '0.2.0')]), new Blob([Uint8Array.of(255)]), new Blob(['\ufeff', evidence]),
    new Blob([privateEvidenceText(resource().sourceText, '{"audience":"public",' + approved.decisionText.slice(1))]),
    amend({ disposition: 'reject' }), amend({ audience: 'private' }), amend({ profile: 'unsupported' }),
    amend({ sourceSha256: '0'.repeat(64) }), amend({ resource: { ...decision.resource, resourceId: 'other' } }),
    amend({ selection: { ...decision.selection, nodes: [] } }), amend({ extra: true }),
  ];
  for (const candidate of cases) assert.equal(await verifyPublication(output, candidate, resource, metadata), 'invalidEvidence');
  assert.equal(await verifyPublication(new Blob([fake]), amend({ outputSha256: hash(fake) }), resource, metadata), 'invalidEvidence');
  assert.equal(await verifyPublication(evidence, output, resource, metadata), 'invalidEvidence');
  assert.equal(await verifyPublication(new Blob([fake]), evidence, resource, metadata), 'differentOutput');
});

test('SPEC-360: file limits apply before the first read', async () => {
  const tooBig = { size: evidenceLimit + 1, arrayBuffer() { assert.fail('unexpected read'); } } as unknown as Blob;
  const never = (): never => assert.fail('unexpected source access');
  assert.equal(await verifyPublication(tooBig, new Blob(['x']), never, never), 'tooLarge');
  assert.equal(await verifyPublication(new Blob(['x']), tooBig, never, never), 'tooLarge');
});

const codeSlice: TableSelection = { kind: 'result-table', columns: ['column-1', 'column-2'], rows: ['row-1'] };
const codeCells = [['Year', 'Count', 'Private notes'], ['1700', '001.20', 'SENSITIVE'], ['1701', '8', 'excluded']];

test('SPEC-360: code tables retain exact displayed strings and bind unselected data, program and run', async () => {
  const visual = { kind: 'table' as const, cells: structuredClone(codeCells), headerRows: 1 };
  let run = 'PRIVATE PROGRAM';
  const create = (recorded?: string) => codePublicationSource(visual, run, recorded);
  const source = create();
  assert.deepEqual(emptySelection(source), { kind: 'result-table', columns: [], rows: [] });
  const { output, evidence, record } = await savedPair(source, codeSlice);
  assert.ok(!record.includes(run));
  const text = await output.text();
  assert.deepEqual(JSON.parse(text).projection, { kind: 'result-table',
    columns: [{ label: 'Year', unit: '' }, { label: 'Count', unit: '' }], rows: [['1700', '001.20']] });
  assert.equal(await verifyPublication(output, evidence, create), 'match');
  run += ' changed';
  assert.equal(await verifyPublication(output, evidence, create), 'differentSource');
  run = 'PRIVATE PROGRAM';
  visual.cells[2][2] = 'new private note';
  assert.equal(await verifyPublication(output, evidence, create), 'differentSource');
  const raw = codePublicationSource({ kind: 'table', headerRows: 0, cells: [['001', '']] }, run);
  assert.deepEqual(JSON.parse((await previewPublication(raw, codeSlice)).outputText).projection.rows, [['001', '']]);
  assert.throws(() => codePublicationSource({ ...visual, cells: [['a'], ['b', 'c']] }, run));
  assert.throws(() => codePublicationSource({ ...visual, cells: Array(1002).fill(['a']) }, run));
});

test('SPEC-360: all ten chart types rebuild only selected labels and values without executable content', async () => {
  for (const chartType of ['line', 'area', 'bar', 'horizontal-bar', 'stacked-bar', 'stacked-100', 'pie', 'donut', 'scatter', 'radar'] as const) {
    const scatter = chartType === 'scatter';
    const visual = { kind: 'chart' as const, chartType, title: 'Private title', caption: 'Private caption',
      cells: scatter ? [['Point', 'X', 'Y'], ['A', '1', '2']] : codeCells };
    const source = (recorded?: string) => codePublicationSource(visual, 'PRIVATE PROGRAM', recorded);
    const selection = scatter ? { ...codeSlice, columns: [...codeSlice.columns, 'column-3'] } : codeSlice;
    const { output, evidence } = await savedPair(source(), selection);
    const text = await output.text();
    const projection = JSON.parse(text).projection;
    assert.equal(projection.kind, 'result-chart');
    assert.equal(projection.chartType, chartType);
    assert.deepEqual(projection.rows, scatter ? [['A', '1', '2']] : [['1700', '001.20']]);
    assert.doesNotMatch(text, /1701|Private|SENSITIVE|PROGRAM|sourceSha256/);
    assert.equal(await verifyPublication(output, evidence, source), 'match');
    assert.equal(await verifyPublication(new Blob([text, ' ']), evidence, source), 'differentOutput');
    assert.equal(await verifyPublication(output, evidence, recorded =>
      codePublicationSource({ ...visual, chartType: chartType === 'bar' ? 'line' : 'bar' }, 'PRIVATE PROGRAM', recorded)), 'differentSource');
  }
});

test('SPEC-360: invalid chart axes, ordering, missing numbers and unusable sectors fail before approval', async () => {
  const chart = (chartType: 'pie' | 'line' | 'scatter', n: string) =>
    codePublicationSource({ kind: 'chart', chartType, cells: [['Year', 'Count'], ['A', n], ['B', '2']] }, 'run');
  for (const value of ['0', '-1', '', 'NaN', '1e999']) await assert.rejects(previewPublication(chart('pie', value), codeSlice));
  await assert.rejects(previewPublication(chart('scatter', '1'), codeSlice));
  for (const columns of [['column-2'], ['column-2', 'column-1'], ['column-1']])
    await assert.rejects(previewPublication(chart('line', '1'), { ...codeSlice, columns }));
  await assert.rejects(previewPublication(chart('line', '1'), { ...codeSlice, rows: ['row-2', 'row-1'] }));
});

const origin = { manuscriptId: 'private-manuscript', sourceId: 'private-source' };
const base = hash('entry');
function linkedFixture() {
  const run = runRecord('python', 'private-entry.py', base);
  return { id: 'private-result', linked: true, status: 'current', data: {
    kind: 'table' as const, cells: structuredClone(codeCells), headerRows: 1,
    sourceCodeBlockId: origin.sourceId, sourceCodeDigest: base, sourceCodeRun: run,
  } };
}

test('SPEC-360: a stored result needs a current dependency check and a consistent applied run', () => {
  const item = linkedFixture();
  const bind = (value: Parameters<typeof linkedResultBinding>[1]) => linkedResultBinding(origin, value, 'python', base);
  assert.ok(bind(item));
  for (const status of ['missingSource', 'unverified', 'outdated', undefined]) assert.equal(bind({ ...item, status }), undefined);
  assert.equal(bind({ ...item, linked: false }), undefined);
  assert.equal(bind({ ...item, id: origin.sourceId }), undefined);
  assert.equal(linkedResultBinding(origin, item, 'sql', base), undefined);
  assert.equal(linkedResultBinding(origin, item, 'python', hash('draft')), undefined);
  const run = item.data.sourceCodeRun;
  for (const change of [{ sourceCodeBlockId: 'another' }, { sourceCodeDigest: 'linked:' + base },
    { sourceCodeDigest: hash('other') }, { sourceCodeInputs: [''] }, { sourceCodeRun: undefined },
    { sourceCodeRun: { ...run, runtime: 'unknown' } }, { sourceCodeRun: { ...run, digest: hash('another') } }]) {
    assert.equal(bind({ ...item, data: { ...item.data, ...change } }), undefined);
  }
});

test('SPEC-360: stored tables and charts bind document, blocks, run, dependencies and omitted cells privately', async () => {
  for (const kind of ['table', 'chart'] as const) {
    const item = linkedFixture();
    const data = { ...item.data, kind, chartType: 'bar' as const, sourceCodeInputs: ['private-input'],
      sourceCodeDigest: hash('resolved files'), sourceCodeRun: { ...item.data.sourceCodeRun,
        inputs: [{ path: 'private-path', digest: hash('input') }], parameters: 'private-params' } };
    const stored = { ...item, data };
    function source(recorded?: string, value = stored, context = origin) {
      const binding = linkedResultBinding(context, value, 'python', base);
      assert.ok(binding);
      return codePublicationSource(value.data, binding, recorded);
    }
    const { output, evidence, record } = await savedPair(source(), codeSlice);
    assert.doesNotMatch(await output.text(), /private-|SENSITIVE|excluded/);
    assert.doesNotMatch(record, /private-(manuscript|source|result|entry|input|path|params)/);
    assert.equal(await verifyPublication(output, evidence, source), 'match');
    const changed = (value = stored, context = origin) =>
      verifyPublication(output, evidence, recorded => source(recorded, value, context));
    assert.equal(await changed(stored, { ...origin, manuscriptId: 'other' }), 'differentSource');
    assert.equal(await changed({ ...stored, id: 'other' }), 'differentSource');
    assert.equal(await changed({ ...stored, data: { ...data, sourceCodeBlockId: 'other' } },
      { ...origin, sourceId: 'other' }), 'differentSource');
    for (const delta of [{ sourceCodeDigest: hash('new') }, { sourceCodeInputs: ['other'] },
      { sourceCodeRun: { ...data.sourceCodeRun, parameters: 'changed' } }]) {
      assert.equal(await changed({ ...stored, data: { ...data, ...delta } }), 'differentSource');
    }
    data.cells[2][2] = 'other private note';
    assert.deepEqual(await inspectPublication(output, evidence, source), { status: 'differentSource', impact: { kind: 'unchanged' } });
    data.cells[1][1] = '25';
    const report = await inspectPublication(output, evidence, source);
    assert.ok(report.status === 'differentSource' && report.impact?.kind === 'matrix');
    assert.deepEqual(report.impact.positions, [{ row: 1, column: 2 }]);
    data.cells[0][1] = 'Different linked header';
    assert.deepEqual(await inspectPublication(output, evidence, source), { status: 'differentSource' });
  }
});

test('SPEC-360: a changed or ambiguous import blocks stored publication but an unrelated edit does not', () => {
  const files: SourceUnit[] = [
    { id: origin.sourceId, name: 'main.py', language: 'python', source: 'import totals' },
    { id: 'dependency', name: 'totals.py', language: 'python', source: 'count = 12' },
    { id: 'other', name: 'other.py', language: 'python', source: '' },
  ];
  const digest = sourceDigest('python', files[0].source);
  const keys = ['totals.py'];
  const item = linkedFixture();
  const data = { ...item.data, sourceCodeInputs: keys, sourceCodeDigest: runDigest(digest, keys, files),
    sourceCodeRun: runRecord('python', 'main.py', digest, keys, files) };
  function binding() {
    const status = compareResult(data, runDigest(digest, data.sourceCodeInputs, files));
    return linkedResultBinding(origin, { ...item, data, status }, 'python', digest);
  }
  const initial = binding();
  assert.ok(initial);
  files[2].source = 'other = 1';
  assert.equal(binding(), initial);
  files[1].source = 'count = 13';
  assert.equal(binding(), undefined);
  files[1].source = 'count = 12';
  files[2].name = 'totals.py';
  assert.equal(binding(), undefined);
  files.splice(1);
  assert.equal(binding(), undefined);
});

test('SPEC-360: mismatch diagnostics use public positions only and never disclose supplied contents', async () => {
  const visual = { kind: 'chart' as const, chartType: 'bar' as const, cells: codeCells };
  const create = (recorded?: string) => codePublicationSource(visual, 'run', recorded);
  const { output, evidence } = await savedPair(create(), { ...codeSlice, rows: ['row-2'] });
  const changed = JSON.parse(await output.text());
  changed.projection.chartType = 'area';
  changed.projection.columns[1].unit = 'PRIVATE';
  changed.projection.columns[0].label = 'REPLACED';
  changed.projection.rows[0][1] = 'UNTRUSTED';
  changed.projection.rows.push(['extra', '7']);
  const report = await inspectPublication(new Blob([JSON.stringify(changed)]), evidence, create);
  assert.deepEqual(report, { status: 'differentOutput', difference: { kind: 'matrix', chartTypeChanged: true,
    expectedRows: 1, actualRows: 2, expectedColumns: 2, actualColumns: 2, headings: [1, 2],
    changedCells: 1, positions: [{ row: 1, column: 2 }] } });
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE|UNTRUSTED|REPLACED|SENSITIVE/);
});

test('SPEC-360: count every overlapping change, bound the sample and distinguish missing columns', async () => {
  const cells = Array.from({ length: 12 }, (_, i) => [String(i), '0']);
  const create = (recorded?: string) => codePublicationSource({ kind: 'table', headerRows: 0, cells }, 'run', recorded);
  const { output, evidence } = await savedPair(create(), { ...codeSlice, rows: cells.map((_, i) => 'row-' + (i + 1)) });
  const changed = JSON.parse(await output.text());
  changed.projection.columns.pop();
  changed.projection.rows = cells.map(([value]) => [Number(value)]);
  const result = await inspectPublication(new Blob([JSON.stringify(changed)]), evidence, create);
  assert.ok(result.status === 'differentOutput' && result.difference?.kind === 'matrix');
  assert.equal(result.difference.changedCells, 12);
  assert.equal(result.difference.actualColumns, 1);
  assert.equal(result.difference.positions.length, 10);
  assert.deepEqual(result.difference.positions[9], { row: 10, column: 1 });
});

test('SPEC-360: reformatting, ambiguous JSON and unsupported structures never unlock a review', async () => {
  const create = (recorded?: string) => codePublicationSource({ kind: 'table', headerRows: 1, cells: codeCells }, 'run', recorded);
  const { output, evidence } = await savedPair(create(), codeSlice);
  const raw = await output.text();
  for (const formatted of [raw + '\n', '\ufeff' + raw, JSON.stringify(JSON.parse(raw))]) {
    assert.deepEqual(await inspectPublication(new Blob([formatted]), evidence, create),
      { status: 'differentOutput', difference: { kind: 'encoding' } });
  }
  const parsed = JSON.parse(raw);
  const withRows = (rows: unknown[]) => JSON.stringify({ ...parsed, projection: { ...parsed.projection, rows } });
  for (const invalid of [Uint8Array.of(255), '{', 'null', '[]', '{"version":"0.1.0",' + raw.slice(1),
    JSON.stringify({ ...parsed, extra: true }), withRows([['short']]), withRows([[null, {}]]),
    withRows(Array(501).fill(['1', '2'])), raw.replace('result-table', 'graph')]) {
    assert.deepEqual(await inspectPublication(new Blob([invalid]), evidence, create),
      { status: 'differentOutput', difference: { kind: 'structure' } });
  }
  const corrupted = new Blob([(await evidence.text()).replace('approve', 'reject')]);
  assert.deepEqual(await inspectPublication(new Blob([raw + ' ']), corrupted, create), { status: 'invalidEvidence' });
});

test('SPEC-360: an exact match offers a fresh editable selection, with no preview or consent and a second source check', async () => {
  for (const kind of ['table', 'chart'] as const) {
    const visual = { kind, headerRows: 1, chartType: 'line' as const, cells: structuredClone(codeCells) };
    const create = (recorded?: string) => codePublicationSource(visual, 'run', recorded);
    const selection = kind === 'table' ? { ...codeSlice, columns: [...codeSlice.columns].reverse() } : codeSlice;
    const { output, evidence } = await savedPair(create(), selection);
    const result = await inspectPublication(output, evidence, create);
    assert.ok(result.status === 'match' && result.reopen);
    const reopen = result.reopen;
    const next = reopen(create);
    assert.deepEqual(Object.keys(next).sort(), ['selection', 'source']);
    assert.deepEqual(next.selection, selection);
    const preview = await previewPublication(next.source, next.selection);
    assert.equal(preview.outputText, await output.text());
    assert.throws(() => approvePublication(preview, next.source, next.selection, false));
    assert.ok(next.selection.kind === 'result-table');
    next.selection.rows.length = 0;
    assert.deepEqual(reopen(create).selection, selection);
    assert.throws(() => reopen(recorded => codePublicationSource(visual, 'other run', recorded)));
    visual.cells[2][2] = 'changed omitted data';
    assert.throws(() => reopen(create));
    assert.deepEqual(await inspectPublication(output, evidence, create), { status: 'differentSource', impact: { kind: 'unchanged' } });
  }
});

test('SPEC-360: graph and metadata checks keep approval closed, mechanics tables support a new review', async () => {
  const graph = graphFixture(), mechanics = mechanicsFixture();
  const resource = () => graphPublicationSource(graph), metadata = () => graphMetadataPublicationSource(graph);
  for (const { output, evidence } of [await savedPair(resource(), graphSelection),
    await savedPair(metadata(), { kind: 'metadata', fields: ['title'] })]) {
    const checked = await inspectPublication(output, evidence, resource, metadata);
    assert.ok(checked.status === 'match');
    assert.equal(typeof checked.reopen, 'function');
    assert.equal(JSON.stringify(checked), '{"status":"match"}');
    assert.deepEqual(await inspectPublication(new Blob([output, ' ']), evidence, resource, metadata), { status: 'differentOutput', difference: { kind: 'encoding' } });
  }
  const create = () => mechanicsPublicationSource(mechanics);
  const selection: TableSelection = { kind: 'result-table', columns: ['column-1'], rows: ['row-1'] };
  const { output, evidence } = await savedPair(create(), selection);
  const report = await inspectPublication(output, evidence, create);
  assert.ok(report.status === 'match' && report.reopen);
  assert.deepEqual(report.reopen(create).selection, selection);
});

test('SPEC-360: a fresh graph review keeps membership and order but requires new label choices and approval', async () => {
  const project = graphFixture(), create = () => graphPublicationSource(project);
  const selected: GraphSelection = { ...graphSelection, edges: [{ id: 'private-edge-1', includeLabel: true }] };
  const { output, evidence } = await savedPair(create(), selected);
  const original = await output.text();
  assert.match(original, /Ágnes/);
  assert.match(original, /szülő/);
  const result = await inspectPublication(output, evidence, create);
  assert.ok(result.status === 'match');
  const draft = result.reopen(create);
  assert.deepEqual(Object.keys(draft).sort(), ['selection', 'source']);
  assert.ok(draft.source.kind === 'graph' && draft.selection.kind === 'graph');
  assert.deepEqual(draft.selection.nodes, selected.nodes.map(({ id }) => ({ id, includeLabel: false })));
  assert.deepEqual(draft.selection.edges, selected.edges.map(({ id }) => ({ id, includeLabel: false })));
  const preview = await previewPublication(draft.source, draft.selection);
  assert.doesNotMatch(preview.outputText, /label|Ágnes|Márton|szülő|private-|SYNTHETIC/);
  assert.throws(() => approvePublication(preview, draft.source, draft.selection, false));
  draft.selection.nodes[1].includeLabel = true;
  assert.throws(() => approvePublication(preview, draft.source, draft.selection, true));
  const next = await previewPublication(draft.source, draft.selection);
  assert.match(next.outputText, /Ágnes/);
  assert.doesNotMatch(next.outputText, /szülő|Márton/);
  assert.equal(approvePublication(next, draft.source, draft.selection, true).outputText, next.outputText);
  const reduced = toggleGraphNode(draft.selection, draft.source.graph, 'private-person-1', false);
  assert.deepEqual(reduced.edges, []);
  const again = result.reopen(create);
  assert.equal((await previewPublication(again.source, again.selection)).outputText, preview.outputText);
  assert.equal(await output.text(), original);
});

test('SPEC-360: graph and mechanics metadata reopen through their own current provider and retain field order', async () => {
  const graph = { ...graphFixture(), language: 'hu', keywords: ['egy', 'kettő'] };
  const mechanics = { ...mechanicsFixture(), language: 'hu', keywords: ['három'] };
  const unavailable = (): never => { throw Error('unexpected resource provider'); };
  for (const meta of [() => graphMetadataPublicationSource(graph), () => mechanicsMetadataPublicationSource(mechanics)]) {
    const selection: PublicationSelection = { kind: 'metadata', fields: ['keywords', 'title'] };
    const { output, evidence } = await savedPair(meta(), selection);
    const report = await inspectPublication(output, evidence, unavailable, meta);
    assert.ok(report.status === 'match');
    assert.throws(() => report.reopen(unavailable));
    const draft = report.reopen(unavailable, meta);
    assert.deepEqual(Object.keys(draft).sort(), ['selection', 'source']);
    assert.ok(draft.source.kind === 'metadata' && draft.selection.kind === 'metadata');
    assert.deepEqual(draft.selection, selection);
    const preview = await previewPublication(draft.source, draft.selection);
    assert.equal(preview.outputText, await output.text());
    assert.throws(() => approvePublication(preview, draft.source, draft.selection, false));
    draft.selection.fields.pop();
    assert.deepEqual(report.reopen(unavailable, meta).selection, selection);
    assert.throws(() => report.reopen(unavailable, () => graphPublicationSource(graph)));
    assert.throws(() => report.reopen(unavailable, () => ({ ...meta(), projectId: 'other' })));
  }
});

test('SPEC-360: recheck the descriptor and private snapshot at selection reuse, including omitted data', async () => {
  const project = graphFixture();
  const resource = () => graphPublicationSource(project), metadata = () => graphMetadataPublicationSource(project);
  const pairs = [await savedPair(resource(), graphSelection), await savedPair(metadata(), { kind: 'metadata', fields: ['title'] })];
  const reports = await Promise.all(pairs.map(({ output, evidence }) => inspectPublication(output, evidence, resource, metadata)));
  const graph = reports[0], source = resource();
  assert.ok(graph.status === 'match' && source.kind === 'graph');
  assert.throws(() => graph.reopen(metadata));
  assert.throws(() => graph.reopen(() => ({ ...source, resource: { ...source.resource, resourceId: 'other' } })));
  assert.throws(() => graph.reopen(() => ({ ...source, projectId: 'other' })));
  (project.resources[1].inline as { secret: string }).secret = 'revised';
  for (const [i, report] of reports.entries()) {
    assert.ok(report.status === 'match');
    assert.throws(() => report.reopen(resource, metadata));
    assert.deepEqual(await inspectPublication(pairs[i].output, pairs[i].evidence, resource, metadata), { status: 'differentSource', impact: { kind: 'unchanged' } });
  }
  assert.equal((await previewPublication(resource(), graphSelection)).outputText, await pairs[0].output.text());
});

test('SPEC-360: a key separates a reordered row from a changed value without unlocking review', async () => {
  for (const kind of ['table', 'chart'] as const) {
    const visual = { kind, headerRows: 1, chartType: 'bar' as const, cells: codeCells };
    const create = (recorded?: string) => codePublicationSource(visual, 'run', recorded);
    const { output, evidence } = await savedPair(create(), { ...codeSlice, rows: ['row-1', 'row-2'] });
    const parsed = JSON.parse(await output.text());
    parsed.projection.rows.reverse();
    const check = () => inspectPublication(new Blob([JSON.stringify(parsed)]), evidence, create);
    const reordered = await check();
    assert.ok(reordered.status === 'differentOutput' && reordered.difference?.kind === 'matrix');
    assert.equal(reordered.difference.changedCells, 4);
    const byKey = reordered.difference.byKey;
    assert.ok(byKey);
    assert.deepEqual(byKey.labels, ['Year', 'Count']);
    assert.deepEqual(byKey.compare([0]), { kind: 'compared', added: 0, removed: 0, reordered: 2, modified: 0,
      changes: [{ approved: 2, saved: 1, reordered: true, columns: [] },
        { approved: 1, saved: 2, reordered: true, columns: [] }] });
    assert.ok(!('reopen' in reordered));
    parsed.projection.rows[0][1] = kind === 'table' ? 'UNTRUSTED' : '987.65';
    const changed = await check();
    assert.ok(changed.status === 'differentOutput' && changed.difference?.kind === 'matrix' && changed.difference.byKey);
    const report = changed.difference.byKey.compare([0]);
    assert.ok(report.kind === 'compared');
    assert.equal(report.modified, 1);
    assert.deepEqual(report.changes[0], { approved: 2, saved: 1, reordered: true, columns: [2] });
    assert.doesNotMatch(JSON.stringify([changed, report]), /1700|1701|987[.]65|UNTRUSTED|SENSITIVE|excluded/);
    parsed.projection.columns[1].unit = 'changed';
    const incompatible = await check();
    assert.ok(incompatible.status === 'differentOutput' && incompatible.difference?.kind === 'matrix');
    assert.equal(incompatible.difference.byKey, undefined);
  }
});

const keyHeadings = ['Place', 'Year', 'Total'].map(label => ({ label, unit: '' }));

test('SPEC-360: composite keys reject ambiguity and preserve boundaries, types and leading zeros', () => {
  const rows = [['A|B', 'C', '1'], ['A', 'B|C', '2'], ['A', '01', '3'], ['A', '1', '4'],
    ['A', 1, '5'], ['A', false, '6'], ['A', 0, '7'], ['A', '1 ', '8']];
  const match = keyComparison(keyHeadings, rows, [...rows].reverse());
  assert.deepEqual(match.compare([0]), { kind: 'duplicate', side: 'approved', row: 3 });
  const result = match.compare([0, 1]);
  assert.ok(result.kind === 'compared');
  assert.equal(result.modified, 0);
  assert.equal(result.reordered, rows.length);
  for (const key of [[], [3], [-1], [1, 1], [0.5]]) assert.throws(() => match.compare(key));
  for (const value of [' ', '', null]) {
    const invalid = [...rows, ['A', value, '9']];
    assert.deepEqual(keyComparison(keyHeadings, rows, invalid).compare([0, 1]),
      { kind: 'blank', side: 'saved', row: 9 });
    assert.deepEqual(keyComparison(keyHeadings, invalid, rows).compare([0, 1]),
      { kind: 'blank', side: 'approved', row: 9 });
  }
  assert.deepEqual(keyComparison(keyHeadings, rows, [...rows, rows[1]]).compare([0, 1]),
    { kind: 'duplicate', side: 'saved', row: 9 });
});

test('SPEC-360: inserts and removals shift positions without reordering shared keys', () => {
  const before = [['A', '01', '1'], ['A', '02', '2'], ['A', '03', '3']];
  const after = [['B', '01', '1'], before[0], ['A', '02', '7']];
  assert.deepEqual(keyComparison(keyHeadings, before, after).compare([0, 1]), {
    kind: 'compared', added: 1, removed: 1, reordered: 0, modified: 1,
    changes: [{ saved: 1, reordered: false, columns: [] },
      { approved: 2, saved: 3, reordered: false, columns: [3] },
      { approved: 3, reordered: false, columns: [] }],
  });
});

test('SPEC-360: keyed diagnostics cover the complete public row limit without exposing cell values', () => {
  const before = Array.from({ length: 500 }, (_, i) => ['private-' + i, 'year', '10']);
  const after = before.map(([id, year]) => [id, year, 'untrusted']);
  const result = keyComparison(keyHeadings, before, after).compare([0]);
  assert.ok(result.kind === 'compared');
  assert.equal(result.modified, 500);
  assert.deepEqual(result.changes[499], { approved: 500, saved: 500, reordered: false, columns: [3] });
  assert.doesNotMatch(JSON.stringify(result), /private-|untrusted/);
});

test('SPEC-360: the preview reaches row 500, searches only exported cells and keeps public positions', async () => {
  const cells = [['Name', 'Count', 'Private'], ['Skipped', '0', 'hidden'],
    ...Array.from({ length: 500 }, (_, i) => [i % 2 ? 'Ősz' : 'Tavasz', String(i + 1), 'hidden'])];
  const source = codePublicationSource({ kind: 'table', headerRows: 1, cells }, 'PRIVATE PROGRAM');
  const review = await previewPublication(source, { ...codeSlice, rows: cells.slice(2).map((_, i) => 'row-' + (i + 2)) });
  const { projection } = JSON.parse(review.outputText);
  const size = previewSize(projection);
  const last = previewPage(projection.rows, '', 12, size);
  assert.equal(last.pages, 13);
  assert.equal(last.items.length, 20);
  assert.deepEqual(last.items.at(-1), { index: 499, value: ['Ősz', '500'] });
  const matches = previewPage(projection.rows, ' O\u030BSZ ', 6, size);
  assert.equal(matches.count, 250);
  assert.equal(matches.items[0].index, 481);
  for (const q of ['hidden', 'skipped', 'PRIVATE PROGRAM']) assert.equal(previewPage(projection.rows, q, 0, size).count, 0);
  assert.equal(JSON.stringify(projection), JSON.stringify(JSON.parse(review.outputText).projection));
});

test('SPEC-360: graph search includes public edge fields but excludes withheld labels', async () => {
  const review = await previewPublication(graphPublicationSource(graphFixture()), graphSelection);
  const { projection } = JSON.parse(review.outputText);
  const size = previewSize(projection);
  assert.equal(previewPage(projection.nodes, 'Márton', 0, size).count, 0);
  assert.equal(previewPage(projection.nodes, 'ÁGNES', 0, size).items[0].index, 1);
  assert.equal(previewPage(projection.edges, 'adopted', 0, size).count, 1);
  assert.equal(previewPage(projection.edges, 'szülő', 0, size).count, 0);
  const edges = Array.from({ length: 2000 }, (_, i) => ({ id: 'e' + (i + 1) }));
  assert.equal(previewPage(edges, '', 99, size).items.at(-1)?.value.id, 'e2000');
});

test('SPEC-360: paged charts use visible rows and sector shares keep the full denominator', () => {
  const columns = [{ label: 'Name', unit: '' }, { label: 'Count', unit: '' }];
  for (const chartType of ['pie', 'donut', 'bar'] as const) {
    const rows = Array.from({ length: 13 }, (_, i) => ['A', i === 12 ? '0,5' : '1']);
    const chart = { kind: 'result-chart' as const, chartType, columns, rows };
    const size = previewSize(chart);
    const last = previewPage(rows, '', 1, size);
    const { data: { cells }, grouped } = previewChart(chart, last.items, 'Other');
    if (chartType === 'bar') {
      assert.equal(grouped, false);
      assert.deepEqual(cells.slice(1), [['A', '0,5']]);
      const blank = { ...chart, rows: rows.map(row => ['', row[1]]) };
      assert.equal(previewChart(blank, previewPage(blank.rows, '', 1, size).items, 'Other').data.cells[1][0], '13');
    } else {
      assert.equal(grouped, true);
      assert.deepEqual(cells.at(-1), ['Other', '9']);
      const filtered = previewPage(rows, '0,5', 0, size);
      const { data } = previewChart(chart, filtered.items, 'Other');
      assert.deepEqual(data.cells.slice(1), [['A', '0.5'], ['Other', '12']]);
      assert.equal(rows[12][1], '0,5');
      const large = { ...chart, rows: [['A', '1e308'], ['B', '1e308'], ['C', '1e308']] };
      assert.deepEqual(previewChart(large, previewPage(large.rows, 'B', 0, size).items, 'Other').data.cells.slice(1),
        [['B', '1'], ['Other', '2']]);
    }
  }
});

test('SPEC-360: batch row actions keep manual table order, chart source order and unrelated rows', () => {
  const rows = ['a', 'b', 'c', 'd'].map(id => ({ id }));
  const selected = ['d', 'a'];
  const matches = rows.slice(0, 3);
  const table = rowBatch(rows, selected, matches, false);
  assert.deepEqual(table.added, ['d', 'a', 'b', 'c']);
  assert.deepEqual(table.removed, ['d']);
  assert.deepEqual(rowBatch(rows, ['a', 'd'], matches, true).added, ['a', 'b', 'c', 'd']);
  assert.equal(rowBatch(rows, selected, [], false).added, undefined);
  assert.equal(rowBatch(rows, selected, [], false).removed, undefined);
  assert.equal(rowBatch(rows, selected, [rows[0]], false).added, undefined);
  assert.deepEqual(rowBatch(rows, selected, rows, false).removed, []);
  assert.deepEqual(selected, ['d', 'a']);
});

test('SPEC-360: batch addition refuses overflow without silently taking the first 500 rows', () => {
  const rows = Array.from({ length: 501 }, (_, i) => ({ id: 'row-' + i }));
  for (const chart of [true, false]) {
    const selected = rows.slice(0, 10).map(row => row.id);
    const full = rowBatch(rows, selected, rows.slice(5, 500), chart);
    assert.equal(full.added?.length, 500);
    assert.equal(full.exceedsLimit, false);
    const over = rowBatch(rows, selected, rows.slice(5), chart);
    assert.equal(over.exceedsLimit, true);
    assert.equal(over.added, undefined);
    assert.deepEqual(over.removed, selected.slice(0, 5));
  }
});

test('SPEC-360: narrowing uses every public match, retains repeated values and requires a fresh approval', async () => {
  const cells = [['Label', 'Value', 'Private'], ...Array.from({ length: 91 }, (_, i) =>
    [i % 2 ? 'skip' : 'same', String(i), 'hidden'])];
  const create = (recorded?: string) => codePublicationSource({ kind: 'table', headerRows: 1, cells }, 'secret', recorded);
  const source = create();
  const original = { ...codeSlice, rows: cells.slice(1).map((_, i) => 'row-' + (i + 1)).reverse() };
  const review = await previewPublication(source, original);
  const { projection } = JSON.parse(review.outputText);
  const page = previewPage(projection.rows, 'SAME', 1, 40);
  assert.equal(page.items.length, 6);
  assert.equal(previewPage(projection.rows, 'hidden', 0, 40).matches.length, 0);
  const next = { ...original, rows: page.matches.map(item => original.rows[item.index]) };
  assert.equal(next.rows.length, 46);
  assert.throws(() => approvePublication(review, source, next, true));
  const fresh = await previewPublication(source, next);
  assert.throws(() => approvePublication(fresh, source, next, false));
  const { output, evidence } = await savedPair(source, next);
  assert.deepEqual(JSON.parse(await output.text()).projection.rows,
    Array.from({ length: 46 }, (_, i) => ['same', String(90 - i * 2)]));
  assert.equal(await verifyPublication(output, evidence, create), 'match');
});

test('SPEC-360: a positive remainder cannot validate zero-only sector matches', () => {
  for (const chartType of ['pie', 'donut', 'bar'] as const) {
    const chart = { kind: 'result-chart' as const, chartType, columns: [], rows: [['zero', '0'], ['other', '0,5']] };
    assert.equal(canKeepRows(chart, previewPage(chart.rows, 'zero', 0, 9).matches), chartType === 'bar');
    assert.equal(canKeepRows(chart, previewPage(chart.rows, 'other', 0, 9).matches), true);
  }
});


test('SPEC-360: the shared public comparison fixture preserves numeric tokens and relative shared-key ranks', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/public-row-comparison.json', import.meta.url), 'utf8'));
  const envelope = { format: 'omi-public-project-resource', version: '0.1.0', projection: fixture.approved };
  const raw = JSON.stringify(envelope);
  for (const sample of fixture.cases) {
    const candidate = raw.replace(JSON.stringify(fixture.approved.rows), sample.rows);
    const difference = outputDifference(fixture.approved, new TextEncoder().encode(candidate), { rows: 500, columns: 24 });
    assert.ok(difference.kind === 'matrix' && difference.byKey, sample.name);
    const checked = difference.byKey.compare(fixture.keyColumns);
    assert.ok(checked.kind === 'compared', sample.name);
    const changes = checked.changes;
    const before = (value: { approved?: number }) => value.approved! - 1;
    const after = (value: { saved?: number }) => value.saved! - 1;
    const byBefore = (a: { before: number }, b: { before: number }) => a.before - b.before;
    assert.deepEqual({
      added: changes.filter(c => c.approved === undefined).map(after),
      removed: changes.filter(c => c.saved === undefined).map(before),
      reordered: changes.filter(c => c.reordered).map(c => ({ before: before(c), after: after(c) })).sort(byBefore),
      modified: changes.filter(c => c.columns.length).map(c => ({ before: before(c), after: after(c),
        columns: c.columns.map(i => i - 1) })).sort(byBefore),
    }, { added: sample.added, removed: sample.removed, reordered: sample.reordered, modified: sample.modified }, sample.name);
    assert.equal(checked.added, sample.added.length, sample.name);
    assert.equal(checked.removed, sample.removed.length, sample.name);
    assert.equal(checked.reordered, sample.reordered.length, sample.name);
    assert.equal(checked.modified, sample.modified.length, sample.name);
  }
  const lexical = raw.replace('"A",2025,2', '"A",2025,2.00000000000000001');
  const diagnostic = outputDifference(fixture.approved, new TextEncoder().encode(lexical), { rows: 500, columns: 24 });
  assert.ok(diagnostic.kind === 'matrix');
  assert.equal(diagnostic.changedCells, 1);
  assert.deepEqual(diagnostic.positions, [{ row: 1, column: 3 }]);
  for (const cell of ['\u0000', '\u007f', '\ud800', 'https://example.test', 'a'.repeat(501)]) {
    const invalid = JSON.stringify({ ...envelope, projection: { ...fixture.approved, rows: [['A', 2025, cell]] } });
    assert.deepEqual(outputDifference(fixture.approved, new TextEncoder().encode(invalid), { rows: 500, columns: 24 }),
      { kind: 'structure' });
  }
  const unicode = JSON.stringify({ ...envelope, projection: { ...fixture.approved, rows: [['A', 2025, 'Árvíz 🌍']] } });
  const unicodeDifference = outputDifference(fixture.approved, new TextEncoder().encode(unicode), { rows: 500, columns: 24 });
  assert.ok(unicodeDifference.kind === 'matrix' && unicodeDifference.byKey);
  const chart = { ...fixture.approved, kind: 'result-chart', chartType: 'line' };
  const changedChart = JSON.stringify({ ...envelope, projection: { ...chart, chartType: 'bar' } });
  const changed = outputDifference(chart, new TextEncoder().encode(changedChart), { rows: 500, columns: 24 });
  assert.ok(changed.kind === 'matrix' && changed.chartTypeChanged);
  assert.equal(changed.byKey, undefined);
});

test('SPEC-360: the independent reviewer fixture matches eight deterministic Studio export pairs', async () => {
  const pairs = await syntheticPublicationPairs();
  assert.deepEqual(pairs.map(pair => pair.name), ['metadata', 'graph', 'mechanics', 'table', 'line', 'scatter', 'pie', 'donut']);
  for (const { output } of pairs) assert.doesNotMatch(output, /WITHHELD|synthetic-|sourceSha256/);
  // Pin the pair strings, including all whitespace inside the public and private files.
  assert.equal(hash(JSON.stringify(pairs)), '373c6a5728a17ec28574b4fc3b8204bacab2c5f4f3f32dc76554869bb0027f94');
});

test('SPEC-360: saved charts retain positional diagnostics but require valid series before pairing', async () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/public-chart-comparison.json', import.meta.url), 'utf8'));
  const pairs = await syntheticPublicationPairs();
  for (const sample of cases) {
    const pair = pairs.find(item => item.name === sample.chart)!;
    const file = JSON.parse(pair.output);
    const expected = file.projection;
    const candidate = JSON.stringify({ ...file, projection: { ...expected, rows: sample.rows } });
    const report = outputDifference(expected, new TextEncoder().encode(candidate), { rows: 500, columns: 24 });
    assert.ok(report.kind === 'matrix');
    assert.deepEqual(report.chartIssue, sample.issue);
    if (sample.issue) {
      assert.equal(report.byKey, undefined);
      assert.doesNotMatch(JSON.stringify(report), /UNTRUSTED|WITHHELD/);
    } else {
      assert.equal(report.byKey?.compare([0]).kind, 'compared');
    }
  }
});

test('SPEC-360: an invalid sector outside the position sample blocks pairing and selection reuse', async () => {
  const cells = [['Label', 'Value'], ...Array.from({ length: 12 }, (_, i) => [String(i), '1'])];
  const create = (recorded?: string) => codePublicationSource({ kind: 'chart', chartType: 'pie', cells }, 'run', recorded);
  const { output, evidence } = await savedPair(create(), { ...codeSlice, rows: cells.slice(1).map((_, i) => 'row-' + (i + 1)) });
  const candidate = JSON.parse(await output.text());
  candidate.projection.rows.forEach((row: string[], i: number) => { row[1] = i === 11 ? '-1' : '2'; });
  const result = await inspectPublication(new Blob([JSON.stringify(candidate)]), evidence, create);
  assert.ok(result.status === 'differentOutput' && result.difference?.kind === 'matrix');
  assert.equal(result.difference.positions.length, 10);
  assert.deepEqual(result.difference.chartIssue, { kind: 'negativeSector', row: 12, column: 2 });
  assert.equal(result.difference.byKey, undefined);
  assert.ok(!('reopen' in result));
});

test('SPEC-360: shared metadata and graph comparison cases use only closed public data', async () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/public-record-comparison.json', import.meta.url), 'utf8'));
  const pairs = await syntheticPublicationPairs();
  for (const kind of ['graph', 'metadata'] as const) {
    const { output } = pairs.find(pair => pair.name === kind)!;
    for (const { value, changes } of cases[kind]) {
      const file = JSON.parse(output);
      file[kind === 'metadata' ? 'metadata' : 'projection'] = value;
      const report = recordDifference(output, Buffer.from(JSON.stringify(file)));
      if (changes && kind === 'graph') {
        // The shared fixture uses CLI positions. Studio displays one-based positions.
        for (const group of [changes.nodes, changes.edges]) for (const item of group.positions) item.position++;
      }
      assert.deepEqual(report, changes ? { kind, ...changes } : { kind: 'structure' });
      assert.doesNotMatch(JSON.stringify(report), /UNTRUSTED|privateField|private-id|WITHHELD/);
      for (const language of ['en', 'hu-HU', 'de']) {
        const t = publicationCopy(language);
        const html = renderToStaticMarkup(createElement(DifferenceSummary, { t, difference: report }));
        assert.doesNotMatch(html, /UNTRUSTED|privateField|private-id|WITHHELD|undefined/);
        if (report.kind === 'graph') {
          assert.ok(html.includes(t.graphPositions));
          assert.ok(html.includes(t.graphChanges[report.nodes.positions[0].fields[0]]));
        } else if (report.kind === 'metadata') assert.ok(html.includes(t.metadataChanges.added));
        else assert.ok(html.includes(t.structure));
      }
    }
    const envelope = JSON.parse(output);
    // Duplicate member names cannot be represented by a JavaScript object.
    const duplicate = '{"vers\\u0069on":"0.1.0",' + JSON.stringify(envelope).slice(1);
    for (const invalid of [Buffer.from('null'), Buffer.from([255]), Buffer.from('{"version":1,"version":2}'),
      Buffer.from(duplicate), Buffer.from(JSON.stringify({ ...envelope, version: '0.2.0' })),
      Buffer.from(JSON.stringify({ ...envelope, notes: 1 }))])
      assert.deepEqual(recordDifference(output, invalid), { kind: 'structure' });
  }
});

test('SPEC-360: graph readback locates changed endpoints and label exposure without disclosing names', async () => {
  const project = graphFixture(), create = () => graphPublicationSource(project);
  const { output, evidence } = await savedPair(create(), graphSelection);
  const file = JSON.parse(await output.text());
  const { nodes, edges } = file.projection;
  nodes[0].label = 'UNTRUSTED';
  delete nodes[1].label;
  Object.assign(edges[0], { from: 'n1', to: 'n2', pedigree: 'birth', certainty: 'probable', label: 'UNTRUSTED' });
  const candidate = new Blob([JSON.stringify(file)]);
  const result = await inspectPublication(candidate, evidence, create);
  assert.deepEqual(result, { status: 'differentOutput', difference: { kind: 'graph',
    nodes: { before: 2, after: 2, changed: 2, positions: [
      { position: 1, fields: ['labelAdded'] }, { position: 2, fields: ['labelRemoved'] }] },
    edges: { before: 1, after: 1, changed: 1, positions: [
      { position: 1, fields: ['from', 'to', 'pedigree', 'certainty', 'labelAdded'] }] },
  } });
  assert.doesNotMatch(JSON.stringify(result), /UNTRUSTED|Ágnes|private-|szülő/);
  const rejected = new Blob([(await evidence.text()).replace('approve', 'reject')]);
  assert.deepEqual(await inspectPublication(candidate, rejected, create), { status: 'invalidEvidence' });
  project.updatedAt = '2026-12-23T12:00:00Z';
  assert.deepEqual(await inspectPublication(candidate, evidence, create), { status: 'differentSource' });
});

test('SPEC-360: metadata comparisons preserve keyword order, respect byte limits and never restore consent', async () => {
  const project = { ...graphFixture(), keywords: ['egy', 'kettő'], language: 'hu' };
  const create = () => graphPublicationSource(project), meta = () => graphMetadataPublicationSource(project);
  const { output, evidence } = await savedPair(meta(), { kind: 'metadata', fields: ['language', 'keywords'] });
  const file = JSON.parse(await output.text());
  file.metadata = { keywords: ['kettő', 'egy'], title: 'UNTRUSTED' };
  const check = (extra: string) => inspectPublication(new Blob([JSON.stringify(file), extra]), evidence, create, meta);
  assert.deepEqual(await check(''), { status: 'differentOutput', difference: {
    kind: 'metadata', added: ['title'], removed: ['language'], modified: ['keywords'] } });
  assert.deepEqual(await check(' '.repeat(65536)), { status: 'differentOutput', difference: { kind: 'structure' } });
});

test('SPEC-360: graph diagnostics count all changes but bound the public positions', async () => {
  const source = graphPublicationSource(graphFixture());
  const baseline = JSON.parse((await previewPublication(source, graphSelection)).outputText);
  baseline.projection.nodes = Array.from({ length: 14 }, (_, i) => ({ id: 'n' + (i + 1), kind: 'person' }));
  const before = JSON.stringify(baseline);
  for (const node of baseline.projection.nodes) node.label = 'UNTRUSTED';
  const inspect = () => recordDifference(before, Buffer.from(JSON.stringify(baseline)));
  const report = inspect();
  assert.ok(report.kind === 'graph');
  assert.equal(report.nodes.changed, 14);
  assert.equal(report.nodes.positions.length, 10);
  baseline.projection.nodes = Array.from({ length: 1001 }, (_, i) => ({ id: 'n' + (i + 1), kind: 'person' }));
  assert.deepEqual(inspect(), { kind: 'structure' });
});

test('SPEC-360: private fingerprints agree with the reference reviewer for all eight exact UTF-8 sources', async () => {
  const files = [];
  for (const { evidence } of await syntheticPublicationPairs()) {
    const { sourceText } = JSON.parse(evidence);
    const file = await privateSourceFingerprint({ sourceText });
    assert.deepEqual(JSON.parse(file), { format: 'omi-private-source-fingerprint', version: '0.1.0',
      sourceBytes: Buffer.byteLength(sourceText), sourceSha256: hash(sourceText) });
    assert.ok(Buffer.byteLength(file) <= 256);
    assert.doesNotMatch(file, /WITHHELD|synthetic|Őrmező|projectId|decision|approval|selection/i);
    files.push(file);
  }
  assert.equal(files[0], files[1]);
  assert.equal(hash(JSON.stringify(files)), '09ccf477cffbeae0fa03178fa4087068efbf9faf684e00decc60bc1fa73f556f');
  await assert.rejects(() => privateSourceFingerprint({ sourceText: '' }));
  await assert.rejects(() => privateSourceFingerprint({ sourceText: 'á'.repeat(4 * 1024 * 1024 + 1) }));
});

test('SPEC-360: a fingerprint is independent of selection but requires the correct live source', async () => {
  const project = graphFixture(), resource = () => graphPublicationSource(project);
  const metadata = () => graphMetadataPublicationSource(project);
  const graph = bindPublicationSource(resource()), meta = bindPublicationSource(metadata());
  const original = await privateSourceFingerprint(graph(resource));
  assert.equal(await privateSourceFingerprint(meta(resource, metadata)), original);
  assert.throws(() => meta(resource));
  assert.throws(() => graph(metadata));
  const preview = await previewPublication(resource(), graphSelection);
  assert.equal(JSON.parse(original).sourceSha256, preview.sourceSha256);
  assert.equal(await privateSourceFingerprint(graph(resource)), original);
  const changed = resource();
  assert.ok(changed.kind === 'graph');
  assert.throws(() => graph(() => ({ ...changed, resource: { ...changed.resource, resourceId: 'other' } })));
  const extension = project.resources.at(-1)!;
  extension.inline = { secret: 'REPLACED PRIVATE RESOURCE' };
  assert.throws(() => graph(resource));
  assert.throws(() => meta(resource, metadata));
  assert.notEqual(await privateSourceFingerprint(resource()), original);
  assert.equal((await previewPublication(resource(), graphSelection)).outputText, preview.outputText);
});

test('SPEC-360: mechanics cases and live code results rebuild before fingerprint delivery', async () => {
  const project = mechanicsFixture(), calculate = () => mechanicsPublicationSource(project);
  const source = calculate(), rebuild = bindPublicationSource(source);
  assert.equal(await privateSourceFingerprint(rebuild(calculate)), await privateSourceFingerprint(source));
  assert.throws(() => rebuild(() => mechanicsMetadataPublicationSource(project)));
  const result = { kind: 'table' as const, headerRows: 1, cells: structuredClone(codeCells) };
  const create = (recorded?: string) => codePublicationSource(result, 'run', recorded);
  const run = create(JSON.stringify({ createdAt: new Date(now).toISOString() })), refresh = bindPublicationSource(run);
  assert.equal(await privateSourceFingerprint(refresh(create)), await privateSourceFingerprint(run));
  assert.throws(() => refresh(recorded => codePublicationSource(result, 'different', recorded)));
  result.cells[2][2] = 'changed omitted cell';
  assert.throws(() => refresh(create));
});

test('SPEC-360: a standalone fingerprint check accepts the exact source without a selection or approval', async () => {
  const project = graphFixture(), mechanics = mechanicsFixture();
  const providers = [
    () => graphPublicationSource(project), () => graphMetadataPublicationSource(project),
    () => mechanicsPublicationSource(mechanics), () => mechanicsMetadataPublicationSource(mechanics),
  ];
  for (const create of providers) {
    const text = await privateSourceFingerprint(create());
    const file = new Blob([text]);
    assert.equal(await checkSourceFingerprint(file, create), 'fingerprintMatch');
    for (const invalid of ['', text + '\n', '\ufeff' + text, JSON.stringify({ ...JSON.parse(text), extra: 'PRIVATE' }),
      '{"version":"0.1.0",' + text.slice(1), ' '.repeat(256), new Uint8Array([255])]) {
      assert.equal(await checkSourceFingerprint(new Blob([invalid]), create), 'fingerprintMismatch');
    }
  }
  const graph = providers[0];
  const saved = new Blob([await privateSourceFingerprint(graph())]);
  project.resources.at(-1)!.inline = { secret: 'REPLACED PRIVATE RESOURCE' };
  assert.equal(await checkSourceFingerprint(saved, graph), 'fingerprintMismatch');
});

test('SPEC-360: requesting a third file preserves the pair checks and requires an exact fingerprint for reuse', async () => {
  const project = graphFixture(), mechanics = mechanicsFixture();
  const graph = () => graphPublicationSource(project);
  const meta = () => graphMetadataPublicationSource(project);
  const code = (time?: string) => codePublicationSource({ kind: 'chart', chartType: 'line', cells: codeCells }, 'run', time);
  const cases: [PublicationSource, (recorded?: string) => PublicationSource, PublicationSelection][] = [
    [graph(), graph, graphSelection],
    [meta(), graph, { kind: 'metadata', fields: ['title'] }],
    [mechanicsPublicationSource(mechanics), () => mechanicsPublicationSource(mechanics), codeSlice],
    [code(), code, codeSlice],
  ];
  for (const [source, create, selection] of cases) {
    const { output, evidence } = await savedPair(source, selection);
    const file = new Blob([await privateSourceFingerprint(source)]);
    const report = await inspectPublication(output, evidence, create, meta, file);
    assert.ok(report.status === 'match');
    assert.equal(report.reopen(create, meta).source.sourceText, source.sourceText);
    assert.deepEqual(await inspectPublication(output, evidence, create, meta, new Blob([file, '\n'])),
      { status: 'fingerprintMismatch', reason: 'NONCANONICAL_FINGERPRINT' });
    assert.equal(await verifyPublication(output, evidence, create, meta, new Blob()), 'fingerprintMismatch');
    assert.equal(await verifyPublication(output, evidence, create, meta), 'match');
    assert.equal(await verifyPublication(new Blob([output, ' ']), evidence, create, meta, file), 'differentOutput');
    assert.equal(await verifyPublication(output, new Blob(['{}']), create, meta, file), 'invalidEvidence');
  }
});

test('SPEC-360: failed reads, oversized files and workspace edits during fingerprint checks cannot produce a match', async () => {
  const project = graphFixture(), create = () => graphPublicationSource(project);
  const { output, evidence } = await savedPair(create(), graphSelection);
  const text = await privateSourceFingerprint(create());
  let reads = 0;
  class Unreadable extends Blob {
    override async arrayBuffer(): Promise<ArrayBuffer> { reads++; throw Error('private path'); }
  }
  const oversized = new Unreadable([' '.repeat(257)]);
  assert.equal(await checkSourceFingerprint(oversized, create), 'fingerprintTooLarge');
  assert.equal(await verifyPublication(output, evidence, create, undefined, oversized), 'fingerprintTooLarge');
  assert.equal(reads, 0);
  const unreadable = new Unreadable([text]);
  assert.equal(await checkSourceFingerprint(unreadable, create), 'fingerprintUnreadable');
  assert.deepEqual(await inspectPublication(output, evidence, create, undefined, unreadable), { status: 'fingerprintUnreadable' });
  assert.equal(reads, 2);
  class ChangedDuringRead extends Blob {
    override async arrayBuffer() {
      project.resources.at(-1)!.inline = { secret: 'REPLACED PRIVATE RESOURCE' };
      return super.arrayBuffer();
    }
  }
  const changing = new ChangedDuringRead([text]);
  assert.equal(await checkSourceFingerprint(changing, create), 'recheckFailed');
  project.resources.at(-1)!.inline = { secret: 'SYNTHETIC PRIVATE RESOURCE' };
  assert.deepEqual(await inspectPublication(output, evidence, create, undefined, changing), { status: 'differentSource' });
});

test('SPEC-360: shared mismatch reasons never expose file data or allow reuse', async () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/fingerprint-mismatches.json', import.meta.url), 'utf8'));
  assert.equal(hash(JSON.stringify(cases)), '84f8d49027f48f49324133d1e8e7c04dcf4025ec9718cff0984dd4739ef7a7db');
  const pair = (await syntheticPublicationPairs()).find(item => item.name === 'graph')!;
  const project = JSON.parse(JSON.parse(pair.evidence).sourceText);
  const create = () => graphPublicationSource(project);
  const output = new Blob([pair.output]), evidence = new Blob([pair.evidence]);
  for (const { name, file, reason } of cases) {
    const fingerprint = new Blob([file]);
    const expected = { status: 'fingerprintMismatch', reason };
    assert.deepEqual(await inspectSourceFingerprint(fingerprint, create), expected, name);
    assert.deepEqual(await inspectPublication(output, evidence, create, undefined, fingerprint), expected, name);
    assert.equal(await checkSourceFingerprint(fingerprint, create), 'fingerprintMismatch');
    assert.equal(await verifyPublication(output, evidence, create, undefined, fingerprint), 'fingerprintMismatch');
  }
  const invalid = new Blob([new Uint8Array([255])]);
  assert.deepEqual(await inspectSourceFingerprint(invalid, create),
    { status: 'fingerprintMismatch', reason: 'INVALID_FINGERPRINT' });
  assert.equal((await inspectPublication(new Blob([output, ' ']), evidence, create, undefined, invalid)).status, 'differentOutput');
});

test('SPEC-360: a workspace change during a failed comparison takes precedence over the file diagnosis', async () => {
  const project = graphFixture(), create = () => graphPublicationSource(project);
  const { output, evidence } = await savedPair(create(), graphSelection);
  class ChangedDuringRead extends Blob {
    override async arrayBuffer() {
      project.title += ' edited';
      return super.arrayBuffer();
    }
  }
  const file = new ChangedDuringRead(['WITHHELD']);
  assert.deepEqual(await inspectPublication(output, evidence, create, undefined, file), { status: 'differentSource' });
  assert.deepEqual(await inspectSourceFingerprint(file, create), { status: 'recheckFailed' });
});

test('SPEC-360: shared project edits retain a failed source check and report only the impact on the selected data', async () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/source-impact.json', import.meta.url), 'utf8'));
  const pairs = await syntheticPublicationPairs();
  for (const sample of cases) for (const kind of ['graph', 'metadata']) {
    const pair = pairs.find(item => item.name === kind)!;
    const project = JSON.parse(JSON.parse(pair.evidence).sourceText);
    const resource = project.resources[0], data = resource.inline, node = data.nodes[0];
    switch (sample.edit) {
      case 'private-note': node.notes = 'REVISED PRIVATE'; break;
      case 'timestamp': project.updatedAt = '2026-12-23T12:00:00.000Z'; break;
      case 'unselected-description': project.description = 'WITHHELD'; break;
      case 'selected-label': node.label = 'PRIVATE LABEL'; break;
      case 'selected-title': project.title = data.title = 'PRIVATE TITLE'; break;
      case 'title-and-label': project.title = data.title = node.label = 'PRIVATE'; break;
      case 'new-resource-id': resource.resourceId = 'synthetic-replacement'; break;
      case 'new-record-id': node.id = 'synthetic-replacement'; break;
      case 'unsafe-label': node.label = 'https://private.invalid'; break;
      case 'unsafe-title': project.title = data.title = 'https://private.invalid'; break;
      default: assert.fail('unknown synthetic edit');
    }
    const before = JSON.stringify(project);
    const output = new Blob([pair.output]), evidence = new Blob([pair.evidence]);
    const create = () => graphPublicationSource(project), metadata = () => graphMetadataPublicationSource(project);
    const result = await inspectPublication(output, evidence, create, metadata);
    assert.ok(result.status === 'differentSource' && result.impact, sample.edit);
    assert.equal(result.impact.kind, sample[kind], sample.edit);
    assert.ok(!('reopen' in result));
    if (result.impact.kind === 'metadata') assert.deepEqual(result.impact.modified, ['title']);
    if (result.impact.kind === 'graph')
      assert.deepEqual(result.impact.nodes.positions, [{ position: 1, fields: ['labelChanged'] }]);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE|WITHHELD|synthetic|Őrmező|[a-f0-9]{64}/u);
    assert.equal(JSON.stringify(project), before);
    assert.deepEqual(await inspectPublication(output, evidence, create, metadata, new Blob(['invalid'])), { status: 'differentSource' });
  }
});

test('SPEC-360: an omitted label and source reordering do not obscure a relationship change', async () => {
  const project = graphFixture(), create = () => graphPublicationSource(project);
  const { output, evidence } = await savedPair(create(), graphSelection);
  const check = () => inspectPublication(output, evidence, create);
  const source = create();
  assert.ok(source.kind === 'graph');
  project.resources[0].inline = source.graph;
  source.graph.nodes[1].label = 'REVISED PRIVATE';
  source.graph.nodes.reverse();
  source.graph.edges[0].label = 'WITHHELD';
  assert.deepEqual(await check(), { status: 'differentSource', impact: { kind: 'unchanged' } });
  source.graph.edges[0].certainty = 'documented';
  const changed = await check();
  assert.ok(changed.status === 'differentSource' && changed.impact?.kind === 'graph');
  assert.deepEqual(changed.impact.edges.positions, [{ position: 1, fields: ['certainty'] }]);
  assert.equal(changed.impact.nodes.changed, 0);
  source.graph.edges[0].from = 'private-person-3';
  assert.deepEqual(await check(), { status: 'differentSource', impact: { kind: 'unavailable' } });
});

test('SPEC-360: selected mechanics metadata can be compared without evaluating results', async () => {
  const project = mechanicsFixture(), meta = () => mechanicsMetadataPublicationSource(project);
  const { output, evidence } = await savedPair(meta(), { kind: 'metadata', fields: ['title'] });
  project.title = 'REVISED PRIVATE';
  const report = await inspectPublication(output, evidence, () => assert.fail('unexpected calculator'), meta);
  assert.deepEqual(report, { status: 'differentSource', impact: { kind: 'metadata', added: [], removed: [], modified: ['title'] } });
});

test('SPEC-360: no impact report for a bad pair, different project or concurrent workspace edit', async () => {
  const project = graphFixture(), create = () => graphPublicationSource(project);
  const { output, evidence, record } = await savedPair(create(), graphSelection);
  project.updatedAt = '2026-12-23T12:00:00Z';
  const noReport = { status: 'differentSource' };
  const { sourceText, decisionText } = JSON.parse(record);
  const amend = (change: object) => new Blob([privateEvidenceText(sourceText,
    JSON.stringify({ ...JSON.parse(decisionText), ...change }, null, 2))]);
  assert.deepEqual(await inspectPublication(output, amend({ sourceSha256: '0'.repeat(64) }), create), noReport);
  assert.deepEqual(await inspectPublication(new Blob([output, ' ']), evidence, create), noReport);
  const rejected = amend({ disposition: 'reject' });
  assert.deepEqual(await inspectPublication(output, rejected, create), { status: 'invalidEvidence' });
  class UpdatingOutput extends Blob {
    override async arrayBuffer() {
      project.updatedAt = '2026-12-23T12:01:00Z';
      return super.arrayBuffer();
    }
  }
  assert.deepEqual(await inspectPublication(new UpdatingOutput([output]), evidence, create), noReport);
  assert.deepEqual(await inspectPublication(output, evidence, () => ({ ...create(), projectId: 'other' })), noReport);
});

test('SPEC-360: shared result edits compare recorded positions without labels, key access or approval', async () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/result-source-impact.json', import.meta.url), 'utf8'));
  const pairs = await syntheticPublicationPairs();
  for (const sample of cases) {
    const pair = pairs.find(item => item.name === sample.pair)!;
    const cells = [['Place', 'X', 'Y', 'Notes'], ['A', '1,25', '3', 'WITHHELD'], ['B', '002.00', '4', 'WITHHELD']];
    for (const [r, c, value] of sample.edits) cells[r][c] = value;
    if (sample.removeLast) cells.pop();
    const create = (recorded?: string) => codePublicationSource(sample.pair === 'table'
      ? { kind: 'table', headerRows: 1, cells }
      : { kind: 'chart', chartType: sample.chartType ?? sample.pair, cells }, 'synthetic-run', recorded);
    const output = new Blob([pair.output]), evidence = new Blob([pair.evidence]);
    const report = await inspectPublication(output, evidence, create);
    assert.ok(report.status === 'differentSource' && report.impact && !('reopen' in report));
    assert.equal(report.impact.kind, sample.kind, sample.pair);
    if (report.impact.kind === 'matrix') {
      const expected = (sample.positions ?? []).map(([row, column]: number[]) => ({ row: row + 1, column: column + 1 }));
      assert.deepEqual(report.impact.positions, expected);
      assert.equal(report.impact.changedCells, expected.length);
      assert.deepEqual(report.impact.headings, (sample.headings ?? []).map((column: number) => column + 1));
      assert.equal(report.impact.chartTypeChanged, !!sample.chartTypeChanged);
      assert.ok(!('byKey' in report.impact));
      for (const locale of ['hu', 'en', 'de']) {
        const html = renderToStaticMarkup(createElement(DifferenceSummary, { t: publicationCopy(locale), difference: report.impact }));
        assert.doesNotMatch(html, /PRIVATE|WITHHELD|synthetic|Place|002\.00|1,25/);
      }
    }
    assert.doesNotMatch(JSON.stringify(report), /PRIVATE|WITHHELD|synthetic|Place|002\.00|1,25/);
    assert.deepEqual(await inspectPublication(output, evidence, create, undefined, new Blob(['{}'])), { status: 'differentSource' });
  }
});

test('SPEC-360: mechanics impact detects recalculated cells only within the same case', async () => {
  const study = example('space', 'case-1', 'First');
  const other = example('space', 'case-2', 'Second');
  let selected = study.id;
  const create = () => mechanicsPublicationSource(createMechanicsProject({ selected, cases: [study, other] }, 'mechanics', 'Example', now));
  const { output, evidence } = await savedPair(create(), codeSlice);
  const check = () => inspectPublication(output, evidence, create);
  study.source = 'PRIVATE EDIT';
  assert.deepEqual(await check(), { status: 'differentSource', impact: { kind: 'unchanged' } });
  study.tables[1][0][4] = '-12';
  const changed = await check();
  assert.ok(changed.status === 'differentSource' && changed.impact?.kind === 'matrix');
  assert.deepEqual(changed.impact.positions, [{ row: 1, column: 2 }]);
  selected = other.id;
  assert.deepEqual(await check(), { status: 'differentSource' });
});

test('SPEC-360: result impact bounds cell details and rejects altered pairs, run changes and concurrent edits', async () => {
  const cells = [['Key', 'Value'], ...Array.from({ length: 12 }, (_, i) => [String(i), '10'])];
  let run = 'original run';
  const create = (recorded?: string) => codePublicationSource({ kind: 'table', headerRows: 1, cells }, run, recorded);
  const selection = { ...codeSlice, rows: cells.slice(1).map((_, i) => 'row-' + (i + 1)) };
  const { output, evidence, record } = await savedPair(create(), selection);
  cells.slice(1).forEach(row => { row[1] = 'PRIVATE'; });
  const result = await inspectPublication(output, evidence, create);
  assert.ok(result.status === 'differentSource' && result.impact?.kind === 'matrix');
  assert.equal(result.impact.changedCells, 12);
  assert.equal(result.impact.positions.length, 10);
  assert.deepEqual(result.impact.positions[9], { row: 10, column: 2 });
  const noReport = { status: 'differentSource' };
  assert.deepEqual(await inspectPublication(new Blob([output, ' ']), evidence, create), noReport);
  assert.deepEqual(await inspectPublication(output, new Blob([record.replace('approve', 'reject')]), create),
    { status: 'invalidEvidence' });
  class UpdatingOutput extends Blob {
    override async arrayBuffer() {
      cells[1][1] = 'ANOTHER EDIT';
      return super.arrayBuffer();
    }
  }
  assert.deepEqual(await inspectPublication(new UpdatingOutput([output]), evidence, create), noReport);
  run = 'different run';
  assert.deepEqual(await inspectPublication(output, evidence, create), noReport);
});

test('SPEC-360: full private snapshots preserve the live pre-approval bytes in all eight profiles', async () => {
  const sources = new Map<string, Uint8Array>();
  const pairs = await syntheticPublicationPairs((name, source) => sources.set(name, privateReviewSource(source)));
  assert.equal(sources.size, 8);
  for (const { name, evidence } of pairs) {
    const bytes = sources.get(name)!;
    assert.deepEqual(Buffer.from(bytes), Buffer.from(JSON.parse(evidence).sourceText, 'utf8'));
    const snapshot = JSON.parse(new TextDecoder().decode(bytes));
    assert.equal(snapshot.format, 'omi-research-project');
    assert.ok(!('decisionText' in snapshot));
    assert.ok(!('approvalGranted' in snapshot));
  }
  assert.throws(() => privateReviewSource({ sourceText: '' }));
  assert.throws(() => privateReviewSource({ sourceText: 'ű'.repeat(4 * 1024 * 1024 + 1) }));
});

test('SPEC-360: exporting a private source does not reuse a stale workspace or expose mutable bytes', () => {
  const project = graphFixture();
  const live = () => graphPublicationSource(project);
  const rebuild = bindPublicationSource(live());
  const snapshot = () => privateReviewSource(rebuild(live));
  const first = snapshot();
  assert.match(new TextDecoder().decode(first), /SYNTHETIC PRIVATE NOTE/);
  first.fill(0);
  assert.deepEqual(Buffer.from(snapshot()), Buffer.from(live().sourceText));
  project.title = 'Another revision';
  assert.throws(snapshot);
});

test('SPEC-350/360: row-order-v1 checks selected tuples without restoring consent', async () => {
  const fixture = readFileSync(new URL('./fixtures/row-order-v1.json', import.meta.url));
  const cases = JSON.parse(fixture.toString());
  assert.equal(cases.length, 10);
  const pairs = await syntheticPublicationPairs();
  const external = process.env.OMI_COMPARE_ROW_ORDER === '1';
  const reader = external ? await import(new URL('../../omi/scripts/review-studio-publication.mjs', import.meta.url).href) : undefined;
  if (external) assert.deepEqual(fixture,
    readFileSync(new URL('../../omi/tests/project-publication/row-order-v1.json', import.meta.url)));
  for (const sample of cases) {
    const pair = pairs.find(p => p.name === sample.pair)!;
    const cells = [['Place', 'X', 'Y', 'Notes'], ['B', '002.00', '4', 'WITHHELD'], ['A', '1,25', '3', 'WITHHELD']];
    for (const [r, c, value] of sample.edits) cells[r][c] = value;
    const create = (recorded?: string) => codePublicationSource(sample.pair === 'table'
      ? { kind: 'table', headerRows: 1, cells }
      : { kind: 'chart', chartType: sample.chartType ?? sample.pair, cells }, 'synthetic-run', recorded);
    const report = await inspectPublication(new Blob([pair.output]), new Blob([pair.evidence]), create);
    assert.ok(report.status === 'differentSource' && report.impact?.kind === 'matrix' && !('reopen' in report));
    const impact = report.impact;
    assert.equal(impact.rowOrderOnly, sample.orderOnly ? true : undefined);
    assert.ok(impact.changedCells > 0 && !('byKey' in impact));
    if (reader) {
      const current = privateReviewSource(create(JSON.parse(pair.evidence).sourceText));
      const result = reader.compareStudioSourceImpact(Buffer.from(pair.output), Buffer.from(pair.evidence), current);
      assert.deepEqual(result, { outcome: 'compared-within-scope', code: 'SOURCE_IMPACT', sourceChanged: true,
        approvalGranted: false, impact: { kind: 'matrix', chartTypeChanged: impact.chartTypeChanged,
          headings: impact.headings.map(c => c - 1), changedCells: impact.changedCells,
          positions: impact.positions.map(({ row, column }) => ({ row: row - 1, column: column - 1 })),
          ...(sample.orderOnly ? { rowOrderOnly: true } : {}) } });
    }
    for (const locale of ['hu', 'en', 'de']) {
      const t = publicationCopy(locale);
      const html = renderToStaticMarkup(createElement(DifferenceSummary, { t, difference: impact }));
      assert.equal(html.includes(t.rowOrderOnly), sample.orderOnly);
      assert.equal(html.includes('<details>'), sample.orderOnly);
      assert.doesNotMatch(html + JSON.stringify(report), /PRIVATE|WITHHELD|synthetic|Place|002\.00|1,25/);
    }
  }
});

test('SPEC-360: row order preserves duplicate counts and exact numeric tokens', () => {
  const before = { kind: 'result-table' as const, columns: [{ label: 'Count', unit: '' }],
    rows: [[1], [1], [2], [null]] };
  const changed = (rows: string) => {
    const file = JSON.stringify({ format: 'omi-public-project-resource', version: '0.1.0',
      projection: { ...before, rows: 'ROWS' } }).replace('"ROWS"', rows);
    const diff = outputDifference(before, new TextEncoder().encode(file), { rows: 10, columns: 2 }, 'impact');
    assert.ok(diff.kind === 'matrix');
    return diff.rowOrderOnly;
  };
  assert.equal(changed('[[null],[2],[1],[1]]'), true);
  for (const rows of ['[[null],[2],[1],[2]]', '[[null],[2],[1]]', '[[null],[2],[1.0],[1]]',
    '[[null],[2],["1"],[1]]', '[[null],[2],[1.00000000000000001],[1]]']) assert.equal(changed(rows), undefined);
});
