import { useState } from 'react';
import { projectTools } from '../../../i18n/projectTools';
import type { Point } from '../runtime/debugFrames';
import type { ProjectFile } from './project';

export function DebugStack({ point, files, lang, watches, jump }: {
  point: Point; files: ProjectFile[]; lang: string; watches: string[];
  jump: (pos: { from: number; to: number }) => void;
}) {
  const copy = projectTools(lang);
  const [selected, select] = useState(0);
  const { file, line } = point.stack[selected]!;
  const source = files.find(item => item.name === file)!.source;
  const lines = source.split('\n');
  const start = Math.max(0, line - 3);
  const values = new Map(point.locals);
  return <div className="code-stack">
    {!!watches.length && <section aria-label={copy.watches}>
      <strong>{copy.watches}</strong>
      {watches.map(name => <div key={name}><code>{name} = {JSON.stringify(values.get(name)) ?? copy.missingValue}</code></div>)}
    </section>}
    <strong>{copy.stack}</strong>
    <ol aria-label={copy.stack}>{point.stack.map((item, index) =>
      <li key={index}><button type="button" aria-pressed={selected === index} onClick={() => {
        select(index);
        if (item.file === files[0]!.name) {
          const content = files[0]!.source.split('\n');
          const from = content.slice(0, item.line - 1).reduce((n, value) => n + value.length + 1, 0);
          jump({ from, to: from + content[item.line - 1]!.length });
        }
      }}>{item.name} · {item.file}:{item.line}</button></li>)}</ol>
    <pre>{lines.slice(start, line + 2).map((text, i) => {
      const row = start + i + 1;
      const label = row + ' · ' + text + '\n';
      return row === line ? <mark key={row}>{label}</mark> : label;
    })}</pre>
    <pre>{point.locals.map(([key, value]) => key + ' = ' + JSON.stringify(value)).join(' · ')}</pre>
  </div>;
}
