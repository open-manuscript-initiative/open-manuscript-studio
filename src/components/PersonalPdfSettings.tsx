import { environmentCopy } from './PdfEnvironmentReport';
import type { PersonalPdfOffer, PersonalPdfSettings } from '../services/personalPdf';
import { PERSONAL_REGIONS, type PersonalPdfCapabilities } from '../services/personalPdfProtocol';

const labels = {
  hu: {
    inspect: 'Szolgáltató ellenőrzése kézirat nélkül', inspectionHint: 'A kézirat méretét és a helyi referenciát a Studio csak az export előkészítésekor ellenőrzi.',
    title: 'Egyszeri PDF-export saját VPS-en vagy külső szolgáltatónál',
    intro: 'Személyes Studio-telepítésen használható. Az előkészítés helyben történik. A Studio ellenőrzi a jogosultságodat, majd a böngésző lekéri a szolgáltató feltételeit. A beállítások csak a panel bezárásáig maradnak meg.',
    origin: 'Szolgáltató címe (HTTPS)', region: 'Feldolgozás országa (EU)', price: 'Díjhatár exportonként (0–100 EUR)',
    inputLimit: 'Küldhető adat (1–16 MiB)', outputLimit: 'PDF mérethatára (1–32 MiB)',
    retention: 'Megőrzés legfeljebb (180–300 s)', runtime: 'Időkorlát (15–120 s)',
    provider: 'Kiválasztott szolgáltató', terms: 'A szolgáltató által megadott díj és korlátok',
    review: 'Ellenőrizd a SHA-256 lenyomatot és a feltételeket. Két perced van a jóváhagyásra. A számlázást a szolgáltató kezeli, a Studio a megadott díjhatárt ellenőrzi.',
    key: 'A szolgáltató külön PDF-kulcsa (omipdf3_)',
    consent: 'A dokumentum nem bizalmas. Megbízom a kiválasztott szolgáltatóban, elfogadom a fenti díjat, és egyszer engedélyezem a teljes HTML-dokumentum, a képek és a metaadatok közvetlen elküldését.',
    denied: 'A hozzáférést nem sikerült igazolni. Ellenőrizd a személyes telepítés jogosultságait és a PDF-kulcsot.',
    incompatible: 'Ellenőrizd a mezőket. A szolgáltató feltételei megváltoztak, nem megfelelőek, vagy az export meghaladja a korlátokat.',
    refused: 'Az ajánlat nem felel meg a beállításaidnak. A kézirat a böngészőben maradt.',
    invalidOrigin: 'Adj meg egy külön HTTPS-domainnevet útvonal, felhasználónév és jelszó nélkül.',
    failed: 'Az export sikertelen. A Studio nem próbálkozott másik feldolgozóval.',
    duration: 'Tördelés', availability: 'Megőrzés',
  },
  en: {
    inspect: 'Check provider without a manuscript', inspectionHint: 'Studio checks the manuscript size and local reference only when you prepare the export.',
    title: 'One-time PDF export on your VPS or external provider',
    intro: 'For personal Studio deployments. Studio prepares the document locally and checks your access. The browser then requests the provider’s terms. Closing the panel clears these settings.',
    origin: 'Provider origin (HTTPS)', region: 'Processing country (EU)', price: 'Fee limit per export (0–100 EUR)',
    inputLimit: 'Upload limit (1–16 MiB)', outputLimit: 'PDF limit (1–32 MiB)',
    retention: 'Retention limit (180–300 s)', runtime: 'Time limit (15–120 s)',
    provider: 'Selected provider', terms: 'Fee and limits declared by the provider',
    review: 'Check the SHA-256 digest and terms. You have two minutes to confirm. The provider handles billing. Studio checks the quoted fee against your limit.',
    key: 'Dedicated provider PDF key (omipdf3_)',
    consent: 'This document is non-confidential. I trust this provider, accept the fee above and approve one direct transfer of the full HTML, images and metadata.',
    denied: 'Access could not be verified. Check your personal deployment permissions and PDF key.',
    incompatible: 'Check your settings. The provider’s terms changed, are incompatible or exceed your limits.',
    refused: 'This offer does not match your settings. Your manuscript stayed in the browser.',
    invalidOrigin: 'Enter a separate HTTPS domain without a path, username or password.',
    failed: 'Export failed. Studio did not try another processor.',
    duration: 'Rendering', availability: 'Retention',
  },
  de: {
    inspect: 'Anbieter ohne Manuskript prüfen', inspectionHint: 'Studio prüft die Manuskriptgröße und die lokale Referenz erst bei der Exportvorbereitung.',
    title: 'Einmaliger PDF-Export auf eigenem VPS oder bei einem externen Anbieter',
    intro: 'Für persönliche Studio-Installationen. Studio bereitet das Dokument lokal vor und prüft deinen Zugang. Der Browser fragt danach die Bedingungen des Anbieters ab. Beim Schließen werden die Einstellungen gelöscht.',
    origin: 'Adresse des Anbieters (HTTPS)', region: 'Verarbeitungsland (EU)', price: 'Kostenlimit pro Export (0–100 EUR)',
    inputLimit: 'Upload-Limit (1–16 MiB)', outputLimit: 'PDF-Limit (1–32 MiB)',
    retention: 'Maximale Aufbewahrung (180–300 s)', runtime: 'Zeitlimit (15–120 s)',
    provider: 'Gewählter Anbieter', terms: 'Preis und Grenzen laut Anbieter',
    review: 'Prüfe die SHA-256-Prüfsumme und die Bedingungen. Du hast zwei Minuten für die Bestätigung. Der Anbieter rechnet ab. Studio prüft den angegebenen Preis anhand deines Limits.',
    key: 'Separater PDF-Schlüssel des Anbieters (omipdf3_)',
    consent: 'Das Dokument ist nicht vertraulich. Ich vertraue dem Anbieter, akzeptiere den oben genannten Preis und erlaube die einmalige direkte Übertragung des gesamten HTML-Dokuments samt Bildern und Metadaten.',
    denied: 'Zugriff nicht bestätigt. Prüfe die Rechte in der persönlichen Installation und den PDF-Schlüssel.',
    incompatible: 'Prüfe die Einstellungen. Die Bedingungen des Anbieters haben sich geändert, sind inkompatibel oder überschreiten deine Grenzen.',
    refused: 'Das Angebot passt nicht zu deinen Einstellungen. Das Manuskript blieb im Browser.',
    invalidOrigin: 'Gib eine separate HTTPS-Domain ohne Pfad, Benutzernamen oder Passwort ein.',
    failed: 'Export fehlgeschlagen. Studio hat keinen anderen Prozessor verwendet.',
    duration: 'Satz', availability: 'Aufbewahrung',
  },
};

export function personalPdfCopy(locale: string) {
  return labels[locale.split('-')[0] as keyof typeof labels] ?? labels.en;
}

type Copy = typeof labels.en;

export function PersonalPdfFields({ settings, onChange, copy, disabled }: {
  settings: PersonalPdfSettings; onChange: (value: PersonalPdfSettings) => void; copy: Copy; disabled: boolean;
}) {
  const change = (name: keyof PersonalPdfSettings, value: string) => onChange({ ...settings, [name]: value });
  return <div className="personal-pdf-settings">
    <label>{copy.origin}
      <input type="url" autoComplete="off" spellCheck={false} data-testid="personal-pdf-origin" disabled={disabled}
        value={settings.origin} onChange={event => change('origin', event.target.value)} />
    </label>
    <label>{copy.region}
      <select data-testid="personal-pdf-region" disabled={disabled} value={settings.region} onChange={event => change('region', event.target.value)}>
        <option value="">—</option>
        {PERSONAL_REGIONS.map(region => <option key={region} value={region}>{region}</option>)}
      </select>
    </label>
    {(['price', 'inputLimit', 'outputLimit', 'retention', 'runtime'] as const).map(field =>
      <label key={field}>{copy[field]}
        <input type="text" inputMode={field === 'price' ? 'decimal' : 'numeric'} autoComplete="off"
          data-testid={'personal-pdf-' + field.replace('Limit', '-limit')} disabled={disabled}
          value={settings[field]} onChange={event => change(field, event.target.value)} />
      </label>)}
  </div>;
}

export function personalFee(terms: PersonalPdfCapabilities, locale: string) {
  return (terms.costMicros / 1_000_000).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' EUR';
}

export function PersonalPdfQuote({ copy, terms, locale }: { copy: Copy; terms: PersonalPdfCapabilities; locale: string }) {
  return <>
    <strong>{personalFee(terms, locale)}</strong> · {copy.duration} ≤ {terms.maxRenderSeconds} s · {copy.availability} ≤ {terms.retentionSeconds} s
    <br />JSON ≤ {terms.maxInputBytes.toLocaleString(locale)} B · PDF ≤ {terms.maxOutputBytes.toLocaleString(locale)} B
  </>;
}

export function PersonalPdfInspection({ offer, locale }: { offer: PersonalPdfOffer; locale: string }) {
  const copy = personalPdfCopy(locale);
  const labels = environmentCopy(locale);
  const { origin, capabilities, environment } = offer;
  return <section className="pdf-environment-report" data-testid="personal-pdf-offer">
    <strong role="status">{origin} · {capabilities.region}</strong>
    <p>{copy.terms}<br /><PersonalPdfQuote copy={copy} terms={capabilities} locale={locale} /></p>
    <p>{capabilities.renderer} {capabilities.rendererVersion}</p>
    {environment ? <details>
      <summary>{labels.details} ({environment.manifest.fonts.length} · ICC {environment.manifest.iccProfiles.length})</summary>
      {environment.manifest.fonts.map(({ family, versions }) => <p key={family}><bdi>{family}</bdi> · {versions.map(value =>
        value ? (value / 65536).toLocaleString(locale, { maximumFractionDigits: 5 }) : '–').join(' / ')}</p>)}
      {environment.manifest.iccProfiles.map(profile => <p key={profile.condition}>
        ICC · {profile.condition.toUpperCase()} · v{profile.version} · SHA-256<br /><code>{profile.sha256}</code>
      </p>)}
      <p>{environment.manifest.protocol} · SHA-256<br /><code>{environment.digest}</code></p>
      <p>{labels.caution}</p>
    </details> : <p>{labels.unknown}</p>}
    <p>{copy.inspectionHint}</p>
  </section>;
}
