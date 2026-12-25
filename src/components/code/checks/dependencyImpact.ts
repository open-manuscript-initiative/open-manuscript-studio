import { severity } from './protocol';
import type { ProjectReport } from './project';
import type { DependencyStep } from './cyclePath';

export function importers(reports: ProjectReport) {
  const inbound = reports.map(() => [] as number[]);
  reports.forEach(({ links }, source) => links.forEach(target => inbound[target]!.push(source)));
  return inbound;
}

// Work backwards from the open draft once. Breadth-first discovery gives
// each importer one shortest route, even with diamonds and circular links.
export function dependencyImpact(reports: ProjectReport) {
  const inbound = importers(reports);
  const incomplete = reports.some(report => report.truncated || report.discoveries?.some(item => item.state !== 'resolved') || report.status === 'limit' ||
    report.status === 'unavailable' || report.issues.some(issue => !issue.code && severity(issue.rule) === 'error'));
  const next = new Map<number, number>();
  const direct: number[] = [];
  const indirect: number[] = [];
  const queue = new Set([0]);
  for (const target of queue) {
    for (const source of inbound[target] ?? []) {
      if (queue.has(source)) continue;
      queue.add(source);
      next.set(source, target);
      (target === 0 ? direct : indirect).push(source);
    }
  }

  function path(source: number) {
    const steps: DependencyStep[] = [];
    while (next.has(source)) {
      const target = next.get(source)!;
      const { links, locations } = reports[source]!;
      const { from, to } = locations[links.indexOf(target)]!;
      steps.push({ source, target, from, to });
      source = target;
    }
    return steps;
  }
  return { inbound, direct, indirect, incomplete, path, dependsOnDraft: (i: number) => next.has(i) };
}
