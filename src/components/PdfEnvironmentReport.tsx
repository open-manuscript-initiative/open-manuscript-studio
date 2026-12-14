import type { PdfEnvironmentReview } from '../services/pdfEnvironmentReview';

const labels = {
  hu: {
    declaration: 'Szolgáltatói környezetleírás letöltése (JSON)',
    declarationHint: 'Az eredeti fájl az offline ellenőrzéshez használható. A szolgáltató által megadott összes betűcsaládot és ICC-profilt tartalmazza, a kiadványban nem használtakat is.',
    receiptUnavailable: 'Az ellenőrző fájl nagyobb 64 KiB-nál, ezért nem készült külön környezeti jegyzőkönyv. A PDF és az ellenőrző JSON letölthető.',
    receipt: 'Környezeti jegyzőkönyv letöltése (JSON)',
    receiptHint: 'A tördelési környezet adatait külön is elmentheted. Az utólagos ellenőrzéshez őrizd meg a PDF-et és mindkét JSON-fájlt.',
    reference: 'Helyi összehasonlítás (opcionális)', clear: 'Referencia eltávolítása',
    hint: 'Válassz jóváhagyott omi-pdf-environment/1 JSON-fájlt. A Studio helyben ellenőrzi a megadott betűverziókat és ICC-profilt. Eltérés esetén leállítja az exportot.',
    invalid: 'Érvénytelen referencia. Válassz legfeljebb 64 KiB-os környezetleírást betűkészlet- vagy ICC-adatokkal.',
    differs: 'A szolgáltató nem felel meg a kiválasztott referenciának.', agrees: 'A referencia követelményei teljesülnek.',
    title: 'Tördelési környezet', unknown: 'A szolgáltató nem közölt betűkészlet- és ICC-adatokat.',
    missing: 'A listáról hiányzó betűcsaládok', matched: 'A megadott betűcsaládok szerepelnek a listán.',
    partial: 'A betűcsaládok listája nem teljes.', details: 'Betűverziók és lenyomatok',
    condition: 'Nyomdai beállítás', found: 'A szolgáltatónál szerepel ilyen ICC-profil',
    absent: 'Ez az ICC-profil nem szerepel a listán.', note: 'Ez az export normál PDF-et készít, ICC-konverzió nélkül.',
    caution: 'A névegyezés nem garantálja az összes betűváltozat és karakter meglétét.',
    accept: 'Elfogadom, hogy a betűhelyettesítés módosíthatja a sortöréseket és az oldalszámot.',
    error: 'A szolgáltató környezetleírása megváltozott vagy nem ellenőrizhető. Készítsd elő újra az exportot.',
  },
  en: {
    declaration: 'Download provider declaration (JSON)',
    declarationHint: 'Keep the original file for offline verification. It lists all font families and ICC profiles declared by the provider, including unused ones.',
    receiptUnavailable: 'The verification JSON exceeds 64 KiB, so the environment receipt is unavailable. You can still download the PDF and verification JSON.',
    receipt: 'Download environment JSON',
    receiptHint: 'You can also save a record of the reviewed rendering environment. Keep the PDF and both JSON files for later verification.',
    reference: 'Local reference (optional)', clear: 'Remove reference',
    hint: 'Choose an approved omi-pdf-environment/1 JSON file. Studio checks the specified font revisions and ICC profile locally. A mismatch stops the export.',
    invalid: 'Invalid reference. Choose an environment file up to 64 KiB with font or ICC data.',
    differs: 'The provider does not meet the selected reference.', agrees: 'The reference requirements are met.',
    title: 'Rendering environment', unknown: 'The provider supplied no font or ICC inventory.',
    missing: 'Font families absent from the list', matched: 'The declared font families are listed.',
    partial: 'The font list is incomplete.', details: 'Font revisions and digests',
    condition: 'Print preset', found: 'Provider lists an ICC profile for this condition',
    absent: 'No ICC profile listed for this condition.', note: 'This export creates a regular PDF without ICC conversion.',
    caution: 'A family name match cannot guarantee coverage of every face and character.',
    accept: 'I accept that font substitution may change line breaks and pagination.',
    error: 'The provider’s environment changed or could not be verified. Prepare a new export.',
  },
  de: {
    declaration: 'Anbietererklärung herunterladen (JSON)',
    declarationHint: 'Bewahre die Originaldatei zur Offline-Prüfung auf. Sie enthält alle vom Anbieter angegebenen Schriftfamilien und ICC-Profile, auch ungenutzte.',
    receiptUnavailable: 'Die Prüf-JSON ist größer als 64 KiB. Das Umgebungsprotokoll ist daher nicht verfügbar. Du kannst die PDF- und die Prüf-JSON-Datei weiterhin herunterladen.',
    receipt: 'Umgebungsprotokoll herunterladen (JSON)',
    receiptHint: 'Du kannst die geprüfte Satzumgebung auch separat speichern. Bewahre die PDF- und die beiden JSON-Dateien für die spätere Prüfung auf.',
    reference: 'Lokale Referenz (optional)', clear: 'Referenz entfernen',
    hint: 'Wähle eine freigegebene JSON-Datei im Format omi-pdf-environment/1. Studio prüft die angegebenen Schriftversionen und das ICC-Profil lokal. Abweichungen stoppen den Export.',
    invalid: 'Ungültige Referenz. Wähle eine Umgebungsdatei mit Schrift- oder ICC-Daten bis 64 KiB.',
    differs: 'Der Anbieter erfüllt die Anforderungen der Referenz nicht.', agrees: 'Die Anforderungen der Referenz sind erfüllt.',
    title: 'Satzumgebung', unknown: 'Der Anbieter hat keine Schrift- oder ICC-Liste bereitgestellt.',
    missing: 'Nicht aufgeführte Schriftfamilien', matched: 'Die angegebenen Schriftfamilien sind aufgeführt.',
    partial: 'Die Schriftliste ist unvollständig.', details: 'Schriftversionen und Prüfsummen',
    condition: 'Druckvorgabe', found: 'Der Anbieter führt ein ICC-Profil für diese Druckbedingung auf',
    absent: 'Kein ICC-Profil für diese Druckbedingung aufgeführt.', note: 'Dieser Export erstellt ein normales PDF ohne ICC-Konvertierung.',
    caution: 'Ein gleicher Familienname garantiert nicht alle Schriftschnitte und Zeichen.',
    accept: 'Ich akzeptiere, dass Ersatzschriften den Zeilen- und Seitenumbruch ändern können.',
    error: 'Die Angaben zur Satzumgebung haben sich geändert oder sind nicht prüfbar. Bereite den Export erneut vor.',
  },
};

export function environmentCopy(locale: string) {
  return labels[locale.split('-')[0] as keyof typeof labels] ?? labels.en;
}

export function PdfEnvironmentReport({ report, locale, prefix, accepted, onAccept }: {
  report: PdfEnvironmentReview; locale: string; prefix: string; accepted: boolean; onAccept: (value: boolean) => void;
}) {
  const copy = environmentCopy(locale);
  const { environment, families, missing, incomplete, standard, condition, icc } = report;
  const preset = standard === 'pdfx-4' ? 'PDF/X-4' : 'PDF/X-1a';
  return <section className="pdf-environment-report" data-testid={prefix + '-environment'}>
    <strong>{copy.title}</strong>
    {environment ? <>
      <p>{environment.manifest.renderer} {environment.manifest.rendererVersion}</p>
      {missing.length > 0 ? <p><strong>{copy.missing}</strong><br />{missing.join(', ')}</p>
        : !incomplete && families.length > 0 && <p>{copy.matched} {families.map(f => f.family).join(', ')}</p>}
      {incomplete && <p>{copy.partial}</p>}
      <p>{copy.condition} · {preset} · {condition.toUpperCase()}<br />
        {icc ? <>{copy.found} · v{icc.version}</> : copy.absent}</p>
      <details>
        <summary>{copy.details}</summary>
        {families.map(({ family, versions }) => versions && <p key={family}>{family} · {versions.map(value =>
          value ? (value / 65536).toLocaleString(locale, { maximumFractionDigits: 5 }) : '–').join(' / ')}</p>)}
        {icc && <p>ICC SHA-256<br /><code>{icc.sha256}</code></p>}
        <p>{environment.manifest.protocol} · SHA-256<br /><code>{environment.digest}</code></p>
        <p>{copy.caution}</p>
      </details>
    </> : <p>{copy.unknown}</p>}
    {report.compared && (report.blocked
      ? <p role="alert" data-testid={prefix + '-reference-error'}>
        <strong>{copy.differs}</strong>
        {!!report.different.length && <><br />{report.different.join(', ')}</>}
        {report.iccMismatch && <><br />ICC · {condition.toUpperCase()}</>}
      </p> : <strong>{copy.agrees}</strong>)}
    <p>{copy.note}</p>
    {report.needsAcknowledgement && <label className="external-pdf-probe__approval">
      <input type="checkbox" checked={accepted} data-testid={prefix + '-environment-consent'}
        onChange={event => onAccept(event.target.checked)} />
      {copy.accept}
    </label>}
  </section>;
}
