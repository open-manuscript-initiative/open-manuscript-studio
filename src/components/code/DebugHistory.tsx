import { useState } from 'react';
import type { debuggerCopy } from '../../i18n/pythonDebugger';
import { recordedInspection, type RecordedStop } from './runtime/debugHistory';
import { watchedValue } from './runtime/debugInspection';

export function DebugHistory({ entries, clear, expressions, t }: {
  entries: RecordedStop[]; clear: () => void; expressions?: string[]; t: ReturnType<typeof debuggerCopy>;
}) {
  const [selected, select] = useState<number>();
  const index = Math.max(0, entries.findIndex(entry => entry.stop === selected));
  const entry = entries[index];
  const inspection = recordedInspection(entry, entries[index + 1]);
  const previous = new Map(inspection.previous?.locals);
  const reason = entry.reason;
  const cause = reason === 'breakpoint' || reason === 'entry' || reason === 'step' || reason === 'pause' ? t[reason] : reason;
  return <details className="debug-history">
    <summary>{t.history} ({entries.length})</summary>
    <p>{t.historyHint}</p>
    <div className="code-tools">
      <button type="button" disabled={!entries[index + 1]} onClick={() => select(entries[index + 1].stop)}>{t.older}</button>
      <select aria-label={t.chooseStop} value={entry.stop} onChange={event => select(Number(event.target.value))}>
        {entries.map(({ stop, point: { stack: [top] } }) =>
          <option key={stop} value={stop}>#{stop} · {top.file}:{top.line}</option>)}
      </select>
      <button type="button" disabled={!index} onClick={() => select(entries[index - 1].stop)}>{t.newer}</button>
      <button type="button" onClick={clear}>{t.clearHistory}</button>
    </div>
    <div className="debug-record">
      <strong>{t.stack}</strong> · {cause} {entry.truncated && <span> · {t.truncated}</span>}
      {entry.point.stack.map((f, i) => <div key={i} dir="ltr">{f.name} · {f.file}:{f.line}</div>)}
      <strong>{t.locals}</strong>
      {!entry.hasLocals ? <div>{t.missing}</div> : !entry.point.locals.length && <div>—</div>}
      {entry.point.locals.map(([name, value], i) => {
        const before = previous.get(name);
        return <div dir="ltr" key={i}><b>{name}</b> = {before !== undefined && before !== value &&
          <span title={t.changed}><del>{String(before)}</del> → </span>}<code>{String(value)}</code></div>;
      })}
      {!!expressions?.length && <strong>{t.watches}</strong>}
      {expressions?.map(expression => {
        const { current, previous, changed } = watchedValue(expression, inspection);
        return <div dir="ltr" key={expression}><code>{expression}</code> = {changed &&
          <span title={t.changed}><del>{previous}</del> → </span>}<b>{current ?? t.missing}</b></div>;
      })}
    </div>
  </details>;
}
