import { computation } from '../../i18n/computation';
import { validRun } from '../../model/runRecord';
import { useState } from 'react';
import { Link2, Unlink2 } from 'lucide-react';
import type { RefreshTarget } from '../../editor/codeDocument';
import type { DataVisual } from '../../model/refreshVisualData';
import { codeEditorCopy } from '../../i18n/codeEditor';
import { getVisualElementsCopy } from '../../i18n/visualElements';

export function dimensions(data: DataVisual) {
  return data.cells.length + ' × ' + (data.cells[0]?.length ?? 0);
}

export function description(data: DataVisual) {
  const name = (data.kind === 'chart' && data.title) || data.caption ||
    data.cells[0]?.slice(0, 3).map(cell => cell.slice(0, 36)).join(' · ') || '';
  return name.slice(0, 80) + ' (' + dimensions(data) + ')';
}

interface Props {
  targets: RefreshTarget[];
  locale: string;
}

export function ResultOptions({ targets, locale }: Props) {
  const visual = getVisualElementsCopy(locale);
  const copy = codeEditorCopy(locale);
  return targets.map(({ id, data, linked, status }, index) => (
    <option key={id} value={id}>
      {index + 1}. {data.kind === 'chart' ? visual.chart : visual.table} — {description(data)}
      {linked ? ' · ' + copy.linked : ''}
      {status && status !== 'current' ? ' · ' + copy[status] : ''}
    </option>
  ));
}

export function ResultLinks({ targets, locale, onChange, busy }: Props & {
  onChange: (id: string, enabled: boolean) => void;
  busy: boolean;
}) {
  const copy = codeEditorCopy(locale);
  const [id, setId] = useState('');
  const linked = targets.filter(item => item.linked);
  const item = targets.find(target => target.id === id) ?? linked[0] ?? targets[0];
  if (!item) return null;
  const run = item.data.sourceCodeRun;
  const calc = computation(locale);
  const Icon = item.linked ? Unlink2 : Link2;
  return <details className="code-links">
    <summary>{copy.links} ({linked.length})</summary>
    <div className="code-tools">
      <select aria-label={copy.chooseLink} value={item.id} onChange={event => setId(event.target.value)}>
        <ResultOptions targets={targets} locale={locale} />
      </select>
      <button type="button" disabled={busy} onClick={() => onChange(item.id, !item.linked)}>
        <Icon size={16} aria-hidden="true" />
        {item.linked ? copy.unlink : item.data.sourceCodeBlockId ? copy.relink : copy.link}
      </button>
    </div>
    {validRun(run) && <details className="code-run-record">
      <summary>{calc.record}</summary>
      <p>{calc.engine} · {run.runtime} · {run.at}</p>
      <div>{calc.entry} · {run.entry} · <code>{run.digest}</code></div>
      {(!!run.inputs.length || !!run.packages.length) && <strong>{calc.inputs}</strong>}
      {run.packages.map((pin, i) => <div key={i}>{pin}</div>)}
      {run.inputs.map((file, i) => <div key={i}>{file.path} · <code>{file.digest}</code></div>)}
      {run.parameters && <><strong>{calc.parameters}</strong><pre>{run.parameters}</pre></>}
    </details>}
  </details>;
}
