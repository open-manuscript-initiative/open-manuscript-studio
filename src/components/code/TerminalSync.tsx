import { TerminalMerge } from './TerminalMerge';
import { projectFileName, languageForFile } from '../../model/codeFiles';
import { useLayoutEffect, useRef, useState } from 'react';
import { syncCopy } from '../../i18n/terminalSync';
import { editorText, validTerminalText, type FileSync } from './runtime/terminalFiles';

type File = { id: string; name: string; source: string };
export type SyncProps = {
  files: File[];
  pull: (file: File, source: string) => boolean;
  create?: (name: string, source: string) => boolean;
  project: boolean;
};
type Preview = Awaited<ReturnType<FileSync['read']>> & ReturnType<FileSync['compare']> & { file?: File; revision: number };

export function TerminalSync(props: SyncProps & { lang: string; sync: FileSync; disabled: boolean }) {
  const { files, sync, disabled } = props;
  const t = syncCopy(props.lang);
  const [list, setList] = useState<{ names: string[]; truncated: boolean }>();
  const [name, choose] = useState(files[0]!.name);
  const [preview, show] = useState<Preview>();
  const revision = useRef(0);
  const [busy, wait] = useState(false);
  const [message, report] = useState('');
  const current = useRef<typeof props | null>(null);
  useLayoutEffect(() => {
    current.current = props;
    return () => { current.current = null; };
  });
  const names = new Set([name, ...files.map(f => f.name), ...list?.names ?? []]);
  function find(candidates: File[]) {
    const matches = candidates.filter(f => f.name.normalize() === name.normalize());
    if (matches.length > 1 || (matches[0] && matches[0].name !== name)) throw Error('Ambiguous path');
    return matches[0];
  }
  async function perform(action: () => Promise<void>) {
    if (busy || disabled) return;
    wait(true);
    report('');
    try { await action(); }
    catch { show(undefined); report(t.stale); }
    finally { wait(false); }
  }
  const local = preview?.file;
  const remote = preview?.source;
  const targetName = projectFileName(name, languageForFile(name));
  const collision = !local && files.some(f => f.name.normalize() === targetName.normalize());
  const { equal, conflict, plan } = preview ?? {};
  function checked() {
    const latest = current.current;
    if (!latest || latest.disabled || latest.sync !== sync) throw Error('Closed');
    const file = find(latest.files);
    if (file?.id !== local?.id || file?.source !== local?.source) throw Error('Stale draft');
    return latest;
  }
  async function transfer(push: boolean, merged?: string) {
    if (!preview || (merged === undefined && conflict && !window.confirm(t.confirm))) return;
    checked();
    let message = t.saved;
    if (push && local) await sync.write(name, local.source, preview.digest);
    else if (!push && remote !== undefined) {
      // Recheck both ends after the user has reviewed the preview.
      const copy = await sync.read(name);
      const latest = checked();
      const text = merged ?? editorText(remote);
      if (copy.digest !== preview.digest || !validTerminalText(name, text) || (!local && latest.files.some(f => f.name.normalize() === targetName.normalize())) ||
          !(local ? text === local.source || latest.pull(local, text) : latest.create?.(targetName, text))) throw Error('Stale file');
      // The terminal keeps its reviewed version until the user pushes the merged draft.
      if (local || targetName === name) sync.remember(name, remote);
      if (text !== editorText(remote)) message = t.merged;
    } else throw Error('Missing file');
    show(undefined);
    report(message);
  }
  return <details className="terminal-sync">
    <summary>{t.title}</summary>
    <p>{t.hint}</p>
    <div className="code-tools">
      <button type="button" disabled={busy || disabled} onClick={() => void perform(async () => {
        show(undefined); setList(await sync.list());
      })}>{t.refresh}</button>
      <select aria-label={t.file} value={name} disabled={busy} onChange={event => {
        choose(event.target.value); show(undefined); report('');
      }}>{[...names].map(path => <option key={path}>{path}</option>)}</select>
      <button type="button" disabled={busy || disabled} onClick={() => void perform(async () => {
        show(undefined);
        const file = find(files);
        const snapshot = await sync.read(name);
        if (!file && snapshot.source === undefined) throw Error('Missing file');
        const comparison = sync.compare(name, file?.source, snapshot.source);
        show({ ...snapshot, file, ...comparison, revision: ++revision.current });
        if (file && comparison.equal) sync.remember(name, file.source);
      })}>{t.compare}</button>
    </div>
    {list?.truncated && <p>{t.partial}</p>}
    {message && <p role="status">{message}</p>}
    {equal && <p>{t.same}</p>}
    {preview && !equal && <>
      {conflict && <p role="alert">{t.conflict}</p>}
      {plan && <TerminalMerge key={preview.revision} plan={plan} lang={props.lang} disabled={disabled || busy}
        apply={text => void perform(() => transfer(false, text))} />}
      <div className="terminal-versions">
        <div>{t.project}<pre dir="ltr">{local?.source ?? t.missing}</pre></div>
        <div>{t.terminal}<pre dir="ltr">{remote ?? t.missing}</pre></div>
      </div>
      <div className="code-tools">
        {local && <button type="button" disabled={disabled || busy} onClick={() => void perform(() => transfer(true))}>{t.push}</button>}
        {remote !== undefined && (local || (props.project && remote.length > 0)) &&
          <button type="button" disabled={disabled || busy || collision || (!local && !props.create)}
            onClick={() => void perform(() => transfer(false))}>{local ? t.pull : t.create}{!local && targetName !== name && ' (' + targetName + ')'}</button>}
        {collision && <span>{t.collision}</span>}
        {!local && props.project && !props.create && <span>{t.clean}</span>}
      </div>
    </>}
  </details>;
}
