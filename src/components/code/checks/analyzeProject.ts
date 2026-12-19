import { streamReferences } from './streamReferences';
import { analyze } from './analyze';
import type { Reference } from './dependencies';
import { fileIndex, fits, withinBudget, type FileReport, type ProjectInput } from './project';
import { issueLimit, type Rule } from './protocol';

function add(report: FileReport, rule: Rule, from = 0, to = from) {
  if (report.issues.length < issueLimit) report.issues.push({ rule, from, to });
  else report.truncated = true;
}

export function analyzeProject({ files }: ProjectInput): FileReport[] {
  if (!withinBudget(files)) throw new RangeError();
  const index = fileIndex(files);
  const edges = files.map(() => new Map<number, Reference>());
  const reports = files.map((file, i) => {
    const report: FileReport = { issues: [], truncated: false, links: [] };
    const refs: Reference[] = [];
    if (!fits(file.source)) report.status = 'limit';
    else {
      try {
        Object.assign(report, analyze(file, ref => refs.push(ref)));
        streamReferences(file, ref => refs.push(ref));
      }
      catch { report.status = 'unavailable'; }
    }
    if (index.lookup(file.name).length > 1) add(report, 'duplicateFile');
    for (const ref of refs) {
      const { name, kind, from, to } = ref;
      const script = kind === 'script';
      const optional = kind === 'module' || (script && !name.startsWith('.'));
      const path = name.replace(/^(?:\.\/)+/, '');
      const key = file.language === 'html' || file.language === 'css' ? path.split(/[?#]/, 1)[0]! : path;
      const found = script ? index.script(name) : index.lookup(key);
      if (!found.length) add(report, optional ? 'outside' : 'missing', from, to);
      else if (found.length > 1) add(report, 'ambiguous', from, to);
      else if (!edges[i]!.has(found[0]!)) edges[i]!.set(found[0]!, ref);
    }
    report.links = [...edges[i]!.keys()];
    return report;
  });
  // A file belongs to a cycle precisely when an outgoing edge can reach it.
  // Search once per file on the reversed graph, including self-imports.
  const inbound = files.map(() => [] as number[]);
  reports.forEach(({ links }, i) => links.forEach(j => inbound[j]!.push(i)));
  reports.forEach((report, i) => {
    const seen = new Set([i]);
    for (const node of seen) for (const parent of inbound[node]!) seen.add(parent);
    for (const [j, ref] of edges[i]!) {
      if (seen.has(j)) add(report, 'cycle', ref.from, ref.to);
    }
    report.issues.sort((a, b) => a.from - b.from || a.to - b.to);
  });
  return reports;
}
