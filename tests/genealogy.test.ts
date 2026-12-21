// OMI-SPEC-360 · Three-way review of the genealogy module’s research project.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { type Decisions, groupDecisions, takeGroup, loadDecisionGroup, compareDecisions, takeDecisions, currentChoices, decide, emptyDecisions, loadDecisions, saveDecisions, travel, checkpointLimits } from '../src/modules/genealogy/graphMergeCheckpoint.ts';
import { comparisonCopy, previousAnswers, recoverDecisions } from '../src/modules/genealogy/refreshGraphReview.ts';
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

// Fixed inputs for the reference file generated by OMI #411. Studio's project
// export writes two spaces per level without a trailing line break.
function checkpointComparison() {
  const { base, a, b, local, remote } = versions(g => {
    g.projectId = 'urn:example:checkpoint';
    g.title = 'Levelezés';
    Object.assign(g.nodes[0], { alternateNames: ['A', 'B', 'C'], source: 'I\nII\nIII' });
    g.nodes[1].gephi = { attributes: { year: '1652' }, attributeTypes: { year: 'int' } };
  });
  for (const project of [base, a, b]) project.resources[0].resourceId = 'urn:example:graph';
  Object.assign(local.nodes[0], { alternateNames: ['A', 'Anna', 'C'], source: 'I\nIII' });
  Object.assign(remote.nodes[0], { alternateNames: ['A', 'Anita', 'C'], source: 'I\nX\nIII' });
  local.nodes[1].gephi!.attributes!.year = '1654';
  remote.nodes[1].gephi!.attributeTypes!.year = 'double';
  local.nodes.pop();
  remote.nodes[2].notes = 'Keep this private';
  const conflicts = reviewGraphMerge(base, a, b, [], true).conflicts;
  return { base, local: a, remote: b, sourceLines: true, conflicts };
}

const reference = () => readFileSync(new URL('./fixtures/graph-review-checkpoint.json', import.meta.url));
test('SPEC-360 restores a reference checkpoint by stable conflict identity including reset and redo', async () => {
  const ctx = checkpointComparison();
  const bytes = reference();
  assert.equal(ctx.conflicts.length, 4);
  const loaded = await loadDecisions(ctx, bytes);
  assert.deepEqual(currentChoices(loaded), ['local', null, 'remote', null]);
  assert.equal(loaded.cursor, 1);
  assert.deepEqual(currentChoices(travel(loaded, false)), [null, null, null, null]);
  assert.deepEqual(currentChoices(travel(loaded, true)), ['local', null, null, null]);
  assert.equal(await saveDecisions(ctx, loaded), bytes.toString());
  const reordered = { ...ctx, conflicts: ctx.conflicts.toReversed() };
  const reverse = await loadDecisions(reordered, bytes);
  assert.deepEqual(currentChoices(reverse), [null, 'remote', null, 'local']);
  assert.equal(reverse.cursor, 2);
  assert.deepEqual(await loadDecisions(ctx, Buffer.from(await saveDecisions(reordered, reverse))), loaded);
  const branch = decide(loaded, 4, 'local');
  assert.equal(travel(branch, false), branch);
  assert.deepEqual(currentChoices(branch), ['local', 'local', 'remote', null]);
  assert.doesNotMatch(await saveDecisions(ctx, branch), /Keep this private|Anna|Levelezés|year|urn:example/);
});

test('reject other versions, source settings, corruption, duplicate JSON members and invalid histories', async () => {
  const ctx = checkpointComparison();
  const bytes = reference();
  const text = bytes.toString();
  await assert.rejects(loadDecisions({ ...ctx, sourceLines: false }, bytes), /mode/);
  for (const side of ['base', 'local', 'remote'] as const) {
    const changed = structuredClone(ctx);
    changed[side].updatedAt = '2026-12-01T10:00:01Z';
    await assert.rejects(loadDecisions(changed, bytes), /mismatch/);
  }
  await assert.rejects(loadDecisions(ctx, Buffer.from(text.replace('"local"', '"remote"'))), /damaged/);
  await assert.rejects(loadDecisions(ctx, Buffer.from('{"version":"0.1.0",' + text.slice(1))), /invalid/);
  await assert.rejects(loadDecisions(ctx, Buffer.alloc(checkpointLimits.bytes + 1)), /limit/);
  await assert.rejects(loadDecisions(ctx, Buffer.from([255])));
  for (const patch of [
    { version: '2' }, { cursor: 4 }, { extra: 'x' }, { position: 4 },
    { actions: [[0, 'local'], [2, 'remote'], [0, 'local']] }, // no-op in redo
    { actions: [[0, 'local'], [2, 'remote'], [4, 'reset']] },
    { slots: Array(4).fill(JSON.parse(text).slots[0]) },
  ]) {
    const d = { ...JSON.parse(text), ...patch };
    d.checksum = createHash('sha256').update(JSON.stringify([d.format, d.version, d.reviewId, d.sourceLines,
      d.slots, d.actions, d.position, d.cursor])).digest('hex');
    await assert.rejects(loadDecisions(ctx, Buffer.from(JSON.stringify(d))));
  }
});

test('the 1025th decision folds only the oldest step into the saved starting state', async () => {
  const ctx = checkpointComparison();
  let state = emptyDecisions();
  for (let i = 0; i <= 1024; i++) state = decide(state, 4, i % 2 ? 'remote' : 'local');
  const copy = await loadDecisions(ctx, Buffer.from(await saveDecisions(ctx, state)));
  assert.equal(copy.actions.length, 1024);
  assert.deepEqual(currentChoices({ ...copy, position: 0 }), ['local', null, null, null]);
  assert.deepEqual(currentChoices(travel(copy, true)), ['remote', null, null, null]);
});

test('SPEC-360 selective decisions preserve active work and do not replay a peer reset', async () => {
  const ctx = checkpointComparison();
  const incoming = await loadDecisions(ctx, reference());
  const local = decide({ ...decide(emptyDecisions(), 4, 'remote'), cursor: 1 }, 4, 'local');
  const current = travel(decide({ ...local, cursor: 3 }, 4, 'local'), true);
  const untouched = structuredClone([current, incoming]);
  const diff = compareDecisions(current, incoming);
  assert.deepEqual(diff.available, [2]);
  assert.deepEqual(diff.disputed, [0]);
  assert.equal(diff.retained, 1);
  const filled = takeDecisions(current, incoming, new Set(diff.available));
  assert.deepEqual(currentChoices(filled), ['remote', 'local', 'remote', null]);
  assert.equal(travel(filled, false), filled);
  assert.deepEqual(currentChoices(travel(filled, true)), currentChoices(current));
  const result = takeDecisions(current, incoming, new Set([2, 0]));
  assert.deepEqual(currentChoices(result), ['local', 'local', 'remote', null]);
  const reopened = await loadDecisions(ctx, Buffer.from(await saveDecisions(ctx, result)));
  assert.deepEqual(result, reopened);
  assert.deepEqual(currentChoices(travel(travel(reopened, true), true)), currentChoices(current));
  assert.deepEqual([current, incoming], untouched);
  assert.equal(compareDecisions(result, incoming).agreed, 2);
  assert.throws(() => takeDecisions(current, incoming, new Set()));
  assert.throws(() => takeDecisions(current, incoming, new Set([1])));
  assert.throws(() => takeDecisions(result, incoming, new Set([2])));
  assert.throws(() => takeDecisions(current, incoming, new Set([4])));
});

test('a selective batch folds only old local steps and never loses an accepted undo', () => {
  const indices = new Set(Array.from({ length: 1025 }, (_, i) => i));
  const local = decide({ ...emptyDecisions(), cursor: 1024 }, 1025, 'remote');
  const incoming = { ...emptyDecisions(), initial: Array(1025).fill('local') };
  assert.throws(() => takeDecisions(local, incoming, indices), /limit/);
  indices.delete(1024);
  const result = takeDecisions(local, incoming, indices);
  assert.equal(result.position, 1024);
  assert.deepEqual(currentChoices({ ...result, position: 0 }), currentChoices(local));
  assert.equal(currentChoices(result).filter(c => c === 'local').length, 1024);
  const fromBlank = takeDecisions(emptyDecisions(), incoming, new Set([0]));
  assert.deepEqual(currentChoices(fromBlank).slice(0, 2), ['local', null]);
});

test('individually valid choices can conflict when combined and cannot authorize a project write', () => {
  const { base, a, b, local, remote } = versions(g => {
    g.edges = [newGraphEdge('first', 'a', 'b', 'parent'), newGraphEdge('second', 'a', 'c', 'parent')];
  });
  local.edges[0].from = 'c';
  remote.edges[0].kind = 'other';
  local.edges[1].kind = 'other';
  remote.edges[1].from = 'b';
  const review = (state: Decisions) => reviewGraphMerge(base, a, b, currentChoices(state));
  const left: Decisions = { ...emptyDecisions(), initial: ['local', 'local'] };
  const right: Decisions = { ...emptyDecisions(), initial: ['remote', 'remote'] };
  assert(review(left).complete && review(right).complete);
  const mixed = review(takeDecisions(left, right, new Set([1])));
  assert.equal(mixed.problem, 'invalid');
  assert.equal(mixed.complete, false);
  assert.equal(mixed.preview, undefined);
});

test('SPEC-360 group review remaps each file and requires every file to answer for bulk selection', async () => {
  const ctx = checkpointComparison();
  const reversed = { ...ctx, conflicts: ctx.conflicts.toReversed() };
  const peer = await saveDecisions(reversed, { ...emptyDecisions(), initial: ['local', 'local', 'remote', 'local'] });
  const a = new File([reference()], 'one.json'), b = new File([peer], 'two.json');
  const vectors = await loadDecisionGroup(ctx, [a, b, b]);
  const state = travel(decide(emptyDecisions(), 4, 'remote'), true);
  const { manual, unanimous } = groupDecisions(state, vectors);
  assert.deepEqual(manual, [1, 2, 3]);
  assert.deepEqual([...unanimous], [[0, 'local']]);
  assert.deepEqual(groupDecisions(state, vectors.toReversed()), groupDecisions(state, vectors));
  const result = takeGroup(state, vectors, new Map([[2, 'remote'], [0, 'local']]));
  assert.deepEqual(result.actions, [[0, 'local'], [2, 'remote']]);
  assert.deepEqual(currentChoices(travel(result, true)), ['local', null, null, null]);
  assert.equal(travel(result, false), result);
  assert.deepEqual(currentChoices(travel(state, false)), ['remote', null, null, null]);
  assert.deepEqual(groupDecisions(travel(state, false), vectors).manual, [0, 1, 2, 3]);
  assert.equal(groupDecisions(travel(state, false), vectors).unanimous.size, 0);
  assert.throws(() => takeGroup(state, vectors, new Map([[0, 'local'], [1, 'local']])));
  assert.throws(() => takeGroup(result, vectors, new Map([[0, 'local']])));
  const saved = await saveDecisions(ctx, result);
  assert.doesNotMatch(saved, /one.json|two.json/);
  assert.deepEqual(await loadDecisions(ctx, Buffer.from(saved)), result);
});

test('SPEC-360 rejects an entire group on count, size, mode, checksum or read errors', async () => {
  const ctx = checkpointComparison();
  const valid = new File([reference()], 'same.json');
  assert.equal((await loadDecisionGroup(ctx, Array(8).fill(valid))).length, 8);
  await assert.rejects(loadDecisionGroup(ctx, Array(9).fill(valid)), /files/);
  await assert.rejects(loadDecisionGroup(ctx, [valid, new File([new Uint8Array(524289)], 'bad')]), /limit/);
  const mismatch = await saveDecisions({ ...ctx, sourceLines: false }, emptyDecisions());
  await assert.rejects(loadDecisionGroup(ctx, [valid, new File([mismatch], 'other')]), /mode/);
  const damaged = new File([reference().toString().replace('"local"', '"remote"')], 'same.json');
  await assert.rejects(loadDecisionGroup(ctx, [valid, damaged]), /damaged/);
  const broken = new File([], 'missing');
  broken.arrayBuffer = async () => { throw new Error('read'); };
  await assert.rejects(loadDecisionGroup(ctx, [valid, broken]), /read/);
});

test('SPEC-360 refresh remaps live answers by record, field and exact values, never by ordinal', () => {
  const { base, a, b, local, remote } = versions();
  for (const n of local.nodes) n.label = 'Left';
  remote.nodes[1].label = remote.nodes[2].label = 'Right';
  const latest = structuredClone(b);
  const graph = latest.resources[0].inline as GraphWorkspace;
  graph.nodes[0].label = 'Right';
  graph.nodes[1].notes = 'Unrelated';
  graph.nodes[2].label = 'Different';
  const saved = structuredClone([base, a, b, latest]);
  const prior = previousAnswers(base, a, b, latest, ['remote', 'local'], false)!;
  assert.equal(prior.eligible, 1);
  assert.equal(prior.excluded, 1);
  assert.deepEqual(prior.state, { ...emptyDecisions(), initial: [null, 'remote', null] });
  const result = takeDecisions(emptyDecisions(), prior.state, new Set([1]));
  assert.deepEqual(currentChoices(travel(result, true)), [null, null, null]);
  assert.deepEqual([base, a, b, latest], saved);
  graph.nodes[1].label = 'Left';
  assert.equal(previousAnswers(base, a, b, latest, ['remote', null], false)?.eligible, 0);
  assert.equal(previousAnswers(base, a, b, latest, ['remote'], false), undefined);
  latest.projectId = 'urn:other';
  assert.equal(previousAnswers(base, a, b, latest, ['remote', 'local'], false), undefined);
});

test('SPEC-360 refresh preserves unchanged deletions and drops changed items, Gephi types and redo', async () => {
  const ctx = checkpointComparison();
  const { base, local, remote } = ctx;
  const loaded = await loadDecisions(ctx, reference());
  const newer = structuredClone(remote);
  const graph = newer.resources[0].inline as GraphWorkspace;
  graph.nodes[0].alternateNames = ['A', 'Anita v2', 'C'];
  graph.nodes[1].gephi!.attributeTypes!.year = 'float';
  const result = previousAnswers(base, local, remote, newer, ['local', 'local', 'remote', 'local'], true)!;
  assert.deepEqual(result.state.initial, ['local', null, null, 'local']);
  assert.equal(result.excluded, 2);
  const old = currentChoices(travel(loaded, true));
  assert.deepEqual(previousAnswers(base, local, remote, newer, old, true)?.state.initial, ['local', null, null, null]);
  graph.nodes[0].source = 'I\nNEW\nIII';
  assert.equal(previousAnswers(base, local, remote, newer, old, true)?.eligible, 0);
  const fresh = { ...ctx, remote: newer, conflicts: reviewGraphMerge(base, local, newer, [], true).conflicts };
  await assert.rejects(loadDecisions(fresh, reference()), /mismatch/);
});

test('SPEC-360 rebuilds earlier comparisons after restart and counts each eligible question once', async () => {
  const old = checkpointComparison();
  const copy = new File([comparisonCopy(old.remote)], 'old.json');
  const first = new File([reference()], 'decision.json');
  const remote = structuredClone(old.remote);
  const graph = remote.resources[0].inline as GraphWorkspace;
  graph.nodes[0].source = 'I\nChanged\nIII';
  graph.nodes[0].notes = 'Unrelated';
  const ctx = { ...old, remote, conflicts: reviewGraphMerge(old.base, old.local, remote, [], true).conflicts };
  await assert.rejects(loadDecisions(ctx, reference()), /mismatch/);
  const one = await recoverDecisions(ctx, copy, [first]);
  assert.deepEqual(one, { vectors: [[null, null, 'remote', null]], eligible: 1, excluded: 1 });
  const reversed = { ...old, conflicts: old.conflicts.toReversed() };
  const second = new File([await saveDecisions(reversed, {
    ...emptyDecisions(), initial: ['local', 'local', null, 'local'],
  })], 'decision.json');
  const group = await recoverDecisions(ctx, copy, [first, second]);
  assert.deepEqual(group, { vectors: [[null, null, 'remote', null], [null, null, 'local', 'local']],
    eligible: 2, excluded: 1 });
  assert.equal(groupDecisions(emptyDecisions(), group.vectors).unanimous.size, 0);
  const current = decide({ ...emptyDecisions(), cursor: 1 }, 4, 'remote');
  const accepted = takeGroup(current, group.vectors, new Map([[2, 'local']]));
  assert.deepEqual(currentChoices(travel(accepted, true)), currentChoices(current));
  const saved = await saveDecisions(ctx, accepted);
  assert.doesNotMatch(saved, /Unrelated|old.json|decision.json|Changed/);
  assert.deepEqual(await loadDecisions(ctx, Buffer.from(saved)), accepted);
  await assert.rejects(loadDecisions(old, Buffer.from(saved)), /mismatch/);
});

test('SPEC-360 rejects an incorrect earlier copy or any invalid member before suggesting answers', async () => {
  const ctx = checkpointComparison();
  const raw = comparisonCopy(ctx.remote);
  const copy = new File([raw], 'old.json');
  const file = new File([reference()], 'old.json');
  await assert.rejects(recoverDecisions(ctx, copy, []), /files/);
  await assert.rejects(recoverDecisions(ctx, copy, Array(9).fill(file)), /files/);
  await assert.rejects(recoverDecisions(ctx, copy, [file, new File([new Uint8Array(524289)], 'bad')]), /limit/);
  await assert.rejects(recoverDecisions(ctx, new File([new Uint8Array(8388609)], 'large'), [file]), /copyLimit/);
  await assert.rejects(recoverDecisions(ctx, new File([new Uint8Array([255])], 'bad'), [file]));
  await assert.rejects(recoverDecisions(ctx, new File(['{"title":"duplicate",' + raw.slice(1)], 'bad'), [file]), /copy/);
  const broken = new File([reference().toString().replace('"local"', '"remote"')], 'bad');
  await assert.rejects(recoverDecisions(ctx, copy, [file, broken]), /damaged/);
  await assert.rejects(recoverDecisions({ ...ctx, sourceLines: false }, copy, [file]), /mode/);
  for (const key of ['local', 'base'] as const) {
    const changed = structuredClone(ctx);
    changed[key].updatedAt = '2026-12-01T10:00:01Z';
    await assert.rejects(recoverDecisions(changed, copy, [file]), /mismatch/);
  }
  const different = new File([raw.replace('Keep this private', 'other')], 'other');
  await assert.rejects(recoverDecisions(ctx, different, [file]), /mismatch/);
});
