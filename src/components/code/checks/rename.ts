import { discoveryLimit, importExpressions, importResolver } from './importDiscovery';
import { analyze } from './analyze';
import { streamReferences } from './streamReferences';
import { resolveReference, type Reference } from './dependencies';
import { fileIndex, fits, withinBudget, type ProjectFile } from './project';
import { severity } from './protocol';
import { renameLimit, type RenameEdit, type RenameReport, validRename } from '../../../model/codeRename';
import { replacement } from './referenceEdit';

function scan(file: ProjectFile) {
  const refs: Reference[] = [];
  if (!fits(file.source)) return;
  const report = analyze(file, ref => refs.push(ref));
  if (report.truncated || report.issues.some(issue => severity(issue.rule) === 'error')) return;
  streamReferences(file, ref => refs.push(ref));
  return refs.sort((a, b) => a.from - b.from);
}

// File zero contains the open draft under its proposed name. Compare both
// namespaces, including references that did not previously resolve.
export function planRename(files: ProjectFile[], previous: string): RenameReport {
  if (!withinBudget(files) || !validRename(previous, files[0]!.name)) return 'unsupported';
  const name = files[0]!.name;
  const original = [{ ...files[0]!, name: previous }, ...files.slice(1)];
  const old = fileIndex(original);
  const next = fileIndex(files);
  if (old.lookup(previous).length !== 1 || next.lookup(name).length !== 1) return 'conflict';
  const before = importResolver(original, old), afterRename = importResolver(files, next);
  const edits: RenameEdit[] = [];
  const updated = files.slice();
  for (const [index, file] of files.entries()) {
    const refs = scan(file);
    if (!refs) return 'incomplete';
    const sites = importExpressions(file, undefined, new Set(refs.map(ref => ref.from)));
    if (sites.length > discoveryLimit) return 'incomplete';
    for (const site of sites) {
      if (refs.some(ref => ref.from >= site.from && ref.to <= site.to)) continue;
      if (before(index, site)?.targets.includes(0) || afterRename(index, site)?.targets.includes(0)) return 'unsupported';
    }
    const pieces: string[] = [];
    let offset = 0;
    for (const ref of refs) {
      if (ref.pythonBinding === 'nested' && ref.name.startsWith(previous.slice(0, -3) + '/')) return 'unsupported';
      const was = resolveReference(old, file.language, ref, file.name);
      const now = resolveReference(next, file.language, ref, file.name);
      if (was.length === 1 && was[0] === 0) {
        const after = replacement(file, ref, name, next, 0);
        if (!after || ref.from < offset) return 'unsupported';
        if (edits.length >= renameLimit || ref.to - ref.from > 512 || after.length > 512) return 'incomplete';
        edits.push({ index, from: ref.from, to: ref.to, before: file.source.slice(ref.from, ref.to), after });
        pieces.push(file.source.slice(offset, ref.from), after);
        offset = ref.to;
      } else if (was.includes(0) || now.includes(0)) return 'conflict';
    }
    if (!offset) continue;
    const source = pieces.join('') + file.source.slice(offset);
    updated[index] = { ...file, source };
    const checked = scan(updated[index]!);
    if (!checked || checked.length !== refs.length) return 'unsupported';
    for (const [i, ref] of checked.entries()) {
      if (resolveReference(next, file.language, ref, file.name).join() !== resolveReference(old, file.language, refs[i]!, file.name).join()) return 'conflict';
    }
  }
  return withinBudget(updated) ? edits : 'incomplete';
}
