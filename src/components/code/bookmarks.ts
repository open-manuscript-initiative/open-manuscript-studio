import type { ChangeDesc, Text } from '@codemirror/state';
import type { Dispatch, SetStateAction } from 'react';

export type Bookmark = { id: string; line: number; label: string };
export type BookmarkSession = [Bookmark[], Dispatch<SetStateAction<Bookmark[]>>];

export function toggleBookmark(marks: Bookmark[], id: string, line: number) {
  const match = marks.find(mark => mark.id === id && mark.line === line);
  if (match) return marks.filter(mark => mark !== match);
  return [...marks, { id, line, label: '' }];
}

export function mapBookmarks(marks: Bookmark[], id: string, before: Text, after: Text, changes: ChangeDesc) {
  if (!marks.some(mark => mark.id === id)) return marks;
  const seen = new Set<number>();
  return marks.flatMap(mark => {
    if (mark.id !== id) return [mark];
    if (mark.line > before.lines) return [];
    const row = before.line(mark.line);
    const start = changes.mapPos(row.from, 1);
    const end = changes.mapPos(row.to, -1);
    const replaced = end <= start && changes.touchesRange(row.from, row.to);
    if (replaced && (!after.length || after.lines < before.lines)) return [];
    const line = replaced && before.lines === after.lines ? mark.line : after.lineAt(start).number;
    if (seen.has(line)) return [];
    seen.add(line);
    return [{ ...mark, line }];
  });
}

export function orderedBookmarks(marks: Bookmark[], files: readonly { id: string }[]) {
  const order = new Map(files.map((file, i) => [file.id, i]));
  return marks.filter(mark => order.has(mark.id))
    .sort((a, b) => order.get(a.id)! - order.get(b.id)! || a.line - b.line);
}
