import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { tableHeaderRows } from '../../model/tableLayout';
import { resultComparisonCopy } from '../../i18n/resultComparison';
import { compareChart, compareResults, pairRows, type ComparedCell, type ResultComparison as Diff } from '../../model/resultComparison';
import type { DataVisual } from '../../model/refreshVisualData';
import type { OmiChartBlockData, OmiResultVersion } from '../../types/omi';
import { ChartPreview } from '../ChartPreview';
import { chartResult } from './visualOutput';
import { useAuthStore } from '../../store/authStore';
import { comparisonPreference } from './comparisonPreference';
import './ResultComparison.css';

type Copy = ReturnType<typeof resultComparisonCopy>;
const changes = ['modified', 'added', 'removed'] as const;
const signs = { modified: '→', added: '+', removed: '−', same: '' };

function Pages({ label, start, size, total, move, copy }: {
  label: string; start: number; size: number; total: number; move: (offset: number) => void; copy: Copy;
}) {
  if (total <= size) return null;
  return <div className="omi-diff-pages">
    <button type="button" disabled={!start} aria-label={label + ' · ' + copy.back} onClick={() => move(start - size)}>‹</button>
    <span>{label} {start + 1}–{Math.min(start + size, total)} / {total}</span>
    <button type="button" disabled={start + size >= total} aria-label={label + ' · ' + copy.next} onClick={() => move(start + size)}>›</button>
  </div>;
}

function Values({ cell, copy }: { cell: ComparedCell; copy: Copy }) {
  const { before, after, change } = cell;
  const show = (value: string) => value === '' ? <i>{copy.empty}</i> : <bdi>{value}</bdi>;
  if (change === 'same') return show(after!);
  return <span className="omi-diff-values">
    {before !== undefined && change === 'modified' && <del>{show(before)}</del>}
    <strong title={copy[change]}>{signs[change]}</strong>
    {after !== undefined ? <ins>{show(after)}</ins> : <del>{show(before!)}</del>}
  </span>;
}

function Matrix({ diff, copy }: { diff: Diff; copy: Copy }) {
  const [filtered, filter] = useState(false);
  const [row, moveRow] = useState(0);
  const [column, moveColumn] = useState(0);
  const rows = filtered ? Array.from(diff.changedRows) : diff.rows.map((_, i) => i);
  const keys = diff.key?.columns ?? [];
  const pinned = new Set(keys);
  const columns = (filtered ? Array.from(diff.changedColumns).sort((a, b) => a - b) :
    Array.from({ length: diff.width }, (_, i) => i)).filter(c => !pinned.has(c));
  const pageSize = Math.max(1, 10 - keys.length);
  const visible = columns.slice(column, column + pageSize);
  visible.unshift(...keys);
  return <>
    <div className="omi-diff-tools">
      <label><input type="checkbox" checked={filtered} onChange={event => {
        filter(event.target.checked); moveRow(0); moveColumn(0);
      }} /> {copy.filter}</label>
      <Pages label={copy.rows} start={row} size={25} total={rows.length} move={moveRow} copy={copy} />
      <Pages label={copy.columns} start={column} size={pageSize} total={columns.length} move={moveColumn} copy={copy} />
    </div>
    <div key={row + '-' + column + '-' + filtered} className="omi-diff-grid" tabIndex={0}>
      <table aria-label={copy.table}>
        <thead><tr><th>{diff.key ? copy.rowPair : '#'}</th>{visible.map(c =>
          <th scope="col" key={c}>{pinned.has(c) && copy.key + ' · '}{c + 1}</th>)}</tr></thead>
        <tbody>{rows.slice(row, row + 25).map(r => <tr key={r}>
          <th scope="row">{diff.key ? [diff.pairs[r].before, diff.pairs[r].after]
            .map(i => i === undefined ? '—' : i + 1).join(' → ') : r + 1}</th>
          {visible.map(c => {
            const cell = diff.rows[r][c];
            return cell ? <td key={c} data-change={cell.change}><Values cell={cell} copy={copy} /></td>
              : <td key={c} className="omi-diff-absent" />;
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function NativeCharts({ data, previous, diff, copy }: {
  data: OmiChartBlockData; previous: string[][]; diff: Diff; copy: Copy;
}) {
  // Avoid mislabeling a point if the chart renderer would have to drop
  // a row, coerce a missing value or invent a scatter coordinate.
  if (![previous, data.cells].every(cells => cells.length <= 13 && cells[0]?.length <= 6 &&
    (data.chartType !== 'scatter' || cells[0].length === 3) &&
    chartResult({ cells, header: true }, true, data.chartType))) return null;
  const marker = (indices: number[]) => (r: number, c: number, x: number, y: number) => {
    const row = diff.rows[indices[r]];
    const point = row[c];
    const affected = data.chartType === 'scatter' ? [row[1], point, diff.rows[0][1]] : [point];
    const changed = [...affected, row[0], diff.rows[0][c]].find(cell => cell.change !== 'same');
    if (!changed) return null;
    return <g data-change={changed.change} transform={`translate(${x} ${y})`}>
      <title>{copy[changed.change]} · {changed.before ?? '—'} → {changed.after ?? '—'}</title>
      <circle r={10} fill="none" stroke="#fff" strokeWidth={8} />
      <circle r={10} fill="none" stroke="currentColor" strokeWidth={4} />
    </g>;
  };
  return <details className="omi-diff-native">
    <summary>{copy.native}</summary>
    <p>{copy.nativeNote}</p>
    <div>{[previous, data.cells].map((cells, i) => <div key={i}>
      <strong>{i ? copy.current : copy.previous}</strong>
      <ChartPreview data={{ ...data, cells, showValues: false }} emptyLabel="—" marker={marker(i ? diff.currentRows : diff.previousRows)} />
    </div>)}</div>
  </details>;
}

function Chart({ data, previous, diff, copy, locale }: {
  data: OmiChartBlockData; previous: string[][]; diff: Diff; copy: Copy; locale: string;
}) {
  const { points, position, min, max } = useMemo(() => compareChart(diff), [diff]);
  const [filtered, filter] = useState(false);
  const [offset, move] = useState(0);
  const shown = filtered ? points.filter(point => point.change !== 'same') : points;
  const zero = position(0);
  const scaleFormat = new Intl.NumberFormat(locale, { maximumSignificantDigits: 10 });
  const deltaFormat = new Intl.NumberFormat(locale, { signDisplay: 'exceptZero', maximumSignificantDigits: 10 });
  const bar = (value: number | undefined, y: number) => {
    if (value === undefined) return null;
    const end = position(value);
    return <rect x={Math.min(end, zero)} y={y} width={Math.max(.5, Math.abs(end - zero))} height={9} rx={1} />;
  };
  return <>
    <NativeCharts data={data} previous={previous} diff={diff} copy={copy} />
    <p>{copy.chartNote}</p>
    <div className="omi-diff-tools">
      <label><input type="checkbox" checked={filtered} onChange={event => {
        filter(event.target.checked); move(0);
      }} /> {copy.chartFilter}</label>
      <Pages label={copy.points} start={offset} total={shown.length} size={20} move={move} copy={copy} />
    </div>
    <div className="omi-diff-axis"><span>{scaleFormat.format(min)}</span><span>{scaleFormat.format(max)}</span></div>
    {shown.slice(offset, offset + 20).map(({ cell, category, series, before, after, change }) => {
      const delta = after !== undefined && before !== undefined ? after - before : NaN;
      const title = [category.after ?? category.before, series.after ?? series.before, copy[change],
        cell.before ?? '—', '→', cell.after ?? '—'].join(' ');
      return <div className="omi-diff-point" key={cell.row + '-' + cell.column} data-change={change}>
        <div>{diff.key?.columns.map(c => c !== 0 && <strong key={c}>
          <Values cell={diff.rows[cell.row][c]} copy={copy} /> · </strong>)}
          <Values cell={category} copy={copy} /> · <Values cell={series} copy={copy} /></div>
        <svg viewBox="-1 0 102 28" preserveAspectRatio="none" role="img" aria-label={title}>
          <title>{title}</title>
          <line x1={zero} x2={zero} y1={0} y2={28} stroke="#68707a" strokeWidth=".35" />
          <g fill="#808896">{bar(before, 3)}</g>
          <g fill="currentColor">{bar(after, 16)}</g>
        </svg>
        <div><Values cell={cell} copy={copy} />
          {delta !== 0 && Number.isFinite(delta) && <strong> ({deltaFormat.format(delta)})</strong>}
        </div>
      </div>;
    })}
  </>;
}

export default function ResultComparison({ manuscriptId, blockId, locale, data, version, previousInfo, currentInfo, onClose }: {
  manuscriptId: string; blockId: string;
  locale: string; data: DataVisual; version?: OmiResultVersion;
  previousInfo: ReactNode; currentInfo: ReactNode; onClose: () => void;
}) {
  const copy = resultComparisonCopy(locale);
  const dialog = useRef<HTMLDialogElement>(null);
  const [chart, setChart] = useState(data.kind === 'chart');
  const user = useAuthStore(state => state.session?.userId ?? null);
  const headerRows = data.kind === 'chart' ? 1 : tableHeaderRows(data.cells, data.headerRows);
  const commonWidth = Math.min(version?.cells[0]?.length ?? 0, data.cells[0]?.length ?? 0);
  const preference = useMemo(() => comparisonPreference(user, manuscriptId, blockId, data.kind, data.cells, headerRows, commonWidth),
    [user, manuscriptId, blockId, data.kind, data.cells, headerRows, commonWidth]);
  const [initial] = useState(() => preference.read());
  const [keys, setKeys] = useState(initial.columns);
  const [notice, setNotice] = useState(initial.unavailable ? copy.unavailable : '');
  const diff = useMemo(() => version && compareResults(version.cells, data.cells,
    keys.length ? { columns: keys, headerRows } : undefined), [version, data.cells, keys, headerRows]);
  const select = (columns: number[]) => {
    if (!version) return;
    setKeys(columns);
    // An ambiguous intermediate choice must not replace a working preference.
    if (columns.length && pairRows(version.cells, data.cells, { columns, headerRows }).issue) return;
    setNotice(preference.save(columns) ? '' : copy.unsaved);
  };
  const label = (i: number) => {
    const heading = headerRows ? data.cells[headerRows - 1]?.[i]?.trim() : '';
    return String(i + 1) + (heading ? ' · ' + heading.slice(0, 80) : '');
  };
  const selected = new Set(keys);
  const options = Array.from({ length: commonWidth }, (_, i) =>
    !selected.has(i) && <option key={i} value={i}>{label(i)}</option>);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const hasPoints = diff && diff.rows.length > 1 && diff.width > 1 &&
    (diff.changedRows.size > 1 || !diff.changedRows.has(0) || diff.changedColumns.size > 1 || !diff.changedColumns.has(0));
  const title = (data.kind === 'chart' && data.title) || data.caption;
  return createPortal(<dialog className="omi-result-diff" ref={dialog} aria-label={copy.title}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header>
      <h2>{copy.title}{title && ' · ' + title}</h2>
      <button type="button" aria-label={copy.close} onClick={onClose}>×</button>
    </header>
    {!diff || !version ? <p role="alert">{copy.stale}</p> : <div className="omi-diff-body">
      <div className="omi-diff-versions">
        <div><strong>{copy.previous} · {version.cells.length} × {version.cells[0].length}</strong>{previousInfo}</div>
        <div><strong>{copy.current} · {data.cells.length} × {data.cells[0].length}</strong>{currentInfo}</div>
      </div>
      {data.kind === 'chart' && data.functionPlot && version.functionPlot && <div className="omi-diff-native">
        <div>
          <div><strong>{copy.previous}</strong><ChartPreview data={{ ...data, cells: version.cells,
            functionPlot: version.functionPlot }} emptyLabel="—" /></div>
          <div><strong>{copy.current}</strong><ChartPreview data={data} emptyLabel="—" /></div>
        </div>
      </div>}
      <div className="omi-diff-key">
        <label>{copy.key}
          <select value={keys[0] ?? ''} onChange={event => {
            select(event.target.value === '' ? [] : [Number(event.target.value), ...keys.slice(1)]);
          }}>
            <option value="">{copy.byPosition}</option>
            {keys.length > 0 && <option value={keys[0]}>{label(keys[0])}</option>}
            {options}
          </select>
        </label>
        {keys.length > 1 && <button type="button" aria-label={copy.remove + ' ' + label(keys[0])}
          onClick={() => select(keys.slice(1))}>×</button>}
        {keys.slice(1).map(c => <button key={c} type="button" aria-label={copy.remove + ' ' + label(c)}
          onClick={() => select(keys.filter(i => i !== c))}>{label(c)} ×</button>)}
        {keys.length > 0 && keys.length < commonWidth &&
          <select aria-label={copy.add} value="" onChange={event => {
            if (event.target.value) select([...keys, Number(event.target.value)]);
          }}>
            <option value="" disabled>+ {copy.add}</option>
            {options}
          </select>}
        {(keys.length > 1 || notice) && <button type="button" onClick={() => select([])}>{copy.byPosition}</button>}
      </div>
      {notice && <p role="alert">{notice}</p>}
      <p>{keys.length ? copy.keyed : copy.positions} {keys.length > 0 && !diff.issue && !notice && copy.remembered}</p>
      {diff.issue ? <p role="alert">{copy[diff.issue.side]} · {copy.row} {diff.issue.row + 1} · {copy[diff.issue.reason]}</p>
        : !diff.changedRows.size ? <p role="status">{copy.unchanged}</p> : <>
        <div className="omi-diff-tools">
          {changes.map(change => <span key={change} data-change={change}>{signs[change]} {copy[change]} · {diff.counts[change]}</span>)}
          {hasPoints && data.kind === 'chart' && <div>
            <button type="button" aria-pressed={chart} onClick={() => setChart(true)}>{copy.chart}</button>
            <button type="button" aria-pressed={!chart} onClick={() => setChart(false)}>{copy.table}</button>
          </div>}
        </div>
        {hasPoints && chart && data.kind === 'chart'
          ? <Chart key={keys.join(',')} data={data} previous={version.cells} diff={diff} copy={copy} locale={locale} />
          : <Matrix key={keys.join(',')} diff={diff} copy={copy} />}
      </>}
    </div>}
  </dialog>, document.body);
}
