import { useLayoutEffect, useRef, useState } from 'react';
import { saveExportBlob } from '../services/exportFileDelivery';
import { scenarios, simulateInstitutionalPdf, type Scenario } from '../services/institutionalPdfSimulation';
import { PdfComputeError } from '../services/pdfComputeProvider';

const labels = {
  hu: {
    title: 'Intézményi PDF-export próbája', hint: 'Helyi szimuláció kétoldalas mintával. A próba nem olvassa a kéziratot, és nem kapcsolódik szerverhez.',
    scenario: 'Próbahelyzet', success: 'Sikeres export', membership: 'Hiányzó tagság', permission: 'Megtagadott dokumentumengedély', corrupt: 'Sérült PDF',
    prepare: 'Próba indítása', review: 'Szimulált tagság elfogadva. A minta jóváhagyására két perced van.',
    approve: 'Mintadokumentum jóváhagyása', denied: 'A virtuális intézmény megtagadta a minta exportját.',
    rejected: 'Az ellenőrzés hibát talált. A PDF nem menthető.', ready: 'A minta-PDF ellenőrzése sikerült.',
    save: 'Minta-PDF mentése', saved: 'Minta elmentve.', cancelled: 'A mentés nem fejeződött be.', expired: 'Lejárt a jóváhagyási idő.', failed: 'A próba sikertelen.',
  },
  en: {
    title: 'Try institutional PDF export', hint: 'Local simulation with a two-page sample. This test never reads the manuscript or contacts a server.',
    scenario: 'Scenario', success: 'Successful export', membership: 'Missing membership', permission: 'Document permission denied', corrupt: 'Corrupt PDF',
    prepare: 'Start simulation', review: 'Simulated membership accepted. You have two minutes to approve the sample.',
    approve: 'Approve sample document', denied: 'The simulated institution denied the sample export.',
    rejected: 'Verification failed. The PDF cannot be saved.', ready: 'Sample PDF verified.',
    save: 'Save sample PDF', saved: 'Sample saved.', cancelled: 'Save did not complete.', expired: 'Approval expired.', failed: 'Simulation failed.',
  },
  de: {
    title: 'Institutionellen PDF-Export testen', hint: 'Lokale Simulation mit einem zweiseitigen Muster. Der Test liest kein Manuskript und kontaktiert keinen Server.',
    scenario: 'Szenario', success: 'Erfolgreicher Export', membership: 'Fehlende Mitgliedschaft', permission: 'Dokumentfreigabe verweigert', corrupt: 'Beschädigtes PDF',
    prepare: 'Simulation starten', review: 'Simulierte Mitgliedschaft bestätigt. Du hast zwei Minuten für die Freigabe.',
    approve: 'Muster freigeben', denied: 'Die simulierte Einrichtung hat den Export abgelehnt.',
    rejected: 'Prüfung fehlgeschlagen. Die PDF kann nicht gespeichert werden.', ready: 'Muster-PDF geprüft.',
    save: 'Muster-PDF speichern', saved: 'Muster gespeichert.', cancelled: 'Speichern nicht abgeschlossen.', expired: 'Freigabe abgelaufen.', failed: 'Simulation fehlgeschlagen.',
  },
};

type Trial = ReturnType<typeof simulateInstitutionalPdf>;
type Props = { locale: string; disabled: boolean };

export function InstitutionalPdfSimulation({ locale, disabled }: Props) {
  const copy = labels[locale.split('-')[0] as keyof typeof labels] ?? labels.en;
  const [scenario, setScenario] = useState<Scenario>('success');
  const [trial, setTrial] = useState<Trial>();
  const [result, setResult] = useState<Awaited<ReturnType<Trial['approve']>>>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const panel = useRef<HTMLDetailsElement>(null);

  function reset() {
    active.current?.abort();
    active.current = null;
    setTrial(undefined); setResult(undefined); setMessage(''); setBusy(false);
  }

  useLayoutEffect(() => {
    window.addEventListener('pagehide', reset);
    return () => { window.removeEventListener('pagehide', reset); active.current?.abort(); };
  }, []);
  useLayoutEffect(() => {
    if (!trial) return;
    const timer = window.setTimeout(() => { reset(); setMessage(copy.expired); }, Math.max(0, trial.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [trial, copy]);

  function start() {
    reset();
    active.current = new AbortController();
    try { setTrial(simulateInstitutionalPdf(scenario, active.current.signal)); }
    catch { setMessage(scenario === 'membership' ? copy.membership : copy.failed); }
  }

  async function proceed() {
    const request = active.current;
    if (!request || busy) return;
    const current = () => {
      request.signal.throwIfAborted();
      if (!panel.current?.open) throw new Error('Closed');
    };
    setBusy(true);
    try {
      if (trial) {
        setTrial(undefined);
        const verified = await trial.approve(trial.input);
        current();
        setResult(verified);
      } else if (result) {
        const saved = await saveExportBlob(result.blob, 'omi-institutional-simulation.pdf', current);
        current();
        setMessage(saved.saved ? copy.saved : copy.cancelled);
      }
    } catch (error) {
      if (request !== active.current) return;
      setMessage(result ? copy.cancelled : error instanceof PdfComputeError && error.reason === 'integrity'
        ? copy.rejected : trial && Date.now() >= trial.expiresAt ? copy.expired : scenario === 'permission' ? copy.denied : copy.failed);
    } finally { if (request === active.current) setBusy(false); }
  }

  return <details ref={panel} className="external-pdf-probe" data-testid="institutional-pdf-simulation"
    onToggle={event => { if (!event.currentTarget.open) reset(); }}>
    <summary>{copy.title}</summary>
    <div className="external-pdf-probe__body">
      <p>{copy.hint}</p>
      <label>{copy.scenario}
        <select value={scenario} disabled={disabled || busy} onChange={event => { reset(); setScenario(event.target.value as Scenario); }}>
          {scenarios.map(value => <option key={value} value={value}>{copy[value]}</option>)}
        </select>
      </label>
      {trial && <><p>{copy.review}</p>
        <p>{trial.capabilities.region} · 0 EUR · {trial.capabilities.renderer} {trial.capabilities.rendererVersion}</p>
        <code>SHA-256 · {trial.input}</code></>}
      {result && <><p>{copy.ready}</p><code>SHA-256 · {result.sha256}</code></>}
      {message && <p role="status">{message}</p>}
      <button className="studio-menu-secondary-action" type="button" disabled={disabled || busy}
        onClick={trial || result ? () => void proceed() : start}>{trial ? copy.approve : result ? copy.save : copy.prepare}</button>
    </div>
  </details>;
}
