import type { SourceChange } from '../../../model/projectSearch';
import { fileLimit, projectLimit } from '../checks/project';
import { editorText, fingerprint, validTerminalText, type FileSync, type Observed } from './terminalFiles';

export type Draft = { id: string; name: string; source: string };
type Transfer<K> = { kind: K; name: string; draft: Draft; digest: string; text: string };
export type Incoming = Transfer<'incoming'>;
export type Outgoing = Transfer<'outgoing'>;
export type Change = Incoming | Outgoing | { name: string; kind: 'diverged' | 'projectOnly' | 'terminalOnly' | 'unavailable' };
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
  const size = { incoming: 0, outgoing: 0 };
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
      if (kind === 'diverged') { changes.push({ name, kind }); continue; }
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
async function preflight(sync: FileSync, selected: (Incoming | Outgoing)[], target: () => Target) {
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

function checkDraft(sync: FileSync, { kind, draft, name, text }: Incoming | Outgoing, files: Draft[]) {
  const current = findDraft(files, name);
  if (!current || current.id !== draft.id || current.source !== draft.source ||
      !validTerminalText(name, current.source) ||
      sync.baseline.get(name) !== fingerprint(kind === 'incoming' ? editorText(current.source) : text))
    throw Error('Stale draft');
}

export async function pullIncoming(sync: FileSync, selected: Incoming[], target: () => Target) {
  await preflight(sync, selected, target);
  const latest = target();
  for (const row of selected) checkDraft(sync, row, latest.files);
  const edits = selected.map(({ draft, text }) => ({ id: draft.id, before: draft.source, after: text }));
  if (!latest.pullMany(edits)) throw Error('Stale workspace');
  for (const { name, text } of selected) sync.remember(name, text);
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
