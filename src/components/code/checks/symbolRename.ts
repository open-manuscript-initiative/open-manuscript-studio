import ts from 'typescript';
import { hitLimit, type Location } from '../../../model/projectSearch';
import { fits, withinBudget, type ProjectFile } from './project';

export type SymbolEdit = Location & { after: string };
export type RenamePlan = { edits: SymbolEdit[] };
type Context = { paths: (string | undefined)[]; service: ts.LanguageService };
const identifier = /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u;

export function renameSymbol(files: ProjectFile[], context: Context, position: number,
  next: string, reopen: (files: ProjectFile[]) => Context): RenamePlan {
  const { paths, service } = context;
  const path = paths[0]!;
  const info = service.getRenameInfo(path, position, {});
  if (!info.canRename || info.fileToRename || !identifier.test(next) || next.length > 128 ||
      !identifier.test(info.displayName) || next === info.displayName ||
      ts.createScanner(ts.ScriptTarget.ESNext, true, ts.LanguageVariant.Standard, next).scan() !== ts.SyntaxKind.Identifier) {
    throw new RangeError();
  }
  const options = { providePrefixAndSuffixTextForRename: true };
  const spans = service.findRenameLocations(path, position, false, false, options);
  if (!spans?.length || spans.length > hitLimit) throw new RangeError();
  const updated = files.slice();
  const edits: SymbolEdit[] = [];
  const expected = new Set<string>();
  let origin: number | undefined;
  // TypeScript can include "old: " or " as old" to preserve object keys
  // and public names. Every edit must be inside an indexed project source.
  for (const span of [...spans].sort((a, b) => a.textSpan.start - b.textSpan.start)) {
    const index = paths.indexOf(span.fileName.replace(/^\//, ''));
    const file = files[index];
    const current = updated[index];
    const { start: from, length } = span.textSpan;
    const to = from + length;
    if (!file || !current || file.source.slice(from, to) !== info.displayName) throw new RangeError();
    const prefix = span.prefixText ?? '';
    const after = prefix + next + (span.suffixText ?? '');
    const offset = from + current.source.length - file.source.length;
    const at = offset + prefix.length;
    if (index === 0 && from === info.triggerSpan.start) origin = at;
    expected.add(index + ':' + at);
    updated[index] = { ...file, source: current.source.slice(0, offset) + after + current.source.slice(offset + length) };
    edits.push({ index, from, to, after });
  }
  if (origin === undefined || !withinBudget(updated) || updated.some((f, i) => f !== files[i] && !fits(f.source))) throw new RangeError();

  // Verify the inverse lookup on the proposed project. A reference captured by
  // a nested binding (or an unrelated reference captured by this rename) must
  // reject the whole preview, even if both programs would type-check.
  const check = reopen(updated);
  try {
    const reverse = check.service.findRenameLocations(path, origin, false, false, options);
    if (!reverse || reverse.length !== expected.size) throw new RangeError();
    for (const span of reverse) {
      const index = check.paths.indexOf(span.fileName.replace(/^\//, ''));
      if (!expected.delete(index + ':' + span.textSpan.start)) throw new RangeError();
    }
    for (const index of new Set(edits.map(edit => edit.index))) {
      const name = paths[index]!;
      if (service.getSyntacticDiagnostics(name).length || check.service.getSyntacticDiagnostics(name).length) throw new RangeError();
      const prior = service.getSemanticDiagnostics(name).map(d => d.code);
      for (const diagnostic of check.service.getSemanticDiagnostics(name)) {
        const at = prior.indexOf(diagnostic.code);
        if (at < 0) throw new RangeError();
        prior.splice(at, 1);
      }
    }
  } finally { check.service.dispose(); }
  return { edits: edits.sort((a, b) => a.index - b.index || a.from - b.from) };
}
