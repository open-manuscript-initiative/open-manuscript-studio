import { diffIndices } from 'node-diff3';

export type LineChange = { at: number; next: number; before?: string; after?: string };

// Pair adjacent replacements, retaining separate old/new line numbers and the final newline.
export function lineChanges(remote: string, local: string) {
  const a = remote.split('\n'), b = local.split('\n');
  if (a.length + b.length > 5000 || a.length * b.length > 500000) return;
  const rows: LineChange[] = [];
  for (const { buffer1: [from, count], buffer2: [start, size] } of diffIndices(a, b)) {
    for (let i = 0; i < Math.max(count, size); i++) {
      if (rows.length >= 500) return;
      rows.push({ at: from + Math.min(i, count), next: start + Math.min(i, size),
        before: i < count ? a[from + i] : undefined, after: i < size ? b[start + i] : undefined });
    }
  }
  return rows;
}

export function stagedText(remote: string, changes: LineChange[], excluded: ReadonlySet<number>) {
  const lines = remote.split('\n');
  for (let i = changes.length - 1; i >= 0; i--) {
    if (excluded.has(i)) continue;
    const { at, before, after } = changes[i]!;
    lines.splice(at, before === undefined ? 0 : 1, ...(after === undefined ? [] : [after]));
  }
  return lines.join('\n');
}
