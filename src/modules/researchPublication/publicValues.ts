export const metadataFields = ['title', 'description', 'language', 'keywords'] as const;
export type MetadataField = typeof metadataFields[number];
export const metadataLimit = 64 * 1024;
export const outputLimit = 256 * 1024;
export const publicationLimits = { nodes: 1000, edges: 2000, columns: 24, rows: 500 } as const;

export function publicText(value: unknown, max: number): value is string {
  if (typeof value !== 'string') return false;
  let length = 0;
  for (const character of value) {
    const code = character.codePointAt(0)!;
    if (++length > max || code < 32 || code === 127 || (code >= 0xd800 && code <= 0xdfff)) return false;
  }
  return !/:\/{2}|(?:^|\s)\/\/|\b(?:www\.|mailto:|file:|data:)/iu.test(value);
}

export function publicMetadataValue(field: string, value: unknown): boolean {
  const nonempty = (item: unknown, limit: number) => publicText(item, limit) && !!item.trim();
  switch (field) {
    case 'title': return nonempty(value, 1000);
    case 'description': return nonempty(value, 4000);
    case 'language': return typeof value === 'string' && /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,7}$/.test(value);
    case 'keywords': return Array.isArray(value) && value.length > 0 && value.length <= 32 &&
      value.every(item => nonempty(item, 200));
    default: return false;
  }
}
