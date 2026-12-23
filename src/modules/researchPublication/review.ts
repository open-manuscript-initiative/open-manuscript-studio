import validateEnvelope from '../../schemas/generated/researchProject.js';
import { metadataFields, metadataLimit, outputLimit, publicMetadataValue, publicText as text, publicationLimits, type MetadataField } from './publicValues';
import { recordDifference } from './recordDifference';
import { outputDifference, type OutputDifference } from './outputDifference';
import type { OmiChartBlockData, OmiChartType, OmiTableBlockData } from '../../types/omi';
import { chartRowIssue } from './chartRows';
import { sha256HexSync } from '../../model/stateDigest';
import { parseReviewJson } from '../genealogy/parseReviewJson';
import { isGraphWorkspace, type GraphWorkspace } from '../genealogy/model';
import { GRAPH_RESOURCE_TYPE, validateResearchProject, type ResearchProjectFile } from '../genealogy/projectFile';
import { calculate, csv } from '../mechanics/model';
import { mechanicsSelection, parseMechanicsProject, projectWorkspace, type MechanicsProject } from '../mechanics/project';

export const publicationProfile = 'urn:omi:profile:project-resource-publication-review:0.1.0';
export const metadataProfile = 'urn:omi:profile:project-metadata-publication-review:0.1.0';
export { metadataFields, publicationLimits };
const sourceLimit = 8 * 1024 * 1024, decisionLimit = 128 * 1024;
const encoder = new TextEncoder();
const chartTypeId = 'org.example.result-chart';
const tableType = 'org.example.result-table';
type Resource = { resourceId: string; resourceType: string; schemaVersion: string; mediaType: string };
export type GraphChoice = { id: string; includeLabel: boolean };
export type GraphSelection = { kind: 'graph'; nodes: GraphChoice[]; edges: GraphChoice[] };
export type TableSelection = { kind: 'result-table'; columns: string[]; rows: string[] };
export type MetadataSelection = { kind: 'metadata'; fields: MetadataField[] };
export type PublicationSelection = GraphSelection | TableSelection | MetadataSelection;
type Cell = string | number | boolean | null;
type Column = { id: string; label: string; unit: string };
type Row = { id: string; values: Record<string, Cell> };
type Table = { chartType?: OmiChartType; columns: Column[]; rows: Row[] };
type Base = Readonly<{ projectId: string; sourceText: string }>;
type ResourceBase = Base & { resource: Readonly<Resource> };
export type PublicationSource = (ResourceBase & { kind: 'graph'; graph: GraphWorkspace }) |
  (ResourceBase & { kind: 'result-table'; table: Table }) |
  (Base & { kind: 'metadata'; metadata: Partial<Record<MetadataField, unknown>> });
export type PublicGraph = {
  kind: 'graph';
  nodes: { id: string; kind: string; label?: string }[];
  edges: { id: string; from: string; to: string; kind: string; directed: boolean; pedigree: string; certainty: string; label?: string }[];
};
export type PublicTable = { kind: 'result-table'; columns: { label: string; unit: string }[]; rows: Cell[][] };
type PublicChart = Omit<PublicTable, 'kind'> & { kind: 'result-chart'; chartType: OmiChartType };
export type PublicProjection = PublicGraph | PublicTable | PublicChart;
type PublicArtifact = { format: 'omi-public-project-resource'; version: '0.1.0'; projection: PublicProjection };
type ResourceDecision = {
  profile: typeof publicationProfile; projectId: string; sourceSha256: string; outputSha256: string;
  audience: 'public'; disposition: 'approve'; resource: Resource; selection: GraphSelection | TableSelection;
};
type MetadataDecision = {
  profile: typeof metadataProfile; projectId: string; sourceSha256: string; outputSha256: string;
  audience: 'public'; disposition: 'approve'; fields: MetadataField[];
};
export type Review = Readonly<{ source: PublicationSource; sourceText: string; selectionText: string; outputText: string;
  sourceSha256: string; outputSha256: string; sizeBytes: number }>;
const fail = (): never => { throw new Error('publication-review'); };
const ref = (value: string) => typeof value === 'string' && value.length > 0 && value.length <= 256;
const own = (value: object, key: string) => Object.hasOwn(value, key);
const exact = (value: object, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => own(value, key));
const validJsonString = (value: string) => !/[\uD800-\uDFFF]/u.test(value) && Array.from(value).length <= 1000000;
function encode(value: unknown, limit: number) {
  const serialized = JSON.stringify(value, (key, member: unknown) => {
    if (typeof member === 'number' && (!Number.isFinite(member) || (Number.isInteger(member) && !Number.isSafeInteger(member)))) fail();
    if (!validJsonString(key) || (typeof member === 'string' && !validJsonString(member))) fail();
    if (member && typeof member === 'object' &&
      (Array.isArray(member) ? member.length > 100000 : Object.keys(member).length > 10000)) fail();
    return member;
  }, 2);
  if (!serialized || encoder.encode(serialized).length > limit) fail();
  const stack: [unknown, number][] = [[JSON.parse(serialized), 0]];
  while (stack.length) {
    const [item, depth] = stack.pop()!;
    if (item && typeof item === 'object') {
      if (depth >= 64) fail();
      for (const child of Object.values(item)) stack.push([child, depth + 1]);
    }
  }
  return serialized;
}
async function sha256(value: string | Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest('SHA-256', typeof value === 'string' ? encoder.encode(value) : value);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function descriptor(resource: Resource): Resource {
  return { resourceId: resource.resourceId, resourceType: resource.resourceType,
    schemaVersion: resource.schemaVersion, mediaType: resource.mediaType };
}

// The fixed source bytes represent the current validated portable project,
// not a remotely attested save or an authentication of the editorial decision.
export function graphPublicationSource(project: ResearchProjectFile): PublicationSource {
  validateResearchProject(project);
  const resource = project.resources.find(r => r.resourceType === GRAPH_RESOURCE_TYPE && r.schemaVersion === 'omi-research-graph/1')!;
  const graph = resource.inline;
  if (!isGraphWorkspace(graph) || graph.edges.some(edge => edge.from === edge.to)) return fail();
  return { kind: 'graph', projectId: project.projectId, resource: descriptor(resource),
    sourceText: encode(project, sourceLimit), graph: structuredClone(graph) };
}

function metadataSource(project: ResearchProjectFile | MechanicsProject): PublicationSource {
  const sourceText = encode(project, sourceLimit);
  const metadata = Object.fromEntries(metadataFields.filter(field => own(project, field))
    .map(field => [field, project[field]]));
  return { kind: 'metadata', projectId: project.projectId, sourceText, metadata };
}
export function graphMetadataPublicationSource(project: ResearchProjectFile): PublicationSource {
  validateResearchProject(project);
  return metadataSource(project);
}
export function mechanicsMetadataPublicationSource(project: MechanicsProject): PublicationSource {
  return metadataSource(parseMechanicsProject(encode(project, sourceLimit)));
}

// The mechanics CSV is a fixed machine-generated, unquoted result matrix,
// never arbitrary imported CSV. Preserve every numeric token exactly in the
// resulting JSON, and represent empty cells as null rather than zero.
export function resultTableFromMechanicsCsv(raw: string): Table {
  if (encoder.encode(raw).length > outputLimit) return fail();
  const lines = raw.split(/\r?\n/), headings = lines.shift()?.split(',') ?? [];
  if (!headings.length || headings.length > 64 || new Set(headings).size !== headings.length ||
    !headings.every(heading => /^[A-Za-z][A-Za-z0-9_]*$/.test(heading)) || !lines.length || lines.length > 1000) return fail();
  const units = new Set(['m', 'mm', 'mm2', 'mm3', 'mm4', 'kN', 'kNm', 'MPa', 'MPaPerMm',
    'rad', 'deg', 'Hz', 'J', 'GPa', 'micro', 'microPerK', 'K', 'perM']);
  const columns = headings.map((heading, i) => {
    const cut = heading.lastIndexOf('_');
    const hasUnit = cut > 0 && units.has(heading.slice(cut + 1));
    return { id: 'column-' + (i + 1), label: hasUnit ? heading.slice(0, cut) : heading, unit: hasUnit ? heading.slice(cut + 1) : '' };
  });
  const rows = lines.map((line, i) => {
    const values = line.split(',');
    if (values.length !== columns.length) return fail();
    return { id: 'row-' + (i + 1), values: Object.fromEntries(values.map((value, j) => {
      let cell: Cell = null;
      if (value) {
        if (headings[j] === 'kind' || headings[j] === 'model') {
          if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(value)) return fail();
          cell = value;
        } else {
          const numeric = Number(value);
          if (!Number.isFinite(numeric) || (Number.isInteger(numeric) && !Number.isSafeInteger(numeric)) ||
            JSON.stringify(numeric) !== value) return fail();
          cell = numeric;
        }
      }
      return [columns[j].id, cell];
    })) };
  });
  return { columns, rows };
}

// The result snapshot is temporary and includes the original private project
// only in the review source. It never mutates the selected project's storage.
export function mechanicsPublicationSource(project: MechanicsProject): PublicationSource {
  const validated = parseMechanicsProject(encode(project, sourceLimit));
  const workspace = projectWorkspace(validated);
  const study = workspace.cases.find(item => item.id === workspace.selected)!;
  const table = resultTableFromMechanicsCsv(csv(calculate(study)));
  const resource = { resourceId: 'urn:omi:temporary:reviewed-result-table', resourceType: tableType,
    schemaVersion: '1', mediaType: 'application/json' };
  if (validated.resources.some(item => item.resourceId === resource.resourceId)) return fail();
  const source = { ...validated, resources: [...validated.resources, { ...resource,
    inline: { ...table, sourceResource: mechanicsSelection(validated), sourceCaseId: study.id } }] };
  return { kind: 'result-table', projectId: validated.projectId, resource, sourceText: encode(source, sourceLimit), table };
}
// Capture only the current result matrix. Neither the source program nor the
// raw console stream is embedded in the evidence. The digest binds both.
export function codePublicationSource(result: OmiChartBlockData | OmiTableBlockData, runText: string,
  recorded?: string): PublicationSource {
  const { cells } = result;
  const header = result.kind === 'chart' || result.headerRows === 1;
  const width = cells[0]?.length ?? 0;
  if (!runText || width < 1 || width > 64 || cells.length <= Number(header) || cells.length > 1000 + Number(header)
    || cells.some(row => row.length !== width || row.some(cell => typeof cell !== 'string'))
    || (result.kind === 'table' && ![0, 1].includes(result.headerRows ?? 0))) return fail();
  const columns = cells[0].map((heading, i) => ({
    id: 'column-' + (i + 1), label: header && heading.trim() ? heading : String(i + 1), unit: '',
  }));
  const rows = cells.slice(Number(header)).map((row, i) => ({
    id: 'row-' + (i + 1), values: Object.fromEntries(columns.map((column, j) => [column.id, row[j]])),
  }));
  const table: Table = result.kind === 'chart' ? { chartType: result.chartType, columns, rows } : { columns, rows };
  const digest = sha256HexSync(encoder.encode(runText));
  const projectId = 'urn:omi:code-run:' + digest;
  const resource = { resourceId: 'urn:omi:temporary:code-result', resourceType: result.kind === 'chart' ? chartTypeId : tableType,
    schemaVersion: '1', mediaType: 'application/json' };
  // Only the envelope creation time comes from prior evidence on readback.
  // Rebuild every data field and the digest from the current successful run.
  const at: unknown = recorded === undefined ? new Date().toISOString()
    : (parseReviewJson(recorded) as { createdAt?: unknown }).createdAt;
  if (typeof at !== 'string' || at.length !== 24 || new Date(at).toISOString() !== at) return fail();
  const snapshot = { format: 'omi-research-project', version: '0.1.0', projectId,
    title: 'Code result', createdAt: at, updatedAt: at, resources: [{ ...resource, inline: table }] };
  return { kind: 'result-table', projectId, resource, sourceText: encode(snapshot, sourceLimit), table };
}

function distinct(ids: string[], max: number, allowEmpty = false) {
  if ((!allowEmpty && !ids.length) || ids.length > max || !ids.every(ref) || new Set(ids).size !== ids.length) fail();
}
export function emptySelection(source: PublicationSource): PublicationSelection {
  return source.kind === 'graph' ? { kind: 'graph', nodes: [], edges: [] } :
    source.kind === 'result-table' ? { kind: 'result-table', columns: [], rows: [] } : { kind: 'metadata', fields: [] };
}
// Deselecting a node narrows the edge selection, never adds endpoints.
export function toggleGraphNode(selection: GraphSelection, graph: GraphWorkspace, id: string, checked: boolean): GraphSelection {
  const nodes = checked ? [...selection.nodes.filter(item => item.id !== id), { id, includeLabel: false }]
    : selection.nodes.filter(item => item.id !== id);
  const ids = new Set(nodes.map(item => item.id));
  const allowed = new Set(graph.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to)).map(edge => edge.id));
  return { ...selection, nodes, edges: selection.edges.filter(edge => allowed.has(edge.id)) };
}
function graphProjection(graph: GraphWorkspace, selection: GraphSelection): PublicGraph {
  if (!exact(selection, ['kind', 'nodes', 'edges']) || !selection.nodes.every(item => exact(item, ['id', 'includeLabel'])) ||
      !selection.edges.every(item => exact(item, ['id', 'includeLabel']))) return fail();
  distinct(selection.nodes.map(item => item.id), publicationLimits.nodes);
  distinct(selection.edges.map(item => item.id), publicationLimits.edges, true);
  if (!isGraphWorkspace(graph) || graph.edges.some(edge => edge.from === edge.to)) return fail();
  const nodeMap = new Map(graph.nodes.map(node => [node.id, node]));
  const edgeMap = new Map(graph.edges.map(edge => [edge.id, edge]));
  const ids = new Map<string, string>();
  const nodes = selection.nodes.map((item, index) => {
    const node = nodeMap.get(item.id);
    if (!node || typeof item.includeLabel !== 'boolean' || (item.includeLabel && !text(node.label, 1000))) return fail();
    const id = 'n' + (index + 1);
    ids.set(item.id, id);
    return { id, kind: node.kind, ...(item.includeLabel ? { label: node.label } : {}) };
  });
  const edges = selection.edges.map((item, index) => {
    const edge = edgeMap.get(item.id);
    if (!edge || typeof item.includeLabel !== 'boolean' || (item.includeLabel && !text(edge.label, 1000))) return fail();
    const from = ids.get(edge.from), to = ids.get(edge.to);
    if (!from || !to) return fail();
    return { id: 'e' + (index + 1), from, to, kind: edge.kind, directed: edge.directed,
      pedigree: edge.pedigree, certainty: edge.certainty, ...(item.includeLabel ? { label: edge.label } : {}) };
  });
  return { kind: 'graph', nodes, edges };
}
function tableProjection(table: Table, selection: TableSelection): PublicTable {
  if (!exact(selection, ['kind', 'columns', 'rows'])) return fail();
  distinct(selection.columns, publicationLimits.columns);
  distinct(selection.rows, publicationLimits.rows);
  const cm = new Map(table.columns.map(column => [column.id, column]));
  const rm = new Map(table.rows.map(row => [row.id, row]));
  if (cm.size !== table.columns.length || rm.size !== table.rows.length) return fail();
  const columns = selection.columns.map(id => {
    const column = cm.get(id);
    if (!column || !text(column.label, 200) || !column.label.trim() || !text(column.unit, 64)) return fail();
    return { label: column.label, unit: column.unit };
  });
  const rows = selection.rows.map(id => {
    const row = rm.get(id);
    if (!row) return fail();
    return selection.columns.map(column => {
      if (!own(row.values, column)) return fail();
      const value = row.values[column];
      if (!(value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
        || (typeof value === 'string' && text(value, 500)))) return fail();
      return value;
    });
  });
  return { kind: 'result-table', columns, rows };
}
function chartProjection(table: Table, selection: TableSelection): PublicChart {
  const type = table.chartType;
  if (!type || !['bar', 'horizontal-bar', 'stacked-bar', 'stacked-100', 'line', 'area', 'pie', 'donut', 'scatter', 'radar'].includes(type)
      || selection.columns[0] !== table.columns[0]?.id || selection.columns.length < 2) return fail();
  const { columns, rows } = tableProjection(table, selection);
  const ordered = (items: { id: string }[], ids: string[]) => {
    const chosen = new Set(ids);
    return items.filter(item => chosen.has(item.id)).every((item, index) => ids[index] === item.id);
  };
  if (!ordered(table.columns, selection.columns) || !ordered(table.rows, selection.rows)) return fail();
  const pie = type === 'pie' || type === 'donut';
  if ((pie && columns.length !== 2) || (type === 'scatter' && columns.length !== 3)) return fail();
  if (chartRowIssue(type, rows)) return fail();
  return { kind: 'result-chart', chartType: type, columns, rows };
}

function metadataProjection(project: Record<string, unknown>, selection: MetadataSelection) {
  if (!exact(selection, ['kind', 'fields']) || !selection.fields.every(field => metadataFields.includes(field))) return fail();
  distinct(selection.fields, metadataFields.length);
  const metadata = Object.fromEntries(selection.fields.map(field => {
    if (!own(project, field)) return fail();
    const value = project[field];
    if (!publicMetadataValue(field, value)) return fail();
    return [field, value];
  }));
  return encode({ format: 'omi-public-project-metadata', version: '0.1.0', metadata }, metadataLimit);
}
function materialize(source: PublicationSource, selection: PublicationSelection): string {
  // Always derive from the exact serialized source, not the mutable UI list.
  const parsed = JSON.parse(source.sourceText) as Record<string, unknown> & { projectId: string; resources: (Resource & { inline: unknown })[] };
  if (parsed.projectId !== source.projectId) return fail();
  if (source.kind === 'metadata') return selection.kind === 'metadata' ? metadataProjection(parsed, selection) : fail();
  // Match the independent resource-review profile's bounded identifiers.
  // The envelope can accept some Unicode IDs outside this narrower profile.
  if (!ref(source.projectId) || !Object.values(source.resource).every(ref)) return fail();
  const resource = parsed.resources.find(item => item.resourceId === source.resource.resourceId);
  if (!resource || parsed.projectId !== source.projectId ||
    JSON.stringify(descriptor(resource)) !== JSON.stringify(source.resource)) return fail();
  let projection: PublicProjection;
  if (source.kind === 'graph' && selection.kind === 'graph' && resource.resourceType === GRAPH_RESOURCE_TYPE &&
    resource.schemaVersion === 'omi-research-graph/1' && resource.mediaType === 'application/json' && isGraphWorkspace(resource.inline)) {
    projection = graphProjection(resource.inline, selection);
  } else if (source.kind === 'result-table' && selection.kind === 'result-table' &&
    resource.resourceType === tableType && resource.schemaVersion === '1' && resource.mediaType === 'application/json') {
    projection = tableProjection(resource.inline as Table, selection);
  } else if (source.kind === 'result-table' && selection.kind === 'result-table' &&
    resource.resourceType === chartTypeId && resource.schemaVersion === '1' && resource.mediaType === 'application/json') {
    projection = chartProjection(resource.inline as Table, selection);
  } else return fail();
  const artifact: PublicArtifact = { format: 'omi-public-project-resource', version: '0.1.0', projection };
  return encode(artifact, outputLimit);
}

export async function previewPublication(source: PublicationSource, selection: PublicationSelection): Promise<Review> {
  const selectionText = encode(selection, decisionLimit);
  const outputText = materialize(source, JSON.parse(selectionText) as PublicationSelection);
  const [sourceSha256, outputSha256] = await Promise.all([sha256(source.sourceText), sha256(outputText)]);
  return Object.freeze({ source, sourceText: source.sourceText, selectionText, outputText, sourceSha256, outputSha256, sizeBytes: encoder.encode(outputText).length });
}
// The same decision shape is accepted by the independent SPEC-360 reference
// reviewer. This is a local explicit consent record, not a signature.
export function approvePublication(review: Review, source: PublicationSource, selection: PublicationSelection, consent: boolean) {
  if (!consent || review.source !== source || review.sourceText !== source.sourceText || review.selectionText !== encode(selection, decisionLimit) ||
      review.outputText !== materialize(source, selection)) return fail();
  return { outputText: review.outputText, decisionText: decisionFor(review) };
}

function decisionFor(review: Review) {
  const { source } = review;
  const binding = { projectId: source.projectId, sourceSha256: review.sourceSha256,
    outputSha256: review.outputSha256, audience: 'public' as const, disposition: 'approve' as const };
  const reviewed = JSON.parse(review.selectionText) as PublicationSelection;
  let decision: ResourceDecision | MetadataDecision;
  if (source.kind === 'metadata' && reviewed.kind === 'metadata')
    decision = { profile: metadataProfile, ...binding, fields: reviewed.fields };
  else if (source.kind !== 'metadata' && reviewed.kind !== 'metadata')
    decision = { profile: publicationProfile, ...binding, resource: { ...source.resource }, selection: reviewed };
  else return fail();
  return encode(decision, source.kind === 'metadata' ? 8 * 1024 : decisionLimit);
}

// JSON string escaping can more than double the size of the private snapshot.
export const evidenceLimit = 2 * (sourceLimit + decisionLimit) + 1024;
export function privateEvidenceText(sourceText: string, decisionText: string): string {
  return JSON.stringify({ format: 'omi-private-publication-review', version: '0.1.0', sourceText, decisionText }, null, 2);
}

const fingerprintLimit = 256;
type FingerprintReason = 'INVALID_FINGERPRINT' | 'NONCANONICAL_FINGERPRINT' | 'SOURCE_LENGTH_DIFFERS' | 'SOURCE_DIGEST_DIFFERS';
type FingerprintFailure =
  | { status: 'fingerprintMismatch'; reason: FingerprintReason }
  | { status: 'fingerprintTooLarge' | 'fingerprintUnreadable' };
type FingerprintError = FingerprintFailure['status'];
export type Verification = FingerprintError | 'match' | 'differentSource' | 'differentOutput' | 'invalidEvidence' | 'tooLarge' | 'unavailable';

type Reopen = (
  createSource: (recorded?: string) => PublicationSource,
  createMetadataSource?: () => PublicationSource,
) => { source: PublicationSource; selection: PublicationSelection };
type SourceImpact = { kind: 'unchanged' } | { kind: 'unavailable' } |
  Extract<OutputDifference, { kind: 'graph' | 'metadata' | 'matrix' }>;
export type VerificationReport =
  | FingerprintFailure
  | { status: Exclude<Verification, 'match' | 'differentOutput' | 'differentSource' | FingerprintError> }
  | { status: 'differentSource'; impact?: SourceImpact }
  | { status: 'differentOutput'; difference?: OutputDifference }
  | { status: 'match'; reopen: Reopen };

// Rebuild the correct kind of workspace source at the point of use.
// Code results reuse only the envelope time. Bind the complete descriptor
// as one project can contain multiple resources.
export function bindPublicationSource(expected: PublicationSource) {
  const { kind, projectId, sourceText } = expected;
  const resource = kind === 'metadata' ? undefined : JSON.stringify(expected.resource);
  return (createSource: (recorded?: string) => PublicationSource, createMetadataSource?: () => PublicationSource) => {
    const source = kind === 'metadata' ? createMetadataSource?.() :
      kind === 'result-table' ? createSource(sourceText) : createSource();
    if (!source || source.kind !== kind || source.projectId !== projectId || source.sourceText !== sourceText ||
        (source.kind !== 'metadata' && JSON.stringify(source.resource) !== resource)) return fail();
    return source;
  };
}

// The private snapshot must preserve the live review bytes exactly. Do
// not reserialize it or obtain it from the historical evidence file.
export function privateReviewSource(source: Pick<PublicationSource, 'sourceText'>) {
  const bytes = encoder.encode(source.sourceText);
  if (!bytes.length || bytes.length > sourceLimit) return fail();
  return bytes;
}

// No selection, decision, resource identifiers or source values in this file.
export async function privateSourceFingerprint(source: Pick<PublicationSource, 'sourceText'>) {
  const bytes = privateReviewSource(source);
  return fingerprintText(bytes.length, await sha256(bytes));
}

function fingerprintText(sourceBytes: number, sourceSha256: string) {
  return JSON.stringify({ format: 'omi-private-source-fingerprint', version: '0.1.0', sourceBytes, sourceSha256 });
}

// Interpret the bounded input only to explain a failed byte comparison.
// A reformatted or ambiguous file can never become a match through parsing.
function fingerprintReason(bytes: Uint8Array, expectedLength: number): FingerprintReason {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const value = parseReviewJson(text) as Record<string, unknown>;
    if (!exact(value, ['format', 'version', 'sourceBytes', 'sourceSha256']) ||
        value.format !== 'omi-private-source-fingerprint' || value.version !== '0.1.0' ||
        typeof value.sourceBytes !== 'number' || !Number.isInteger(value.sourceBytes) ||
        value.sourceBytes < 1 || value.sourceBytes > sourceLimit ||
        typeof value.sourceSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sourceSha256)) return 'INVALID_FINGERPRINT';
    const canonical = fingerprintText(value.sourceBytes, value.sourceSha256);
    // Canonical files are ASCII. Counting bytes also detects a stripped UTF-8 BOM.
    if (canonical !== text || canonical.length !== bytes.length) return 'NONCANONICAL_FINGERPRINT';
    return value.sourceBytes !== expectedLength ? 'SOURCE_LENGTH_DIFFERS' : 'SOURCE_DIGEST_DIFFERS';
  } catch { return 'INVALID_FINGERPRINT'; }
}

type FingerprintReport = FingerprintFailure | { status: 'fingerprintMatch' } | { status: 'recheckFailed' };

async function compareFingerprint(file: Blob, sourceBytes: number, sourceSha256: string):
  Promise<FingerprintFailure | { status: 'fingerprintMatch' }> {
  if (file.size > fingerprintLimit) return { status: 'fingerprintTooLarge' };
  try {
    const expected = encoder.encode(fingerprintText(sourceBytes, sourceSha256));
    const actual = new Uint8Array(await file.arrayBuffer());
    if (actual.length !== file.size) return { status: 'fingerprintUnreadable' };
    if (expected.length === actual.length && expected.every((byte, i) => byte === actual[i]))
      return { status: 'fingerprintMatch' };
    return { status: 'fingerprintMismatch', reason: fingerprintReason(actual, sourceBytes) };
  } catch { return { status: 'fingerprintUnreadable' }; }
}

// The source-only path never opens a saved selection or returns a Review.
export async function inspectSourceFingerprint(file: Blob, rebuild: () => PublicationSource): Promise<FingerprintReport> {
  if (file.size > fingerprintLimit) return { status: 'fingerprintTooLarge' };
  try {
    const source = rebuild();
    const bytes = encoder.encode(source.sourceText);
    if (!bytes.length || bytes.length > sourceLimit) return { status: 'recheckFailed' };
    const result = await compareFingerprint(file, bytes.length, await sha256(bytes));
    if (rebuild().sourceText !== source.sourceText) return { status: 'recheckFailed' };
    return result;
  } catch { return { status: 'recheckFailed' }; }
}

export async function checkSourceFingerprint(file: Blob, rebuild: () => PublicationSource) {
  return (await inspectSourceFingerprint(file, rebuild)).status;
}

function verifiedSelection(verified: PublicationSource, selectionText: string): Reopen {
  const rebuild = bindPublicationSource(verified);
  return (createSource, createMetadataSource) => {
    const source = rebuild(createSource, createMetadataSource);
    const selection = JSON.parse(selectionText) as PublicationSelection;
    if (selection.kind !== source.kind) return fail();
    if (selection.kind === 'graph') {
      // Membership and ordering are reusable. Names and relationship
      // labels need a fresh opt-in, even on an identical private snapshot.
      for (const item of selection.nodes) item.includeLabel = false;
      for (const item of selection.edges) item.includeLabel = false;
    }
    return { source, selection };
  };
}

// Read a bounded result snapshot as data only. Never recalculate from the
// evidence or feed historical project data back into the open workspace.
function recordedResult(project: ResearchProjectFile, sourceText: string,
  current: Extract<PublicationSource, { kind: 'result-table' }>): PublicationSource | undefined {
  if (!validateEnvelope(project) || project.projectId !== current.projectId ||
      project.resources.some(item => item.path !== undefined) ||
      new Set(project.resources.map(item => item.resourceId)).size !== project.resources.length ||
      encode(project, sourceLimit) !== sourceText) return;
  const resource = project.resources.find(item => item.resourceId === current.resource.resourceId);
  if (!resource || JSON.stringify(descriptor(resource)) !== JSON.stringify(current.resource)) return;
  const table = resource.inline as Table & { sourceResource?: unknown; sourceCaseId?: string };
  if (!Array.isArray(table?.columns) || table.columns.length > 64 ||
      !Array.isArray(table.rows) || table.rows.length > 1000 ||
      !table.columns.every(column => ref(column.id)) ||
      !table.rows.every(row => ref(row.id) && row.values && typeof row.values === 'object' && !Array.isArray(row.values))) return;
  if (resource.resourceId === 'urn:omi:temporary:reviewed-result-table') {
    const original = parseMechanicsProject(JSON.stringify({ ...project, resources: project.resources.filter(item => item !== resource) }));
    const live = JSON.parse(current.sourceText) as ResearchProjectFile;
    const result = live.resources.find(item => item.resourceId === resource.resourceId)?.inline as typeof table;
    if (table.sourceCaseId !== projectWorkspace(original).selected || table.sourceCaseId !== result.sourceCaseId ||
        JSON.stringify(table.sourceResource) !== JSON.stringify(mechanicsSelection(original)) ||
        JSON.stringify(table.sourceResource) !== JSON.stringify(result.sourceResource)) return;
  } else if (resource.resourceId !== 'urn:omi:temporary:code-result' || project.resources.length !== 1) return;
  return { kind: 'result-table', projectId: project.projectId, resource: descriptor(resource), sourceText, table };
}

// Verify the historical pair in memory before measuring the same selection
// on a new revision. Never install a project, execute a result or return a
// preview, approval or reusable selection from the evidence.
async function sourceImpact(output: Blob, sourceText: string, decisionText: string, selection: PublicationSelection,
  current: PublicationSource): Promise<SourceImpact | undefined> {
  if (current.kind !== selection.kind) return;
  const project = parseReviewJson(sourceText) as ResearchProjectFile;
  let previous: PublicationSource;
  if (current.kind === 'result-table') {
    const recorded = recordedResult(project, sourceText, current);
    if (!recorded) return;
    previous = recorded;
  } else if (current.kind === 'graph') previous = graphPublicationSource(project);
  else if (project.resources.some(item => item.resourceType === GRAPH_RESOURCE_TYPE))
    previous = graphMetadataPublicationSource(project);
  else previous = metadataSource(parseMechanicsProject(sourceText));
  if (previous.sourceText !== sourceText || previous.projectId !== current.projectId) return;
  const baseline = await previewPublication(previous, selection);
  if (decisionFor(baseline) !== decisionText || baseline.sizeBytes !== output.size) return;
  const bytes = new Uint8Array(await output.arrayBuffer());
  if (bytes.length !== output.size || !encoder.encode(baseline.outputText).every((byte, i) => byte === bytes[i])) return;
  if (previous.kind === 'graph' && (current.kind !== 'graph' ||
      JSON.stringify(previous.resource) !== JSON.stringify(current.resource))) return { kind: 'unavailable' };
  try {
    const next = materialize(current, selection);
    if (next === baseline.outputText) return { kind: 'unchanged' };
    if (current.kind === 'result-table') {
      const { projection } = JSON.parse(baseline.outputText) as PublicArtifact;
      if (projection.kind === 'graph') return;
      const difference = outputDifference(projection, encoder.encode(next), publicationLimits, 'impact');
      return difference.kind === 'matrix' ? difference : { kind: 'unavailable' };
    }
    const difference = recordDifference(baseline.outputText, encoder.encode(next));
    return difference.kind === 'metadata' || difference.kind === 'graph' ? difference : { kind: 'unavailable' };
  } catch { return { kind: 'unavailable' }; }
}

// Only a matching live workspace and exact files can offer selection reuse.
export async function inspectPublication(output: Blob, evidence: Blob, createSource: (recorded?: string) => PublicationSource,
  createMetadataSource?: () => PublicationSource, fingerprint?: Blob): Promise<VerificationReport> {
  if (fingerprint && fingerprint.size > fingerprintLimit) return { status: 'fingerprintTooLarge' };
  if (output.size > outputLimit || evidence.size > evidenceLimit) return { status: 'tooLarge' };
  if (!output.size || !evidence.size) return { status: 'invalidEvidence' };
  const decode = (bytes: ArrayBuffer) => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  try {
    const record = parseReviewJson(decode(await evidence.arrayBuffer())) as Record<string, unknown>;
    if (!exact(record, ['format', 'version', 'sourceText', 'decisionText']) ||
        record.format !== 'omi-private-publication-review' || record.version !== '0.1.0' ||
        typeof record.sourceText !== 'string' || typeof record.decisionText !== 'string') return { status: 'invalidEvidence' };
    if (encoder.encode(record.sourceText).length > sourceLimit ||
        encoder.encode(record.decisionText).length > decisionLimit) return { status: 'tooLarge' };
    const decision = parseReviewJson(record.decisionText) as ResourceDecision | MetadataDecision;
    if ((decision.profile !== metadataProfile && decision.profile !== publicationProfile) ||
        decision.audience !== 'public' || decision.disposition !== 'approve') return { status: 'invalidEvidence' };
    let source: PublicationSource;
    try {
      if (decision.profile === metadataProfile) {
        if (!createMetadataSource) return { status: 'invalidEvidence' };
        source = createMetadataSource();
      } else source = createSource(record.sourceText);
    } catch { return { status: 'unavailable' }; }
    if (decision.projectId !== source.projectId) return { status: 'differentSource' };
    const selection: PublicationSelection = decision.profile === metadataProfile
      ? { kind: 'metadata', fields: decision.fields } : decision.selection;
    if (record.sourceText !== source.sourceText) {
      // A required fingerprint cannot be bypassed through a comparison.
      if (fingerprint) return { status: 'differentSource' };
      const impact = await sourceImpact(output, record.sourceText, record.decisionText, selection, source);
      if (!impact) return { status: 'differentSource' };
      try { bindPublicationSource(source)(createSource, createMetadataSource); }
      catch { return { status: 'differentSource' }; }
      return { status: 'differentSource', impact };
    }
    const rebuilt = await previewPublication(source, selection);
    // Compare the entire original Studio decision including the descriptor,
    // profile, selection and both recomputed digests. Never restore consent.
    if (record.decisionText !== decisionFor(rebuilt)) return { status: 'invalidEvidence' };
    const expected = encoder.encode(rebuilt.outputText);
    const actual = new Uint8Array(await output.arrayBuffer());
    if (expected.length !== output.size || actual.length !== expected.length || !expected.every((byte, i) => byte === actual[i])) {
      if (source.kind !== 'result-table')
        return { status: 'differentOutput', difference: recordDifference(rebuilt.outputText, actual) };
      const projection = (JSON.parse(rebuilt.outputText) as PublicArtifact).projection;
      if (projection.kind === 'graph') return { status: 'differentOutput' };
      return { status: 'differentOutput', difference: outputDifference(projection, actual, publicationLimits) };
    }
    if (fingerprint) {
      const result = await compareFingerprint(fingerprint, encoder.encode(rebuilt.sourceText).length, rebuilt.sourceSha256);
      // The workspace can change while the third file is being read.
      try { bindPublicationSource(source)(createSource, createMetadataSource); }
      catch { return { status: 'differentSource' }; }
      if (result.status !== 'fingerprintMatch') return result;
    }
    return { status: 'match', reopen: verifiedSelection(source, rebuilt.selectionText) };
  } catch { return { status: 'invalidEvidence' }; }
}

export async function verifyPublication(...args: Parameters<typeof inspectPublication>): Promise<Verification> {
  return (await inspectPublication(...args)).status;
}
