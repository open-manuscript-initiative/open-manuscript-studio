import { useState } from 'react';
import { syncCopy } from '../../i18n/terminalSync';
import type { Answers } from '../../integrations/github/threeWay';
import { TerminalDiff } from './TerminalDiff';
import { ConflictEditor } from './TerminalMerge';
import { previewMerges, type Diverged, type Incoming, type Outgoing, type Resolution, type scanChanges } from './runtime/terminalChanges';

export function TerminalChanges({ review, lang, disabled, compare, apply, send, merge }: {
  review: Awaited<ReturnType<typeof scanChanges>>; lang: string; disabled: boolean;
  compare: (name: string) => void; apply: (rows: Incoming[]) => void; send: (rows: Outgoing[]) => void;
  merge: (rows: Resolution[]) => void;
}) {
  const t = syncCopy(lang);
  const [picked, pick] = useState(new Map<string, Answers>());
  const incoming = review.changes.filter((row): row is Incoming => row.kind === 'incoming' && picked.has(row.name));
  const outgoing = review.changes.filter((row): row is Outgoing => row.kind === 'outgoing' && picked.has(row.name));
  const merges = review.changes.filter((row): row is Diverged => row.kind === 'diverged' && 'plan' in row && picked.has(row.name))
    .map(row => ({ row, answers: picked.get(row.name)! }));
  const { previews, ready, oversized } = previewMerges(merges);
  const mode = incoming[0]?.kind ?? outgoing[0]?.kind ?? merges[0]?.row.kind;
  const labels = { incoming: t.select, outgoing: t.selectSend, diverged: t.selectMerge };
  function update(name: string, answers?: Answers) {
    const next = new Map(picked);
    if (answers) next.set(name, answers);
    else next.delete(name);
    pick(next);
  }
  return <section className="terminal-changes" aria-label={t.changes}>
    <strong>{t.changes} · {review.changes.length}</strong> · {t.identical} · {review.same}
    {review.changes.some(row => 'draft' in row) && <p>{t.batchHint}</p>}
    {review.changes.map(row => <div key={row.name}>
      <div className="code-tools">
        {'draft' in row && <input type="checkbox"
          disabled={disabled || (!!mode && mode !== row.kind)}
          aria-label={labels[row.kind] + ' ' + row.name}
          checked={picked.has(row.name)} onChange={event => update(row.name, event.target.checked ? new Map() : undefined)} />}
        <button type="button" disabled={disabled} dir="ltr" onClick={() => compare(row.name)}>{row.name}</button>
        <span>{row.kind === 'diverged' && !('plan' in row) ? t.untracked : t[row.kind]}</span>
      </div>
      {(row.kind === 'incoming' || row.kind === 'outgoing') && picked.has(row.name) && <TerminalDiff row={row} lang={lang} />}
    </div>)}
    {merges.length > 0 && <>
      <p>{t.mergeHint}</p>
      {previews.map(({ row, answers, result, valid }) => <section key={row.name} className="terminal-merge" aria-label={row.name}>
        <strong dir="ltr">{row.name}</strong>
        <ConflictEditor plan={row.plan} lang={lang} disabled={disabled} answers={answers}
          setAnswers={next => update(row.name, next)} />
        {typeof result === 'string' && !valid && <p role="alert">{t.invalid}</p>}
        <TerminalDiff key={valid ? 'merged' : 'original'} row={row} lang={lang} merged={valid ? result : undefined} />
      </section>)}
      {oversized && <p role="alert">{t.batchLimit}</p>}
      <div className="code-tools">
        <span role="status">{t.ready} · {previews.filter(item => item.valid).length} / {merges.length}</span>
        <button type="button" disabled={disabled || !ready} onClick={() => {
          if (window.confirm(t.confirmMerge + ' (' + merges.length + ')')) merge(merges);
        }}>{t.acceptMany} ({merges.length})</button>
      </div>
    </>}
    {incoming.length > 0 && <div className="code-tools">
      <button type="button" disabled={disabled} onClick={() => apply(incoming)}>{t.pullMany} ({incoming.length})</button>
    </div>}
    {outgoing.length > 0 && <>
      <p>{t.sendHint}</p>
      <div className="code-tools">
        <button type="button" disabled={disabled} onClick={() => send(outgoing)}>{t.pushMany} ({outgoing.length})</button>
      </div>
    </>}
  </section>;
}
