import { assembled, type Answers, type MergeFile } from '../../../integrations/github/threeWay';
import type { SourceChange } from '../../../model/projectSearch';
import { fileLimit, projectLimit } from '../checks/project';
import { editorText, fingerprint, validTerminalText, type FileSync, type Observed } from './terminalFiles';

export type Draft = { id: string; name: string; source: string };
type Transfer<K> = { kind: K; name: string; draft: Draft; digest: string; text: string };
export type Incoming = Transfer<'incoming'>;
export type Outgoing = Transfer<'outgoing'>;
export type Diverged = Transfer<'diverged'> & { plan: MergeFile };
export type Resolution = { row: Diverged; answers: Answers };
export type Change = Incoming | Outgoing | Diverged | { name: string; kind: 'diverged' | 'projectOnly' | 'terminalOnly' | 'unavailable' };
type Target = { files: Draft[]; pullMany: (edits: SourceChange[]) => boolean };

export function findDraft(files: Draft[], name: string) {
  const matches = files.filter(f => f.name.normalize() === name.normalize());
  if (matches.length > 1 || (matches[0] && matches[0].name !== name)) throw Error('Ambiguous path');
  return matches[0];
}

// Only read names shared by both lists. A terminal-only file may be unrelated
// output. One-sided listings never establish that the other copy was deleted.
export async function scanChanges(sync: FileSync, files: Draft[], progress: (done: number, total: number) => void) {
  const list = await sync.list();
  const names = new Set(list.names);
  if (files.length > fileLimit || new Set(list.names.map(name => name.normalize())).size !== list.names.length)
    throw Error('Ambiguous or oversized list');
  const changes: Change[] = [];
  const size = { incoming: 0, outgoing: 0, diverged: 0 };
  let same = 0, done = 0;
  const paths = new Set([...names, ...files.map(f => f.name)]);
  for (const name of paths) {
    progress(done++, paths.size);
    try {
      const draft = findDraft(files, name);
      if (!draft) { changes.push({ name, kind: 'terminalOnly' }); continue; }
      if (!validTerminalText(name, draft.source)) throw Error('Invalid draft');
      if (!names.has(name)) {
        changes.push({ name, kind: list.truncated ? 'unavailable' : 'projectOnly' });
        continue;
      }
      const { digest, source } = await sync.read(name);
      if (!digest || source === undefined) throw Error('Missing file');
      const text = editorText(source), local = editorText(draft.source);
      if (text === local) { same++; continue; }
      const base = sync.baseline.get(name);
      const kind = base === fingerprint(local) ? 'incoming' : base === fingerprint(text) ? 'outgoing' : 'diverged';
      if (kind === 'diverged') {
        // A missing/evicted common version is a manual comparison only.
        const bytes = new TextEncoder().encode(text).length;
        if (base === undefined || size.diverged + bytes > projectLimit) {
          changes.push({ name, kind });
          continue;
        }
        const { plan } = sync.compare(name, draft.source, text);
        if (!plan || plan.ancestor === null || fingerprint(plan.ancestor) !== base) throw Error('Invalid ancestor');
        size.diverged += bytes;
        // Answers are keyed by the exact conflict objects in this review.
        for (const part of plan.parts) if (typeof part !== 'string') Object.freeze(part);
        Object.freeze(plan.parts);
        changes.push(Object.freeze({ name, kind, draft: Object.freeze({ ...draft }), text, digest, plan: Object.freeze(plan) }));
        continue;
      }
      const bytes = new TextEncoder().encode(kind === 'incoming' ? text : draft.source).length;
      if (size[kind] + bytes > projectLimit) throw Error('Preview limit');
      size[kind] += bytes;
      changes.push({ name, kind, draft, text, digest });
    } catch { changes.push({ name, kind: 'unavailable' }); }
  }
  progress(done, paths.size);
  return { list, changes, same };
}

// Validate the full selection before either direction can change a file.
async function preflight(sync: FileSync, selected: (Incoming | Outgoing | Diverged)[], target: () => Target) {
  if (!selected.length || selected.length > fileLimit ||
      new Set(selected.map(row => row.name.normalize())).size !== selected.length ||
      new Set(selected.map(row => row.draft.id)).size !== selected.length) throw Error('Invalid selection');
  for (const row of selected) {
    target();
    const copy = await sync.read(row.name);
    if (copy.digest !== row.digest || copy.source === undefined || editorText(copy.source) !== row.text ||
        !validTerminalText(row.name, row.text)) throw Error('Stale terminal file');
  }
}

function checkDraft(sync: FileSync, row: Incoming | Outgoing | Diverged, files: Draft[]) {
  const { kind, draft, name, text } = row;
  const base = kind === 'diverged' ? row.plan.ancestor : kind === 'incoming' ? editorText(draft.source) : text;
  const current = findDraft(files, name);
  if (!current || current.id !== draft.id || current.source !== draft.source ||
      !validTerminalText(name, current.source) ||
      base === null || sync.baseline.get(name) !== fingerprint(base))
    throw Error('Stale draft');
}

export async function pullIncoming(sync: FileSync, selected: Incoming[], target: () => Target) {
  return applyDrafts(sync, selected.map(row => ({ row, result: row.text })), target);
}

// Empty output is an edit, never a request to delete a file.
export function mergePreview(plan: MergeFile, answers: Answers) {
  const result = plan.parts.length ? assembled(plan, answers) : '';
  if (typeof result === 'string' && validTerminalText(plan.path, result)) return { result, valid: true as const };
  return { result, valid: false as const };
}

export function previewMerges(selected: Resolution[]) {
  let bytes = 0;
  const previews = selected.map(({ row, answers }) => {
    const preview = mergePreview(row.plan, answers);
    if (preview.valid) bytes += new TextEncoder().encode(preview.result).length;
    return { row, answers, ...preview };
  });
  const oversized = bytes > projectLimit;
  return { previews, oversized, ready: !!selected.length && !oversized && previews.every(item => item.valid) };
}

export async function mergeDrafts(sync: FileSync, selected: Resolution[], target: () => Target) {
  // Capture the approved output before yielding to the broker. Never assemble
  // edits from the visible diff, or apply a subset of a stale selection.
  const { previews, ready } = previewMerges(selected);
  if (!ready) throw Error('Incomplete or invalid merge');
  return applyDrafts(sync, previews.map(({ row, result }) => ({ row, result: result! })), target);
}

async function applyDrafts(sync: FileSync, previews: { row: Incoming | Diverged; result: string }[], target: () => Target) {
  const rows = previews.map(item => item.row);
  await preflight(sync, rows, target);
  const latest = target();
  for (const row of rows) checkDraft(sync, row, latest.files);
  const edits = previews.filter(({ row, result }) => result !== row.draft.source)
    .map(({ row: { draft }, result }) => ({ id: draft.id, before: draft.source, after: result }));
  if (edits.length && !latest.pullMany(edits)) throw Error('Stale workspace');
  // Even a deliberate "keep project" choice acknowledges the terminal
  // snapshot. Any remaining difference can now be sent in a separate review.
  for (const { name, text } of rows) sync.remember(name, text);
}

export type SendResult = { name: string; status: 'sent' | 'unconfirmed' | 'unsent' };

// Each shell write checks the exact raw digest again. A lost acknowledgement
// may mean the write succeeded. Never retry or roll back over concurrent edits.
export async function pushOutgoing(sync: FileSync, selected: Outgoing[], target: () => Target,
  progress: (index: number) => void): Promise<SendResult[]> {
  await preflight(sync, selected, target);
  const latest = target();
  for (const row of selected) checkDraft(sync, row, latest.files);
  const results: SendResult[] = selected.map(({ name }) => ({ name, status: 'unsent' }));
  for (const [index, row] of selected.entries()) {
    const result = results[index]!;
    try {
      progress(index);
      checkDraft(sync, row, target().files);
      result.status = 'unconfirmed';
      await sync.write(row.name, row.draft.source, row.digest);
      result.status = 'sent';
    } catch { break; }
  }
  return results;
}

type Difference = { name: string; kind: Change['kind'] | 'untracked' };

// Notifications are advisory. A click always requests a fresh, complete
// single-file comparison before any transfer or merge becomes available.
export function watchedChanges(sync: FileSync, files: Draft[], observed: Observed) {
  if (files.length > fileLimit) throw Error('Oversized project');
  const { names, digests, truncated } = observed;
  const differences: Difference[] = [];
  const paths = new Set([...digests.keys(), ...names, ...files.map(f => f.name)]);
  const listed = new Set(names);
  function classify(name: string): Difference['kind'] | undefined {
    const draft = findDraft(files, name);
    const digest = digests.get(name);
    if (digest === 'blocked') return 'unavailable';
    if (!draft) return digest === null ? undefined : 'terminalOnly';
    if (!validTerminalText(name, draft.source)) return 'unavailable';
    if (digest === null) return 'projectOnly';
    if (digest === undefined) {
      if (listed.has(name)) return 'untracked';
      return truncated ? 'unavailable' : 'projectOnly';
    }
    const local = fingerprint(editorText(draft.source));
    if (local === digest) return;
    if (sync.baseline.get(name) === digest) return 'outgoing';
    if (sync.baseline.get(name) === local) return 'incoming';
    return 'diverged';
  }
  for (const name of paths) {
    try {
      const kind = classify(name);
      if (kind) differences.push({ name, kind });
    } catch { differences.push({ name, kind: 'unavailable' }); }
  }
  return { differences, truncated };
}
