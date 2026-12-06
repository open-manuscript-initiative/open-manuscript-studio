import { PUBLICATION_OVERLAY_ROOTS } from './collaborativePublicationSchema';
import { validatePublicationPageStyles, type PublicationPageStyle, type PublicationPageStyleCollection } from '../model/publicationPageStyles';
import type { CollaborativePublicationBinding } from './collaborativePublicationContract';

const rootName = PUBLICATION_OVERLAY_ROOTS.pages;
type Scalar = string | number | boolean;
const properties = ['width', 'height', 'gutter', 'bleed', 'marginTop', 'marginBottom',
  'marginInner', 'marginOuter', 'mirroredMargins', 'facingPages', 'cropMarks',
  'headerEnabled', 'headerFontSize', 'headerEvenLeft', 'headerEvenRight',
  'headerOddLeft', 'headerOddRight', 'headerRuleEnabled', 'headerRuleWidth', 'showFirstPage'] as const;
export type CollaborativePageProperty = typeof properties[number];
const allowed = new Set<string>(properties);
function apply(master: PublicationPageStyle, key: CollaborativePageProperty, value: unknown): boolean {
  const number = (min: number, max: number): boolean =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
  switch (key) {
    case 'width': case 'height':
      if (!number(50, 1200)) return false;
      master.page[key] = value as number; return true;
    case 'gutter': case 'bleed':
      if (!number(0, key === 'bleed' ? 100 : 600)) return false;
      master.page[key] = value as number; return true;
    case 'marginTop': case 'marginBottom': case 'marginInner': case 'marginOuter': {
      if (!number(0, 600)) return false;
      const side = { marginTop: 'top', marginBottom: 'bottom', marginInner: 'inner', marginOuter: 'outer' } as const;
      master.page.margins[side[key]] = value as number; return true;
    }
    case 'mirroredMargins': case 'facingPages': case 'cropMarks':
      if (typeof value !== 'boolean') return false;
      master.page[key] = value; return true;
    case 'headerEnabled':
      if (typeof value !== 'boolean') return false;
      master.runningHeaders.enabled = value; return true;
    case 'headerFontSize':
      if (!number(1, 100)) return false;
      master.runningHeaders.fontSize = value as number; return true;
    case 'headerEvenLeft': case 'headerEvenRight': case 'headerOddLeft': case 'headerOddRight':
      if (typeof value !== 'string' || value.length > 1000) return false;
      master.runningHeaders[key.startsWith('headerEven') ? 'even' : 'odd'][key.endsWith('Left') ? 'left' : 'right'] = value; return true;
    case 'headerRuleEnabled':
      if (typeof value !== 'boolean') return false;
      master.runningHeaders.rule.enabled = value; return true;
    case 'headerRuleWidth':
      if (!number(0, 20)) return false;
      master.runningHeaders.rule.width = value as number; return true;
    case 'showFirstPage':
      if (typeof value !== 'boolean') return false;
      master.showFirstPage = value; return true;
  }
}
function validated(value: PublicationPageStyleCollection): boolean {
  try { validatePublicationPageStyles(value); return true; } catch { return false; }
}

/** Detached experimental named-master overlay. Page/section assignments and
 * insertions are fixed to an accepted baseline; no topology edits are allowed.
 * Independent scalar changes may produce an invalid combined geometry; such
 * a projection must be rejected, never silently clamped or published. */
export function createCollaborativePageOverlay(
  binding: CollaborativePublicationBinding,
  isCurrent: (binding: CollaborativePublicationBinding) => boolean,
  collection: PublicationPageStyleCollection,
) {
  const baseline = structuredClone(collection);
  const usable = () => isCurrent(binding) && validated(baseline);
  const readCandidate = (): PublicationPageStyleCollection | null => {
    if (!usable()) return null;
    const next = structuredClone(baseline);
    if (!binding.document.share.has(rootName)) return next;
    try {
      const byId = new Map(next.styles.map(master => [master.id, master]));
      for (const [encoded, value] of binding.document.getMap<unknown>(rootName)) {
        const pair: unknown = JSON.parse(encoded);
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string'
          || typeof pair[1] !== 'string' || !allowed.has(pair[1]) || encoded !== JSON.stringify(pair)) return null;
        const master = byId.get(pair[0]);
        if (!master || !apply(master, pair[1] as CollaborativePageProperty, value)) return null;
      }
      return next;
    } catch { return null; }
  };
  const project = (): PublicationPageStyleCollection | null => {
    const next = readCandidate();
    return next && validated(next) ? next : null;
  };
  return {
    project,
    readConflict(): PublicationPageStyleCollection | null {
      const candidate = readCandidate();
      return candidate && !validated(candidate) ? candidate : null;
    },
    /** Repair an otherwise well-formed but geometrically invalid merge.
     * Validate the entire candidate before committing a coordinated patch.
     * Malformed remote entries still require separate administrative recovery. */
    repair(masterId: string, patch: Readonly<Partial<Record<CollaborativePageProperty, Scalar>>>): boolean {
      const next = readCandidate();
      if (!next || validated(next)) return false;
      const master = next.styles.find(item => item.id === masterId);
      const entries = Object.entries(patch);
      if (!master || !entries.length || entries.some(([key, value]) => !allowed.has(key)
        || !apply(master, key as CollaborativePageProperty, value)) || !validated(next)
        || !isCurrent(binding)) return false;
      binding.document.transact(() => {
        const map = binding.document.getMap<Scalar>(rootName);
        for (const [key, value] of entries) map.set(JSON.stringify([masterId, key]), value);
      }, 'omi-publication-page-overlay');
      return true;
    },
    set(masterId: string, key: CollaborativePageProperty, value: Scalar): boolean {
      if (!allowed.has(key)) return false;
      const next = project();
      const master = next?.styles.find(item => item.id === masterId);
      if (!next || !master || !apply(master, key, value) || !validated(next)) return false;
      binding.document.transact(() => {
        binding.document.getMap<Scalar>(rootName).set(JSON.stringify([masterId, key]), value);
      }, 'omi-publication-page-overlay');
      return true;
    },
  };
}
