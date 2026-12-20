import type { OmiChartBlockData } from '../../types/omi';

// Generate literal arguments only. Do not interpolate a formula as program text.
export function plotSource(chart: OmiChartBlockData, python: boolean) {
  const { expressions, xMin, xMax, yMin, yMax, xLabel, yLabel } = chart.functionPlot!;
  const args = [JSON.stringify(expressions), xMin, xMax];
  const { title, caption } = chart;
  if (python) {
    const options = { y_min: yMin, y_max: yMax, x_label: xLabel, y_label: yLabel, title, caption };
    for (const [key, value] of Object.entries(options)) {
      if (value !== undefined) args.push(key + '=' + JSON.stringify(value));
    }
    return 'import omi\nomi.plot(' + args.join(', ') + ')';
  }
  args.push(JSON.stringify({ yMin, yMax, xLabel, yLabel, title, caption }));
  return 'console.plot(' + args.join(', ') + ');';
}
