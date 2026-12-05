import { useMemo } from 'react';
import { useTranslation } from '../i18n';
import type { PressOutputReport } from '../services/printProductionExport';
import { formatPressPageRanges, summarizePressEvidence } from '../services/printValidationReport';

const labels: Record<string, readonly string[]> = {
  en: ['Press evidence overview', 'Internal structural inspection', 'Independent partial preflight', 'Full independent PDF/X validation', 'Passed', 'Not run', 'Bound to this PDF and standard', 'Legacy evidence without full binding', 'Printer thresholds (observations only)', 'Within observed limits', 'Warnings', 'Not measured', 'Coverage', 'Sampled', 'Incomplete', 'Page formats and bleed', 'PDF pages', 'Configured spot colors not observed', 'Observed spot colors not configured', 'A configured ink may be unused. This comparison is informational.', 'This overview is not printer approval or a certificate. Unmeasured values do not count as passed.'],
  hu: ['Nyomdai ellenőrzések áttekintése', 'Belső szerkezeti ellenőrzés', 'Független részleges előellenőrzés', 'Teljes független PDF/X-validálás', 'Sikeres', 'Nem futott le', 'Ehhez a PDF-hez és szabványhoz kötve', 'Korábbi, nem teljesen kötött igazolás', 'Nyomdai határértékek (csak megfigyelések)', 'Megfigyelt érték határon belül', 'Figyelmeztetések', 'Nem mért', 'Mérési lefedettség', 'Mintavételezett', 'Hiányos', 'Oldalméretek és kifutó', 'PDF-oldalak', 'Beállított, de nem észlelt direkt színek', 'Észlelt, de nem beállított direkt színek', 'A beállított festék használaton kívül is lehet. Az összevetés tájékoztató jellegű.', 'Ez az áttekintés nem nyomdai jóváhagyás vagy tanúsítvány. A nem mért érték nem számít sikeresnek.'],
  de: ['Übersicht der Druckprüfungen', 'Interne Strukturprüfung', 'Unabhängiger partieller Preflight', 'Vollständige unabhängige PDF/X-Validierung', 'Bestanden', 'Nicht ausgeführt', 'An diese PDF-Datei und Norm gebunden', 'Älterer Nachweis ohne vollständige Bindung', 'Druckereigrenzwerte (nur Beobachtungen)', 'Beobachtete Werte innerhalb der Grenzen', 'Warnungen', 'Nicht gemessen', 'Messabdeckung', 'Stichproben', 'Unvollständig', 'Seitenformate und Beschnitt', 'PDF-Seiten', 'Konfigurierte, nicht beobachtete Sonderfarben', 'Beobachtete, nicht konfigurierte Sonderfarben', 'Eine konfigurierte Druckfarbe kann unbenutzt sein. Der Vergleich dient zur Information.', 'Diese Übersicht ist keine Druckfreigabe oder Zertifizierung. Nicht gemessene Werte gelten nicht als bestanden.'],
};

export function PressEvidenceOverview({ report }: { report: PressOutputReport }) {
  const { locale } = useTranslation();
  const c = labels[locale] ?? labels.en!;
  const evidence = useMemo(() => summarizePressEvidence(report), [report]);
  return <section className="press-evidence-overview" aria-label={c[0]}>
    <h4>{c[0]}</h4>
    <dl className="print-production-summary">
      <dt>{c[1]}</dt><dd data-evidence={evidence.structural ? 'passed' : 'unknown'}>{evidence.structural ? c[4] : c[11]}</dd>
      <dt>{c[2]}</dt><dd data-evidence={evidence.partialCount === null ? 'unknown' : 'passed'}>{evidence.partialCount === null ? c[5] : c[4] + ' (' + evidence.partialCount + ')'}</dd>
      <dt>{c[3]}</dt><dd data-evidence={evidence.independent === 'bound' ? 'passed' : 'unknown'}>
        {evidence.independent === 'bound' ? c[4] + ' — ' + c[6] : evidence.independent === 'legacy' ? c[7] : c[5]}
      </dd>
      <dt>{c[12]}</dt><dd>{evidence.observations === 'sampled' ? c[13] : evidence.observations === 'incomplete' ? c[14] : c[11]}</dd>
    </dl>
    {report.settings.preflightProfile ? <div>
      <strong>{c[8]}</strong>
      <div className="press-evidence-counts">
        <span>{c[9]}: {evidence.printerWithin}</span>
        <span>{c[10]}: {evidence.printerWarnings}</span>
        <span>{c[11]}: {evidence.printerUnmeasured}</span>
      </div>
    </div> : null}
    <details><summary>{c[15]} ({evidence.formats.length})</summary>
      <ul>{evidence.formats.map((format, index) => <li key={index}>{format.trimMm.map(value => value.toLocaleString(locale)).join(' × ')} mm · {format.bleedMm.toLocaleString(locale)} mm<br />
        <small>{c[16]}: {formatPressPageRanges(format.pages)}</small></li>)}</ul>
    </details>
    {evidence.configuredSpotsNotObserved.length || evidence.observedSpotsNotConfigured.length ? <details>
      <summary>{c[17]} / {c[18]}</summary>
      <p>{c[17]}: {evidence.configuredSpotsNotObserved.join(', ') || '—'}</p>
      <p>{c[18]}: {evidence.observedSpotsNotConfigured.join(', ') || '—'}</p>
      <small>{c[19]}</small>
    </details> : null}
    <p className="studio-settings-hint">{c[20]}</p>
  </section>;
}
