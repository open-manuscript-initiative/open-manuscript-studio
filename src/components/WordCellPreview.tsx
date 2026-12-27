import { currentCellFeatures, type WordCells, type WordCellChart } from '../model/wordCellContent';
import type { OmiChartBlockData } from '../types/omi';
import { ChartPreview } from './ChartPreview';

function chartBlock(chart: WordCellChart): OmiChartBlockData | undefined {
  const types = { barChart: 'bar', lineChart: 'line', areaChart: 'area', scatterChart: 'scatter', pieChart: 'pie' } as const;
  if (!chart || !Object.hasOwn(types, chart.type) || !Array.isArray(chart.series) || !chart.series.length) return;
  const series = chart.series.slice(0, 12);
  if (series.some(s => !Array.isArray(s?.values) || !Array.isArray(s.labels))) return;
  const count = Math.min(256, Math.max(...series.map(s => s.values.length)));
  return { kind: 'chart', chartType: types[chart.type], cells: [
    ['', ...series.map(s => String(s.name))],
    ...Array.from({ length: count }, (_, n) => [String(series[0].labels[n] ?? n + 1), ...series.map(s => String(s.values[n] ?? ''))]),
  ] };
}

export function WordCellPreview({ cells, address, text, empty }: {
  cells: WordCells; address: string; text: string; empty: string;
}) {
  const atoms = text.split('\n').flatMap((line, i) => {
    const p = cells[address + '/' + i];
    return p ? currentCellFeatures(p, line) : [];
  });
  return <>{atoms.map((item, index) => {
    const src = item.kind === 'picture' ? item.src : item.kind === 'embedding' ? item.preview : undefined;
    if (typeof src === 'string' && /^data:image\/(?:png|jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(src))
      return <img key={index} loading="lazy" src={src} alt={item.kind === 'picture' ? item.alt : ''}
        style={{ display: 'block', maxWidth: '100%', maxHeight: 240, objectFit: 'contain' }} />;
    if (item.kind === 'chart') {
      const chart = chartBlock(item.chart);
      return chart ? <ChartPreview key={index} data={chart} emptyLabel={empty} /> : null;
    }
    if (item.kind === 'shape') {
      const fill = typeof item.color === 'string' && /^[a-f0-9]{6}$/i.test(item.color) ? '#' + item.color : '#c8d6e5';
      return <svg key={index} width="100%" viewBox="0 0 160 90" style={{ maxHeight: 120 }} aria-hidden="true">
        {item.shape === 'ellipse' ? <ellipse cx="80" cy="45" rx="78" ry="43" fill={fill} />
          : item.shape === 'triangle' ? <polygon points="80,2 158,88 2,88" fill={fill} />
          : <rect x="2" y="2" width="156" height="86" rx={item.shape === 'roundRect' ? 12 : 0} fill={fill} />}
      </svg>;
    }
    return null;
  })}</>;
}
