import { analyze } from './analyze';
import { streamReferences } from './streamReferences';
import { resolveReference, type Reference } from './dependencies';
import { fileIndex, fits, withinBudget, type ProjectFile } from './project';
import { severity } from './protocol';
import { renameLimit, type RenameEdit, type RenameReport, validRename } from '../../../model/codeRename';

type Index = ReturnType<typeof fileIndex>;

function scan(file: ProjectFile) {
  const refs: Reference[] = [];
  if (!fits(file.source)) return;
  const report = analyze(file, ref => refs.push(ref));
  if (report.truncated || report.issues.some(issue => severity(issue.rule) === 'error')) return;
  streamReferences(file, ref => refs.push(ref));
  return refs.sort((a, b) => a.from - b.from);
}

function replacement(file: ProjectFile, ref: Reference, name: string, next: Index) {
  const literal = file.source.slice(ref.from, ref.to);
  const stem = name.slice(0, name.lastIndexOf('.'));
  if (file.language === 'python') {
    if (ref.pythonBinding === 'nested' || !name.endsWith('.py') || !/^[\p{ID_Start}_]\p{ID_Continue}*$/u.test(stem)) return;
    if (/^(False|None|True|and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield)$/.test(stem)) return;
    return ref.pythonBinding === 'implicit' ? stem + ' as ' + literal : stem;
  }
  if (ref.kind === 'script') {
    const quote = literal[0]!;
    if (literal.slice(1, -1) !== ref.name) return;
    const suffix = ref.name.match(/\.(?:[cm]?[jt]sx?|json)$/)?.[0] ?? '';
    // Prefer the existing spelling (including emitted .js imports in TS),
    // but fall back to the full filename if the shorter spelling is ambiguous.
    const short = './' + stem + suffix;
    const matches = next.script(short);
    return quote + (matches.length === 1 && matches[0] === 0 ? short : './' + name) + quote;
  }
  if (file.language === 'lua') {
    const path = literal.slice(1, -1);
    if (!name.endsWith('.lua') || path.includes('\\')) return;
    return literal[0] + (path.startsWith('./') ? './' : '') + (path.endsWith('.lua') ? name : stem) + literal[0];
  }
  if (file.language === 'rust') return; // A module rename also changes identifier uses.
  const quoted = /^(['"]).*\1$/.test(literal);
  const path = quoted ? literal.slice(1, -1) : literal;
  const suffix = ['html', 'css'].includes(file.language) ? path.match(/[?#].*$/)?.[0] ?? '' : '';
  const token = (path.startsWith('./') ? './' : '') + name + suffix;
  return quoted ? literal[0] + token + literal[0] : token;
}

// File zero contains the open draft under its proposed name. Compare both
// namespaces, including references that did not previously resolve.
export function planRename(files: ProjectFile[], previous: string): RenameReport {
  if (!withinBudget(files) || !validRename(previous, files[0]!.name)) return 'unsupported';
  const name = files[0]!.name;
  const old = fileIndex([{ name: previous }, ...files.slice(1)]);
  const next = fileIndex(files);
  if (old.lookup(previous).length !== 1 || next.lookup(name).length !== 1) return 'conflict';
  const edits: RenameEdit[] = [];
  const updated = files.slice();
  for (const [index, file] of files.entries()) {
    const refs = scan(file);
    if (!refs) return 'incomplete';
    const pieces: string[] = [];
    let offset = 0;
    for (const ref of refs) {
      const was = resolveReference(old, file.language, ref);
      const now = resolveReference(next, file.language, ref);
      if (was.length === 1 && was[0] === 0) {
        const after = replacement(file, ref, name, next);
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
      if (resolveReference(next, file.language, ref).join() !== resolveReference(old, file.language, refs[i]!).join()) return 'conflict';
    }
  }
  return withinBudget(updated) ? edits : 'incomplete';
}
