import { fileIndex, languageForFile } from '../../../model/codeFiles';
import type { Reference } from './dependencies';
import { localReferenceName, simpleSourceName, type ProjectFile, type ProjectReport } from './project';
import type { Issue } from './protocol';

export function replacement(file: ProjectFile, ref: Reference, name: string, next: ReturnType<typeof fileIndex>, target: number) {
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
    return quote + (matches.length === 1 && matches[0] === target ? short : './' + name) + quote;
  }
  if (file.language === 'lua') {
    const path = literal.slice(1, -1);
    if (!name.endsWith('.lua') || path.includes('\\')) return;
    return literal[0] + (path.startsWith('./') ? './' : '') + (path.endsWith('.lua') || stem.endsWith('.lua') ? name : stem) + literal[0];
  }
  if (file.language === 'rust') return; // A module rename also changes identifier uses.
  const quoted = /^(['"]).*\1$/.test(literal);
  const path = quoted ? literal.slice(1, -1) : literal;
  const suffix = ['html', 'css'].includes(file.language) ? path.match(/[?#].*$/)?.[0] ?? '' : '';
  const token = (path.startsWith('./') ? './' : '') + name + suffix;
  return quoted ? literal[0] + token + literal[0] : token;
}

export type Repair = { name: string; before: string; after: string };

// The open draft is file zero. Exclude every source that already depends
// on it, including indirect importers, so a fix cannot close a known cycle.
export function repairOptions(files: ProjectFile[], reports: ProjectReport) {
  const file = files[0]!;
  const index = fileIndex(files);
  const inbound = files.map(() => [] as number[]);
  reports.forEach(({ links }, i) => links.forEach(j => inbound[j]!.push(i)));
  const blocked = new Set([0]);
  for (const i of blocked) for (const parent of inbound[i]!) blocked.add(parent);
  const script = file.language === 'javascript' || file.language === 'typescript';
  const targets = files.flatMap(({ name, language }, i) => {
    if (blocked.has(i) || !simpleSourceName(name) ||
        index.lookup(name).length !== 1 || languageForFile(name) !== language) return [];
    if (script ? !['typescript', 'javascript', 'json'].includes(language) : language !== file.language) return [];
    return [{ name, i }];
  });

  return (issue: Issue): Repair[] => {
    const { from, to, rule, pythonBinding } = issue;
    if (rule !== 'missing' && rule !== 'cycle' && !(script && rule === 'ambiguous')) return [];
    // Reuse the same eligibility checks as "Create file". Package names,
    // paths outside the flat Project and escaped literals stay untouched.
    const requested = localReferenceName(file, issue);
    if (!requested) return [];
    const before = file.source.slice(from, to);
    const name = script ? before.slice(1, -1) : before;
    const matches = rule === 'ambiguous' ? index.script(name) : [];
    const jsonOnly = script && languageForFile(requested) === 'json';
    const ref: Reference = { from, to, pythonBinding, name, kind: script ? 'script' : 'relative' };
    return targets.flatMap(target => {
      if (rule === 'ambiguous' && !matches.includes(target.i)) return [];
      if (jsonOnly && files[target.i]!.language !== 'json') return [];
      const after = replacement(file, ref, target.name, index, target.i);
      if (!after || after === before || after.length > 512) return [];
      return [{ name: target.name, before, after }];
    });
  };
}
