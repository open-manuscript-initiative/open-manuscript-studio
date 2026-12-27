import { group } from './latexMacroSyntax';

type Span = { from: number; to: number };
export type PreservedTex = Span & {
  before: number; line: number; name?: string; reason: 'limit' | 'unknown'; raw: string;
};

// A source file is a sequence of exact slices. The complement of the
// editable bindings includes arbitrary syntax, comments, whitespace, the BOM
// and even material outside the document. No TeX grammar is needed here.
export function latexSlices<T extends Span>(source: string, editable: readonly T[]) {
  const slices: { raw: string; binding?: T }[] = [];
  let cursor = 0;
  for (const binding of editable) {
    const { from, to } = binding;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < cursor || to <= from || to > source.length) {
      throw Error('source ranges');
    }
    if (cursor < from) slices.push({ raw: source.slice(cursor, from) });
    slices.push({ raw: source.slice(from, to), binding });
    cursor = to;
  }
  if (cursor < source.length) slices.push({ raw: source.slice(cursor) });
  return slices;
}

// A listing is literal data. Never pass its contents through macro, comment,
// label or footnote processing. Preserve the exact opening/closing wrappers.
export const literalStart = /^\\begin\{(verbatim\*?|lstlisting|minted)\}/;
export function listing(raw: string) {
  const match = literalStart.exec(raw);
  if (!match) return;
  const name = match[1]!;
  const close = '\\end{' + name + '}';
  let at = match[0].length;
  const spaces = () => { while (raw[at] === ' ' || raw[at] === '\t') at++; };
  spaces();
  if (name === 'minted' || name === 'lstlisting') {
    if (raw[at] === '[') at = group(raw, at, '[').to;
    if (name === 'minted') at = group(raw, at).to;
    spaces();
  }
  const eol = /^\r\n?|\n/.exec(raw.slice(at, at + 2))?.[0];
  if (!eol || !raw.endsWith(close)) throw Error('listing');
  const from = at + eol.length;
  const end = raw.length - close.length;
  let to = end;
  while (to > from && /[ \t]/.test(raw[to - 1]!)) to--;
  if (to > from) {
    if (!/[\r\n]/.test(raw[to - 1]!)) throw Error('closing delimiter');
    to -= raw.slice(to - 2, to) === '\r\n' ? 2 : 1;
  }
  const code = raw.slice(from, to);
  if (code.includes(close)) throw Error('embedded delimiter');
  const normalized = code.replace(/\r\n?/g, '\n');
  return {
    normalized: '\\begin{verbatim}\n' + normalized + '\n\\end{verbatim}',
    code: normalized,
    update(value: string) {
      if (value.includes(close)) throw Error('closing delimiter');
      // Keep physical line endings on every untouched line.
      const endings = code.match(/\r\n?|\n/g) ?? [];
      let line = 0;
      const next = value.replace(/\n/g, () => endings[line++] ?? eol);
      return raw.slice(0, from) + next + (to === from && next && !/^[\r\n]/.test(raw.slice(to)) ? eol : '') + raw.slice(to);
    },
  };
}
