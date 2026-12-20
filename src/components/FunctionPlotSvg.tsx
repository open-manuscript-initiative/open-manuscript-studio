import { Fragment, type ReactNode } from 'react';
import { readPlot, validPlotCells } from '../model/functionPlot';
import type { OmiChartBlockData } from '../types/omi';

interface Props {
  data: OmiChartBlockData;
  emptyLabel: string;
  colors: string[];
  marker?: (row: number, column: number, x: number, y: number) => ReactNode;
}

const left = 96, right = 684, top = 32, bottom = 308;
const label = (n: number) => String(Number(n.toPrecision(5)));
const round = (n: number) => Number(n.toFixed(2));
const dash = [undefined, '9 4', '3 4', '10 4 2 4'];

function tickLabel(n: number, min: number, max: number) {
  // A narrow range far from zero needs extra digits to distinguish its ticks.
  const digits = Math.ceil(Math.log10(Math.abs(n) / (max - min))) + 2;
  return String(Number(n.toPrecision(Math.max(5, Math.min(15, digits)))));
}

function ticks(min: number, max: number) {
  const size = (max - min) / 6;
  const unit = 10 ** Math.floor(Math.log10(size));
  const step = [1, 2, 2.5, 5, 10].find(f => f * unit >= size)! * unit;
  return Array.from({ length: 8 }, (_, i) => (Math.ceil(min / step) + i) * step)
    .filter(n => n >= min && n <= max);
}

export function FunctionPlotSvg({ data, emptyLabel, colors, marker }: Props) {
  const plot = readPlot(data.functionPlot);
  if (!plot || !validPlotCells(plot, data.cells)) return <div className="omi-chart-empty">{emptyLabel}</div>;
  const { xMin, xMax, expressions } = plot;
  const rows = data.cells.slice(1).map(row => row.map(s => s === '' ? NaN : Number(s)));
  const values = rows.flatMap(row => row.slice(1)).filter(Number.isFinite);
  if (!values.length) return <div className="omi-chart-empty">{emptyLabel}</div>;
  const min = Math.min(...values), max = Math.max(...values);
  const pad = Math.max((max - min) * .06, Math.abs(min) * 1e-12, 1e-100);
  const margin = max === min ? Math.max(1, Math.abs(min) * .1) : pad;
  const yMin = plot.yMin ?? min - margin, yMax = plot.yMax ?? max + margin;
  const X = (x: number) => round(left + (x - xMin) / (xMax - xMin) * (right - left));
  const Y = (y: number) => round(bottom - (y - yMin) / (yMax - yMin) * (bottom - top));
  const grid = data.showGrid !== false;
  const description = [data.title, expressions.join(', '), xMin + ' ≤ x ≤ ' + xMax].filter(Boolean).join(' · ');
  function series(name: string, index: number) {
    const color = colors[index]!;
    const marks: ReactNode[] = [];
    let path = '', drawing = false;
    rows.forEach((row, i) => {
      const x = row[0]!, y = row[index + 1]!;
      const prev = rows[i - 1], py = prev?.[index + 1] ?? NaN;
      const inside = y >= yMin && y <= yMax;
      if (inside) {
        if (marker) marks.push(<Fragment key={'m' + i}>{marker(i + 1, index + 1, X(x), Y(y))}</Fragment>);
        if (data.showValues && i % 100 === 0) marks.push(<text key={i} x={X(x)} y={Y(y) - 6} fill={color}>{label(y)}</text>);
      }
      if (!prev || !Number.isFinite(y) || !Number.isFinite(py) ||
        (y < yMin && py < yMin) || (y > yMax && py > yMax)) {
        drawing = false;
        return;
      }
      // Clip each segment independently so multiple inline SVGs need no shared IDs.
      const px = prev[0]!;
      function endpoint(a: number, b: number) {
        const bound = Math.max(yMin, Math.min(b, yMax));
        return X(b === bound ? a : px + (x - px) * ((bound - py) / (y - py))) + ',' + Y(bound);
      }
      if (!drawing) path += 'M' + endpoint(px, py);
      path += 'L' + endpoint(x, y);
      drawing = inside;
    });
    const pattern = data.stylePreset === 'monochrome' ? dash[index] : undefined;
    const slot = 660 / expressions.length;
    const limit = Math.floor((slot - 40) / 7);
    return <g key={index}>
      <path d={path} fill="none" stroke={color} strokeWidth="2.3" strokeDasharray={pattern} strokeLinejoin="round"><title>{name}</title></path>
      {marks}
      {data.showLegend !== false && <g transform={'translate(' + (32 + index * slot) + ' 371)'}>
        <path d="M0,-4h28" stroke={color} strokeWidth="2.5" strokeDasharray={pattern} />
        <text x="35" textAnchor="start"><title>{name}</title>{name.length > limit ? name.slice(0, limit - 1) + '…' : name}</text>
      </g>}
    </g>;
  }
  return <svg xmlns="http://www.w3.org/2000/svg" className="omi-chart-svg" viewBox="0 0 720 390" role="img"
    aria-label={description} data-chart-type="function" data-chart-style={data.stylePreset ?? 'color'}
    fontFamily={data.stylePreset === 'editorial' ? 'Georgia, serif' : 'sans-serif'} fill="#243441" fontSize="12" textAnchor="middle">
    <title>{description}</title>
    <rect width="720" height="390" fill="white" />
    {ticks(xMin, xMax).map(n => <g key={n}>
      {(grid || !n) && <line x1={X(n)} x2={X(n)} y1={top} y2={bottom} stroke={n ? '#dee5eb' : '#697c88'} />}
      <text x={X(n)} y={bottom + 17}>{tickLabel(n, xMin, xMax)}</text>
    </g>)}
    {ticks(yMin, yMax).map(n => <g key={n}>
      {(grid || !n) && <line x1={left} x2={right} y1={Y(n)} y2={Y(n)} stroke={n ? '#dee5eb' : '#697c88'} />}
      <text x={left - 8} y={Y(n) + 4} textAnchor="end">{tickLabel(n, yMin, yMax)}</text>
    </g>)}
    <rect x={left} y={top} width={right - left} height={bottom - top} stroke="#8797a0" fill="none" />
    <text x={left} y="19" textAnchor="start" fontSize="14">{plot.yLabel ?? 'y'}</text>
    <text x="390" y="346" fontSize="14">{plot.xLabel ?? 'x'}</text>
    {expressions.map(series)}
  </svg>;
}
