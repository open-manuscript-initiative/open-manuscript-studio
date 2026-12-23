import { CERTAINTIES, hasParentCycle, NODE_KINDS, PEDIGREES, RELATION_KINDS, type RelationKind } from '../genealogy/model';
import { parseReviewJson } from '../genealogy/parseReviewJson';
import { metadataFields, metadataLimit, outputLimit, publicMetadataValue, publicText, publicationLimits, type MetadataField } from './publicValues';
import type { PublicGraph } from './review';

type Field = 'kind' | 'from' | 'to' | 'directed' | 'pedigree' | 'certainty' | 'labelAdded' | 'labelRemoved' | 'labelChanged';
type Summary = { before: number; after: number; changed: number; positions: { position: number; fields: Field[] }[] };
export type RecordDifference =
  | { kind: 'graph'; nodes: Summary; edges: Summary }
  | { kind: 'metadata'; added: MetadataField[]; removed: MetadataField[]; modified: MetadataField[] }
  | { kind: 'structure' } | { kind: 'encoding' };

const structure = { kind: 'structure' } as const;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: unknown, names: string[]): v is Record<string, unknown> =>
  record(v) && Object.keys(v).length === names.length && names.every(key => Object.hasOwn(v, key));

function validEntry(value: unknown, id: string, required: string[]): value is Record<string, unknown> {
  if (!record(value) || value.id !== id) return false;
  if (!Object.hasOwn(value, 'label')) return exact(value, required);
  return exact(value, [...required, 'label']) && publicText(value.label, 1000);
}

function publicGraph(value: unknown): value is PublicGraph {
  if (!exact(value, ['kind', 'nodes', 'edges']) || value.kind !== 'graph') return false;
  const { nodes, edges } = value;
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > publicationLimits.nodes ||
      !Array.isArray(edges) || edges.length > publicationLimits.edges) return false;
  const kinds = new Map<string, string>();
  for (const [i, node] of nodes.entries()) {
    const id = 'n' + (i + 1);
    if (!validEntry(node, id, ['id', 'kind'])) return false;
    const kind = NODE_KINDS.find(k => k === node.kind);
    if (!kind) return false;
    kinds.set(id, kind);
  }
  for (const [i, edge] of edges.entries()) {
    if (!validEntry(edge, 'e' + (i + 1), ['id', 'kind', 'from', 'to', 'directed', 'pedigree', 'certainty'])) return false;
    const { from, to, kind, directed } = edge;
    if (typeof from !== 'string' || typeof to !== 'string' || from === to || !kinds.has(from) || !kinds.has(to) ||
        typeof directed !== 'boolean' || !RELATION_KINDS.some(k => k === kind) ||
        !CERTAINTIES.some(c => c === edge.certainty) || !PEDIGREES.some(p => p === edge.pedigree) ||
        (kind === 'parent' && !directed) || ((kind === 'parent' || kind === 'partner') &&
          (kinds.get(from) !== 'person' || kinds.get(to) !== 'person'))) return false;
  }
  return !hasParentCycle(nodes, edges as { from: string; to: string; kind: RelationKind }[]);
}

// Local n/e numbers refer to positions in one export only. Never join two
// people by label or infer identity after insertion, removal or renumbering.
function summarize<T extends { label?: string }>(before: T[], after: T[], names: (keyof T & Field)[]): Summary {
  const result: Summary = { before: before.length, after: after.length, changed: 0, positions: [] };
  for (let i = 0; i < Math.min(before.length, after.length); i++) {
    const a = before[i], b = after[i];
    const fields: Field[] = names.filter(key => a[key] !== b[key]);
    if (a.label !== b.label) fields.push(a.label === undefined ? 'labelAdded' : b.label === undefined ? 'labelRemoved' : 'labelChanged');
    if (!fields.length) continue;
    result.changed++;
    if (result.positions.length < 10) result.positions.push({ position: i + 1, fields });
  }
  return result;
}

// The baseline is the local, freshly reconstructed public JSON. Never use
// records from a supplied candidate to open a project or restore a selection.
export function recordDifference(expectedText: string, actual: Uint8Array): RecordDifference {
  const baseline = JSON.parse(expectedText) as
    { format: string; version: string } & ({ metadata: Record<string, unknown> } | { projection: PublicGraph });
  let file: unknown;
  if (actual.length > ('metadata' in baseline ? metadataLimit : outputLimit)) return structure;
  try { file = parseReviewJson(new TextDecoder('utf-8', { fatal: true }).decode(actual)); }
  catch { return structure; }
  if (!record(file) || file.format !== baseline.format || file.version !== baseline.version) return structure;
  if ('metadata' in baseline) {
    if (!exact(file, ['format', 'version', 'metadata']) || !record(file.metadata)) return structure;
    const a = baseline.metadata, b = file.metadata;
    if (!Object.keys(b).length || !Object.entries(b).every(([key, value]) => publicMetadataValue(key, value))) return structure;
    const added = metadataFields.filter(key => !Object.hasOwn(a, key) && Object.hasOwn(b, key));
    const removed = metadataFields.filter(key => Object.hasOwn(a, key) && !Object.hasOwn(b, key));
    const modified = metadataFields.filter(key => Object.hasOwn(a, key) && Object.hasOwn(b, key) &&
      JSON.stringify(a[key]) !== JSON.stringify(b[key]));
    return added.length || removed.length || modified.length ? { kind: 'metadata', added, removed, modified } : { kind: 'encoding' };
  }
  if (!exact(file, ['format', 'version', 'projection']) || !publicGraph(file.projection)) return structure;
  const a: PublicGraph = baseline.projection, b = file.projection;
  const nodes = summarize(a.nodes, b.nodes, ['kind']);
  const edges = summarize(a.edges, b.edges, ['kind', 'from', 'to', 'directed', 'pedigree', 'certainty']);
  return nodes.changed || edges.changed || nodes.before !== nodes.after || edges.before !== edges.after
    ? { kind: 'graph', nodes, edges } : { kind: 'encoding' };
}
