// OMI-SPEC-360 · Three-way review of the genealogy module’s research project.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createGraphWorkspace, newGraphNode, newGraphEdge, type GraphWorkspace } from '../src/modules/genealogy/model.ts';
import { createResearchProjectFile, researchProjectGraph } from '../src/modules/genealogy/projectFile.ts';
import { reviewGraphMerge } from '../src/modules/genealogy/mergeResearchGraph.ts';

function versions(setup: (g: GraphWorkspace) => void = () => {}) {
  const workspace = createGraphWorkspace();
  workspace.nodes = ['a', 'b', 'c'].map(id => ({ ...newGraphNode(id), label: id }));
  setup(workspace);
  const base = createResearchProjectFile(workspace, '2026-12-01T10:00:00Z');
  base.resources.push({ resourceId: 'urn:other', resourceType: 'org.omi.other', schemaVersion: '1',
    mediaType: 'application/json', inline: { retained: 'yes' } });
  const a = structuredClone(base), b = structuredClone(base);
  a.updatedAt = '2026-12-02T10:00:00Z';
  b.updatedAt = '2026-12-02T10:01:00Z';
  return { base, a, b, local: a.resources[0].inline as GraphWorkspace, remote: b.resources[0].inline as GraphWorkspace };
}

test('independent edits combine while choices stay provisional, including shifted names and source deletions', () => {
  const { base, a, b, local, remote } = versions(g => Object.assign(g.nodes[0],
    { alternateNames: ['A', 'B', 'C'], source: 'I\r\nII\r\nIII' }));
  Object.assign(local.nodes[0], { alternateNames: ['X', 'A', 'Anna', 'C'], source: 'I\r\nII\r\nIV', birthPlace: 'Pest' });
  Object.assign(remote.nodes[0], { alternateNames: ['A', 'Anita', 'C'], source: 'I\r\nII', notes: 'Memo' });
  const originals = structuredClone([base, a, b]);
  assert.deepEqual(reviewGraphMerge(base, a, b).conflicts[0].path, ['source']);
  const initial = reviewGraphMerge(base, a, b, [], true);
  assert.deepEqual(initial.conflicts.map(c => c.path), [['source', '2'], ['alternateNames', '1']]);
  assert.equal(initial.conflicts[1].local, 'Anna');
  assert.equal(initial.conflicts[0].remote, undefined);
  assert.equal(initial.complete, false);
  assert.deepEqual(initial.changes.find(c => c.path[0] === 'alternateNames')?.result, ['X', 'A', 'Anita', 'C']);
  assert.equal(reviewGraphMerge(base, a, b, ['local', null], true).complete, false);
  assert.equal(reviewGraphMerge(base, a, b, ['local', 'local', 'remote'], true).complete, false);
  const result = reviewGraphMerge(base, a, b, ['remote', 'local'], true);
  assert.equal(result.complete, true);
  const node = researchProjectGraph(result.preview!).nodes[0];
  assert.deepEqual(node.alternateNames, ['X', 'A', 'Anna', 'C']);
  assert.equal(node.source, 'I\r\nII');
  assert.equal(node.birthPlace, 'Pest');
  assert.equal(node.notes, 'Memo');
  assert.deepEqual(result.preview!.resources[1], base.resources[1]);
  assert.deepEqual([base, a, b], originals);
});

test('same-gap additions retain both orders and ambiguous alignment falls back to one field decision', () => {
  const { base, a, b, local, remote } = versions(g => { g.nodes[0].alternateNames = ['A', 'B']; });
  local.nodes[0].alternateNames = ['A', 'D', 'E', 'B'];
  remote.nodes[0].alternateNames = ['A', 'C', 'D', 'B'];
  const automatic = reviewGraphMerge(base, a, b);
  assert.equal(automatic.complete, true);
  assert.deepEqual(automatic.changes[0].result, ['A', 'C', 'D', 'E', 'B']);
  remote.nodes[0].alternateNames = ['A', 'E', 'D', 'B'];
  assert.deepEqual(reviewGraphMerge(base, a, b).conflicts[0].path, ['alternateNames']);
});

test('group relation identity and Gephi attribute type, keep independent visual keys and same-named imports', () => {
  const { base, a, b, local, remote } = versions(g => {
    g.edges = [newGraphEdge('e', 'a', 'b', 'correspondence')];
    g.nodes[0].gephi = { attributes: { year: '1652' }, attributeTypes: { year: 'int' } };
  });
  local.edges[0].from = 'c';
  remote.edges[0].to = 'c';
  local.nodes[0].gephi = { attributes: { year: '1654' }, attributeTypes: { year: 'int' }, visual: { x: '1' } };
  remote.nodes[0].gephi = { attributes: { year: '1652' }, attributeTypes: { year: 'double' }, visual: { y: '2' } };
  local.imports = [{ id: 'a', originalText: 'A', format: 'graphml', fileName: 'same.graphml' }];
  remote.imports = [{ id: 'b', originalText: 'B', format: 'graphml', fileName: 'same.graphml' }];
  const result = reviewGraphMerge(base, a, b, ['local', 'remote']);
  assert.equal(result.complete, true);
  assert.deepEqual(result.conflicts[0].path, ['gephi', 'attributes', 'year']);
  const merged = researchProjectGraph(result.preview!);
  assert.deepEqual(merged.nodes[0].gephi, { attributes: { year: '1654' }, attributeTypes: { year: 'int' }, visual: { x: '1', y: '2' } });
  assert.equal(merged.edges[0].from, 'a');
  assert.equal(merged.edges[0].to, 'c');
  assert.deepEqual(merged.imports, [...local.imports, ...remote.imports]);
});

test('deletion choice cannot orphan a link and can be revised', () => {
  const { base, a, b, local, remote } = versions();
  local.nodes.shift();
  remote.nodes[0].notes = 'Keep';
  remote.edges = [newGraphEdge('e', 'a', 'b', 'parent')];
  const rejected = reviewGraphMerge(base, a, b, ['local']);
  assert.equal(rejected.problem, 'invalid');
  assert.equal(rejected.preview, undefined);
  assert.equal(rejected.conflicts.length, 1);
  assert.equal(reviewGraphMerge(base, a, b, ['remote']).complete, true);
});

test('reject cycles, duplicate relationships, collisions, reordered records and unrelated project edits', () => {
  const { base, a, b, local, remote } = versions();
  local.edges = [newGraphEdge('e', 'a', 'b', 'parent')];
  remote.edges = [newGraphEdge('f', 'b', 'a', 'parent')];
  assert.equal(reviewGraphMerge(base, a, b).problem, 'invalid');
  remote.edges = [newGraphEdge('f', 'a', 'b', 'parent')];
  assert.equal(reviewGraphMerge(base, a, b).problem, 'invalid');
  remote.edges = [newGraphEdge('e', 'a', 'c', 'parent')];
  assert.equal(reviewGraphMerge(base, a, b).problem, 'incompatible');
  remote.edges = [];
  local.nodes.reverse();
  assert.equal(reviewGraphMerge(base, a, b).problem, 'incompatible');
  local.nodes.reverse();
  a.resources[1].inline = { other: true };
  assert.equal(reviewGraphMerge(base, a, b).problem, 'incompatible');
});

test('retaining the cloud record does not synthesize a newer timestamp or reshuffle its fields', () => {
  const { base, a, b, local, remote } = versions(g => {
    g.edges = [newGraphEdge('e', 'a', 'b', 'parent')];
  });
  a.updatedAt = '2026-12-03T10:00:00Z';
  local.edges[0].notes = 'Local';
  remote.edges[0].notes = 'Cloud';
  const review = reviewGraphMerge(base, a, b, ['remote']);
  assert.equal(review.complete, true);
  assert.deepEqual(review.preview, b);
});
