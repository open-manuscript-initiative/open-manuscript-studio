import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { previewResultStatus, type SourceUnit } from '../../../editor/codeDocument';
import { editorTools } from '../../../i18n/editorTools';
import { searchCopy } from '../../../i18n/sourceSearch';
import { previewChanges, type SourceChange } from '../../../model/projectSearch';
import type { CodeTarget } from '../useCodeEditor';
import type { RenamePlan } from './symbolRename';
import { CheckSession } from './workerSession';
import { renameTools, type Toolchain } from '../runtime/toolchain';
import { withinBudget } from './project';

export type RenameLookup = { mode: 'rename'; local?: boolean; files: SourceUnit[]; position: number };

export function SymbolRenamePanel({ lang, tools, lookup, files, workspace, draft, busy, apply, close }: {
  lang: string; tools?: Toolchain; lookup: RenameLookup; files: SourceUnit[];
  workspace: NonNullable<NonNullable<CodeTarget>['workspace']>; draft: boolean; busy: boolean;
  apply: (changes: SourceChange[]) => void; close: () => void;
}) {
  const copy = editorTools(lang);
  const search = searchCopy(lang);
  const current = useSyncExternalStore(workspace.subscribe, workspace.current);
  const [snapshot] = useState(tools?.files);
  const stale = !current || lookup.files !== files || (lookup.local && (!tools || snapshot !== tools.files));
  const [next, setName] = useState('');
  const [plan, setPlan] = useState<RenamePlan | null>();
  const [running, setRunning] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => { field.current?.focus(); return () => active.current?.abort(); }, []);
  useEffect(() => { if (stale) active.current?.abort(); }, [stale]);
  const preview = useMemo(() => {
    if (!plan || stale) return;
    const changes = previewChanges(files, plan.edits, edit => edit.after);
    if (!changes?.length) return;
    const replacements = new Map(changes.map(item => [item.id, item.after]));
    const edited = files.map(file => replacements.has(file.id) ? { ...file, source: replacements.get(file.id)! } : file);
    const outdated = previewResultStatus(files, edited, workspace.results ?? []).filter(r =>
      r.before !== 'outdated' && r.after === 'outdated').length;
    return { changes, outdated };
  }, [plan, files, workspace, stale]);
  async function review() {
    if (!next || running || busy || stale || draft) return;
    if (!withinBudget(files)) return setPlan(null);
    const controller = new AbortController();
    active.current = controller;
    setRunning(true);
    setPlan(undefined);
    const worker = lookup.local ? undefined : new CheckSession(true);
    try {
      const result = worker ? await worker.symbols({ ...lookup, next }, controller.signal) :
        await renameTools(tools!, files, lookup.position, next, controller.signal);
      if (!controller.signal.aborted) setPlan(result && 'edits' in result ? result : null);
    } catch {
      if (!controller.signal.aborted) setPlan(null);
    } finally { worker?.dispose(); setRunning(false); }
  }
  return <section className="code-search" aria-label={copy.rename}>
    <div>
      <strong>{copy.rename}</strong>
      {!draft && !stale && <>
        <input ref={field} aria-label={copy.next} placeholder={copy.next} maxLength={128}
          disabled={running} value={next} onChange={event => { setName(event.target.value); setPlan(undefined); }}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void review(); }} />
        <button type="button" disabled={!next || running || busy} onClick={() => void review()}>{copy.review}</button>
      </>}
      <span role="status">{stale ? search.stale : draft ? copy.saved : running ? copy.prepare :
        plan === null || (plan && !preview) ? copy.conflict : ''}</span>
      <button type="button" aria-label={search.close} onClick={close}><X /></button>
    </div>
    {lookup.local && tools && !stale && <details>
      <summary>{copy.localRename} · {tools.files.length} / {files.length}</summary>
      <ul>{tools.files.map(file => <li key={file.name}>{file.name}</li>)}</ul>
    </details>}
    {!draft && preview && plan && <>
      <div>
        <span>{search.changes} · {preview.changes.length} · {search.results} · {preview.outdated}</span>
        <button type="button" className="code-replace" disabled={busy} onClick={() => apply(preview.changes)}>{copy.apply}</button>
      </div>
      <ol>{plan.edits.map(({ index, from, to, after }) => {
        const { name, source } = files[index]!;
        return <li key={index + '-' + from}>
          <b>{name} · {source.slice(0, from).split('\n').length}</b>
          <code><mark>{source.slice(from, to)}</mark> → <ins>{after}</ins></code>
        </li>;
      })}</ol>
    </>}
  </section>;
}
