// Merge installed Play strings at English fallback leaves. Preserve arrays,
// reviewed translations, and each complete UI surface expected by callers.
export function applyPlayCatalog<T>(
  dictionary: T,
  english: T,
  strings: Record<string, string>,
): T {
  function merge(current: unknown, source: unknown, pointer: string, depth: number): unknown {
    if (typeof source === 'string') {
      const value = strings[pointer];
      return value && (current === undefined || current === source) ? value : current;
    }
    if (source === null || typeof source !== 'object') return current;
    const existing = current as Record<string, unknown> | undefined;
    const changes: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(source)) {
      const escaped = key.replaceAll('~', '~0').replaceAll('/', '~1');
      const value = merge(existing?.[key], child, pointer + '/' + escaped, depth + 1);
      if (value !== existing?.[key]) changes[key] = value;
    }
    if (!Object.keys(changes).length) return current;
    if (Array.isArray(source)) {
      return Object.assign([...(Array.isArray(current) ? current : source)], changes);
    }
    // A missing surface may have only a subset of its fields translated by Play.
    // Leave unrelated top-level surface lookups to Studio's normal fallback.
    return { ...(depth >= 2 ? source : {}), ...existing, ...changes };
  }
  return merge(dictionary, english, '', 0) as T;
}
