import type { SearchReport } from './projectSearch';

export type SearchScope = { scope?: 'project' | 'open' | 'current'; include?: string; exclude?: string };

// Match either code points within a filename or whole components within a
// path. Keep a single row of reachable prefixes, with no regex backtracking.
function wildcard(pattern: string[], values: string[], star: string, equal: (token: string, value: string) => boolean) {
  const reachable = new Uint8Array(values.length + 1);
  reachable[0] = 1;
  for (const token of pattern) {
    if (token === star) {
      for (let i = 1; i <= values.length; i++) reachable[i] |= reachable[i - 1]!;
    } else {
      for (let i = values.length; i > 0; i--) {
        reachable[i] = reachable[i - 1] && equal(token, values[i - 1]!) ? 1 : 0;
      }
      reachable[0] = 0;
    }
  }
  return !!reachable[values.length];
}

function component(pattern: string, value: string) {
  if (!pattern.includes('*') && !pattern.includes('?')) return pattern === value;
  return wildcard([...pattern], [...value], '*', (token, char) => token === '?' || token === char);
}

// Bare names match at any depth. Paths are relative to the project root.
// A trailing slash selects the subtree. Only a whole ** crosses directories.
function filters(input = '') {
  if (!input.trim()) return [];
  if (input.length > 256) return;
  const patterns: string[][] = [];
  for (const item of input.split(',')) {
    const path = item.trim().normalize();
    const parts = (path.endsWith('/') ? path + '**/*' : path).split('/');
    if (parts.some(part => !part || part === '.' || part === '..' || part.includes('\\') ||
      (part !== '**' && part.includes('**')))) return;
    if (parts.length === 1) parts.unshift('**');
    patterns.push(parts);
  }
  return patterns;
}

export function searchScope<T extends { id: string; name: string }>(
  files: T[], options: SearchScope, openIds: readonly string[], activeId = files[0]?.id,
) {
  const include = filters(options.include), exclude = filters(options.exclude);
  if (!include || !exclude) return;
  const open = new Set(openIds);
  const indices: number[] = [];
  const sources = files.filter(({ id, name }, index) => {
    // The active buffer can precede its registration as an open tab.
    if (id !== activeId && (options.scope === 'current' || (options.scope === 'open' && !open.has(id)))) return false;
    const path = name.normalize().split('/');
    const matches = (pattern: string[]) => wildcard(pattern, path, '**', component);
    if ((include.length && !include.some(matches)) || exclude.some(matches)) return false;
    indices.push(index);
    return true;
  });
  // Both engines count only included files towards the hit limit. Restore
  // project indices before navigation, capture expansion or replacement.
  function restore(report: SearchReport): SearchReport {
    return { truncated: report.truncated, hits: report.hits.map(hit => ({ ...hit, index: indices[hit.index]! })) };
  }
  return { sources, restore };
}
