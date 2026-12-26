import { maskTex } from '../model/latexMask';
import { labelKey } from '../model/latexCrossReferences';
import { noteBibliography } from '../model/latexNoteBibliography';
import { destination } from './latexLabels';
import { LatexError, projectLatex, type Projection } from './latexManuscript';
import type { bibliographyChanges } from './latexBibliography';

type LibraryEdit = ReturnType<typeof bibliographyChanges>;

// The stored fingerprints and offsets are in the original namespace. Apply
// ordinary manuscript edits there, then rename literal arguments once in
// each participating physical file. Never reprocess a replacement.
export function keyChanges(base: Projection, first: number, ids: readonly string[], library?: LibraryEdit) {
  const local = new Set<string>();
  for (const [i, id] of ids.entries()) {
    const node = base.blocks[first - ids.length + i]?.node;
    if (!node || node.attrs.omiBlockId !== id) throw new LatexError(i + 1);
    const target = destination(node);
    if (target) local.add(target.id);
  }
  const labels = new Map<string, string>();
  const declared = new Set<string>();
  const anchored = base.crossData.namedAnchors?.map(anchor => {
    const key = anchor.source?.originalName;
    if (!key || anchor.source?.format !== 'latex' || !local.has(anchor.targetId)) return anchor;
    if (!labelKey.test(anchor.name) && !(anchor.name.startsWith(key + ' (') &&
        /^\(\d+\)$/.test(anchor.name.slice(key.length + 1)))) throw new LatexError(0);
    const name = base.links.originals.get(anchor.targetId);
    if (!name || !labelKey.test(key) || declared.has(name)) throw new LatexError(0);
    declared.add(name);
    if (name === key) return anchor;
    labels.set(key, name);
    return { ...anchor, name: key };
  });
  const bibliography = base.bibliography;
  const citations = library?.renames ?? new Map<string, string>();
  const deleted = library?.deleted ?? new Set<string>();
  const original = bibliography && library && citations.size ? noteBibliography(bibliography.records.map(record => {
    const prior = library.originals.get(record.id);
    if (!prior) return record;
    return { ...record, identifiers: record.identifiers.map(item => item.scheme === 'bibtex' ? { ...item, value: prior } : item) };
  }), bibliography.style, bibliography.locale, [...bibliography.occurrences.values()], bibliography.bodyStyle) : bibliography;
  const before = labels.size || citations.size ? projectLatex(base.doc, [...base.notes.values()], original,
    { ...base.crossData, namedAnchors: anchored }) : base;
  const found = new Set<string>();
  const reserved = new Set(labels.values());
  const keys = new Set(citations.values());
  function apply(source: string) {
    if (!labels.size && !citations.size && !deleted.size) return source;
    const visible = maskTex(source);
    // Keep options, commas, spaces, comments and original line endings.
    const commands = /\\(label|(?:auto|name|page|eq|[cC])?ref|(?:no|text|paren|auto|foot|full|smart|super)?cite[pt]?|hyperref)\*?\s*/g;
    let out = '', cursor = 0, token;
    while ((token = commands.exec(visible))) {
      const command = token[1]!;
      const cite = command.includes('cite');
      if (cite ? !citations.size && !deleted.size : !labels.size) continue;
      const link = command === 'hyperref';
      let start = commands.lastIndex;
      if (cite) {
        while (visible[start] === '[') {
          const end = visible.indexOf(']', start + 1);
          if (end < 0 || end - start > 2048) throw new LatexError(0);
          start = end + 1;
          while (/\s/.test(visible[start] ?? '')) start++;
        }
      }
      if (visible[start] !== (link ? '[' : '{')) continue;
      const end = visible.indexOf(link ? ']' : '}', start + 1);
      if (end < 0 || end - start > 16384) throw new LatexError(0);
      const raw = visible.slice(start + 1, end);
      if (/[\\{}]/.test(raw) || raw !== source.slice(start + 1, end)) throw new LatexError(0);
      // cleveref treats a space after a comma as part of the next
      // label. Canonicalize only a group affected by this rename.
      if ((command === 'cref' || command === 'Cref') && raw.split(',').some(key => labels.has(key.trim()))) {
        const names = raw.split(',').map(key => key.trim());
        if (names.some(name => !labelKey.test(name) || reserved.has(name))) throw new LatexError(0);
        out += source.slice(cursor, start + 1) + names.map(name => labels.get(name) ?? name).join(',');
        cursor = commands.lastIndex = end;
        continue;
      }
      for (const arg of raw.matchAll(/[^,\s]+/g)) {
        const key = arg[0];
        if (cite ? deleted.has(key) || (key === '*' && deleted.size > 0) || keys.has(key) : reserved.has(key)) throw new LatexError(0);
        const next = (cite ? citations : labels).get(key);
        if (!next) continue;
        if (command === 'label') {
          if (found.has(key)) throw new LatexError(0);
          found.add(key);
        }
        const at = start + 1 + arg.index;
        out += source.slice(cursor, at) + next;
        cursor = at + key.length;
      }
      commands.lastIndex = end + 1;
    }
    return out + source.slice(cursor);
  }
  function check() {
    if (found.size !== labels.size) throw new LatexError(0);
  }
  return { before, apply, check };
}
