import type { OmiManuscript } from '../types/omi';

export const SWATCHES_KEY = 'urn:omi:studio:publication-swatches:1';
export const SWATCH_LIMIT = 64;
export const SWATCH_NAME_LIMIT = 48;
export interface PublicationSwatch { name: string; rgb: string }
export type Swatches = readonly PublicationSwatch[];

export function solidRgb(value?: string): string | undefined {
  const rgb = value?.trim().toLowerCase();
  if (!rgb) return;
  if (/^#[0-9a-f]{6}$/.test(rgb)) return rgb;
  if (/^#[0-9a-f]{3}$/.test(rgb)) return '#' + [...rgb.slice(1)].map(c => c + c).join('');
  const channels = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(rgb)?.slice(1).map(Number);
  if (channels?.every(n => n <= 255)) return '#' + channels.map(n => n.toString(16).padStart(2, '0')).join('');
}

export function validSwatches(items: unknown): items is Swatches {
  if (!Array.isArray(items) || items.length > SWATCH_LIMIT) return false;
  const names = new Set<string>(), colors = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== 'object' || Object.keys(item).length !== 2) return false;
    const { name, rgb } = item;
    if (typeof name !== 'string' || name.length > SWATCH_NAME_LIMIT || !name || name !== name.trim()
      || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name)
      || typeof rgb !== 'string' || !/^#[0-9a-f]{6}$/i.test(rgb)) return false;
    const key = name.normalize().toLowerCase();
    if (names.has(key) || colors.has(rgb.toLowerCase())) return false;
    names.add(key);
    colors.add(rgb.toLowerCase());
  }
  return true;
}

/** Never replace an unrecognised extension with an empty palette. */
export function readSwatches(manuscript: Pick<OmiManuscript, 'extensions'>): Swatches | null {
  const raw = manuscript.extensions?.[SWATCHES_KEY];
  if (raw === undefined) return [];
  if (!raw || typeof raw !== 'object' || Object.keys(raw).length !== 2 ||
      !('version' in raw) || raw.version !== 1 || !('items' in raw) || !validSwatches(raw.items)) return null;
  return raw.items.map(({ name, rgb }) => ({ name, rgb: rgb.toLowerCase() }));
}

export function sameSwatches(a: Swatches | null, b: Swatches | null): boolean {
  return a === b || (!!a && !!b && a.length === b.length &&
    a.every(({ name, rgb }, i) => name === b[i]?.name && rgb === b[i]?.rgb));
}
