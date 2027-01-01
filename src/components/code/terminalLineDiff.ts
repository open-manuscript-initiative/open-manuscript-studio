import { diffIndices } from 'node-diff3';
import { editorText } from './runtime/terminalFiles';

export type DiffPart = {
  left: number; right: number; leftCount: number; rightCount: number;
  kind: 'context' | 'fold' | 'change';
  index?: number;
};

const context = 3;
// Keep terminators so an empty file, a blank line and a missing final LF are distinct.
const lines = (text: string): string[] => editorText(text).match(/[^\n]*\n|[^\n]+$/g) ?? [];

// Display only. Never reconstruct a transfer from the diff or its visible rows.
export function terminalDiff(before: string, after: string) {
  const left = lines(before), right = lines(after);
  let start = 0, end = left.length, last = right.length;
  while (start < end && start < last && left[start] === right[start]) start++;
  while (end > start && last > start && left[end - 1] === right[last - 1]) { end--; last--; }

  // Bound both the LCS and the number of expanded DOM rows per selected file.
  // Large common prefixes and suffixes cost only a linear scan.
  if ((end - start) * (last - start) > 2_000_000 || end + last - 2 * start > 5000) return;
  // node-diff3 indexes an object by line. Prefix keys to protect lines like "__proto__".
  const keys = (source: string[], to: number) => source.slice(start, to).map(line => ':' + line);
  const parts: DiffPart[] = [];
  let a = 0, b = 0, changes = 0, added = 0, removed = 0;
  function same(count: number, kind: 'context' | 'fold') {
    if (!count) return;
    parts.push({ kind, left: a, right: b, leftCount: count, rightCount: count });
    a += count;
    b += count;
  }
  function unchanged(count: number, trailing: boolean) {
    const head = a || b ? context : 0;
    const tail = trailing ? 0 : context;
    if (count <= head + tail + 1) return same(count, 'context');
    same(head, 'context');
    same(count - head - tail, 'fold');
    same(tail, 'context');
  }
  for (const { buffer1: [offset, oldSize], buffer2: [, newSize] } of diffIndices(keys(left, end), keys(right, last))) {
    removed += oldSize;
    added += newSize;
    if (removed + added > 1000 || changes >= 150) return;
    unchanged(start + offset - a, false);
    parts.push({ kind: 'change', index: changes++, left: a, right: b, leftCount: oldSize, rightCount: newSize });
    a += oldSize;
    b += newSize;
  }
  unchanged(left.length - a, true);
  return { left, right, parts, changes, added, removed };
}
