import type { OutputDifference } from './outputDifference';
import type { PublicationCopy } from './copy';

export function DifferenceSummary({ t, difference }: { t: PublicationCopy; difference: OutputDifference }) {
  if (difference.kind === 'metadata') return <ul className="research-publication-summary">
    {(['added', 'removed', 'modified'] as const).map(change => difference[change].length > 0 &&
      <li key={change}>{t.metadataChanges[change]} · {difference[change].map(field => t[field]).join(', ')}</li>)}
  </ul>;
  if (difference.kind === 'graph') return <>
    <p>{t.graphPositions}</p>
    <ul className="research-publication-summary">
      {(['nodes', 'edges'] as const).map(group => {
        const { before, after, changed, positions } = difference[group];
        return <li key={group}>{t[group]} · {before} → {after} · {t.changedRecords} {changed}
          {positions.length > 0 && <ul>{positions.map(({ position, fields }) =>
            <li key={position}>{position}. {fields.map(field => t.graphChanges[field]).join(', ')}</li>)}</ul>}
        </li>;
      })}
    </ul>
  </>;
  if (difference.kind !== 'matrix') return <p>{t[difference.kind]}</p>;
  const { chartIssue, chartTypeChanged, headings, expectedRows, actualRows, expectedColumns, actualColumns, changedCells, positions } = difference;
  const summary = <ul className="research-publication-summary">
    {chartTypeChanged && <li>{t.chartChanged}</li>}
    {chartIssue && <li>{t[chartIssue.kind]}
      {'row' in chartIssue && <> · {t.row} {chartIssue.row} · {t.column} {chartIssue.column}</>}
    </li>}
    {(expectedRows !== actualRows || expectedColumns !== actualColumns) && <li>{t.dimensions} · {' '}
      {expectedRows} × {expectedColumns} → {actualRows} × {actualColumns}</li>}
    {headings.length > 0 && <li>{t.headings} · {headings.join(', ')}</li>}
    {changedCells > 0 && <li>{t.cellsChanged} · {changedCells}
      <p>{t.positions}</p>
      <ul>{positions.map(({ row, column }) =>
        <li key={row + '-' + column}>{t.row} {row} · {t.column} {column}</li>)}</ul>
    </li>}
  </ul>;
  if (!difference.rowOrderOnly) return summary;
  return <>
    <p><strong>{t.rowOrderOnly}</strong> {t.rowOrderHint}</p>
    <details><summary>{t.rowOrderDetails}</summary>{summary}</details>
  </>;
}
