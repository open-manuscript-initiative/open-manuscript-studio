import type { LinkRange, ProjectReport } from './project';

export type DependencyStep = LinkRange & { source: number; target: number };

// Build a single path only when requested. Pin the selected outgoing edge,
// then find the shortest way back in import order. Link locations survive
// diagnostic truncation, so intermediate files need no visible cycle warning.
export function cyclePath(reports: ProjectReport, start: number, anchor: LinkRange): DependencyStep[] {
  const report = reports[start];
  if (!report) return [];
  const edge = report.locations.findIndex(pos => pos.from === anchor.from && pos.to === anchor.to);
  if (edge < 0) return [];
  const first = report.links[edge]!;
  const route: DependencyStep[] = [{ source: start, target: first, from: anchor.from, to: anchor.to }];
  if (first === start) return route;

  const queue = new Set([first]);
  const previous = new Map<number, DependencyStep>();
  for (const source of queue) {
    const { links, locations } = reports[source]!;
    for (const [k, target] of links.entries()) {
      if (queue.has(target)) continue;
      const { from, to } = locations[k]!;
      previous.set(target, { source, target, from, to });
      if (target === start) {
        const back: DependencyStep[] = [];
        for (let node = start; node !== first;) {
          const step = previous.get(node)!;
          back.push(step);
          node = step.source;
        }
        return route.concat(back.reverse());
      }
      queue.add(target);
    }
  }
  return [];
}
