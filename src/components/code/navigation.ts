import type { ChangeDesc } from '@codemirror/state';
import type { ProjectFile } from './checks/project';

export type Place = { id: string; from: number; to: number };
export type Trail = { back: Place[]; forward: Place[] };
export type Direction = keyof Trail;
export const emptyTrail = (): Trail => ({ back: [], forward: [] });
export function remember(trail: Trail, here: Place, direction?: Direction): Trail {
  const push = (list: Place[]) => [...list.slice(-59), here];
  return direction === 'back' ? { back: trail.back.slice(0, -1), forward: push(trail.forward) }
    : { back: push(trail.back), forward: direction ? trail.forward.slice(0, -1) : [] };
}

// A closed or replaced buffer drops its old offsets. Edits in either pane
// move both ends of a saved selection without retaining the document itself.
export function mapTrail(trail: Trail, id: string, changes?: ChangeDesc): Trail {
  const map = (list: Place[]) => {
    if (!list.some(p => p.id === id)) return list;
    if (!changes) return list.filter(p => p.id !== id);
    return list.map(p => {
      if (p.id !== id) return p;
      const from = changes.mapPos(p.from, 1);
      return { id, from, to: Math.max(from, changes.mapPos(p.to, -1)) };
    });
  };
  const back = map(trail.back), forward = map(trail.forward);
  return back === trail.back && forward === trail.forward ? trail : { back, forward };
}

export const outlineLimit = 4096;
const kinds = ['function', 'method', 'class', 'type'] as const;
export type SymbolKind = typeof kinds[number];
export type OutlineItem = { index: number; from: number; to: number; kind: SymbolKind; line: number; owner: string };
export type Outline = { items: OutlineItem[]; partial: boolean };
export function readOutline(data: unknown, files: ProjectFile[]): Outline | undefined {
  const result = data as Outline;
  if (!result || typeof result.partial !== 'boolean' || !Array.isArray(result.items) || result.items.length > outlineLimit) return;
  for (const row of result.items) {
    if (!row || !Number.isInteger(row.index) || !files[row.index] || !Number.isInteger(row.from) ||
        !Number.isInteger(row.to) || row.from < 0 || row.to <= row.from || row.to - row.from > 256 ||
        row.to > files[row.index]!.source.length || !Number.isInteger(row.line) || row.line < 1 ||
        typeof row.owner !== 'string' || row.owner.length > 1027 || !kinds.includes(row.kind)) return;
  }
  return result;
}

export type Mode = 'files' | 'local' | 'project';
export type Choice = { index: number; title: string; item?: OutlineItem; line?: number; column?: number };
export function choices(files: ProjectFile[], outline: Outline | undefined, input: string): Choice[] {
  const location = !outline && /:(\d+)(?::(\d+))?$/.exec(input.trim());
  const query = (location ? input.trim().slice(0, location.index) : input).trim().toLowerCase();
  const terms = query.split(/\s+/);
  const items: Choice[] = outline ? outline.items.map(item => ({
    index: item.index, title: files[item.index]!.source.slice(item.from, item.to), item,
  })) : files.map(({ name }, index) => ({ index, title: name,
    line: location ? Number(location[1]) : undefined, column: location ? Number(location[2] ?? 1) : undefined }));
  if (location && !query) return items.slice(0, 1);
  if (!query) return items;
  const ranked = [];
  for (const choice of items) {
    const title = choice.title.toLowerCase();
    const label = choice.item ? ((choice.item.owner ? choice.item.owner + '.' : '') + title + ' ' + files[choice.index]!.name).toLowerCase() : title;
    if (!terms.every(term => label.includes(term))) continue;
    const leaf = choice.item ? title : title.split('/').at(-1)!;
    const score = title === query || leaf === query ? 0 : leaf.startsWith(query) ? 1 : title.includes(query) ? 2 : 3;
    ranked.push({ score, choice });
  }
  return ranked.sort((a, b) => a.score - b.score).map(row => row.choice);
}

export function lineOffset(source: string, line: number, column: number) {
  if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1) return;
  let start = 0;
  for (let i = 1; i < line; i++) {
    start = source.indexOf('\n', start) + 1;
    if (!start) return;
  }
  const end = source.indexOf('\n', start);
  const offset = start + column - 1;
  if (offset > (end < 0 ? source.length : end)) return;
  return offset;
}
