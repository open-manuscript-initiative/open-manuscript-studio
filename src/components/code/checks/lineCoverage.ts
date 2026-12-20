import { coverageLimit, type LineReport } from '../runtime/protocol';
import type { ProjectFile } from './project';

// A positive line is a hit. A negative line is a measurable site not reached.
// Merge by path, since every case can reorder the entry in the worker.
export function combineLines(files: ProjectFile[], reports: (LineReport[] | undefined)[]) {
  const sources = new Map(files.map((file, i) => [file.name, i]));
  const rows = new Map<string, Map<number, boolean>>();
  let count = 0, reached = 0, partial = false;
  for (const report of reports) {
    if (!report?.length) { partial = true; continue; }
    for (const { name, lines } of report) {
      if (!sources.has(name)) { partial = true; continue; }
      const merged = rows.get(name) ?? new Map<number, boolean>();
      for (const n of lines) {
        const line = Math.abs(n);
        if (!merged.has(line)) {
          if (count === coverageLimit) { partial = true; continue; }
          count++;
          merged.set(line, false);
        }
        if (n > 0 && !merged.get(line)) { reached++; merged.set(line, true); }
      }
      if (merged.size) rows.set(name, merged);
    }
  }
  return { count, reached, partial, modules: [...rows].map(([name, sites]) => ({
    name, index: sources.get(name)!, lines: [...sites].sort((a, b) => a[0] - b[0]),
  })) };
}
