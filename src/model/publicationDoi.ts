/** Preserve the DOI for display and encode its suffix as resolver path data. */
export function publicationDoi(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  let id = value.trim().replace(/^doi:\s*/i, '');
  if (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(id)) {
    id = id.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
    try { id = decodeURIComponent(id); } catch { return undefined; }
  }
  if (id.length > 512 || /[\uD800-\uDFFF]/u.test(id) || !/^10\.\d{4,9}\/[^\s<>"']+$/u.test(id) ||
      id.split('/').some(part => part === '.' || part === '..') || [...id].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) return undefined;
  return id;
}

export function publicationDoiUrl(value: unknown): string | undefined {
  const id = publicationDoi(value);
  return id ? 'https://doi.org/' + id.split('/').map(encodeURIComponent).join('/') : undefined;
}
