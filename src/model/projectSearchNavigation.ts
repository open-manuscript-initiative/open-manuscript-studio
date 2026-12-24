import type { FindOptions, Location } from './projectSearch';

type File = { id: string };
type Row = { hit: Location };

// Session-only state passed between editor buffers. Keep it separate from
// FindOptions, which also travels to the regex worker and saved searches.
export type SearchVisit = {
  options: FindOptions;
  page?: number;
  active: string;
  focusQuery: boolean;
  review?: { keys: string[]; excluded: Set<number>; replacement: string; open: boolean };
};

export function resultKeys(files: readonly File[], rows: readonly Row[]) {
  return rows.map(({ hit }) => JSON.stringify([files[hit.index]!.id, hit.from, hit.to]));
}

export function sameResults(previous: readonly string[], current: readonly string[]) {
  return previous.length === current.length && previous.every((key, index) => current[index] === key);
}

export function stepResult(count: number, current: number, backwards: boolean) {
  if (!count) return;
  if (current < 0 || current >= count) return backwards ? count - 1 : 0;
  return (current + (backwards ? -1 : 1) + count) % count;
}
