import { useMemo } from 'react';
import { useTranslation } from '../i18n';
import type { OmiManuscript } from '../types/omi';
import type { PublicationResourceLocation } from '../model/publicationResources';
import { publicationReferenceInventory } from '../model/publicationReferenceInventory';

const labels: Record<string, readonly string[]> = {
 en: ['Cross-references', 'Source', 'Target', 'Missing target', 'Missing, duplicate or mismatched source anchor', 'Imported Word field: may use cached text', 'No anchor or target issue found', 'Search references', 'Show source', 'Show target', 'Semantic references in manuscript blocks; not a page-number or export validation.'],
 hu: ['Kereszthivatkozások', 'Forrás', 'Cél', 'Hiányzó cél', 'Hiányzó, ismétlődő vagy eltérő forráshorgony', 'Importált Word-mező: gyorsítótárazott szöveget használhat', 'Nincs észlelt horgony- vagy célhiba', 'Kereszthivatkozások keresése', 'Forrás megkeresése', 'Cél megkeresése', 'Szemantikus hivatkozások a kéziratblokkban; nem oldalszám- vagy exportvalidálás.'],
 de: ['Querverweise', 'Quelle', 'Ziel', 'Fehlendes Ziel', 'Fehlender, doppelter oder abweichender Quellanker', 'Importiertes Word-Feld: kann gespeicherten Text verwenden', 'Kein Anker- oder Zielfehler erkannt', 'Querverweise suchen', 'Quelle anzeigen', 'Ziel anzeigen', 'Semantische Verweise in Manuskriptblöcken; keine Seitenzahl- oder Exportvalidierung.'],
};
export function publicationReferenceLabel(locale: string) { return (labels[locale] ?? labels.en!)[0]!; }

export function PublicationReferenceInventory({ manuscript, query, onNavigate }: { manuscript: OmiManuscript; query: string; onNavigate: (location: PublicationResourceLocation) => void }) {
  const { locale } = useTranslation();
  const c = labels[locale] ?? labels.en!;
  const references = useMemo(() => publicationReferenceInventory(manuscript, locale), [manuscript, locale]);
  const filtered = references.filter(item => [item.id, item.label, item.targetId, item.target?.title, item.source?.label].some(value => value?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  return <section aria-label={c[0]} className="publication-reference-inventory">
    <small>{c[10]}</small>
    <ul>{filtered.map(item => <li key={item.id}>
      <strong>{item.label}</strong>
      {item.missingTarget ? <small role="status">{c[3]}</small> : null}
      {item.anchorMismatch ? <small role="status">{c[4]}</small> : null}
      {!item.missingTarget && !item.anchorMismatch ? <small>{c[6]}</small> : null}
      {item.cachedWordField ? <small>{c[5]}</small> : null}
      <small>{c[1]}: {item.source?.label ?? item.sourceBlockId}</small>
      {item.source ? <button type="button" onClick={() => onNavigate({ kind: 'block', id: item.sourceBlockId, sectionId: item.source!.sectionId, label: item.source!.label })}>{c[8]}</button> : null}
      <small>{c[2]}: {item.target?.title || item.targetId}</small>
      {item.target ? <button type="button" onClick={() => {
        const target = item.target!;
        const kind = target.kind === 'bookmark' ? target.destinationKind : target.kind === 'section' ? 'section' : 'block';
        if (kind) onNavigate({ kind, id: target.destinationId ?? target.id, sectionId: target.sectionId, label: target.title || item.label });
      }}>{c[9]}</button> : null}
    </li>)}</ul>
  </section>;
}
