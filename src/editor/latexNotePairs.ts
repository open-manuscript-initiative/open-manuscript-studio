import { isFootnoteNumber } from '../model/footnoteNumbering';
import { maxBody, maxNotes } from '../services/latexFootnotes';
import { readDeferred } from './latexFootnotes';
import { group } from './latexMacros';

type Range = { from: number; to: number };
type Command = Range & { kind: string; number?: number; argument?: string; slot: number };
type Pair = { mark: Command; text: Command; updated?: string; label?: number };
type Part = Range & { raw: string; marks: Pair[]; texts: { gap: number; pair: Pair }[] };
type Edit = Range & { updated: string };

// Only inspect top-level commands. Never harvest a mark from math, an
// argument, an OMIkeep token or an already compiled nested footnote.
function commands(source: string) {
  const pattern = /\\([\p{L}@]+|.)|[{}]|\${1,2}/gu;
  const result: Command[] = [];
  let match, slot = 0;
  while ((match = pattern.exec(source))) {
    const kind = match[1]!;
    if (match[0] === '{') {
      pattern.lastIndex = group(source, match.index).to;
      continue;
    }
    if (match[0] === '}' || kind === 'verb' || kind === 'begin') break;
    if (kind === '(' || kind === '[' || match[0][0] === '$') {
      const close = kind === '(' ? '\\)' : kind === '[' ? '\\]' : match[0];
      while ((match = pattern.exec(source)) && match[0] !== close) { /* skip */ }
      if (!match) break;
      continue;
    }
    const from = match.index;
    if (kind === 'OMIkeep') {
      const protectedValue = group(source, group(source, pattern.lastIndex).to);
      pattern.lastIndex = protectedValue.to;
      if (protectedValue.value.includes('\\footnote')) result.push({ kind: 'reset', from, to: pattern.lastIndex, slot });
      continue;
    }
    if (['setcounter', 'addtocounter', 'stepcounter', 'refstepcounter'].includes(kind)) {
      result.push({ kind: 'reset', from, to: pattern.lastIndex, slot });
      continue;
    }
    if (!['footnote', 'footnotemark', 'footnotetext'].includes(kind)) continue;
    const option = /[ \t]*\[[ \t]*(\d{1,10})[ \t]*\]/y;
    option.lastIndex = pattern.lastIndex;
    const literal = option.exec(source);
    if (literal) pattern.lastIndex = option.lastIndex;
    else if (/^[ \t]*\[/.test(source.slice(pattern.lastIndex, pattern.lastIndex + 64))) throw Error('computed');
    const number = literal ? Number(literal[1]) : undefined;
    if (number !== undefined && !isFootnoteNumber(number)) throw Error('number');
    if (kind === 'footnotemark' && source.startsWith('{}', pattern.lastIndex)) pattern.lastIndex += 2;
    let argument: string | undefined;
    if (kind !== 'footnotemark') {
      const body = group(source, pattern.lastIndex);
      argument = body.value;
      pattern.lastIndex = kind === 'footnote' && argument.includes('\\footnotemark[')
        ? readDeferred(source, body).to : body.to;
    }
    result.push({ kind, from, to: pattern.lastIndex, number, argument, slot });
    if (kind !== 'footnotetext') slot++;
    if (result.length > maxNotes * 2) throw Error('limit');
  }
  return result;
}

const label = (n?: number) => n === undefined ? '' : '[' + n + ']';

// Compute a virtual paragraph per original source region. Offsets in the
// archive stay in the original files. The same plan can be rebuilt on load.
export function notePairs(source: string, ranges: (Range & { conditional?: boolean })[], visible = source, opaque = new Map<number, number>()) {
  const parts = new Map<number, Part>();
  if (!visible.includes('\\footnotemark') || !visible.includes('\\footnotetext')) return parts;
  type Site = { command: Command; range: Range };
  const labels = new Map<number, Site[]>();
  const pairs = new Map<Command, Pair>();
  const sites = new Map<Range, Command[]>();
  let pending: Site[] = [];
  let count = 0;
  function bind(a: Site, b: Site) {
    const mark = a.command, text = b.command;
    if (mark.kind !== 'footnotemark' || text.kind !== 'footnotetext' || !text.argument?.trim() ||
        text.argument.length > maxBody) return;
    const pair = { mark, text };
    for (const { command, range } of [a, b]) {
      pairs.set(command, pair);
      if (!sites.has(range)) sites.set(range, []);
      sites.get(range)!.push(command);
    }
  }
  function closeCounter() {
    if (pending.length === 2) bind(pending[0]!, pending[1]!);
    pending = [];
  }
  for (const range of ranges) {
    const { from, to } = range;
    const raw = visible.slice(from, to);
    if (range.conditional || opaque.has(from)) { closeCounter(); continue; }
    if (raw.startsWith('\\begin{')) {
      if (!raw.startsWith('\\begin{verbatim}') && /\\(?:footnote|(?:addto|set|step|refstep)counter)/.test(raw)) closeCounter();
      continue;
    }
    let found;
    try { found = commands(raw); } catch { closeCounter(); continue; }
    for (const command of found) {
      const { kind, number } = command;
      if (kind === 'reset' || kind === 'footnote') {
        if (number === undefined) closeCounter();
        continue;
      }
      if (++count > maxNotes * 2) return parts;
      if (raw.slice(command.from, command.to) !== source.slice(from + command.from, from + command.to)) {
        closeCounter();
        continue;
      }
      const site = { command, range };
      if (number !== undefined) {
        if (!labels.has(number)) labels.set(number, []);
        labels.get(number)!.push(site);
      } else if (kind === 'footnotemark') {
        closeCounter();
        pending.push(site);
      } else if (pending.length) pending.push(site);
    }
  }
  closeCounter();
  for (const matches of labels.values()) {
    if (matches.length !== 2) continue;
    const [a, b] = matches as [Site, Site];
    if (a.command.kind === 'footnotemark') bind(a, b);
    else bind(b, a);
  }
  for (const [range, entries] of sites) {
    const raw = source.slice(range.from, range.to);
    const part: Part = { ...range, raw: '', marks: [], texts: [] };
    let cursor = 0, removed = 0;
    for (const cmd of entries.sort((a, b) => a.from - b.from)) {
      const pair = pairs.get(cmd)!;
      part.raw += raw.slice(cursor, cmd.from);
      if (cmd === pair.mark) {
        part.marks.push(pair);
        part.raw += '\\footnote' + label(cmd.number) + '{' + pair.text.argument + '}';
      } else {
        part.texts.push({ gap: cmd.from - removed, pair });
        removed += cmd.to - cmd.from;
      }
      cursor = cmd.to;
    }
    part.raw += raw.slice(cursor);
    parts.set(range.from, part);
  }
  return parts;
}

// Split changed notes back into their two original sites. A text command
// can sit in the middle of prose. Only move its insertion point when at
// least one of the two surrounding spans is still an exact match.
export function restorePairs(source: string, parts: Map<number, Part>, edits: Edit[]) {
  if (!parts.size) return;
  const defaultBreak = source.match(/\r\n?|\n/)?.[0] ?? '\n';
  const byStart = new Map(edits.map(edit => [edit.from, edit]));
  const prose = new Map<Part, string>();
  for (const part of parts.values()) {
    const edit = byStart.get(part.from);
    if (edit && edit.to !== part.to) throw Error('region');
    let value = edit?.updated ?? part.raw;
    if (part.marks.length && value === part.raw) {
      // No need to parse unchanged (possibly source-only) material again.
      let cursor = 0;
      value = '';
      for (const { pair: { text } } of part.texts) {
        value += source.slice(part.from + cursor, part.from + text.from);
        cursor = text.to;
      }
      value += source.slice(part.from + cursor, part.to);
      for (const pair of part.marks) {
        pair.label = pair.mark.number;
        pair.updated = pair.text.argument;
      }
    } else if (part.marks.length) {
      const before = commands(part.raw).filter(cmd => cmd.kind === 'footnote');
      const after = commands(value).filter(cmd => cmd.kind === 'footnote');
      if (before.length !== after.length) throw Error('note count');
      let cursor = 0, out = '';
      for (const pair of part.marks) {
        const { mark } = pair;
        const note = after[mark.slot];
        if (!note || !before[mark.slot]) throw Error('note');
        const original = source.slice(part.from + mark.from, part.from + mark.to);
        pair.label = note.number;
        pair.updated = note.argument;
        out += value.slice(cursor, note.from) + (note.number === mark.number ? original : '\\footnotemark' + label(note.number));
        cursor = note.to;
      }
      value = out + value.slice(cursor);
    }
    prose.set(part, value);
  }
  for (const part of parts.values()) {
    const { from, to, texts } = part;
    const value = prose.get(part)!;
    let original = '', cursor = 0;
    for (const { pair: { text } } of texts) {
      original += source.slice(from + cursor, from + text.from);
      cursor = text.to;
    }
    original += source.slice(from + cursor, to);
    let updated = '';
    cursor = 0;
    for (const { gap, pair } of texts) {
      const { text } = pair;
      const pos = gap === original.length ? value.length : value.startsWith(original.slice(0, gap)) ? gap :
        value.endsWith(original.slice(gap)) ? value.length - (original.length - gap) : -1;
      if (pos < cursor || pair.updated === undefined) throw Error('ambiguous gap');
      const raw = source.slice(from + text.from, from + text.to);
      const eol = raw.match(/\r\n?|\n/)?.[0] ?? defaultBreak;
      const head = pair.label === text.number ? raw.slice(0, -text.argument!.length - 1) : '\\footnotetext' + label(pair.label) + '{';
      updated += value.slice(cursor, pos) + head + (pair.updated === text.argument ? pair.updated :
        pair.updated.replace(/\r\n?|\n/g, eol)) + '}';
      cursor = pos;
    }
    updated += value.slice(cursor);
    const edit = byStart.get(from);
    if (edit) edit.updated = updated;
    else edits.push({ from, to, updated });
  }
  edits.sort((a, b) => a.from - b.from);
}
