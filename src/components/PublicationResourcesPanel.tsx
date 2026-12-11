import { useMemo, useState } from 'react';
import { useTranslation } from '../i18n';
import type { OmiManuscript } from '../types/omi';
import { collectPublicationResources, type PublicationResourceLocation } from '../model/publicationResources';
import type { OmiAsset } from '../types/assets';
import { inspectLocalPublicationAsset, type LocalResourceEvidence } from '../services/publicationResourceEvidence';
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
        <LocalAssetCheck key={JSON.stringify([manuscript.id, entry.id, entry.asset?.size, entry.asset?.mediaType, entry.asset?.checksum])}
          manuscriptId={manuscript.id} assetId={entry.id} asset={entry.asset} locale={locale} />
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


const evidenceLabels = {
  en: { verified: 'Original size and SHA-256 verified', mismatch: 'Original size or SHA-256 does not match the recorded metadata',
    unverified: 'Available locally; no recorded metadata to verify', pixels: 'Original pixels', icc: 'ICC declaration',
    exif: 'EXIF marker', animation: 'Animation declaration', present: 'present', 'not-detected': 'not detected', unknown: 'unknown',
    header: 'Image header does not match the declared format or could not be recognized' },
  hu: { verified: 'Az eredeti mérete és SHA-256 értéke egyezik', mismatch: 'Az eredeti mérete vagy SHA-256 értéke eltér a rögzített metaadattól',
    unverified: 'Helyben elérhető; nincs ellenőrizhető metaadat', pixels: 'Eredeti képpontméret', icc: 'ICC-jelölés',
    exif: 'EXIF-jelölés', animation: 'Animációs jelölés', present: 'jelen van', 'not-detected': 'nem észlelhető', unknown: 'ismeretlen',
    header: 'A kép fejléce nem egyezik a megadott formátummal, vagy nem volt felismerhető' },
  de: { verified: 'Originalgröße und SHA-256 stimmen überein', mismatch: 'Originalgröße oder SHA-256 weicht von den gespeicherten Metadaten ab',
    unverified: 'Lokal verfügbar; keine Metadaten zur Prüfung', pixels: 'Originalpixel', icc: 'ICC-Kennzeichnung',
    exif: 'EXIF-Kennzeichnung', animation: 'Animationskennzeichnung', present: 'vorhanden', 'not-detected': 'nicht erkannt', unknown: 'unbekannt',
    header: 'Der Bildheader entspricht nicht dem angegebenen Format oder wurde nicht erkannt' },
};

function LocalAssetCheck({ manuscriptId, assetId, asset, locale }: {
  manuscriptId: string; assetId: string; asset?: OmiAsset; locale: string;
}) {
  const language = locale.split('-')[0];
  const copy = labels[locale] ?? labels[language] ?? labels.en!;
  const evidenceCopy = evidenceLabels[language as keyof typeof evidenceLabels] ?? evidenceLabels.en;
  const [result, setResult] = useState<LocalResourceEvidence | 'busy' | null>(null);
  async function check() {
    setResult('busy');
    setResult(await inspectLocalPublicationAsset(manuscriptId, assetId, asset));
  }
  const evidence = result && result !== 'busy' && 'sha256' in result ? result : null;
  return <>
    <button type="button" disabled={result === 'busy'} onClick={() => void check()}>{copy[7]}</button>
    {result && result !== 'busy' && <div role="status">
      <small>{result.status === 'missing' ? copy[9] : result.status === 'error' ? copy[10] : evidenceCopy[result.status]}</small>
      {evidence && <>
        <small>{evidence.bytes.toLocaleString(locale)} B · SHA-256: <code title={evidence.sha256}>{evidence.sha256.slice(0, 16)}…</code></small>
        {evidence.pixels && <small>{evidenceCopy.pixels}: {evidence.pixels.width} × {evidence.pixels.height}</small>}
        {evidence.raster && <small>{evidenceCopy.icc}: {evidenceCopy[evidence.raster.icc]} · {evidenceCopy.exif}: {evidenceCopy[evidence.raster.exif]} · {evidenceCopy.animation}: {evidenceCopy[evidence.raster.animation]}</small>}
        {evidence.mediaTypeMismatch && <small>{evidenceCopy.header}</small>}
      </>}
    </div>}
  </>;
}
