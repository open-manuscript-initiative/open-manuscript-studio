import { watchValue } from '../runtime/watch';
import { useState } from 'react';
import { projectTools } from '../../../i18n/projectTools';
import type { ObjectTree, Point, Scalar } from '../runtime/debugFrames';
import type { ProjectFile } from './project';

function Inspect({ name, value, copy }: {
  name: string; value: ObjectTree | Scalar; copy: ReturnType<typeof projectTools>;
}) {
  if (!value || typeof value !== 'object') return <code>{name} = {JSON.stringify(value)}</code>;
  const kind = value.kind === 'cycle' ? copy.cycle : value.kind === 'accessor' ? copy.accessor :
    value.kind === 'other' ? copy.otherValue : value.kind;
  const label = <code>{name} · {kind}{value.cut && ' …'}</code>;
  return value.items.length ? <details><summary>{label}</summary>
    {value.items.map(([key, child], i) => <div key={i}><Inspect name={key} value={child} copy={copy} /></div>)}
  </details> : label;
}

export function DebugStack({ previous, point, files, lang, watches, jump }: {
  previous?: Point; point: Point; files: ProjectFile[]; lang: string; watches: string[];
  jump: (pos: { from: number; to: number }) => void;
}) {
  const copy = projectTools(lang);
  const [selected, select] = useState(0);
  const { file, line } = point.stack[selected]!;
  const source = files.find(item => item.name === file)!.source;
  const lines = source.split('\n');
  const start = Math.max(0, line - 3);
  const variables = (p?: Point) => new Map(watches.map(name => [name, watchValue(name, p)?.value]));
  const before = variables(previous);
  const values = variables(point);
  const objects = point.objects?.filter(([name]) => !watches.includes(name));
  const display = (name: string, value: Scalar | ObjectTree | undefined, change?: 'before' | 'after') => {
    const Tag = change === 'before' ? 'del' : change === 'after' ? 'ins' : 'span';
    if (value && typeof value === 'object') return <Tag><Inspect name={name} value={value} copy={copy} /></Tag>;
    const text = JSON.stringify(value) ?? copy.missingValue;
    return change === 'before' ? <del>{text}</del> : <code>{name} = <Tag>{text}</Tag></code>;
  };
  return <div className="code-stack">
    {!!watches.length && <section aria-label={copy.watches}>
      <strong>{copy.watches}</strong>
      {watches.map(name => {
        const changed = previous && JSON.stringify(before.get(name)) !== JSON.stringify(values.get(name));
        return <div key={name}>{display(name, values.get(name), changed ? 'after' : undefined)}
          {changed && <div><small>{copy.previousValue} </small>{display(name, before.get(name), 'before')}</div>}
        </div>;
      })}
    </section>}
    {!!objects?.length && <section aria-label={copy.objects}>
      <strong>{copy.objects}</strong>
      {objects.map(([name, value]) => <div key={name}><Inspect name={name} value={value} copy={copy} /></div>)}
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
