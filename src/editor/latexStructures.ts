import { referencePattern } from '../model/latexCrossReferences';
import { tableMergeLayout, parseTableCellContent, tableCellPlainText } from '../model/tableLayout';
import type { OmiTableBlockData } from '../types/omi';
import { escapeLatexText } from '../services/latexEscaping';
import type { Node } from '@tiptap/pm/model';
import { group, MacroLimit, type latexContext } from './latexMacros';

type Context = ReturnType<typeof latexContext>;
type Region = { from: number; to: number; line: number; conditional?: boolean };
const environment = /\\(begin|end)\s*\{([^{}\r\n\\]{1,256})\}/y;
const bibliographyLine = /^\\(?:bibliography(?:style)?|printbibliography|addbibresource)\b/;
const heading = /^\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*(?:\[|{)/;

// Work in source coordinates, including CRLF. Group and environment nesting
// take precedence over paragraph breaks. Ignore declarations and preambles.
export function regions(ctx: Context) {
  const { visible, definitions, from, to } = ctx;
  const ranges: Region[] = [];
  let pos = from, next = 0, depth = 0, first = -1;
  let line = 1, startLine = 1;
  for (let i = 0; i < from; i++) if (visible[i] === '\n') line++;
  let standalone = false, conditional = false;
  const stack: string[] = [];
  function flush(until: number) {
    if (first < 0) return;
    const end = first + visible.slice(first, until).trimEnd().length;
    if (end > first) ranges.push({ from: first, to: end, line: startLine, ...(conditional && { conditional }) });
    if (ranges.length > 10000) throw new MacroLimit();
    first = -1; standalone = conditional = false;
  }
  while (pos < to) {
    while (next < definitions.length && definitions[next]!.to <= pos) next++;
    if (definitions[next]?.from === pos) {
      flush(pos);
      const stop = definitions[next++]!.to;
      while (pos < stop) if (visible[pos++] === '\n') line++;
      continue;
    }
    const stop = ctx.opaque.get(pos);
    if (stop !== undefined) {
      // Keep arbitrary TeX branches together, even across blank lines.
      conditional = true;
      const separate = first < 0 && !depth && !stack.length;
      if (first < 0) { first = pos; startLine = line; }
      while (pos < stop) if (visible[pos++] === '\n') line++;
      if (separate && (!visible[pos] || /[\r\n]/.test(visible[pos]!))) flush(pos);
      continue;
    }
    const ch = visible[pos]!;
    if (ch === '\n' || ch === '\r') {
      const after = pos + (ch === '\r' && visible[pos + 1] === '\n' ? 2 : 1);
      let nonspace = after;
      while (visible[nonspace] === ' ' || visible[nonspace] === '\t') nonspace++;
      if (!stack.length && !depth && (standalone || /[\r\n]/.test(visible[nonspace] ?? '') ||
          heading.test(visible.slice(nonspace, nonspace + 64)) || bibliographyLine.test(visible.slice(nonspace, nonspace + 32)))) flush(pos);
      pos = after; line++; continue;
    }
    if (first < 0 && /\s/.test(ch)) { pos++; continue; }
    if (first < 0 && visible.startsWith('\\label', pos)) {
      const match = /^\\label[ \t]*\{[^{}\r\n]{1,256}\}/.exec(visible.slice(pos, pos + 280));
      if (match) {
        first = pos; startLine = line;
        pos += match[0].length;
        flush(pos);
        continue;
      }
    }
    if (ch === '\\' && !depth) {
      const scope = /^\\(begin|end)group\b/.exec(visible.slice(pos, pos + 13));
      if (scope) {
        if (first < 0) { first = pos; startLine = line; }
        if (scope[1] === 'begin') {
          if (stack.push('') > 32) throw new MacroLimit();
        } else if (stack.at(-1) === '') stack.pop();
        pos += scope[0].length;
        continue;
      }
      environment.lastIndex = pos;
      const match = environment.exec(visible);
      if (match) {
        const name = match[2]!;
        if (match[1] === 'begin') {
          if (!stack.length) flush(pos);
          if (first < 0) { first = pos; startLine = line; }
          if (stack.push(name) > 32) throw new MacroLimit();
          pos = environment.lastIndex;
          if (/^(verbatim\*?|lstlisting|minted)$/.test(name)) {
            const close = visible.indexOf('\\end{' + name + '}', pos);
            const stop = close < 0 ? to : close;
            while (pos < stop) if (visible[pos++] === '\n') line++;
          }
        } else {
          if (!stack.length && first < 0) { first = pos; startLine = line; }
          if (stack.at(-1) === name) stack.pop();
          pos = environment.lastIndex;
          if (!stack.length) flush(pos);
        }
        continue;
      }
    }
    if (first < 0) {
      first = pos; startLine = line;
      const head = visible.slice(pos, pos + 144);
      const name = /^\\([\p{L}@]+)/u.exec(head)?.[1];
      standalone = heading.test(head) || bibliographyLine.test(head) || /^\\(?:[ex]def|stepcounter|refstepcounter|newcounter|setcounter|addtocounter)\b/.test(head) || head.startsWith('\\[') ||
        (!!name && ctx.isBlock(name));
    }
    if (pos === first && visible.startsWith('$$', pos)) {
      const delimiter = /\$\$|\\./g;
      delimiter.lastIndex = pos + 2;
      let match;
      while ((match = delimiter.exec(visible)) && match[0] !== '$$') { /* escaped */ }
      const end = match ? delimiter.lastIndex : to;
      while (pos < end) if (visible[pos++] === '\n') line++;
      flush(pos);
      continue;
    }
    if (ch === '\\') {
      if (visible[pos + 1] === '[') depth++;
      if (visible[pos + 1] === ']') depth = Math.max(0, depth - 1);
      pos += 2;
    } else {
      if (ch === '{') depth++;
      if (ch === '}') depth = Math.max(0, depth - 1);
      pos++;
    }
  }
  flush(to);
  return ranges;
}

export type TableOptions = { decode: (s: string) => Node; metadata?: Partial<OmiTableBlockData> };

function table(text: string, options: TableOptions) {
  const start = text.indexOf('\\begin{tabular}');
  const stop = text.lastIndexOf('\\end{tabular}');
  if (start < 0 || stop < start) throw Error('table');
  const spec = group(text, start + '\\begin{tabular}'.length);
  const columns = spec.value.replace(/[|\s]/g, '');
  if (!/^[lcr]{1,50}$/.test(columns)) throw Error('columns');
  const before = text.slice(0, start);
  const after = text.slice(stop + '\\end{tabular}'.length);
  const wrapper = (before + after).replace(/\\begin\{table\*?\}(?:\[[^\]\n]*\])?|\\end\{table\*?\}|\\centering\b/g, '').trim();
  let caption = '';
  if (wrapper) {
    if (!wrapper.startsWith('\\caption')) throw Error('table wrapper');
    const arg = group(wrapper, 8);
    if (arg.to !== wrapper.length) throw Error('caption');
    caption = '\n\\par ' + arg.value;
  }
  const contents = text.slice(spec.to, stop).replace(/\\(?:toprule|bottomrule|hline)\b/g, '');
  const rows: string[][] = [], cells: string[] = [];
  const merges: NonNullable<OmiTableBlockData['cellMerges']> = [];
  const styles: NonNullable<OmiTableBlockData['cellFormats']> = {};
  const rich: NonNullable<OmiTableBlockData['cellContent']> = {};
  let headerRows = 0;
  function add(raw: string) {
    if (raw.startsWith('\\midrule')) {
      if (!headerRows) headerRows = rows.length;
      raw = raw.slice(8).trimStart();
    }
    const row = rows.length, column = cells.length;
    let colSpan = 1, rowSpan = 1, align = columns[column];
    for (let depth = 0; depth < 2; depth++) {
      const match = /^\\(multicolumn|multirow)\b/.exec(raw);
      if (!match) break;
      const span = group(raw, match[0].length);
      const format = group(raw, span.to);
      const body = group(raw, format.to);
      if (!/^[1-9]\d{0,3}$/.test(span.value) || body.to !== raw.length) throw Error('cell span');
      if (match[1] === 'multirow') rowSpan = Number(span.value);
      else {
        colSpan = Number(span.value);
        align = format.value.replace(/[|\s]/g, '');
      }
      raw = body.value;
    }
    if (!align || !/^[lcr]$/.test(align) || column + colSpan > columns.length) throw Error('alignment');
    if (colSpan > 1 || rowSpan > 1) merges.push({ row, column, colSpan, rowSpan });
    if (align !== 'l') styles[row + ':' + column] = { horizontalAlign: align === 'r' ? 'right' : 'center' };
    // Decode fields with references once, with the final visual block ID.
    if (referencePattern.test(raw)) {
      if (rowSpan !== 1 || colSpan !== 1) throw Error('merged reference');
      cells.push(raw);
      return;
    }
    let value = raw;
    if (raw && /[\\{}$%#_^~]/.test(raw)) {
      const node = options.decode(raw);
      if (node.type.name !== 'paragraph' || node.content.content.some(n => n.marks.some(mark =>
        !['bold', 'italic', 'strike', 'code', 'omiSmallCaps', 'omiSuperscript', 'omiSubscript'].includes(mark.type.name)))) {
        throw Error('cell format');
      }
      value = node.textContent;
      if (node.content.content.some(n => n.marks.length)) {
        const cell = parseTableCellContent(JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: node.content.toJSON() }] }));
        if (!cell || tableCellPlainText(cell) !== value) throw Error('rich cell');
        rich[row + ':' + column] = JSON.stringify(cell);
      }
    }
    cells.push(value);
    for (let i = 1; i < colSpan; i++) cells.push('');
  }
  let cursor = 0;
  for (const token of contents.matchAll(/\\.|&|$/g)) {
    if (token[0] !== '&' && token[0] !== '\\\\' && token[0]) continue;
    const cell = contents.slice(cursor, token.index).trim();
    if (!token[0] && !cell && !cells.length) break;
    add(cell);
    cursor = token.index + token[0].length;
    if (token[0] === '&') continue;
    if (cells.length !== columns.length || (rows.length + 1) * columns.length > 10000) throw Error('rows');
    rows.push(cells.slice());
    cells.length = 0;
  }
  if (tableMergeLayout(rows, merges, headerRows).merges.length !== merges.length) throw Error('invalid cell span');
  options.metadata = {
    headerRows,
    ...(merges.length && { cellMerges: merges }),
    ...(Object.keys(styles).length && { cellFormats: styles }),
    ...(Object.keys(rich).length && { cellContent: rich }),
  };
  const rendered = rows.map(row => row.map(value => referencePattern.test(value) ? value : escapeLatexText(value)).join(' & ') + ' \\\\');
  return '\\begin{tabular}{' + columns + '}\n' + rendered.join('\n') + '\n\\end{tabular}' + caption;
}

export function semanticTex(raw: string, options: TableOptions) {
  if (raw.startsWith('\\begin{verbatim}')) return raw;
  const text = raw.replace(/\\label\s*\{[^{}\n]*\}/g, '').trim();
  if (text.startsWith('$$') && text.endsWith('$$') && text.length > 4) return '\\[' + text.slice(2, -2) + '\\]';
  if (heading.test(text)) {
    const name = /^\\([a-z]+)\*?/.exec(text)!;
    let pos = name[0].length;
    while (/\s/.test(text[pos] ?? '')) pos++;
    if (text[pos] === '[') pos = group(text, pos, '[').to;
    const title = group(text, pos);
    if (title.to !== text.length) throw Error('heading');
    const level = ['part', 'chapter'].includes(name[1]!) ? 'section' : name[1];
    return '\\' + level + '{' + title.value + '}';
  }
  const env = /^\\begin\{([\w@*-]+)\}/.exec(text);
  if (!env) return text;
  const name = env[1]!, end = '\\end{' + name + '}';
  if (!text.endsWith(end)) throw Error('unmatched environment');
  const body = text.slice(env[0].length, -end.length).trim();
  const kind = name.replace(/\*$/, '');
  if (kind === 'equation' || kind === 'displaymath') return '\\[' + body + '\\]';
  if (kind === 'align' || kind === 'gather') {
    const inner = kind === 'align' ? 'aligned' : 'gathered';
    return '\\[\\begin{' + inner + '}' + body + '\\end{' + inner + '}\\]';
  }
  if (kind === 'table' || kind === 'tabular') return table(text, options);
  if (['quotation', 'abstract', 'proof', 'theorem', 'lemma', 'proposition', 'definition', 'corollary', 'remark', 'example'].includes(kind)) {
    const title = kind === 'quotation' ? '' : '\\textbf{' + kind[0]!.toUpperCase() + kind.slice(1) + '.} ';
    return '\\begin{quote}\n' + title + body + '\n\\end{quote}';
  }
  return text;
}
