import { useMemo, useState } from 'react';
import type { PublicationCopy } from './copy';
import type { KeyComparison } from './keyComparison';

const pageSize = 10;

export function KeyComparisonPanel({ t, comparison }: { t: PublicationCopy; comparison: KeyComparison }) {
  const [columns, setColumns] = useState<number[]>([]);
  const [page, setPage] = useState(0);
  const result = useMemo(() => columns.length ? comparison.compare(columns) : undefined, [columns, comparison]);
  const pages = result?.kind === 'compared' ? Math.ceil(result.changes.length / pageSize) : 0;
  return <details className="research-key-comparison">
    <summary>{t.byKey}</summary>
    <p className="research-publication-hint">{t.keyHint}</p>
    <fieldset className="research-publication-choices">
      <legend>{t.keyColumns}</legend>
      <ul>{comparison.labels.map((label, index) => <li key={index}>
        <label className="research-publication-check">
          <input type="checkbox" checked={columns.includes(index)} onChange={event => {
            setColumns(event.target.checked ? [...columns, index] : columns.filter(c => c !== index));
            setPage(0);
          }} />
          {index + 1} · {label}
        </label>
      </li>)}</ul>
    </fieldset>
    {result && result.kind !== 'compared' && <p role="status">{result.side === 'approved' ? t.approved : t.savedRow} {result.row} · {t[result.kind]}</p>}
    {result?.kind === 'compared' && <>
      <p role="status">{t.addedRows} {result.added} · {t.removedRows} {result.removed} · {' '}
        {t.reorderedRows} {result.reordered} · {t.modifiedRows} {result.modified}</p>
      {pages > 0 && <>
        <div className="research-publication-table" key={page}>
          <table>
            <thead><tr><th scope="col">{t.approved}</th><th scope="col">{t.savedRow}</th><th scope="col">{t.rowChanges}</th></tr></thead>
            <tbody>{result.changes.slice(page * pageSize, (page + 1) * pageSize).map(change =>
              <tr key={change.approved === undefined ? 'new-' + change.saved : change.approved}>
                <td>{change.approved ?? '—'}</td><td>{change.saved ?? '—'}</td>
                <td>{change.approved === undefined ? t.addedRows : change.saved === undefined ? t.removedRows :
                  [change.reordered && t.reorderedRows, change.columns.length > 0 &&
                    t.modifiedColumns + ' ' + change.columns.join(', ')].filter(Boolean).join(' · ')}</td>
              </tr>)}</tbody>
          </table>
        </div>
        {pages > 1 && <div className="research-publication-actions">
          <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>{t.prev}</button>
          <span aria-live="polite">{page + 1}/{pages}</span>
          <button type="button" disabled={page + 1 === pages} onClick={() => setPage(page + 1)}>{t.next}</button>
        </div>}
      </>}
    </>}
    <p className="research-publication-hint">{t.keyScope}</p>
  </details>;
}
