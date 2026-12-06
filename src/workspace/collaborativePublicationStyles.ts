import { PUBLICATION_OVERLAY_ROOTS } from './collaborativePublicationSchema';
import type { PublicationParagraphStyleCollection, PublicationParagraphStyleProperties } from '../model/publicationParagraphStyles';
import type { CollaborativePublicationBinding } from './collaborativePublicationContract';

// Initial supported scalar subset. Complex arrays, nested objects and style
// topology require independent identity/validation protocols.
const keys = ['fontFamily', 'fontSize', 'lineHeight', 'fontWeight', 'fontStyle',
  'alignment', 'spaceBefore', 'spaceAfter', 'tracking', 'hyphenation'] as const;
export type CollaborativeStyleProperty = typeof keys[number];
type Scalar = string | number | boolean;
const allowed = new Set<string>(keys);
const rootName = PUBLICATION_OVERLAY_ROOTS.styles;

function valid(key: CollaborativeStyleProperty, value: unknown): value is Scalar {
  switch (key) {
    case 'fontFamily': return typeof value === 'string' && value.trim().length > 0 && value.length <= 256;
    case 'fontSize':
    case 'lineHeight': return typeof value === 'number' && Number.isFinite(value) && value > 0;
    case 'fontWeight': return typeof value === 'number' && Number.isFinite(value) && value >= 100 && value <= 900;
    case 'fontStyle': return value === 'normal' || value === 'italic';
    case 'alignment': return value === 'left' || value === 'right' || value === 'center' || value === 'justify';
    case 'spaceBefore':
    case 'spaceAfter':
    case 'tracking': return typeof value === 'number' && Number.isFinite(value);
    case 'hyphenation': return typeof value === 'boolean';
  }
}

function propertyKey(id: string, key: CollaborativeStyleProperty): string {
  return JSON.stringify([id, key]);
}

function validCollection(collection: PublicationParagraphStyleCollection): boolean {
  const ids = new Set(collection.items.map(style => style.id));
  if (ids.size !== collection.items.length || !ids.has(collection.defaultStyleId)) return false;
  const byId = new Map(collection.items.map(style => [style.id, style]));
  for (const style of collection.items) {
    if (!style.id.trim() || (style.nextStyleId !== null && !ids.has(style.nextStyleId))) return false;
    const visited = new Set<string>();
    let id: string | null = style.id;
    while (id !== null) {
      if (visited.has(id)) return false;
      visited.add(id);
      const current = byId.get(id);
      if (!current) return false;
      id = current.basedOnId;
    }
  }
  return true;
}

/** Experimental scalar overlay on a fixed, externally accepted style collection.
 * Not mounted in production: existing projection rejects new shared roots.
 * Never seed independent per-style Y.Maps, which could conflict on creation.
 * Null is an explicit removal override, restoring ordinary inheritance. */
export function createCollaborativeStyleOverlay(
  binding: CollaborativePublicationBinding,
  isCurrent: (binding: CollaborativePublicationBinding) => boolean,
  collection: PublicationParagraphStyleCollection,
) {
  const baseline = structuredClone(collection);
  const known = new Set(baseline.items.map(style => style.id));
  const usable = () => isCurrent(binding) && validCollection(baseline);
  return {
    set(styleId: string, key: CollaborativeStyleProperty, value: Scalar | null): boolean {
      if (!usable() || !known.has(styleId) || !allowed.has(key) || (value !== null && !valid(key, value))) return false;
      binding.document.transact(() => {
        binding.document.getMap<Scalar | null>(rootName).set(propertyKey(styleId, key), value);
      }, 'omi-publication-style-overlay');
      return true;
    },
    project(): PublicationParagraphStyleCollection | null {
      if (!usable()) return null;
      const next = structuredClone(baseline);
      const shared = binding.document.share.get(rootName);
      if (!shared) return next;
      try {
        const map = binding.document.getMap<unknown>(rootName);
        const byId = new Map(next.items.map(style => [style.id, style]));
        for (const [encoded, value] of map) {
          const pair: unknown = JSON.parse(encoded);
          if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string'
            || typeof pair[1] !== 'string' || !allowed.has(pair[1]) || encoded !== JSON.stringify(pair)) return null;
          const style = byId.get(pair[0]);
          const key = pair[1] as CollaborativeStyleProperty;
          if (!style || (value !== null && !valid(key, value))) return null;
          const properties = style.properties as Record<keyof PublicationParagraphStyleProperties, unknown>;
          if (value === null) delete properties[key];
          else properties[key] = value;
        }
        return next;
      } catch {
        return null;
      }
    },
  };
}
