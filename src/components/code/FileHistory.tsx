import { useLayoutEffect, useMemo, useState } from 'react';
import { addVersion, compareVersions, readVersions, type Version } from './fileVersions';
import { toolCopy } from './localTools';

export function FileHistory({ storage, lang, name, busy, source, restore }: {
  storage: string; lang: string; name: string; busy: boolean; source: string; restore: (value: string) => void;
}) {
  const copy = toolCopy(lang);
  const [versions, list] = useState<Version[]>([]);
  const [index, select] = useState(0);
  const [error, fail] = useState('');
  useLayoutEffect(() => {
    try { list(readVersions(localStorage.getItem(storage) ?? '[]')); }
    catch { fail(copy.storage); }
  }, [storage, copy]);
  const chosen = versions[index];
  const diff = useMemo(() => chosen && compareVersions(chosen.source, source), [chosen, source]);
  function write(next?: Version[]) {
    if (!next) return fail(copy.large);
    try {
      if ((localStorage.getItem(storage) ?? '[]') !== JSON.stringify(versions)) return fail(copy.conflict);
      if (next.length) localStorage.setItem(storage, JSON.stringify(next));
      else localStorage.removeItem(storage);
      select(0); list(next); fail('');
    } catch { fail(copy.storage); }
  }
  return <section className="code-local" aria-label={copy.history}>
    <strong>{copy.history} · {name}</strong>
    <p>{copy.note}</p>
    <div>
      <button type="button" disabled={busy || versions[0]?.source === source}
        onClick={() => write(addVersion(versions, source, Date.now()))}>{copy.snapshot}</button>
      {chosen ? <>
        <label>{copy.choose}<select value={index} onChange={event => select(Number(event.target.value))}>
          {versions.map((v, i) => <option key={i} value={i}>
            {i + 1} · {new Date(v.time).toLocaleString(lang)} · {v.source.length}
          </option>)}
        </select></label>
        <button type="button" disabled={busy || chosen.source === source} onClick={() => restore(chosen.source)}>{copy.restore}</button>
        <button type="button" disabled={busy} onClick={() => write(versions.filter(v => v !== chosen))}>{copy.discard}</button>
      </> : copy.empty}
    </div>
    {error && <p role="alert">{error}</p>}
    {diff && chosen && <>
      {chosen.source === source && <span>{copy.equal}</span>}
      {!!diff.changes.length && <pre className="code-changes">{diff.changes.map(({ added, line, text }, i) =>
        <span key={i} data-added={added}>{added ? '+' : '−'} {line}  {text}</span>)}</pre>}
      {diff.shortened && <p>{copy.more}</p>}
      <details open={diff.shortened}><summary>{copy.past} / {copy.now}</summary>
        <div className="code-version-pair">
          <label>{copy.past}<textarea rows={7} readOnly value={chosen.source} /></label>
          <label>{copy.now}<textarea rows={7} readOnly value={source} /></label>
        </div>
      </details>
    </>}
  </section>;
}
