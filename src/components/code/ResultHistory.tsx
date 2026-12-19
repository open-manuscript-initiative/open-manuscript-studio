import { resultComparisonCopy } from '../../i18n/resultComparison';
import { lazy, Suspense, useContext, useMemo, useState, useSyncExternalStore } from 'react';
import type { Editor } from '@tiptap/core';
import { useStudioStore } from '../../app/useStudioStore';
import { useTranslation } from '../../i18n';
import { resultHistoryCopy } from '../../i18n/resultHistory';
import type { DataVisual } from '../../model/refreshVisualData';
import { readResultHistory } from '../../model/resultHistory';
import type { OmiResultChange } from '../../types/omi';
import { activeSharedResults, restoreSharedResult, subscribeResultsOwner } from './beforePublication';
import { sharedWritable, type ApplyOutcome } from './sharedResults';
import { ReviewCodeContext } from './useCodeEditor';

const ResultComparison = lazy(() => import('./ResultComparison'));

export function ResultAttribution({ change, locale }: { change?: OmiResultChange; locale: string }) {
  const copy = resultHistoryCopy(locale);
  if (!change) return <span>{copy.unknown}</span>;
  return <span>{copy[change.action]} <bdi>{change.actor}</bdi> · <time dateTime={change.at} title={change.at}>
    {new Date(change.at).toLocaleString(locale)}
  </time></span>;
}

export function ResultHistory({ editor, id, data }: { editor: Editor; id: string; data: DataVisual }) {
  const { locale } = useTranslation();
  const copy = resultHistoryCopy(locale);
  const review = useContext(ReviewCodeContext);
  const manuscriptId = useStudioStore(state => state.manuscript.id);
  const shared = useSyncExternalStore(subscribeResultsOwner, () => activeSharedResults(manuscriptId));
  const [comparison, compare] = useState<{ index: number; snapshot: string }>();
  const [selection, select] = useState<{ index: number; snapshot: string; session: typeof shared }>();
  const [status, setStatus] = useState<'pending' | 'done' | Exclude<ApplyOutcome, 'applied'>>();
  const history = useMemo(() => readResultHistory(data), [data]);
  if (!history) return null;
  const canEdit = () => !!review && !editor.isDestroyed && editor.isEditable && editor.view.dom.isConnected;
  const writable = shared && sharedWritable(shared) && canEdit();
  const selected = selection && shared === selection.session && JSON.stringify(data) === selection.snapshot
    ? selection.index : undefined;

  async function restore() {
    if (selected === undefined || !writable || status === 'pending') return;
    select(undefined);
    setStatus('pending');
    try {
      const outcome = await restoreSharedResult(id, data, selected, canEdit);
      setStatus(outcome === 'applied' ? 'done' : outcome);
    } catch { setStatus('unconfirmed'); }
  }

  return <div className="omi-linked-history">
    <ResultAttribution change={history.current} locale={locale} />
    {history.previous.length > 0 && <details onToggle={event => {
      if (!event.currentTarget.open) select(undefined);
    }}>
      <summary>{copy.history} ({history.previous.length})</summary>
      <ol>{history.previous.map(({ change, cells }, index) => (
        <li key={index}>
          <ResultAttribution change={change} locale={locale} /> · {cells.length} × {cells[0]!.length}
          <div className="omi-history-preview">
            {cells.slice(0, 4).map((row, i) => <div key={i}>
              {row.slice(0, 5).map(value => value.length > 48 ? value.slice(0, 48) + '…' : value).join('  ·  ')}
              {row.length > 5 && ' …'}
            </div>)}
            {cells.length > 4 && '…'}
          </div>
          <button type="button" onClick={() => {
            select(undefined);
            compare({ index, snapshot: JSON.stringify(data) });
          }}>{resultComparisonCopy(locale).compare}</button>
          {writable && (selected === index ? <>
            <p>{copy.warning}</p>
            <button type="button" onClick={restore}>{copy.confirm}</button>
            <button type="button" onClick={() => select(undefined)}>{copy.cancel}</button>
          </> : <button type="button" disabled={status === 'pending'} onClick={() => {
            setStatus(undefined);
            select({ index, snapshot: JSON.stringify(data), session: shared });
          }}>{copy.restore}</button>)}
        </li>
      ))}</ol>
    </details>}
    {comparison && <Suspense fallback={<span role="status">{resultComparisonCopy(locale).title}…</span>}>
      <ResultComparison manuscriptId={manuscriptId} blockId={id} locale={locale} data={data} version={comparison.snapshot === JSON.stringify(data)
        ? history.previous[comparison.index] : undefined} onClose={() => compare(undefined)}
        previousInfo={<ResultAttribution change={history.previous[comparison.index]?.change} locale={locale} />}
        currentInfo={<ResultAttribution change={history.current} locale={locale} />} />
    </Suspense>}
    {status && <span role="status">{copy[status]}</span>}
  </div>;
}
