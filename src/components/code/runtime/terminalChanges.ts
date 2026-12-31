import type { SourceChange } from '../../../model/projectSearch';
import { fileLimit, projectLimit } from '../checks/project';
import { editorText, fingerprint, validTerminalText, type FileSync } from './terminalFiles';

export type Draft = { id: string; name: string; source: string };
export type Incoming = { kind: 'incoming'; name: string; draft: Draft; digest: string; text: string };
export type Change = Incoming | { name: string; kind: 'outgoing' | 'diverged' | 'projectOnly' | 'terminalOnly' | 'unavailable' };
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
  let size = 0, same = 0, done = 0;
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
      if (base === fingerprint(local)) {
        size += new TextEncoder().encode(text).length;
        if (size > projectLimit) throw Error('Preview limit');
        changes.push({ name, kind: 'incoming', draft, text, digest });
      } else {
        changes.push({ name, kind: base === fingerprint(text) ? 'outgoing' : 'diverged' });
      }
    } catch { changes.push({ name, kind: 'unavailable' }); }
  }
  progress(done, paths.size);
  return { list, changes, same };
}

// Re-read all the chosen copies before one editor transaction. The shell
// stays independent and may change again after its last read.
export async function pullIncoming(sync: FileSync, selected: Incoming[], target: () => Target) {
  if (!selected.length || selected.length > fileLimit ||
      new Set(selected.map(row => row.draft.id)).size !== selected.length) throw Error('Invalid selection');
  for (const row of selected) {
    target();
    const copy = await sync.read(row.name);
    if (copy.digest !== row.digest || copy.source === undefined || editorText(copy.source) !== row.text ||
        !validTerminalText(row.name, row.text)) throw Error('Stale terminal file');
  }
  const latest = target();
  const edits = selected.map(({ draft, name, text }) => {
    const current = findDraft(latest.files, name);
    if (!current || current.id !== draft.id || current.source !== draft.source ||
        sync.baseline.get(name) !== fingerprint(editorText(current.source))) throw Error('Stale draft');
    return { id: draft.id, before: draft.source, after: text };
  });
  if (!latest.pullMany(edits)) throw Error('Stale workspace');
  for (const { name, text } of selected) sync.remember(name, text);
}
