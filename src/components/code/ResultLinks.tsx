import { computation } from '../../i18n/computation';
import { validRun } from '../../model/runRecord';
import { lazy, Suspense, useState, useSyncExternalStore } from 'react';
import { linkedResultBinding, type LinkedPublication } from './linkedPublication';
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

const Review = lazy(() => import('./CodeResultReview'));

interface ReviewProps {
  language: string;
  digest?: string;
  publication?: LinkedPublication;
}

function StoredResult({ item, locale, publication, language, digest }: ReviewProps & {
  item: RefreshTarget; locale: string; publication: LinkedPublication;
}) {
  const copy = codeEditorCopy(locale);
  const current = useSyncExternalStore(publication.subscribe, publication.current);
  if (!current) return <p role="status">{copy.stale}</p>;
  const binding = linkedResultBinding(publication, item, language, digest);
  if (!binding) return <p>{copy.refreshStored}</p>;
  return <>
    <p>{copy.storedResult}</p>
    <Suspense fallback={<span role="status">…</span>}>
      <Review locale={locale} visual={item.data} runText={() => binding} current={publication.current} />
    </Suspense>
  </>;
}

export function ResultLinks({ targets, locale, onChange, busy, preferredId, ...review }: Props & ReviewProps & {
  preferredId?: string;
  onChange: (id: string, enabled: boolean) => void;
  busy: boolean;
}) {
  const copy = codeEditorCopy(locale);
  const [id, setId] = useState(preferredId ?? '');
  const [expanded, setExpanded] = useState(false);
  const linked = targets.filter(item => item.linked);
  const item = targets.find(target => target.id === id) ?? linked[0] ?? targets[0];
  if (!item) return null;
  const run = item.data.sourceCodeRun;
  const calc = computation(locale);
  const Icon = item.linked ? Unlink2 : Link2;
  return <details className="code-links" onToggle={event => setExpanded(event.currentTarget.open)}>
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
    {expanded && item.linked && <div className="code-result-actions">
      {review.publication
        ? <StoredResult key={item.id} {...review} publication={review.publication} item={item} locale={locale} />
        : <p>{copy.resolveStored}</p>}
    </div>}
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
