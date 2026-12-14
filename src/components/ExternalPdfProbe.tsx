import { useLayoutEffect, useRef, useState } from 'react';
import {
  discoverPdfProbe, PdfProbeError, type PdfProbeSession, type ProbeProgress, type ProbeResult,
} from '../services/externalPdfProbe';
import './ExternalPdfProbe.css';

const labels = {
  hu: {
    title: 'Külső PDF-szolgáltató kipróbálása',
    intro: 'A Studio először csak a szolgáltató képességeit kérdezi le. A próba nem küldi el a kéziratodat, és nem változtatja meg a kiválasztott feldolgozót.',
    origin: 'A szolgáltató HTTPS-címe', discover: 'Képességek lekérdezése', discovering: 'Kapcsolódás a szolgáltatóhoz…',
    destination: 'Célcím', renderer: 'Tördelőprogram', cost: 'Próba díja', free: 'Díjmentes', retention: 'Megőrzési idő',
    minutes: 'perc', limit: 'A PDF mérethatára', token: 'A szolgáltató ideiglenes próbakulcsa',
    consent: 'Megbízom a fenti szolgáltatóban, és engedélyezem, hogy a Studio kizárólag a beépített kétoldalas mintát küldje el neki a próbakulccsal.',
    start: 'Próba indítása', cancel: 'Próba megszakítása', cancelling: 'Megszakítás folyamatban…',
    success: 'A próba sikerült. A PDF ellenőrzőösszege egyezik.', bytes: 'bájt',
    deleted: 'A szolgáltató visszaigazolta a próbafeladat törlését.',
    unconfirmed: 'A szolgáltató nem igazolta vissza a próbafeladat törlését.',
    phase: { submitting: 'Minta küldése', queued: 'Várakozás a feldolgozásra', running: 'PDF készítése', verifying: 'PDF ellenőrzése', cleaning: 'Próbafeladat törlése' },
    error: {
      origin: 'A külső szolgáltató HTTPS-címét add meg útvonal és belépési adatok nélkül.',
      capability: 'A szolgáltató nem támogatja ezt a díjmentes próbát a megadott feltételekkel.',
      authorization: 'Ellenőrizd a szolgáltatótól kapott próbakulcsot és a hozzáférési jogosultságot.',
      busy: 'A szolgáltató foglalt. Próbáld újra később.',
      unavailable: 'A szolgáltató nem érhető el. Ellenőrizd a címet és a böngésző hálózati engedélyeit.',
      timeout: 'A próba túllépte az időkorlátot.', cancelled: 'A próba megszakadt.',
      integrity: 'A válasz nem ellenőrizhető. A Studio elvetette az eredményt.',
      removed: 'A próbafeladat már nem érhető el.', rejected: 'A szolgáltató elutasította a próbadokumentumot.',
      failed: 'A próba sikertelen. Ellenőrizd a szolgáltató beállításait.',
      consent: 'A kapcsolódási adatok már nem érvényesek. Kérdezd le újra a szolgáltató képességeit.',
    },
  },
  en: {
    title: 'Test an external PDF provider',
    intro: 'Studio first checks the provider’s capabilities. This test leaves your manuscript on your device and keeps your current processor selected.',
    origin: 'Provider HTTPS address', discover: 'Check capabilities', discovering: 'Connecting to the provider…',
    destination: 'Destination', renderer: 'Renderer', cost: 'Test fee', free: 'Free', retention: 'Retention',
    minutes: 'min', limit: 'PDF size limit', token: 'Temporary provider test key',
    consent: 'I trust the provider shown above and authorize Studio to send it only the built-in two-page sample with the test key.',
    start: 'Run test', cancel: 'Cancel test', cancelling: 'Cancelling…',
    success: 'Test passed. The PDF checksum matches.', bytes: 'bytes',
    deleted: 'The provider confirmed deletion of the test job.',
    unconfirmed: 'The provider did not confirm deletion of the test job.',
    phase: { submitting: 'Sending sample', queued: 'Waiting in queue', running: 'Creating PDF', verifying: 'Verifying PDF', cleaning: 'Deleting test job' },
    error: {
      origin: 'Enter the external provider’s HTTPS address without a path or credentials.',
      capability: 'This provider does not support the free test under the required conditions.',
      authorization: 'Check your provider test key and access permissions.',
      busy: 'The provider is busy. Try again later.',
      unavailable: 'The provider is unavailable. Check the address and browser network permissions.',
      timeout: 'The test timed out.', cancelled: 'Test cancelled.',
      integrity: 'Studio could not verify the response and discarded the result.',
      removed: 'The test job is no longer available.', rejected: 'The provider rejected the sample document.',
      failed: 'The test failed. Check the provider settings.',
      consent: 'The connection details are no longer valid. Check the provider’s capabilities again.',
    },
  },
  de: {
    title: 'Externen PDF-Anbieter testen',
    intro: 'Studio fragt zunächst nur die Funktionen des Anbieters ab. Beim Test bleibt das Manuskript auf deinem Gerät und der bisherige Prozessor bleibt ausgewählt.',
    origin: 'HTTPS-Adresse des Anbieters', discover: 'Funktionen prüfen', discovering: 'Verbindung wird hergestellt…',
    destination: 'Zieladresse', renderer: 'Satzprogramm', cost: 'Testgebühr', free: 'Kostenlos', retention: 'Aufbewahrung',
    minutes: 'Min.', limit: 'Maximale PDF-Größe', token: 'Temporärer Testschlüssel des Anbieters',
    consent: 'Ich vertraue dem oben genannten Anbieter und erlaube Studio, ihm ausschließlich das integrierte zweiseitige Beispiel mit dem Testschlüssel zu senden.',
    start: 'Test starten', cancel: 'Test abbrechen', cancelling: 'Test wird abgebrochen…',
    success: 'Test bestanden. Die PDF-Prüfsumme stimmt überein.', bytes: 'Bytes',
    deleted: 'Der Anbieter hat die Löschung des Testauftrags bestätigt.',
    unconfirmed: 'Der Anbieter hat die Löschung des Testauftrags nicht bestätigt.',
    phase: { submitting: 'Beispiel wird gesendet', queued: 'In der Warteschlange', running: 'PDF wird erstellt', verifying: 'PDF wird geprüft', cleaning: 'Testauftrag wird gelöscht' },
    error: {
      origin: 'Gib die HTTPS-Adresse des externen Anbieters ohne Pfad und Zugangsdaten ein.',
      capability: 'Der Anbieter unterstützt diesen kostenlosen Test unter den erforderlichen Bedingungen nicht.',
      authorization: 'Prüfe deinen Testschlüssel und deine Zugriffsrechte beim Anbieter.',
      busy: 'Der Anbieter ist ausgelastet. Versuche es später erneut.',
      unavailable: 'Der Anbieter ist nicht erreichbar. Prüfe die Adresse und die Netzwerkberechtigungen im Browser.',
      timeout: 'Die Zeit für den Test ist abgelaufen.', cancelled: 'Test abgebrochen.',
      integrity: 'Studio konnte die Antwort nicht überprüfen und hat das Ergebnis verworfen.',
      removed: 'Der Testauftrag ist nicht mehr verfügbar.', rejected: 'Der Anbieter hat das Testdokument abgelehnt.',
      failed: 'Test fehlgeschlagen. Prüfe die Einstellungen des Anbieters.',
      consent: 'Die Verbindungsdaten sind nicht mehr gültig. Prüfe die Funktionen des Anbieters erneut.',
    },
  },
};

export function ExternalPdfProbe({ locale }: { locale: string }) {
  const copy = labels[locale.split('-')[0] as keyof typeof labels] ?? labels.en;
  const [open, setOpen] = useState(false);
  return <details className="external-pdf-probe" data-testid="pdf-probe" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{copy.title}</summary>
    {open && <ProbeControls copy={copy} locale={locale} />}
  </details>;
}

type Failure = Pick<PdfProbeError, 'reason' | 'cleanupConfirmed'>;

function ProbeControls({ copy, locale }: { copy: typeof labels.en; locale: string }) {
  const active = useRef<AbortController | null>(null);
  const key = useRef<HTMLInputElement>(null);
  const [origin, setOrigin] = useState('');
  const [session, setSession] = useState<PdfProbeSession>();
  const [hasKey, setHasKey] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<ProbeProgress>();
  const [result, setResult] = useState<ProbeResult>();
  const [failure, setFailure] = useState<Failure>();

  // Closing the dialog or this disclosure discards the key and invalidates
  // any late response. Only the provider transport owns remote cleanup.
  useLayoutEffect(() => () => {
    const current = active.current;
    active.current = null;
    current?.abort();
  }, []);

  useLayoutEffect(() => {
    if (!session || busy) return;
    const input = key.current;
    const expire = () => {
      if (active.current) return;
      clearApproval();
      setSession(undefined);
      setFailure({ reason: 'consent', cleanupConfirmed: null });
    };
    const timer = window.setTimeout(expire, Math.max(0, session.expiresAt - Date.now()));
    // A background tab may suspend its timer until it becomes visible.
    const checkDeadline = () => { if (Date.now() >= session.expiresAt) expire(); };
    document.addEventListener('visibilitychange', checkDeadline);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', checkDeadline);
      if (input) input.value = '';
    };
  }, [session, busy]);

  function clearApproval() {
    if (key.current) key.current.value = '';
    setHasKey(false);
    setConsent(false);
  }

  function changeOrigin(value: string) {
    clearApproval();
    setOrigin(value);
    setSession(undefined);
    setFailure(undefined);
    setResult(undefined);
  }

  async function check(provider?: PdfProbeSession) {
    if (active.current || (provider && (!consent || !key.current?.value))) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setResult(undefined);
    setFailure(undefined);
    try {
      if (!provider) {
        const discovered = await discoverPdfProbe(origin.trim(), request.signal);
        if (active.current === request && !request.signal.aborted) setSession(discovered);
      } else {
        const token = key.current!.value;
        clearApproval();
        setProgress({ status: 'submitting', progress: 0 });
        const verified = await provider.run({
          token, approvedOrigin: provider.origin, signal: request.signal,
          onProgress: state => { if (active.current === request) setProgress(state); },
        });
        if (active.current === request) setResult(verified);
      }
    } catch (error) {
      if (active.current === request) setFailure(error instanceof PdfProbeError
        ? { reason: error.reason, cleanupConfirmed: error.cleanupConfirmed }
        : { reason: request.signal.aborted ? 'cancelled' : 'failed', cleanupConfirmed: null });
    } finally {
      if (active.current === request) {
        active.current = null;
        if (provider) setSession(undefined);
        setProgress(undefined);
        setBusy(false);
        setCancelling(false);
      }
    }
  }

  const capabilities = session?.capabilities;
  const phase = cancelling ? copy.cancelling : progress ? copy.phase[progress.status] : copy.discovering;
  const cleanup = result?.cleanupConfirmed ?? failure?.cleanupConfirmed;
  return <div className="external-pdf-probe__body">
    <p>{copy.intro}</p>
    <div className="external-pdf-probe__row">
      <label>{copy.origin}
        <input type="url" data-testid="pdf-probe-origin" dir="ltr"
          autoComplete="off" autoCapitalize="none" spellCheck={false} value={origin}
          disabled={busy} onChange={event => changeOrigin(event.currentTarget.value)} />
      </label>
      {!session && <button type="button" data-testid="pdf-probe-discover" disabled={busy || !origin.trim()}
        onClick={() => void check()}>{copy.discover}</button>}
    </div>
    {session && capabilities && <>
      <dl>
        <div><dt>{copy.destination}</dt><dd><strong dir="ltr">{session.origin}</strong></dd></div>
        <div><dt>{copy.renderer}</dt><dd>{capabilities.renderer} {capabilities.rendererVersion}</dd></div>
        <div><dt>{copy.cost}</dt><dd>{copy.free}</dd></div>
        <div><dt>{copy.retention}</dt><dd>{capabilities.retentionSeconds / 60} {copy.minutes}</dd></div>
        <div><dt>{copy.limit}</dt><dd>{capabilities.maxOutputBytes / (1024 * 1024)} MiB</dd></div>
      </dl>
      {!busy && <>
        <label>{copy.token}
          <input ref={key} type="password" data-testid="pdf-probe-token" autoComplete="off" dir="ltr" placeholder="omipdf1_…"
            spellCheck={false} autoCapitalize="none" onChange={event => setHasKey(!!event.currentTarget.value)} />
        </label>
        <label className="external-pdf-probe__approval">
          <input type="checkbox" data-testid="pdf-probe-consent" checked={consent} onChange={event => setConsent(event.currentTarget.checked)} />
          {copy.consent}
        </label>
        <button type="button" data-testid="pdf-probe-start" disabled={!hasKey || !consent}
          onClick={() => void check(session)}>{copy.start}</button>
      </>}
    </>}
    {busy && <div className="external-pdf-probe__row">
      <span role="status">{phase}</span>
      {progress && <progress aria-label={phase} value={progress.progress} max={100} />}
      <button type="button" data-testid="pdf-probe-cancel" disabled={cancelling || progress?.status === 'cleaning'}
        onClick={() => { setCancelling(true); active.current?.abort(); }}>{copy.cancel}</button>
    </div>}
    {result && <div role="status" data-testid="pdf-probe-success">
      <strong>{copy.success}</strong> {result.bytes.toLocaleString(locale)} {copy.bytes}
      <div>SHA-256 <code dir="ltr">{result.sha256}</code></div>
    </div>}
    {failure && <p role="alert" data-testid="pdf-probe-error">{copy.error[failure.reason]}</p>}
    {cleanup != null && <p role={cleanup ? 'status' : 'alert'}>{cleanup ? copy.deleted : copy.unconfirmed}</p>}
  </div>;
}
