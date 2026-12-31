import { useState } from 'react';
import { syncCopy } from '../../i18n/terminalSync';
import type { Incoming, scanChanges } from './runtime/terminalChanges';

export function TerminalChanges({ review, lang, disabled, compare, apply }: {
  review: Awaited<ReturnType<typeof scanChanges>>; lang: string; disabled: boolean;
  compare: (name: string) => void; apply: (rows: Incoming[]) => void;
}) {
  const t = syncCopy(lang);
  const [picked, pick] = useState(new Set<string>());
  const selected = review.changes.filter((row): row is Incoming => row.kind === 'incoming' && picked.has(row.name));
  return <section className="terminal-changes" aria-label={t.changes}>
    <strong>{t.changes} · {review.changes.length}</strong> · {t.identical} · {review.same}
    {review.changes.some(row => row.kind === 'incoming') && <p>{t.batchHint}</p>}
    {review.changes.map(row => <div key={row.name}>
      <div className="code-tools">
        {row.kind === 'incoming' && <input type="checkbox" disabled={disabled} aria-label={t.select + ' ' + row.name}
          checked={picked.has(row.name)} onChange={event => {
            const next = new Set(picked);
            if (event.target.checked) next.add(row.name);
            else next.delete(row.name);
            pick(next);
          }} />}
        <button type="button" disabled={disabled} dir="ltr" onClick={() => compare(row.name)}>{row.name}</button>
        <span>{t[row.kind]}</span>
      </div>
      {row.kind === 'incoming' && picked.has(row.name) && <div className="terminal-versions">
        <div>{t.project}<pre dir="ltr">{row.draft.source || <em>{t.empty}</em>}</pre></div>
        <div>{t.terminal}<pre dir="ltr">{row.text || <em>{t.empty}</em>}</pre></div>
      </div>}
    </div>)}
    {selected.length > 0 && <div className="code-tools">
      <button type="button" disabled={disabled} onClick={() => apply(selected)}>{t.pullMany} ({selected.length})</button>
    </div>}
  </section>;
}
