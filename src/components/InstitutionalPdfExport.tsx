import { beforePublication } from './code/beforePublication';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { externalizeActiveManuscriptAssets } from '../app/assetActions';
import { useStudioStore } from '../app/useStudioStore';
import { resolvePublicationProfile } from '../model/publicationProfile';
import { useAuthStore } from '../store/authStore';
import { subscribeNativeServerSelection } from '../platform/nativeServerSelection';
import { nativePdfCaller } from '../platform/pdfExportContext';
import { saveExportBlob, saveExportBlobWithSidecar } from '../services/exportFileDelivery';
import { downloadBlobInBrowser } from '../services/browserBlobDownload';
import { buildSelectedPdfSource, pdfFileName, type PdfContentMode, type PdfExportMode } from '../services/exportPdf';
import { inspectInstitutionalPdf, type InstitutionalPdfOffer, prepareInstitutionalPdf, type InstitutionalPdfSession } from '../services/institutionalPdf';
import { prepareNativePersonalPdf, inspectPersonalPdf, type PersonalPdfOffer, PersonalPdfLimitError, preparePersonalPdf, defaultPersonalPdfSettings, type PersonalPdfSession, type PersonalPdfSettings } from '../services/personalPdf';
import { PERSONAL_SECRET } from '../services/personalPdfProtocol';
import { preparePublicationArtifactWithBuildSidecar } from '../services/publicationBuildSidecar';
import { createPdfEnvironmentReceipt } from '../services/pdfEnvironmentReceipt';
import { InvalidPdfReference, readPdfReference, reviewPdfEnvironment, type PdfEnvironmentReview } from '../services/pdfEnvironmentReview';
import { loadPublicationStyle } from '../services/publicationStyleExport';
import { environmentCopy, PdfEnvironmentReport } from './PdfEnvironmentReport';
import { PdfEnvironmentError, RemotePdfError, type RemotePdfProgress } from '../services/remotePdfJob';
import { personalFee, personalPdfCopy, PersonalPdfFields, PersonalPdfQuote } from './PersonalPdfSettings';
import { WebPublicationDownloads, type WebPublicationDownload } from './WebPublicationDownloads';
import './ExternalPdfProbe.css';

const labels = {
  hu: {
    busy: 'A feldolgozó foglalt. Próbáld újra később.',
    unavailable: 'A szolgáltatás nem érhető el. Ellenőrizd a kapcsolatot és a szolgáltató állapotát.',
    timeout: 'A művelet túllépte az időkorlátot. Újabb export előtt ellenőrizd a feladat állapotát a szolgáltatónál.',
    integrity: 'A Studio nem tudta ellenőrizni a választ vagy a PDF-et, ezért elvetette az eredményt.',
    removed: 'A szolgáltató szerint a feladat már nem érhető el. Új exporthoz készítsd elő újra a kéziratot.',
    rejected: 'A szolgáltató elutasította a feltöltött adatokat. Ellenőrizd az export bemeneti fájlját.',
    title: 'Egyszeri intézményi PDF-export',
    intro: 'Az előkészítés helyben történik. A Studio lekérdezi az intézményi jogosultságodat és a szolgáltató feltételeit. Az alapértelmezett feldolgozó változatlan marad.',
    saveInput: 'A küldendő adatok mentése helyi ellenőrzésre (JSON)',
    prepare: 'Változat előkészítése', review: 'Ellenőrizd az adatokat. Az intézménynek ezt a SHA-256 lenyomatot kell engedélyeznie. A jóváhagyásra két perced van.',
    provider: 'Intézményi szolgáltató', terms: 'A szolgáltató vállalása', free: 'Díjmentes. A feladat és a PDF legfeljebb 5 percig érhető el.',
    consent: 'A dokumentum nem bizalmas. Megbízom a fenti szolgáltatóban, és engedélyezem, hogy egyszer megkapja a teljes HTML-dokumentumot a képekkel és a metaadatokkal. A Studio szervere az engedélyezéshez megkapja a lenyomatot.',
    start: 'Engedélyezés és PDF készítése', cancel: 'Megszakítás', preparing: 'Előkészítés…',
    phase: { submitting: 'Engedély ellenőrzése és küldés', queued: 'Várakozás', running: 'Tördelés', verifying: 'PDF ellenőrzése', cleaning: 'Feladat törlése' },
    denied: 'Az intézmény vagy a szolgáltató nem engedélyezte az exportot. Ellenőrizd a tagságodat és a változat jóváhagyását.',
    expired: 'A jóváhagyás lejárt vagy a dokumentum megváltozott. Készítsd elő újra.',
    incompatible: 'A szolgáltató feltételei nem egyeznek, vagy a küldendő adat meghaladja a 16 MiB-ot.',
    failed: 'Az intézményi PDF-export sikertelen. A Studio nem próbálkozott másik feldolgozóval.',
    cancelled: 'Az export megszakadt.', verified: 'Az ellenőrzött PDF elkészült.',
    deleted: 'A szolgáltató visszaigazolta a feladat törlését.', retained: 'A szolgáltató nem igazolta vissza a feladat törlését.',
  },
  en: {
    busy: 'Processing is busy. Try again later.',
    unavailable: 'Service unavailable. Check your connection and the provider status.',
    timeout: 'The operation timed out. Check the job with the provider before starting another export.',
    integrity: 'Studio could not verify the response or PDF and discarded the result.',
    removed: 'The provider reports that the job is gone. Prepare a new snapshot to export again.',
    rejected: 'The provider rejected the uploaded input. Review the export input file.',
    title: 'One-time institutional PDF export',
    intro: 'Studio prepares the document locally and checks your institutional access and the provider’s terms. Your default processor stays selected.',
    saveInput: 'Save the exact input for local review (JSON)',
    prepare: 'Prepare snapshot', review: 'Review these details. Your institution must approve this SHA-256 digest. You have two minutes to confirm.',
    provider: 'Institutional provider', terms: 'Provider declaration', free: 'Free. Job and PDF available for up to 5 minutes.',
    consent: 'This document is non-confidential. I trust this provider and authorize one transfer of the full HTML, including images and metadata. The Studio server receives the digest for authorization.',
    start: 'Authorize and create PDF', cancel: 'Cancel', preparing: 'Preparing…',
    phase: { submitting: 'Checking permission and sending', queued: 'Waiting', running: 'Rendering', verifying: 'Verifying PDF', cleaning: 'Deleting job' },
    denied: 'Your institution or provider denied export. Check your membership and approval for this snapshot.',
    expired: 'Approval expired or the document changed. Prepare it again.',
    incompatible: 'The provider terms do not match or the input exceeds 16 MiB.',
    failed: 'Institutional PDF export failed. Studio did not try another processor.',
    cancelled: 'Export cancelled.', verified: 'The verified PDF is ready.',
    deleted: 'The provider confirmed deletion of the job.', retained: 'The provider did not confirm deletion of the job.',
  },
  de: {
    busy: 'Die Verarbeitung ist ausgelastet. Versuche es später erneut.',
    unavailable: 'Dienst nicht erreichbar. Prüfe die Verbindung und den Anbieterstatus.',
    timeout: 'Das Zeitlimit wurde überschritten. Prüfe vor einem erneuten Export den Auftrag beim Anbieter.',
    integrity: 'Studio konnte die Antwort oder das PDF nicht prüfen und hat das Ergebnis verworfen.',
    removed: 'Der Auftrag ist laut Anbieter nicht mehr verfügbar. Bereite für einen erneuten Export eine neue Fassung vor.',
    rejected: 'Der Anbieter hat die hochgeladenen Daten abgelehnt. Prüfe die Eingabedatei für den Export.',
    title: 'Einmaliger PDF-Export über die Einrichtung',
    intro: 'Studio bereitet das Dokument lokal vor und prüft deinen Zugang und die Bedingungen des Anbieters. Der Standardprozessor bleibt ausgewählt.',
    saveInput: 'Eingabedaten zur lokalen Prüfung speichern (JSON)',
    prepare: 'Fassung vorbereiten', review: 'Prüfe die Angaben. Deine Einrichtung muss diese SHA-256-Prüfsumme freigeben. Du hast zwei Minuten für die Bestätigung.',
    provider: 'Anbieter der Einrichtung', terms: 'Angaben des Anbieters', free: 'Kostenlos. Auftrag und PDF bis zu 5 Minuten abrufbar.',
    consent: 'Das Dokument ist nicht vertraulich. Ich vertraue diesem Anbieter und erlaube die einmalige Übertragung des vollständigen HTML-Dokuments samt Bildern und Metadaten. Der Studio-Server erhält die Prüfsumme zur Freigabe.',
    start: 'Freigeben und PDF erstellen', cancel: 'Abbrechen', preparing: 'Vorbereitung…',
    phase: { submitting: 'Freigabe prüfen und senden', queued: 'Warten', running: 'Satz', verifying: 'PDF prüfen', cleaning: 'Auftrag löschen' },
    denied: 'Einrichtung oder Anbieter hat den Export abgelehnt. Prüfe deine Mitgliedschaft und die Freigabe dieser Fassung.',
    expired: 'Die Freigabe ist abgelaufen oder das Dokument wurde geändert. Bereite es erneut vor.',
    incompatible: 'Die Bedingungen stimmen nicht überein oder die Eingabe überschreitet 16 MiB.',
    failed: 'Der institutionelle PDF-Export ist fehlgeschlagen. Studio hat keinen anderen Prozessor verwendet.',
    cancelled: 'Export abgebrochen.', verified: 'Das geprüfte PDF ist fertig.',
    deleted: 'Der Anbieter hat die Löschung des Auftrags bestätigt.', retained: 'Der Anbieter hat die Löschung des Auftrags nicht bestätigt.',
  },
};

interface Options {
  native: boolean;
  locale: string; mode: PdfExportMode; content: PdfContentMode; selection: string; disabled: boolean;
}
type PrivatePdfDownload = WebPublicationDownload & { receipt: string | null; declaration?: Blob };
type Prepared = {
  report: PdfEnvironmentReview;
  session: InstitutionalPdfSession | PersonalPdfSession; title: string;
  submit: (key: string, substitutionAccepted: boolean, onProgress: (progress: RemotePdfProgress) => void) => Promise<PrivatePdfDownload>;
};

export function PrivatePdfExports(props: Options) {
  if (props.native) return nativePdfCaller() ? <ExportPanel {...props} personal /> : null;
  return <>
    <ExportPanel {...props} personal={false} />
    <ExportPanel {...props} personal />
  </>;
}

type PanelProps = Options & { personal: boolean };

function copyFor(locale: string, personal: boolean) {
  const base = labels[locale.split('-')[0] as keyof typeof labels] ?? labels.en;
  const extra = personalPdfCopy(locale);
  return personal ? { ...base, ...extra } : { ...extra, ...base };
}

type ProviderOffer = PersonalPdfOffer | InstitutionalPdfOffer;

function ProviderInspection({ offer, locale, prefix, copy }: {
  offer: ProviderOffer; locale: string; prefix: string; copy: ReturnType<typeof copyFor>;
}) {
  const labels = environmentCopy(locale);
  const { origin, capabilities, environment } = offer;
  return <section className="pdf-environment-report" data-testid={prefix + '-offer'}>
    <strong role="status">{origin} · {capabilities.region}</strong>
    <p>{copy.terms}<br />{'currency' in capabilities
      ? <PersonalPdfQuote copy={copy} terms={capabilities} locale={locale} />
      : <>{copy.free}<br />JSON ≤ {capabilities.maxInputBytes.toLocaleString(locale)} B · PDF ≤ {capabilities.maxOutputBytes.toLocaleString(locale)} B</>}</p>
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

function ExportPanel(props: PanelProps) {
  const copy = copyFor(props.locale, props.personal);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDetailsElement>(null);
  const prefix = props.personal ? 'personal-pdf' : 'inst-pdf';
  return <details ref={panel} className="external-pdf-probe" data-testid={prefix} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{copy.title}</summary>
    {open && <ExportForm {...props} copy={copy} panel={panel} prefix={prefix} />}
  </details>;
}

function ExportForm({ native, locale, mode, content, selection, disabled, copy, panel, personal, prefix }: PanelProps & {
  copy: ReturnType<typeof copyFor>; panel: RefObject<HTMLDetailsElement | null>; prefix: string;
}) {
  const [settings, setSettings] = useState<PersonalPdfSettings>(defaultPersonalPdfSettings);
  const secret = useRef<HTMLInputElement>(null);
  const [hasKey, setHasKey] = useState(false);
  const localReference = useRef<HTMLInputElement>(null);
  const [hasReference, setHasReference] = useState(false);
  const environmentLabels = environmentCopy(locale);
  const [offer, setOffer] = useState<ProviderOffer>();
  const [prepared, setPrepared] = useState<Prepared>();
  const [consent, setConsent] = useState(false);
  const [acceptSubstitution, setAcceptSubstitution] = useState(false);
  const needsReview = prepared?.report.blocked || (prepared?.report.needsAcknowledgement && !acceptSubstitution);
  const [progress, setProgress] = useState<RemotePdfProgress>();
  const [busy, setBusy] = useState(false);
  const [download, setDownload] = useState<PrivatePdfDownload>();
  const receiptText = download?.receipt;
  const declaration = download?.declaration;
  const [cleanup, setCleanup] = useState<boolean | null>(null);
  const [error, setError] = useState<RemotePdfError['reason'] | PersonalPdfLimitError | PdfEnvironmentError | InvalidPdfReference>();
  const active = useRef<AbortController | null>(null);
  const capturing = useRef(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const messages = locale.startsWith('hu')
    ? ['PDF és ellenőrző JSON mentése', 'Mentés kész.', 'A mentés nem fejeződött be.', 'A PDF elkészült, az ellenőrző JSON mentése elmaradt.', 'A szolgáltatónak külön engedélyeznie kell a natív exportot ehhez az alkalmazáshoz.']
    : locale.startsWith('de')
      ? ['PDF und Prüf-JSON speichern', 'Gespeichert.', 'Speichern nicht abgeschlossen.', 'PDF gespeichert, Prüf-JSON fehlt.', 'Der Anbieter muss den nativen Export für diese App freigeben.']
      : ['Save PDF and verification JSON', 'Saved.', 'Save did not complete.', 'PDF saved without verification JSON.', 'The provider must enable native export for this app.'];

  async function saveNative(write: (current: () => void) => Promise<{ saved: boolean; sidecarSaved?: boolean }>) {
    const request = active.current;
    if (!request || saving) return;
    const current = () => {
      request.signal.throwIfAborted();
      if (request !== active.current || !panel.current?.open) throw new RemotePdfError('consent');
    };
    setSaving(true); setSaveMessage('');
    try {
      const result = await write(current);
      current();
      setSaveMessage(messages[!result.saved ? 2 : result.sidecarSaved === false ? 3 : 1]);
    } catch {
      if (request === active.current) setSaveMessage(messages[2]);
    } finally { setSaving(false); }
  }

  function changeSettings(next: PersonalPdfSettings) {
    if (busy) return;
    active.current?.abort();
    active.current = null;
    setSaveMessage(''); setOffer(undefined); setSettings(next); setPrepared(undefined); setConsent(false); setHasKey(false);
    setError(undefined); setDownload(undefined); setCleanup(null);
  }

  function changeReference(clear: boolean) {
    if (busy) return;
    if (clear && localReference.current) localReference.current.value = '';
    setHasReference(!!localReference.current?.files?.length);
    changeSettings(settings);
  }

  useLayoutEffect(() => {
    function discard() {
      const current = active.current;
      active.current = null;
      current?.abort();
    }
    function invalidate() {
      if (!active.current) return;
      discard();
      setSaveMessage(''); setHasKey(false);
      setOffer(undefined);
      setProgress(undefined); setBusy(false); setConsent(false);
      setPrepared(undefined); setDownload(undefined); setCleanup(null); setError('consent');
    }
    const documentChanged = useStudioStore.subscribe((next, prev) => {
      if (next.hasOpenDocument !== prev.hasOpenDocument || next.manuscript.id !== prev.manuscript.id ||
          (!capturing.current && next.manuscript !== prev.manuscript)) invalidate();
    });
    const accountChanged = useAuthStore.subscribe((next, prev) => {
      if (next.session?.userId !== prev.session?.userId || next.session?.createdAt !== prev.session?.createdAt) {
        if (localReference.current) localReference.current.value = '';
        setHasReference(false);
        invalidate();
      }
    });
    const unsubscribe = native ? subscribeNativeServerSelection(() => {
      if (localReference.current) localReference.current.value = '';
      setHasReference(false);
      setSettings(defaultPersonalPdfSettings);
      invalidate();
    }) : undefined;
    window.addEventListener('pagehide', invalidate);
    return () => {
      window.removeEventListener('pagehide', invalidate);
      unsubscribe?.(); documentChanged(); accountChanged(); discard();
    };
  }, [native]);

  useLayoutEffect(() => {
    if (!prepared) return;
    const expire = () => {
      if (Date.now() < prepared.session.expiresAt) return;
      active.current?.abort();
      setPrepared(undefined); setConsent(false); setError('consent');
    };
    const timer = window.setTimeout(expire, Math.max(0, prepared.session.expiresAt - Date.now()));
    document.addEventListener('visibilitychange', expire);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', expire); };
  }, [prepared]);

  async function prepare(inspectOnly = false) {
    if (busy || disabled || saving) return;
    if (!inspectOnly && !await beforePublication(locale, false, 'pdf')) return;
    setSaveMessage('');
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setOffer(undefined);
    setAcceptSubstitution(false);
    setBusy(true); setConsent(false); setHasKey(false); setPrepared(undefined); setDownload(undefined);
    setError(undefined); setCleanup(null); setProgress(undefined);
    const { signal } = request;
    try {
      if (inspectOnly) {
        const result = personal ? await inspectPersonalPdf(settings, signal) : await inspectInstitutionalPdf(signal);
        signal.throwIfAborted();
        if (active.current === request && panel.current?.open) setOffer(result);
        return;
      }
      const selected = localReference.current?.files?.[0];
      if (hasReference && !selected) throw new InvalidPdfReference();
      const reference = selected ? await readPdfReference(selected) : undefined;
      signal.throwIfAborted();
      capturing.current = true;
      try {
        await externalizeActiveManuscriptAssets();
        signal.throwIfAborted();
        useStudioStore.getState().checkpoint('export');
      } finally { capturing.current = false; }
      const { manuscript, hasOpenDocument } = useStudioStore.getState();
      if (!hasOpenDocument) throw new RemotePdfError('consent');
      const current = () => {
        signal.throwIfAborted();
        if (!panel.current?.open || manuscript !== useStudioStore.getState().manuscript) throw new RemotePdfError('consent');
      };
      current();
      const profile = resolvePublicationProfile(manuscript);
      const style = loadPublicationStyle(manuscript);
      const html = await buildSelectedPdfSource(manuscript, profile, mode, content, style);
      current();
      const preparePersonal = native ? prepareNativePersonalPdf : preparePersonalPdf;
      const session = personal ? await preparePersonal(html, settings, signal, current) :
        await prepareInstitutionalPdf(html, signal, current);
      current();
      const report = reviewPdfEnvironment(manuscript, content, style, html, session.environment, reference);
      setPrepared({
        report,
        session, title: manuscript.title || manuscript.id,
        async submit(key, substitutionAccepted, onProgress) {
          const result = await session.run({
            approved: true, input: session.input, origin: session.origin, environmentDigest: session.environment?.digest,
          }, onProgress, key);
          current();
          setCleanup(result.cleanupConfirmed);
          const fileName = pdfFileName(manuscript, mode);
          const { blob, renderer, rendererVersion } = result.artifact;
          const sidecar = await preparePublicationArtifactWithBuildSidecar({
            manuscript, profile, fileName, artifact: blob, renderer, rendererVersion,
            format: mode === 'print' ? 'pdf-print' : 'pdf-interactive', mediaType: 'application/pdf',
            rendererInput: { value: html, mediaType: 'text/html;charset=utf-8' },
          }, current);
          current();
          const receipt = createPdfEnvironmentReceipt({
            provider: personal ? 'personal' : 'institutional', view: content, report, substitutionAccepted,
            requestSha256: session.input, pdfSha256: result.sha256, sidecar,
          });
          return { artifact: blob, fileName, sidecarFileName: sidecar.sidecarFileName, sidecarText: sidecar.sidecarText,
            receipt, declaration: session.environment?.declaration };
        },
      });
    } catch (e) {
      if (active.current === request) setError(signal.aborted ? 'cancelled' :
        e instanceof PersonalPdfLimitError || e instanceof PdfEnvironmentError || e instanceof InvalidPdfReference ? e : e instanceof RemotePdfError ? e.reason : 'failed');
    } finally { if (active.current === request) setBusy(false); }
  }

  function review() {
    if (!prepared) return;
    try {
      const blob = prepared.session.reviewCopy();
      if (native) return void saveNative(current => saveExportBlob(blob, 'personal-pdf-input.json', current));
      downloadBlobInBrowser(blob, personal ? 'personal-pdf-input.json' : 'institutional-pdf-input.json');
    } catch {
      setPrepared(undefined); setConsent(false); setError('consent');
    }
  }

  async function submit() {
    const request = active.current;
    if (!request || !consent || !prepared || needsReview || busy || disabled) return;
    const key = secret.current?.value ?? '';
    if (personal && !PERSONAL_SECRET.test(key)) return;
    if (secret.current) secret.current.value = '';
    setSaveMessage(''); setHasKey(false); setBusy(true); setPrepared(undefined); setConsent(false);
    try {
      const ready = await prepared.submit(key, acceptSubstitution, state => { if (active.current === request) setProgress(state); });
      if (active.current === request && !request.signal.aborted) setDownload(ready);
    } catch (e) {
      if (active.current !== request) return;
      if (e instanceof RemotePdfError && e.cleanupConfirmed !== null) setCleanup(e.cleanupConfirmed);
      setError(request.signal.aborted ? 'cancelled' : e instanceof PdfEnvironmentError ? e :
        e instanceof RemotePdfError ? e.reason : 'failed');
    } finally { if (active.current === request) setBusy(false); }
  }

  return <div className="external-pdf-probe__body">
    <p>{copy.intro}</p>
    {native && <p>{messages[4]} <code>{nativePdfCaller()}</code></p>}
    {saveMessage && <p role="status">{saveMessage}</p>}
    {personal && <PersonalPdfFields settings={settings} onChange={changeSettings} copy={copy} disabled={busy || disabled || saving} />}
    {!native && !busy && !prepared && <button type="button" className="studio-menu-secondary-action"
      data-testid={prefix + '-inspect'} disabled={disabled} onClick={() => void prepare(true)}>{copy.inspect}</button>}
    {offer && <ProviderInspection offer={offer} locale={locale} prefix={prefix} copy={copy} />}
    <details className="pdf-environment-reference">
      <summary data-testid={prefix + '-reference-toggle'}>{environmentLabels.reference}</summary>
      <p>{environmentLabels.hint}</p>
      <input ref={localReference} type="file" accept=".json,application/json" aria-label={environmentLabels.reference}
        data-testid={prefix + '-reference'} disabled={busy || disabled || saving} onChange={() => changeReference(false)} />
      {hasReference && <button type="button" disabled={busy || disabled || saving} data-testid={prefix + '-reference-clear'}
        onClick={() => changeReference(true)}>{environmentLabels.clear}</button>}
    </details>
    {!busy && !prepared && <button type="button" className="studio-menu-secondary-action" data-testid={prefix + '-prepare'} disabled={disabled || saving} onClick={() => void prepare()}>{copy.prepare}</button>}
    {prepared && <>
      <strong>{prepared.title} · {selection}</strong>
      <dl>
        <div><dt>{copy.provider}</dt><dd>{prepared.session.origin} · {prepared.session.capabilities.region}</dd></div>
        <div><dt>{copy.terms}</dt><dd>{'currency' in prepared.session.capabilities
          ? <PersonalPdfQuote copy={copy} terms={prepared.session.capabilities} locale={locale} /> : copy.free}</dd></div>
      </dl>
      <p>{!prepared.session.environment && <>{prepared.session.capabilities.renderer} {prepared.session.capabilities.rendererVersion} · </>}
        {prepared.session.bytes.toLocaleString(locale)} B</p>
      <PdfEnvironmentReport report={prepared.report} prefix={prefix} locale={locale}
        accepted={acceptSubstitution} onAccept={setAcceptSubstitution} />
    </>}
    {prepared && !prepared.report.blocked && <>
      <p>{copy.review}</p>
      <code data-testid={prefix + '-input'}>{prepared.session.input}</code>
      <button type="button" className="studio-menu-secondary-action" data-testid={prefix + '-review'} disabled={saving} onClick={review}>{copy.saveInput}</button>
      {personal && <label>{copy.key}
        <input ref={secret} type="password" autoComplete="off" spellCheck={false} data-testid="personal-pdf-key"
          onChange={event => { setHasKey(PERSONAL_SECRET.test(event.target.value)); setConsent(false); }} />
      </label>}
      <label className="external-pdf-probe__approval">
        <input type="checkbox" data-testid={prefix + '-consent'} checked={consent} onChange={event => setConsent(event.target.checked)} />
        <span>{'currency' in prepared.session.capabilities && <>
          <strong>{prepared.session.origin} · {prepared.session.capabilities.region} · {personalFee(prepared.session.capabilities, locale)}</strong><br />
        </>}{copy.consent}</span>
      </label>
      <button type="button" className="studio-menu-primary-action" data-testid={prefix + '-start'} disabled={saving || !consent || needsReview || disabled || (personal && !hasKey)} onClick={() => void submit()}>{copy.start}</button>
    </>}
    {busy && <div className="external-pdf-probe__row">
      <span role="status">{progress ? copy.phase[progress.status] : copy.preparing}</span>
      <button type="button" data-testid={prefix + '-cancel'} onClick={() => active.current?.abort()}>{copy.cancel}</button>
    </div>}
    {error && <p role="alert" data-testid={prefix + '-error'}>{error instanceof PersonalPdfLimitError ? <>
      {copy.refused}<br />{error.offer.region}{error.bytes !== undefined && <> · {error.bytes.toLocaleString(locale)} B</>}<br />
      <PersonalPdfQuote copy={copy} terms={error.offer} locale={locale} />
    </> : error instanceof InvalidPdfReference ? environmentLabels.invalid :
      error instanceof PdfEnvironmentError ? environmentLabels.error : error === 'authorization' ? copy.denied :
      error === 'consent' ? copy.expired : error === 'cancelled' ? copy.cancelled : error === 'capability' ? copy.incompatible :
      error === 'origin' ? (personal ? copy.invalidOrigin : copy.failed) : copy[error]}</p>}
    {cleanup !== null && <p role={cleanup ? 'status' : 'alert'}>{cleanup ? copy.deleted : copy.retained}</p>}
    {download && <>
      <p data-testid={prefix + '-success'}>{copy.verified}</p>
      {native ? <button type="button" className="studio-menu-primary-action" disabled={saving}
        data-testid="native-pdf-save" onClick={() => void saveNative(current => saveExportBlobWithSidecar(
          download.artifact, download.fileName, download.sidecarText, download.sidecarFileName, current,
        ))}>{messages[0]}</button> : <WebPublicationDownloads download={download} />}
      {receiptText ? <>
        <p>{environmentLabels.receiptHint}</p>
        <button type="button" className="studio-menu-secondary-action" data-testid={prefix + '-environment-download'}
          disabled={saving} onClick={() => {
            const receipt = new Blob([receiptText], { type: 'application/json;charset=utf-8' });
            const name = download.fileName + '.omi-environment.json';
            if (native) void saveNative(current => saveExportBlob(receipt, name, current));
            else downloadBlobInBrowser(receipt, name);
          }}>{environmentLabels.receipt}</button>
      </> : <p role="status">{environmentLabels.receiptUnavailable}</p>}
      {declaration && <>
        <p>{environmentLabels.declarationHint}</p>
        <button type="button" className="studio-menu-secondary-action" data-testid={prefix + '-declaration-download'}
          disabled={saving} onClick={() => {
            const name = download.fileName + '.omi-provider.json';
            if (native) void saveNative(current => saveExportBlob(declaration, name, current));
            else downloadBlobInBrowser(declaration, name);
          }}>
          {environmentLabels.declaration}
        </button>
      </>}
    </>}
  </div>;
}
