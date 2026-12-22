import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createGraphWorkspace, newGraphNode, newGraphEdge } from '../src/modules/genealogy/model.ts';
import { createResearchProjectFile } from '../src/modules/genealogy/projectFile.ts';
import { createMechanicsProject } from '../src/modules/mechanics/project.ts';
import { example, presets } from '../src/modules/mechanics/model.ts';
import {
  verifyPublication, privateEvidenceText, evidenceLimit, type PublicationSelection, type PublicationSource,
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
    new Blob([record.replace('{', '{"version":"0.1.0",')]), new Blob([record.replace('{', '{"extra":true,')]),
    new Blob([record.replace('0.1.0', '0.2.0')]), new Blob([Uint8Array.of(255)]), new Blob(['\ufeff', evidence]),
    new Blob([privateEvidenceText(resource().sourceText, approved.decisionText.replace('{', '{"audience":"public",'))]),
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
