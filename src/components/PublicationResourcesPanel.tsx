import { useMemo, useState } from 'react';
import { useTranslation } from '../i18n';
import type { OmiManuscript } from '../types/omi';
import { collectPublicationResources, type PublicationResourceLocation } from '../model/publicationResources';
import { hasAssetPayload } from '../services/assetRepository';
import { PublicationReferenceInventory, publicationReferenceLabel } from './PublicationReferenceInventory';

const labels: Record<string, readonly string[]> = {
  en: ['Resources and links', 'Assets', 'Visual objects', 'Hyperlinks', 'Search', 'Missing asset metadata', 'No reference in scanned content', 'Check local payload', 'Available locally', 'Not found locally', 'Check failed', 'Reveal object', 'Missing graphic source', 'Stored links only; no external network requests. Counts cover scanned content, not revision history or all note formats.'],
  hu: ['Erőforrások és hivatkozások', 'Erőforrásfájlok', 'Vizuális objektumok', 'Hiperhivatkozások', 'Keresés', 'Hiányzó erőforrás-metaadat', 'Nincs hivatkozás a vizsgált tartalomban', 'Helyi fájl ellenőrzése', 'Helyben elérhető', 'Helyben nem található', 'Sikertelen ellenőrzés', 'Objektum megkeresése', 'Hiányzó grafikai forrás', 'Csak tárolt hivatkozások; nincs külső hálózati lekérés. A számlálás a vizsgált tartalomra vonatkozik, nem a verziótörténetre vagy minden jegyzetformátumra.'],
  de: ['Ressourcen und Verknüpfungen', 'Dateien', 'Visuelle Objekte', 'Hyperlinks', 'Suchen', 'Fehlende Ressourcenmetadaten', 'Keine Referenz im geprüften Inhalt', 'Lokale Datei prüfen', 'Lokal verfügbar', 'Lokal nicht gefunden', 'Prüfung fehlgeschlagen', 'Objekt anzeigen', 'Fehlende Grafikquelle', 'Nur gespeicherte Links; keine externen Netzwerkanfragen. Die Zählung umfasst geprüfte Inhalte, nicht den Versionsverlauf oder alle Anmerkungsformate.'],
};
export function publicationResourcesLabel(locale: string) { return (labels[locale] ?? labels.en!)[0]!; }

export function PublicationResourcesPanel({ manuscript, onNavigate }: { manuscript: OmiManuscript; onNavigate: (location: PublicationResourceLocation) => void }) {
  const { locale } = useTranslation();
  const copy = labels[locale] ?? labels.en!;
  const [tab, setTab] = useState<'assets' | 'visuals' | 'links' | 'references'>('assets');
  const [query, setQuery] = useState('');
  const [checks, setChecks] = useState<Record<string, 'busy' | 'available' | 'missing' | 'error'>>({});
  const inventory = useMemo(() => collectPublicationResources(manuscript), [manuscript]);
  const matches = (...values: (string | undefined)[]) => values.some(value => value?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  function locationList(locations: PublicationResourceLocation[]) {
    return <details><summary>{locations.length} · {copy[11]}</summary>
      {locations.map((location, index) => <div key={location.id + ':' + index} className="publication-resource-location">
        <small>{location.label}</small>
        {location.kind !== 'matter' ? <button type="button" onClick={() => onNavigate(location)}>{copy[11]}</button> : null}
      </div>)}
    </details>;
  }
  async function check(id: string) {
    setChecks(current => ({ ...current, [id]: 'busy' }));
    try {
      const exists = await hasAssetPayload(manuscript.id, id);
      setChecks(current => ({ ...current, [id]: exists ? 'available' : 'missing' }));
    } catch { setChecks(current => ({ ...current, [id]: 'error' })); }
  }
  return <section className="publication-resources-panel">
    <div role="group" aria-label={copy[0]} className="publication-resource-tabs">
      {(['assets', 'visuals', 'links'] as const).map((value, index) => <button type="button" key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{copy[index + 1]} ({inventory[value].length})</button>)}
      <button type="button" aria-pressed={tab === 'references'} onClick={() => setTab('references')}>{publicationReferenceLabel(locale)} ({manuscript.crossReferences?.length ?? 0})</button>
    </div>
    <label>{copy[4]}<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
    <small>{copy[13]}</small>
    {tab === 'assets' ? <ul>
      {inventory.assets.filter(entry => matches(entry.id, entry.asset?.fileName, entry.asset?.mediaType, entry.asset?.originalFileName)).map(entry => <li key={entry.id}>
        <strong>{entry.asset?.fileName ?? entry.id}</strong>
        {entry.asset ? <small>{entry.asset.mediaType} · {entry.asset.size.toLocaleString(locale)} B</small> : <small role="status">{copy[5]}</small>}
        {entry.locations.length ? locationList(entry.locations) : <small>{copy[6]}</small>}
        <button type="button" disabled={checks[entry.id] === 'busy'} onClick={() => void check(entry.id)}>{copy[7]}</button>
        {checks[entry.id] && checks[entry.id] !== 'busy' ? <small role="status">{copy[checks[entry.id] === 'available' ? 8 : checks[entry.id] === 'missing' ? 9 : 10]}</small> : null}
      </li>)}
    </ul> : null}
    {tab === 'visuals' ? <ul>
      {inventory.visuals.filter(entry => matches(entry.id, entry.kind, entry.location.label)).map(entry => <li key={entry.id}><strong>{entry.kind} · {entry.location.label}</strong><small>{entry.id}</small>{locationList([entry.location])}</li>)}
      {inventory.missingFrameSources.filter(location => matches(location.id, location.label)).map(location => <li key={location.id}><strong>{copy[12]}: {location.label}</strong>{locationList([location])}</li>)}
    </ul> : null}
    {tab === 'references' ? <PublicationReferenceInventory manuscript={manuscript} query={query} onNavigate={onNavigate} /> : null}
    {tab === 'links' ? <ul>
      {inventory.links.filter(entry => matches(entry.href)).map(entry => <li key={entry.href}><strong>{entry.href}</strong>{locationList(entry.locations)}</li>)}
    </ul> : null}
  </section>;
}
