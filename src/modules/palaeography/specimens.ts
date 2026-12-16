import { sourceLabel } from './pdfPage';
import { confirmedKeys, type Project, type Reading, type SpecimenKind } from './model';

export type KindFilter = SpecimenKind | 'unclassified' | 'all';
export interface SpecimenGroup {
  id: string;
  literal: string;
  kind: SpecimenKind | 'unclassified';
  examples: Reading[];
}

/** Keep exact readings distinct, including case and diacritics. Case folding
 * is only used to narrow the list, never to assign or pool examples. */
export function specimenGroups(project: Project, hand: string, filter: KindFilter, query: string, locale: string) {
  const sources = new Map(project.pages.map(page => [page.sha256, sourceLabel(page)]));
  const groups = new Map<string, SpecimenGroup>();
  const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase(locale);
  const term = fold(query.trim());
  for (const r of confirmedKeys(project, hand)) {
    const kind = r.kind ?? 'unclassified';
    if (filter !== 'all' && kind !== filter) continue;
    if (term && ![r.literal, r.expanded, r.variant, sources.get(r.page)].some(s => s && fold(s).includes(term))) continue;
    const id = JSON.stringify([kind, r.literal]);
    let group = groups.get(id);
    if (!group) {
      group = { id, literal: r.literal, kind, examples: [] };
      groups.set(id, group);
    }
    group.examples.push(r);
  }
  const order = new Intl.Collator(locale, { numeric: true });
  return [...groups.values()].sort((a, b) => order.compare(a.literal, b.literal) || order.compare(a.kind, b.kind));
}
