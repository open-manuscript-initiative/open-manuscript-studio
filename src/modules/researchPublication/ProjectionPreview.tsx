import { useState, type ReactNode } from 'react';
import { ChartPreview } from '../../components/ChartPreview';
import type { PublicationCopy } from './copy';
import type { PublicProjection } from './review';
import { canKeepRows, previewChart, previewPage, previewSize, type PreviewItem } from './previewPage';

function Records<T extends object>({ records, title, size, t, actions, children }: {
  records: T[]; title: string; size: number; t: PublicationCopy;
  actions?: (matches: PreviewItem<T>[]) => ReactNode;
  children: (items: PreviewItem<T>[]) => ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const { current, pages, count, matches, items } = previewPage(records, query, page, size);
  return <section className="research-preview-records" aria-label={title}>
    <div className="research-publication-actions">
      <strong role="status">{title} · {count} / {records.length}</strong>
      {records.length > 0 && <label>{t.findPreview}
        <input type="search" autoComplete="off" spellCheck={false} aria-label={t.findPreview + ' · ' + title}
          value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
      </label>}
      {pages > 1 && <>
        <button type="button" disabled={!current} onClick={() => setPage(current - 1)}>{t.prev}</button>
        <label>{t.page}
          <select value={current} onChange={event => setPage(Number(event.target.value))}>
            {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>{i + 1} / {pages}</option>)}
          </select>
        </label>
        <button type="button" disabled={current === pages - 1} onClick={() => setPage(current + 1)}>{t.next}</button>
      </>}
    </div>
    {query.trim() && <p className="research-publication-hint">{t.previewFilterHint}</p>}
    {count > 0 && count < records.length && actions?.(matches)}
    {count > 0 ? <div key={current + '-' + query}>{children(items)}</div>
      : records.length > 0 && <p>{t.noMatches}</p>}
  </section>;
}

export function ProjectionPreview({ projection, t, keep }: {
  projection: PublicProjection; t: PublicationCopy; keep?: (positions: number[]) => void;
}) {
  const size = previewSize(projection);
  if (projection.kind === 'graph') return <>
    <Records records={projection.nodes} title={t.nodes} size={size} t={t}>{items =>
      <ol className="research-publication-summary">{items.map(({ value: node, index }) =>
        <li key={node.id} value={index + 1}>{node.id} · {node.kind} · {node.label ?? t.omitted}</li>)}</ol>}
    </Records>
    <Records records={projection.edges} title={t.edges} size={size} t={t}>{items =>
      <ol className="research-publication-summary">{items.map(({ value: edge, index }) =>
        <li key={edge.id} value={index + 1}>{edge.id} · {edge.from}{edge.directed ? ' → ' : ' — '}{edge.to} · {edge.kind} · {edge.pedigree} · {edge.certainty} · {edge.label ?? t.omitted}</li>)}</ol>}
    </Records>
  </>;
  return <Records records={projection.rows} title={t.rows} size={size} t={t} actions={matches =>
    keep && (canKeepRows(projection, matches) ? <div className="research-publication-actions">
      <button type="button" onClick={() => keep(matches.map(item => item.index))}>{t.keepRows} ({matches.length})</button>
      <span className="research-publication-hint">{t.keepHint}</span>
    </div> : <p role="status">{t.sectorRequired}</p>)}>{items => {
    const chart = projection.kind === 'result-chart' && previewChart(projection, items, t.otherRows);
    return <>
      {chart && <>
        <ChartPreview emptyLabel={t.failed} data={chart.data} />
        {items.length < projection.rows.length && <p className="research-publication-hint">
          {chart.grouped ? t.sectorHint : t.chartPageHint}
        </p>}
      </>}
      <p>{t.columns} · {projection.columns.length}</p>
      <div className="research-publication-table" tabIndex={0}><table>
        <thead><tr><th scope="col">{t.row}</th>{projection.columns.map((column, i) => <th key={i} scope="col">
          {column.label}{column.unit && ' [' + column.unit + ']'}</th>)}</tr></thead>
        <tbody>{items.map(({ value, index }) => <tr key={index}>
          <th scope="row">{index + 1}</th>{value.map((cell, j) =>
            <td key={j}>{cell === null ? <code>null</code> : String(cell)}</td>)}</tr>)}</tbody>
      </table></div>
    </>;
  }}</Records>;
}
