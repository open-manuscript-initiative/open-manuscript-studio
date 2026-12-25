import { discoveryLimit, importExpressions, importResolver } from './importDiscovery';
import { checkPythonTypes } from './pythonSymbols';
import { lockName } from '../../../model/projectPackages';
import { importers } from './dependencyImpact';
import { streamReferences } from './streamReferences';
import { analyze } from './analyze';
import { referenceKey, resolveReference, type Reference } from './dependencies';
import { fileIndex, fits, withinBudget, type FileReport, type ProjectInput } from './project';
import { issueLimit, type Rule } from './protocol';

function add(report: FileReport, rule: Rule, from = 0, to = from, pythonBinding?: Reference['pythonBinding']) {
  if (report.issues.length < issueLimit) report.issues.push({ rule, from, to, ...(pythonBinding && { pythonBinding }) });
  else report.truncated = true;
}

export function analyzeProject({ files, pythonTypes = true }: ProjectInput): FileReport[] {
  if (!withinBudget(files)) throw new RangeError();
  const index = fileIndex(files);
  const discover = importResolver(files, index);
  const edges = files.map(() => new Map<number, Pick<Reference, 'from' | 'to' | 'pythonBinding'> & { computed?: boolean }>());
  const reports = files.map((file, i) => {
    const report: FileReport = { issues: [], truncated: false, links: [], locations: [] };
    let refs: Reference[] = [];
    if (!fits(file.source)) report.status = 'limit';
    else {
      try {
        Object.assign(report, analyze(file, ref => refs.push(ref)));
        streamReferences(file, ref => refs.push(ref));
        const sites = importExpressions(file, undefined, new Set(refs.map(ref => ref.from)));
        if (sites.length > discoveryLimit) report.truncated = true;
        for (const site of sites.slice(0, discoveryLimit)) {
          // Explicit Rust path attributes replace the inferred sibling module.
          if (site.module !== undefined) refs = refs.filter(ref => ref.from !== site.module);
          if (refs.some(ref => ref.from >= site.from && ref.to <= site.to)) continue;
          const item = discover(i, site);
          if (!item) continue;
          (report.discoveries ??= []).push(item);
        }
      }
      catch { report.status = 'unavailable'; }
    }
    if (index.lookup(file.name).length > 1) add(report, 'duplicateFile');
    for (const ref of refs) {
      const { name, kind, from, to } = ref;
      const script = kind === 'script';
      const key = file.language === 'python' && referenceKey(index.pythonPath(file.name) ?? file.name, file.language, ref);
      const pinned = script ? index.pins?.has(name) : key && !!index.pythonPin(key);
      if (pinned) edges[i]!.set(index.lookup(lockName)[0]!, ref);
      const optional = (kind === 'module' && !pinned) || (script && !pinned && !name.startsWith('.'));
      const found = resolveReference(index, file.language, ref, file.name);
      if (!found.length) add(report, optional ? 'outside' : 'missing', from, to, optional ? undefined : ref.pythonBinding);
      else if (found.length > 1) add(report, 'ambiguous', from, to);
      else if (!edges[i]!.has(found[0]!)) edges[i]!.set(found[0]!, ref);
    }
    for (const item of report.discoveries ?? []) {
      if (item.state !== 'resolved') continue;
      for (const j of item.targets) {
        if (!edges[i]!.has(j)) edges[i]!.set(j, { from: item.from, to: item.to, computed: true });
        if (files[j]!.name.startsWith('vendor/') && index.lookup(lockName).length === 1) {
          const lock = index.lookup(lockName)[0]!;
          if (!edges[i]!.has(lock)) edges[i]!.set(lock, { from: item.from, to: item.to, computed: true });
        }
      }
    }
    report.links = [...edges[i]!.keys()];
    report.locations = [...edges[i]!.values()].map(({ from, to }) => ({ from, to }));
    return report;
  });
  if (pythonTypes) checkPythonTypes(files, reports);
  // A file belongs to a cycle precisely when an outgoing edge can reach it.
  // Search once per file on the reversed graph, including self-imports.
  const inbound = importers(reports);
  reports.forEach((report, i) => {
    const seen = new Set([i]);
    for (const node of seen) for (const parent of inbound[node]!) seen.add(parent);
    for (const [j, ref] of edges[i]!) {
      if (seen.has(j)) {
        const count = report.issues.length;
        add(report, 'cycle', ref.from, ref.to, ref.pythonBinding);
        if (ref.computed && report.issues[count]) report.issues[count]!.computed = true;
      }
    }
    report.issues.sort((a, b) => a.from - b.from || a.to - b.to);
  });
  return reports;
}
