import { useMemo, useState } from 'react';
import { development } from '../../i18n/development';
import type { github, Listing, RemoteFile } from '../../integrations/github/client';

type Api = ReturnType<typeof github>;

export function LineHistory({ api, target, file, source, locale, check, run }: {
  api: Api; target: Listing; file: RemoteFile; source: string; locale: string;
  check: () => void; run: (action: () => Promise<void>) => Promise<void>;
}) {
  const copy = development(locale);
  const [rows, setRows] = useState<Awaited<ReturnType<Api['lineHistory']>>>();
  const [number, select] = useState('1');
  const lines = useMemo(() => source.replace(/\n$/, '').split('\n'), [source]);
  const line = Number(number);
  const match = Number.isInteger(line) && rows?.find(row => row.start <= line && row.end >= line);
  return <details>
    <summary>{copy.blame} · {file.name}</summary>
    <p>{target.branch} · {target.head.slice(0, 7)} · {copy.remoteLine}</p>
    <div className="row">
      <label>{copy.lineNumber}<input type="number" value={number} min={1} max={lines.length}
        onChange={event => select(event.target.value)} /></label>
      <button disabled={line <= 1} onClick={() => select(String(line - 1))}>−1</button>
      <button disabled={line >= lines.length} onClick={() => select(String(line + 1))}>+1</button>
      {!rows && <button disabled={lines.length > 5000} onClick={() => void run(async () => {
        const ranges = await api.lineHistory(target, file, lines.length);
        check();
        setRows(ranges);
      })}>{copy.blame}</button>}
    </div>
    {lines.length > 5000 && <p>{copy.blameLimit}</p>}
    {lines[line - 1] !== undefined && <pre>{line} · {lines[line - 1]}</pre>}
    {match && <p role="status">
      <a href={match.url} target="_blank" rel="noopener noreferrer">{match.sha.slice(0, 7)} · {match.title}</a>
      {' · '}{match.author} · {new Date(match.date).toLocaleDateString(locale)} · {match.start}–{match.end}
    </p>}
  </details>;
}
