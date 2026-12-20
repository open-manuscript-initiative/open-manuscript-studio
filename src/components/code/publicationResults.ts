import { runRecord } from '../../model/runRecord';
import { readResultHistory, recordResult } from '../../model/resultHistory';
import type { JSONContent } from '@tiptap/core';
import { compareResult, entryFirst, projectFileName, runDigest, type SourceUnit, sourceDigest, sourceLanguage, type CodeLanguage, type ResultStatus } from '../../editor/codeDocument';
import { walkManuscriptStructure, mapManuscriptBlocks } from '../../model/manuscriptTreeTraversal';
import { refreshVisualData, type DataVisual } from '../../model/refreshVisualData';
import type { OmiBlock, OmiSection } from '../../types/omi';
import { chartResult, readDataOutput, tableResult } from './visualOutput';
import { canRun, type Runnable } from './runtime/protocol';
import type { LocalOutcome } from './runtime/localRun';

interface Source {
  id: string;
  language: CodeLanguage;
  text: string;
  digest: string;
  name: string;
  project?: SourceUnit[];
}

export interface CheckedResult {
  id: string;
  section: string;
  data: DataVisual;
  status: ResultStatus;
  source?: Source;
}

function readSource(block: OmiBlock): Source | undefined {
  if (block.visual) return;
  try {
    const doc = JSON.parse(block.content) as JSONContent;
    const node = doc.type === 'doc' && doc.content?.length === 1 ? doc.content[0] : undefined;
    if (node?.type !== 'codeBlock' || node.attrs?.language === 'output' ||
        node.content?.some(part => part.type !== 'text' || typeof part.text !== 'string')) return;
    const language = sourceLanguage(node.attrs?.language);
    const text = (node.content ?? []).map(part => part.text).join('');
    const raw = node.attrs?.omiSourceName;
    const name = projectFileName(typeof raw === 'string' ? raw : 'source', language);
    return { id: block.id, name, language, text, digest: sourceDigest(language, text) };
  } catch { return; }
}

// Scan the editable manuscript before publication strips hidden sources and link
// metadata. In a volume the active editor can contain just one of many studies.
export function checkResults(sections: readonly OmiSection[], project = false): CheckedResult[] {
  const blocks = new Map<string, OmiBlock | undefined>();
  const linked: Array<{ id: string; section: string; data: DataVisual }> = [];
  for (const item of walkManuscriptStructure(sections)) {
    if (item.kind !== 'block') continue;
    const { id, visual } = item.block;
    blocks.set(id, blocks.has(id) ? undefined : item.block);
    if ((visual?.kind === 'table' || visual?.kind === 'chart') && visual.sourceCodeBlockId) {
      linked.push({ id, section: item.section.title, data: visual });
    }
  }
  const sources = new Map<string, Source | undefined>();
  if (project && linked.length) {
    const files: SourceUnit[] = [];
    for (const [id, block] of blocks) {
      if (!block) continue;
      const source = readSource(block);
      sources.set(id, source);
      if (source) files.push({ id, name: source.name, language: source.language, source: source.text });
    }
    for (const { data } of linked) {
      const source = sources.get(data.sourceCodeBlockId!);
      if (source && !source.project) source.project = entryFirst(files, source.id);
    }
  }
  return linked.map(item => {
    const id = item.data.sourceCodeBlockId!;
    const block = blocks.get(id);
    if (block && !sources.has(id)) sources.set(id, readSource(block));
    const source = item.id && blocks.get(item.id) ? sources.get(id) : undefined;
    return { ...item, source, status: source ? compareResult(item.data, runDigest(source.digest, item.data.sourceCodeInputs, source.project)) : 'missingSource' };
  });
}

export function eligible(item: CheckedResult) {
  return item.status !== 'current' && !!item.source?.text.trim() && canRun(item.source.language);
}

export type Proposal = { item: CheckedResult } & (
  | { next: DataVisual }
  | { error: Exclude<LocalOutcome['status'], 'done'> | 'conflict' | 'noData' }
);

export async function previewResults(
  selected: CheckedResult[], signal: AbortSignal,
  run: (language: Runnable, source: string, project?: SourceUnit[]) => Promise<LocalOutcome>,
  progress: (completed: number, total: number) => void,
) {
  const groups = new Map<Source['id'], CheckedResult[]>();
  for (const item of selected) {
    if (!eligible(item) || !item.source) continue;
    const group = groups.get(item.source.id) ?? [];
    group.push(item);
    groups.set(item.source.id, group);
  }
  const proposals: Proposal[] = [];
  let completed = 0;
  for (const group of groups.values()) {
    signal.throwIfAborted();
    const { text, language, project } = group[0]!.source!;
    if (!canRun(language)) continue;
    progress(completed++, groups.size);
    const outcome = await run(language, text, project);
    signal.throwIfAborted();
    proposals.push(...proposeResults(group, group[0]!.source!, outcome));
  }
  return proposals;
}

export function proposeResults(group: CheckedResult[], { language, project, digest, name }: Source, outcome: LocalOutcome) {
  const data = outcome.status === 'done' ? readDataOutput(outcome.output, language) : undefined;
  return group.map((item): Proposal => {
    if (!data) {
      return { item, error: outcome.status === 'done' ? 'noData' : outcome.status };
    }
    const incoming = item.data.kind === 'chart'
      ? chartResult(data, data.header, item.data.chartType) : tableResult(data, data.header);
    const next = incoming && refreshVisualData(item.data, incoming);
    if (!next || outcome.status !== 'done') {
      return { item, error: 'conflict' };
    }
    next.sourceCodeRun = runRecord(language, name, digest, outcome.inputs, project);
    next.sourceCodeDigest = runDigest(digest, outcome.inputs, project);
    if (outcome.inputs?.length) next.sourceCodeInputs = outcome.inputs;
    else delete next.sourceCodeInputs;
    return { item, next };
  });
}

// Only approved results get an author and timestamp. A batch has one time
// across every study, including those without a mounted editor.
export function approvedResults(plans: Proposal[], actor?: string): Proposal[] {
  const at = new Date().toISOString();
  return plans.map(plan => 'next' in plan
    ? { item: plan.item, next: recordResult(plan.item.data, plan.next, actor, 'updated', at) } : plan);
}

export function restoredResult(data: DataVisual, index: number, actor: string) {
  const version = readResultHistory(data)?.previous[index];
  if (!version || !Number.isInteger(index) || index < 0) return;
  const { cells, functionPlot } = version;
  if (Boolean(data.kind === 'chart' && data.functionPlot) !== Boolean(functionPlot)) return;
  // A scatter chart must already contain the label, X and Y columns.
  // Restoring an existing version must not synthesize labels or reshape data.
  if (data.kind === 'chart' && ((data.chartType === 'scatter' && cells[0]!.length !== 3) ||
      !chartResult({ cells, functionPlot, header: true }, true, data.chartType))) return;
  const next = refreshVisualData(data, data.kind === 'chart' ? { ...data, cells, functionPlot } : { ...data, cells });
  if (!next) return;
  if (version.sourceCodeRun) next.sourceCodeRun = version.sourceCodeRun;
  else delete next.sourceCodeRun;
  if (version.sourceCodeInputs) next.sourceCodeInputs = version.sourceCodeInputs;
  else delete next.sourceCodeInputs;
  if (version.sourceCodeDigest) next.sourceCodeDigest = version.sourceCodeDigest;
  else delete next.sourceCodeDigest;
  return recordResult(data, next, actor, 'restored');
}

// Reject the whole selection if a source, link, value or formatting changed
// while the user was reviewing the previews. Never apply a partial transaction.
export function updatedSections(sections: readonly OmiSection[], proposals: Proposal[]) {
  if (!proposals.length) return;
  const live = new Map(checkResults(sections, !!proposals[0]?.item.source?.project).map(item => [item.id, item]));
  const updates = new Map<string, DataVisual>();
  for (const proposal of proposals) {
    const { item } = proposal;
    const current = live.get(item.id);
    if (!('next' in proposal) || !current?.source || current.source.digest !== item.source?.digest ||
        current.source.id !== item.source.id ||
        proposal.next.sourceCodeDigest !== runDigest(current.source.digest, proposal.next.sourceCodeInputs, current.source.project) ||
        updates.has(item.id) || !eligible(current) ||
        JSON.stringify(current.data) !== JSON.stringify(item.data)) return;
    updates.set(item.id, proposal.next);
  }
  return mapManuscriptBlocks(sections, block => {
    const visual = updates.get(block.id);
    return visual ? { ...block, visual } : block;
  });
}
