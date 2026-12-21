import { GRAPH_SCHEMA, type GraphWorkspace } from './model';
import { GRAPH_RESOURCE_TYPE, validateResearchProject, type ResearchProjectFile } from './projectFile';
import { mergeList } from './mergeGraphList';

export type Side = 'local' | 'remote';
export type Choices = readonly (Side | null)[];
type Group = 'nodes' | 'edges' | 'imports';
type Row = GraphWorkspace[Group][number];
type Dict = Record<string, unknown>;
export interface GraphChange {
  group: Group;
  id: string;
  label: string;
  path: string[];
  base: unknown;
  local: unknown;
  remote: unknown;
  result: unknown;
  affected?: number[];
}
export interface GraphReview {
  changes: GraphChange[];
  conflicts: GraphChange[];
  preview?: ResearchProjectFile;
  complete: boolean;
  problem?: 'incompatible' | 'invalid';
}
const equal = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const object = (value: unknown) => (value ?? {}) as Dict;
const read = (row: Dict, key: string) => Object.hasOwn(row, key) ? row[key] : undefined;
const names = (rows: Dict[]) => [...new Set(rows.flatMap(r => Object.keys(r)))];
const relation = ['from', 'to', 'kind', 'directed', 'pedigree', 'familyId'];
const groups: Group[] = ['nodes', 'edges', 'imports'];
export const graphReviewLimit = 8 * 1024 * 1024;

// Mirror putEdge, including parallel Gephi edges and reversed undirected pairs.
function checkEdges(graph: GraphWorkspace) {
  const seen = new Map<string, boolean>();
  for (const e of graph.edges) {
    const key = (a: string, b: string, mode: string) =>
      JSON.stringify([e.kind, e.pedigree, e.label, e.familyId, a, b, mode]);
    const keys = [key(e.from, e.to, 'all')];
    if (!e.directed) keys.push(key(e.to, e.from, 'undirected'));
    if (keys.some(k => seen.has(k) && !(seen.get(k) && e.gephi))) throw new Error('Duplicate edge');
    seen.set(keys[0], !!e.gephi);
    if (!e.directed) seen.set(key(e.from, e.to, 'undirected'), !!e.gephi);
  }
}

function inspect(project: ResearchProjectFile) {
  validateResearchProject(project);
  if (new TextEncoder().encode(JSON.stringify(project)).length > graphReviewLimit) throw new Error('Size');
  const index = project.resources.findIndex(r => r.resourceType === GRAPH_RESOURCE_TYPE && r.schemaVersion === GRAPH_SCHEMA);
  const graph = project.resources[index].inline as GraphWorkspace;
  checkEdges(graph);
  const resources = project.resources.slice();
  resources[index] = { ...resources[index], inline: { ...graph, nodes: [], edges: [], imports: [] } };
  return { graph, index, envelope: { ...project, updatedAt: '', resources } };
}

type Pick = (path: string[], values: unknown[]) => unknown;
function mergeGephi(values: unknown[], pick: Pick) {
  const metadata = values.map(object);
  const out = new Map<string, unknown>();
  const nested = ['attributes', 'attributeTypes', 'visual'];
  for (const key of names(metadata).filter(k => !nested.includes(k))) {
    const value = pick(['gephi', key], metadata.map(m => read(m, key)));
    if (value !== undefined) out.set(key, value);
  }
  for (const fields of [['attributes', 'attributeTypes'], ['visual']]) {
    const maps = fields.map(field => metadata.map(m => object(read(m, field))));
    const result = fields.map(() => new Map<string, unknown>());
    for (const key of names(maps.flat())) {
      const pairs = metadata.map((_, i) => {
        const entries = fields.map((f, j) => [f, read(maps[j][i], key)] as const).filter(([, v]) => v !== undefined);
        return entries.length ? Object.fromEntries(entries) : undefined;
      });
      const chosen = object(pick(['gephi', fields[0], key], pairs));
      fields.forEach((f, j) => { if (Object.hasOwn(chosen, f)) result[j].set(key, chosen[f]); });
    }
    fields.forEach((field, j) => {
      const [old, left, right] = metadata.map(m => Object.hasOwn(m, field));
      if (result[j].size || (left === old ? right : left)) out.set(field, Object.fromEntries(result[j]));
    });
  }
  return Object.fromEntries(out);
}

function mergeFields(group: Group, rows: Row[], sourceLines: boolean, pick: Pick) {
  const objects = rows.map(object);
  const result = new Map<string, unknown>();
  if (group === 'edges') {
    const endpoints = objects.map(r => Object.fromEntries(relation.map(k => [k, r[k]])));
    for (const [k, v] of Object.entries(object(pick(relation, endpoints)))) result.set(k, v);
  }
  for (const name of names(objects)) {
    if (group === 'edges' && relation.includes(name)) continue;
    const values = objects.map(r => read(r, name));
    const [old, a, b] = values;
    let value;
    if (!equal(a, old) && !equal(b, old) && !equal(a, b)) {
      if ((group === 'nodes' && name === 'alternateNames') || (name === 'source' && sourceLines)) {
        const merged = mergeList(values, (i, ...parts) =>
          pick([name, String(i)], parts) as string | undefined);
        if (merged !== undefined) {
          result.set(name, merged);
          continue;
        }
      }
      if (name === 'gephi' && a && b) value = mergeGephi(values, pick);
    }
    if (value === undefined) value = pick([name], values);
    if (value !== undefined) result.set(name, value);
  }
  // Preserve the original ordering when a choice retains an existing row.
  for (const candidate of [objects[2], objects[1]]) {
    if (Object.keys(candidate).length === result.size &&
        [...result].every(([key, v]) => equal(read(candidate, key), v))) return candidate;
  }
  return Object.fromEntries(result);
}

// Operate on Studio's parsed projects. Only the selected inline graph and time
// may differ. The caller must recheck the selected file before committing.
export function reviewGraphMerge(
  base: ResearchProjectFile, local: ResearchProjectFile, remote: ResearchProjectFile,
  choices: Choices = [], sourceLines = false,
): GraphReview {
  const changes: GraphChange[] = [], conflicts: GraphChange[] = [];
  const blocked: GraphReview = { changes: [], conflicts: [], complete: false, problem: 'incompatible' };
  try {
    const snapshots = [base, local, remote].map(inspect);
    if (snapshots.some(s => !equal(s.envelope, snapshots[0].envelope)) ||
        [local, remote].some(p => Date.parse(p.updatedAt) < Date.parse(base.updatedAt))) return blocked;
    const graph = { ...snapshots[2].graph };
    for (const group of groups) {
      const maps = snapshots.map(s => new Map<string, Row>(s.graph[group].map(row => [row.id, row] as const)));
      const [before, left, right] = maps;
      for (const side of [left, right]) {
        const retained = [...before.keys()].filter(id => side.has(id));
        if (!equal(retained, [...side.keys()].filter(id => before.has(id)))) return blocked;
      }
      const added = new Set([...left.keys(), ...right.keys()].filter(id => !before.has(id)));
      const merged: unknown[] = [];
      for (const id of [...before.keys(), ...[...added].sort()]) {
        const rows = maps.map(m => m.get(id));
        const [old, a, b] = rows;
        const row = old ?? a ?? b!;
        const label = ('label' in row ? row.label : row.fileName) || id;
        const pick: Pick = (path, [original, x, y]) => {
          if (equal(original, x) && equal(original, y)) return original;
          const conflict = !equal(x, y) && !equal(x, original) && !equal(y, original);
          const result = conflict ? (choices[conflicts.length] === 'local' ? x : y) : equal(x, original) ? y : x;
          if (conflict) conflicts.push({ group, id, label, path, base: original, local: x, remote: y, result });
          return result;
        };
        if (!old && a && b && !equal(a, b)) return blocked;
        const first = conflicts.length;
        const split = old && a && b && group !== 'imports' && (!equal(old, a) || !equal(old, b));
        const record = split ? mergeFields(group, [old, a, b], sourceLines, pick) : pick([], rows);
        const affected = new Map<string, number[]>();
        for (let i = first; i < conflicts.length; i++) {
          const path = conflicts[i].path;
          for (const field of path.length ? (path[0] === 'from' ? path : [path[0]]) : ['']) {
            if (!affected.has(field)) affected.set(field, []);
            affected.get(field)!.push(i);
          }
        }
        // Preview the entire resulting field, including automatic insertions
        // around a contested item. Keep the decision cards at item granularity.
        for (const field of split ? names(rows.map(object)) : [null]) {
          const get = (r: unknown) => field === null ? r : read(object(r), field);
          const [original, x, y] = rows.map(get);
          if (equal(original, x) && equal(original, y)) continue;
          changes.push({ group, id, label, path: field === null ? [] : [field],
            base: original, local: x, remote: y, result: get(record), affected: affected.get(field ?? '') });
        }
        if (record !== undefined) merged.push(record);
      }
      Object.assign(graph, { [group]: merged });
    }
    const resources = remote.resources.slice(), index = snapshots[2].index;
    resources[index] = { ...resources[index], inline: graph };
    const updatedAt = Date.parse(local.updatedAt) > Date.parse(remote.updatedAt) ? local.updatedAt : remote.updatedAt;
    const preview = equal(graph, snapshots[2].graph) ? remote : { ...remote, resources, updatedAt };
    try {
      inspect(preview);
    } catch {
      return { changes, conflicts, complete: false, problem: 'invalid' };
    }
    const complete = choices.length === conflicts.length &&
      conflicts.every((_, i) => choices[i] === 'local' || choices[i] === 'remote');
    return { changes, conflicts, preview, complete };
  } catch {
    return blocked;
  }
}
