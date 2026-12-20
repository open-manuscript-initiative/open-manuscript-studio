import { diffIndices } from 'node-diff3';

export type Version = { time: number; source: string };
export const versionLimit = 512 * 1024;
const size = (source: string) => new TextEncoder().encode(source).length;

export function readVersions(raw: string): Version[] {
  const values = JSON.parse(raw);
  if (!Array.isArray(values) || values.length > 10 || !values.every(v => v &&
      Number.isSafeInteger(v.time) && v.time > 0 && v.time <= 8640000000000000 &&
      typeof v.source === 'string' && !/[\r\0]/.test(v.source) && size(v.source) <= versionLimit)) {
    throw new Error('Invalid local version');
  }
  return values;
}

export function addVersion(versions: Version[], source: string, time: number) {
  const bytes = size(source);
  if (bytes > versionLimit) return;
  const next = [{ time, source }];
  let remaining = 3 * versionLimit - bytes;
  for (const version of versions) {
    if (version.source === source) continue;
    remaining -= size(version.source);
    if (remaining < 0 || next.length === 10) break;
    next.push(version);
  }
  return next;
}

export type LineChange = { line: number; added: boolean; text: string };
export function compareVersions(before: string, after: string) {
  const changes: LineChange[] = [];
  if (before === after) return { changes, shortened: false };
  if (after.length > versionLimit) return { changes, shortened: true };
  const old = before.split('\n'), current = after.split('\n');
  let start = 0, end = old.length, last = current.length;
  while (start < end && start < last && old[start] === current[start]) start++;
  while (end > start && last > start && old[end - 1] === current[last - 1]) { end--; last--; }
  // Bound LCS work for highly repetitive sources. Full texts are still available.
  if ((end - start) * (last - start) > 250000 || end + last - 2 * start > 10000) {
    return { changes, shortened: true };
  }
  for (const { buffer1, buffer2 } of diffIndices(old.slice(start, end), current.slice(start, last))) {
    for (const added of [false, true]) {
      const [offset, count] = added ? buffer2 : buffer1;
      for (let i = 0; i < count; i++) {
        const pos = start + offset + i;
        if (changes.length === 300) return { changes, shortened: true };
        changes.push({ line: pos + 1, added, text: (added ? current : old)[pos]! });
      }
    }
  }
  return { changes, shortened: false };
}
