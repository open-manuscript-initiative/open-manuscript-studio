import type { ChangeDesc, Text } from '@codemirror/state';
import type { Dispatch, SetStateAction } from 'react';

export type Breakpoints = {
  lines: Map<string, string>;
  exceptions?: boolean;
  rows: { every?: number; log?: string; id: string; line: number; condition: string }[];
  watch: string;
};
export type DebugSession = [Breakpoints, Dispatch<SetStateAction<Breakpoints>>];

export const newSession = (): Breakpoints => ({ lines: new Map(), rows: [], watch: '' });
export const parseLines = (input = '') => new Set(input.split(/[,\s]+/).map(Number).filter(n => Number.isSafeInteger(n) && n > 0));

export function withLines(state: Breakpoints, id: string, value: string) {
  const lines = new Map(state.lines);
  if (value) lines.set(id, value);
  else lines.delete(id);
  return { ...state, lines };
}

export function forgetFile(state: Breakpoints, id: string) {
  return { ...withLines(state, id, ''), rows: state.rows.filter(row => row.id !== id) };
}

export function toggleLine(state: Breakpoints, id: string, line: number) {
  const lines = parseLines(state.lines.get(id));
  if (!lines.delete(line)) {
    if (lines.size >= 128) return state;
    lines.add(line);
  }
  return withLines(state, id, [...lines].sort((a, b) => a - b).join(', '));
}

// IDs survive renames and reordering. Follow the old line's start through
// insertions and discard a stop when its entire line is removed.
export function remapLines(state: Breakpoints, id: string, before: Text, after: Text, changes: ChangeDesc) {
  if (!state.lines.has(id) && !state.rows.some(row => row.id === id)) return state;
  function mapped(line: number) {
    if (line < 1 || line > before.lines || !Number.isInteger(line)) return line;
    const { from, to } = before.line(line);
    const start = changes.mapPos(from, 1);
    const end = changes.mapPos(to, -1);
    if (end <= start && changes.touchesRange(from, to)) {
      // Formatters replace the whole buffer. Mapping each covered range to
      // its end would collapse all interior stops onto the first line.
      return before.lines === after.lines && after.length ? line : 0;
    }
    return after.lineAt(start).number;
  }
  const lines = new Set([...parseLines(state.lines.get(id))].map(mapped).filter(Boolean));
  const rows = state.rows.flatMap(row => {
    if (row.id !== id || !row.line) return [row];
    const line = mapped(row.line);
    return line ? [{ ...row, line }] : [];
  });
  return { ...withLines(state, id, [...lines].join(', ')), rows };
}
