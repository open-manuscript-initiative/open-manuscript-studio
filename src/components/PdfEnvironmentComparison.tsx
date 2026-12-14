import { useRef, useState } from 'react';
import { comparePdfEnvironments, readDeclaration } from '../services/pdfEnvironmentComparison';
import type { PdfEnvironment } from '../services/pdfEnvironmentProtocol';

const labels = {
  hu: {
    title: 'PDF-környezetek összehasonlítása', previous: 'Korábbi leírás', current: 'Új leírás',
    hint: 'Válassz két szolgáltatói JSON-fájlt (egyenként legfeljebb 64 KiB). Az összehasonlítás helyben történik.',
    invalid: 'A fájl nem olvasható vagy nem támogatott környezetleírás.', reading: 'Beolvasás…',
    added: 'Új', removed: 'Eltávolítva', changed: 'Módosult', same: 'A közölt adatok nem változtak.',
    empty: 'Legalább az egyik leírás nem tartalmaz betűcsaládot vagy ICC-profilt sem.',
    unknown: 'A kérdőjel ismeretlen betűverziót jelöl.',
    detail: 'A betűverziók nyers fontconfig-értékek. Az egyezés nem garantál azonos tördelést.',
  },
  en: {
    title: 'Compare PDF environments', previous: 'Previous declaration', current: 'New declaration',
    hint: 'Choose two provider JSON files (up to 64 KiB each). Comparison runs locally.',
    invalid: 'Unreadable or unsupported environment declaration.', reading: 'Reading…',
    added: 'Added', removed: 'Removed', changed: 'Changed', same: 'No changes in the declared data.',
    empty: 'At least one declaration lists neither fonts nor ICC profiles.',
    unknown: 'A question mark indicates an unknown font revision.',
    detail: 'Font revisions are raw fontconfig values. Matching declarations do not guarantee identical layout.',
  },
  de: {
    title: 'PDF-Umgebungen vergleichen', previous: 'Bisherige Erklärung', current: 'Neue Erklärung',
    hint: 'Wähle zwei JSON-Dateien des Anbieters (jeweils bis 64 KiB). Der Vergleich erfolgt lokal.',
    invalid: 'Die Umgebungserklärung ist nicht lesbar oder wird nicht unterstützt.', reading: 'Wird gelesen…',
    added: 'Neu', removed: 'Entfernt', changed: 'Geändert', same: 'Keine Änderungen in den gemeldeten Daten.',
    empty: 'Mindestens eine Erklärung enthält weder Schriften noch ICC-Profile.',
    unknown: 'Ein Fragezeichen steht für eine unbekannte Schriftversion.',
    detail: 'Schriftversionen sind fontconfig-Rohwerte. Gleiche Angaben garantieren keinen identischen Umbruch.',
  },
};

type Side = 'previous' | 'current';
type Copy = typeof labels.en;
type Entry = PdfEnvironment | 'reading' | 'invalid';

function Comparison({ copy }: { copy: Copy }) {
  const [files, setFiles] = useState<Partial<Record<Side, Entry>>>({});
  const sequence = useRef({ previous: 0, current: 0 });
  async function select(side: Side, file?: File) {
    const id = ++sequence.current[side];
    setFiles(old => ({ ...old, [side]: file ? 'reading' : undefined }));
    if (!file) return;
    const result = await readDeclaration(file).catch(() => 'invalid' as const);
    if (sequence.current[side] === id) setFiles(old => ({ ...old, [side]: result }));
  }
  const { previous, current } = files;
  const report = typeof previous === 'object' && typeof current === 'object'
    ? comparePdfEnvironments(previous, current) : undefined;
  return <div className="external-pdf-probe__body">
    <p>{copy.hint}</p>
    {(['previous', 'current'] as const).map(side => <label key={side}>{copy[side]}
      <input type="file" accept=".json,application/json" data-testid={'pdf-compare-' + side}
        onChange={event => void select(side, event.currentTarget.files?.[0])} />
      {files[side] === 'invalid' && <span role="alert">{copy.invalid}</span>}
      {files[side] === 'reading' && <span role="status">{copy.reading}</span>}
    </label>)}
    {report && <section className="pdf-environment-report" data-testid="pdf-comparison">
      <strong role="status">{report.changes.length
        ? (['added', 'removed', 'changed'] as const).map(kind =>
          copy[kind] + ' ' + report.changes.filter(row => row.kind === kind).length).join(' · ')
        : copy.same}</strong>
      {report.empty && <p>{copy.empty}</p>}
      {report.unknown && <p>{copy.unknown}</p>}
      {report.changes.map(row => <div key={row.key}>
        <strong>{copy[row.kind]} · <bdi>{row.name}</bdi></strong>
        {row.before && <p>{copy.previous} <code>{row.before}</code></p>}
        {row.after && <p>{copy.current} <code>{row.after}</code></p>}
      </div>)}
      <p>{copy.detail}</p>
    </section>}
  </div>;
}

export function PdfEnvironmentComparison({ locale }: { locale: string }) {
  const copy = labels[locale.split('-')[0] as keyof typeof labels] ?? labels.en;
  const [open, setOpen] = useState(false);
  return <details className="external-pdf-probe" data-testid="pdf-compare" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{copy.title}</summary>
    {open && <Comparison copy={copy} />}
  </details>;
}
