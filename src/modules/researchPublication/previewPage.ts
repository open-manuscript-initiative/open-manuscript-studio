import { strictChartNumber } from '../../model/visualBlocks';
import type { PublicProjection, PublicTable } from './review';

type Row = PublicTable['rows'][number];
type Chart = Extract<PublicProjection, { kind: 'result-chart' }>;
export type PreviewItem<T> = { index: number; value: T };

const fold = (text: string) => text.normalize('NFC').toLowerCase();

// Input records come exclusively from the public JSON. Keep public positions
// even when only a subset matches, including records with identical labels.
export function previewPage<T extends object>(records: T[], query: string, page: number, size: number) {
  const needle = fold(query.trim());
  const matches: PreviewItem<T>[] = [];
  records.forEach((value, index) => {
    if (!needle || Object.values(value).some(cell => fold(String(cell)).includes(needle))) {
      matches.push({ index, value });
    }
  });
  const pages = Math.ceil(matches.length / size);
  const current = Math.max(0, Math.min(page, pages - 1));
  return { current, pages, count: matches.length, matches, items: matches.slice(current * size, (current + 1) * size) };
}

const circular = (chart: Chart) => chart.chartType === 'pie' || chart.chartType === 'donut';

// Only public cells are used here. A sector chart cannot be rebuilt from
// zero-valued matches alone, even if its preview shows a positive remainder.
export function canKeepRows(projection: PublicTable | Chart, matches: PreviewItem<Row>[]) {
  return projection.kind === 'result-table' || !circular(projection) ||
    matches.some(({ value }) => (strictChartNumber(String(value[1])) ?? 0) > 0);
}

export function previewSize(projection: PublicProjection) {
  if (projection.kind === 'graph') return 20;
  if (projection.kind === 'result-table') return 40;
  // ChartPreview draws 12 categories. The sector legend fits 10 entries.
  if (!circular(projection)) return 12;
  return projection.rows.length <= 10 ? 10 : 9;
}

export function previewChart(chart: Chart, items: PreviewItem<Row>[], other: string) {
  const cells = [chart.columns.map(column => column.label)];
  // ChartPreview otherwise numbers blank labels from one on each page.
  const label = (item: PreviewItem<Row>) =>
    String(item.value[0]).trim() || String(item.index + 1);
  const grouped = circular(chart) && items.length < chart.rows.length;
  if (circular(chart)) {
    // Scale before summing to keep even very large finite values in range.
    // The denominator includes rows outside the page and the search results.
    const values = chart.rows.map(row => strictChartNumber(String(row[1]))!);
    const scale = Math.max(...values);
    const visible = new Set(items.map(item => item.index));
    for (const item of items) cells.push([label(item), String(values[item.index] / scale)]);
    if (grouped) {
      const rest = values.reduce((sum, value, i) => visible.has(i) ? sum : sum + value / scale, 0);
      cells.push([other, String(rest)]);
    }
  } else {
    for (const item of items) cells.push([label(item), ...item.value.slice(1).map(String)]);
  }
  return { data: { kind: 'chart' as const, chartType: chart.chartType, cells }, grouped };
}
