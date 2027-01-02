import { TerminalWatch, useTerminalWatch } from './TerminalWatch';
import type { SourceChange } from '../../model/projectSearch';
import { TerminalChanges } from './TerminalChanges';
import { findDraft, mergeDrafts, pullIncoming, pushOutgoing, scanChanges, type Draft as File, type SendResult } from './runtime/terminalChanges';
import { TerminalMerge } from './TerminalMerge';
import { projectFileName, languageForFile } from '../../model/codeFiles';
import { useLayoutEffect, useRef, useState } from 'react';
import { syncCopy } from '../../i18n/terminalSync';
import { editorText, validTerminalText, type FileSync } from './runtime/terminalFiles';

export type SyncProps = {
  files: File[];
  pullMany: (edits: SourceChange[]) => boolean;
  create?: (name: string, source: string) => boolean;
  project: boolean;
};
type Preview = Awaited<ReturnType<FileSync['read']>> & ReturnType<FileSync['compare']> & { file?: File; revision: number };

export function TerminalSync(props: SyncProps & { lang: string; sync: FileSync; disabled: boolean }) {
  const { files, sync, disabled } = props;
  const t = syncCopy(props.lang);
  const [list, setList] = useState<{ names: string[]; truncated: boolean }>();
  const [review, setReview] = useState<Awaited<ReturnType<typeof scanChanges>>>();
  const [delivery, setDelivery] = useState<SendResult[]>();
  const [progress, setProgress] = useState('');
  const cancel = useRef(false);
  const [name, choose] = useState(files[0]!.name);
  const [preview, show] = useState<Preview>();
  const revision = useRef(0);
  const [busy, wait] = useState(false);
  const watch = useTerminalWatch(sync, files, busy || disabled);
  const [message, report] = useState('');
  const current = useRef<typeof props | null>(null);
  useLayoutEffect(() => {
    current.current = props;
    return () => { current.current = null; };
  });
  const names = new Set([name, ...files.map(f => f.name), ...list?.names ?? []]);
  function target() {
    const latest = current.current;
    if (!latest || latest.disabled || latest.sync !== sync) throw Error('Closed');
    return latest;
  }
  async function scan() {
    cancel.current = false;
    show(undefined);
    setReview(undefined);
    setList(undefined);
    setProgress(t.scan);
    try {
      const result = await scanChanges(sync, files, (done, total) => {
        target();
        if (cancel.current) throw Error('Cancelled');
        setProgress(done + ' / ' + total);
      });
      setList(result.list);
      setReview(result);
    } catch (error) {
      if (!cancel.current) throw error;
    } finally { setProgress(''); }
  }
  async function compare(path: string) {
    show(undefined);
    choose(path);
    const file = findDraft(files, path);
    const snapshot = await sync.read(path);
    if (!file && snapshot.source === undefined) throw Error('Missing file');
    const comparison = sync.compare(path, file?.source, snapshot.source);
    show({ ...snapshot, file, ...comparison, revision: ++revision.current });
    if (file && comparison.equal) sync.remember(path, file.source);
  }
  async function perform(action: () => Promise<void>) {
    if (busy || disabled) return;
    wait(true);
    setDelivery(undefined);
    report('');
    try {
      if (sync.watch) await sync.watch.review(async () => { target(); await action(); });
      else await action();
    } catch { show(undefined); setReview(undefined); report(t.stale); }
    finally { wait(false); }
  }
  const local = preview?.file;
  const remote = preview?.source;
  const targetName = projectFileName(name, languageForFile(name));
  const collision = !local && files.some(f => f.name.normalize() === targetName.normalize());
  const { equal, conflict, plan } = preview ?? {};
  function checked() {
    const latest = target();
    const file = findDraft(latest.files, name);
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
          !(local ? text === local.source || latest.pullMany([{ id: local.id, before: local.source, after: text }]) : latest.create?.(targetName, text))) throw Error('Stale file');
      // The terminal keeps its reviewed version until the user pushes the merged draft.
      if (local || targetName === name) sync.remember(name, remote);
      if (text !== editorText(remote)) message = t.merged;
    } else throw Error('Missing file');
    show(undefined);
    setReview(undefined);
    report(message);
  }
  return <details className="terminal-sync">
    <summary>{t.title}{watch.enabled && <span> · {watch.result === 'failed' ? t.watchFailed :
      watch.result ? t.changes + ' · ' + watch.result.differences.length : t.checking}</span>}</summary>
    {sync.watch && <TerminalWatch lang={props.lang} status={watch} disabled={disabled || busy}
      compare={path => void perform(() => compare(path))} />}
    <p>{t.hint}</p>
    <div className="code-tools">
      <button type="button" disabled={busy || disabled} onClick={() => void perform(async () => {
        show(undefined); setReview(undefined); setList(await sync.list());
      })}>{t.refresh}</button>
      <button type="button" disabled={busy || disabled} onClick={() => void perform(scan)}>{t.scan}</button>
      {progress && <><span role="status">{progress}</span>
        <button type="button" onClick={() => { cancel.current = true; }}>{t.cancel}</button></>}
      <select aria-label={t.file} value={name} disabled={busy} onChange={event => {
        choose(event.target.value); show(undefined); report('');
      }}>{[...names].map(path => <option key={path}>{path}</option>)}</select>
      <button type="button" disabled={busy || disabled} onClick={() => void perform(() => compare(name))}>{t.compare}</button>
    </div>
    {list?.truncated && <p>{t.partial}</p>}
    {message && <p role="status">{message}</p>}
    {delivery && <section aria-label={t.delivery}>
      <strong role="status">{delivery.every(row => row.status === 'sent') ? t.saved : t.interrupted}</strong>
      <ul>{delivery.map(row => <li key={row.name}><bdi>{row.name}</bdi> · {t[row.status]}</li>)}</ul>
    </section>}
    {review && <TerminalChanges review={review} lang={props.lang} disabled={disabled || busy}
      compare={path => void perform(() => compare(path))} apply={rows => void perform(async () => {
        await pullIncoming(sync, rows, target);
        show(undefined);
        setReview(undefined);
        report(t.saved);
      })} merge={rows => void perform(async () => {
        await mergeDrafts(sync, rows, target);
        show(undefined);
        setReview(undefined);
        report(t.batchMerged);
      })} send={rows => void perform(async () => {
        show(undefined);
        setReview(undefined);
        cancel.current = false;
        setProgress(t.checking);
        try {
          const results = await pushOutgoing(sync, rows, () => {
            if (cancel.current) throw Error('Cancelled');
            return target();
          }, index => setProgress(t.sending + ' ' + (index + 1) + ' / ' + rows.length));
          setDelivery(results);
        } catch (error) {
          if (!cancel.current) throw error;
          report(t.cancelled);
        } finally { setProgress(''); }
      })} />}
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
