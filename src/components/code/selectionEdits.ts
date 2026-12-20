import { EditorSelection, type EditorState } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';

const byteLimit = 256 * 1024;
const lineLimit = 10_000;

export type SelectionEdit = 'sort' | 'reverse' | 'unique' | 'upper' | 'lower';

// Whole-line commands ignore the unselected line at the end of a range.
// Keep the original line ending outside the replacement, even at EOF.
export function selectionEdit(state: EditorState, edit: SelectionEdit, lang: string) {
  const { doc, selection } = state;
  const lines = edit !== 'upper' && edit !== 'lower';
  if ((lines && selection.ranges.length !== 1) || selection.ranges.some(r => r.empty)) return;
  const changes = [];
  let size = 0, count = 0;
  const encoder = new TextEncoder();
  for (const range of selection.ranges) {
    const from = lines ? doc.lineAt(range.from).from : range.from;
    const to = lines ? doc.lineAt(range.to - 1).to : range.to;
    count += doc.lineAt(to).number - doc.lineAt(from).number + 1;
    if (to - from > byteLimit || count > lineLimit) return 'limit';
    const value = doc.sliceString(from, to);
    size += encoder.encode(value).length;
    if (size > byteLimit) return 'limit';
    let insert: string;
    if (edit === 'upper' || edit === 'lower') insert = edit === 'upper' ? value.toUpperCase() : value.toLowerCase();
    else {
      const rows = value.split('\n');
      if (rows.length < 2) return;
      if (edit === 'unique') insert = [...new Set(rows)].join('\n');
      else {
        const collator = new Intl.Collator(lang || 'en', { numeric: true });
        const order = edit === 'sort' ? 1 : -1;
        insert = rows.sort((a, b) => order * collator.compare(a, b)).join('\n');
      }
    }
    changes.push({ from, to, insert });
  }
  let offset = 0;
  const ranges = changes.map(({ from, to, insert }, i) => {
    const start = from + offset, end = start + insert.length;
    offset += insert.length - (to - from);
    return selection.ranges[i]!.head === selection.ranges[i]!.from
      ? EditorSelection.range(end, start) : EditorSelection.range(start, end);
  });
  return { changes: changes.filter(c => doc.sliceString(c.from, c.to) !== c.insert),
    selection: EditorSelection.create(ranges, selection.mainIndex),
    annotations: isolateHistory.of('full'), scrollIntoView: true, userEvent: 'input.replace' };
}

const normalize = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export function filterCommands<T extends { label: string; key?: string }>(commands: T[], query: string) {
  const terms = normalize(query).trim().split(/\s+/);
  return commands.filter(item => {
    const text = normalize(item.label + ' ' + (item.key ?? ''));
    return terms.every(t => text.includes(t));
  });
}
