import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from '../i18n';
import { getStudioPlatform } from '../mobile/platform/platform';
import { inspectNativeWorkstation, installNativeWorkstationPackage, rollbackNativeWorkstationPackage, startNativeWorkstation, stopNativeWorkstation, type NativeWorkstationCapability, type NativeWorkstationLaunch } from '../services/nativeWorkstation';
import { cancelProcessorChoice, clearPublicationProcessorSelection, configureProcessor, connectWorkstation, hasPairedWorkstation, inspectWorkstationCapabilities, needsProcessorChoice, selectServerProcessor, subscribeProcessorChoice } from '../services/publicationProcessor';

import { workstationOperations, type WorkstationCapabilities } from '../services/workstationCapabilities';

const text = {
  en: ['PDF processing', 'For local PDF processing, import or publication validation, start the workstation processor and enter its session code. Selecting the Studio server authorizes supported shared processing for this tab.', 'Pairing code', 'Use this computer', 'Use Studio server for this tab', 'Cancel', 'Could not connect. Check the code, the Studio origin and local network access.'],
  hu: ['PDF-feldolgozás', 'Helyi PDF-feldolgozáshoz, importáláshoz vagy kiadványvalidáláshoz indítsd el a munkaállomás-feldolgozót, majd add meg a munkamenet kódját. A szerver választása az ezen a lapon támogatott központi feldolgozást engedélyezi.', 'Párosítási kód', 'Feldolgozás ezen a gépen', 'A Studio szerverének használata ezen a lapon', 'Mégse', 'Nem sikerült kapcsolódni. Ellenőrizd a kódot, a Studio címét és a helyi hálózat elérhetőségét.'],
  de: ['PDF-Verarbeitung', 'Starte für lokale PDF-Verarbeitung, Import oder Publikationsvalidierung den Arbeitsplatz-Prozessor und gib seinen Sitzungscode ein. Die Serverauswahl erlaubt unterstützte zentrale Verarbeitung für diesen Tab.', 'Kopplungscode', 'Auf diesem Computer verarbeiten', 'Studio-Server für diesen Tab verwenden', 'Abbrechen', 'Verbindung fehlgeschlagen. Prüfe Code, Studio-Adresse und lokalen Netzwerkzugriff.'],
};
const nativeText = {
  en: ['This desktop build uses an operator-installed, SHA-256-pinned runtime. The publishing tools are not bundled.', 'Start local workstation and pair', 'Stop Studio-managed workstation', 'Desktop workstation is not configured or is unavailable in this build. Manual pairing remains available.', 'No bundled native publication processor on mobile. Browser preview is local; other operations need a supported processor.', 'The local workstation could not be started or paired. Check the installation, pin and loopback port. No server fallback was attempted.', 'Configured desktop runtime (verified when started).', 'Studio-managed workstation is running.'],
  hu: ['Az asztali alkalmazás a rendszergazda által telepített, SHA-256 lenyomattal rögzített futtatókörnyezetet használja. A kiadványszerkesztő eszközök nincsenek beépítve.', 'Helyi feldolgozó indítása és párosítása', 'A Studio által indított feldolgozó leállítása', 'Az asztali feldolgozó nincs konfigurálva vagy ebben a kiadásban nem érhető el. A kézi párosítás továbbra is használható.', 'Mobilon nincs beépített natív kiadványfeldolgozó. A böngészős előnézet helyi; a további műveletekhez támogatott feldolgozó kell.', 'A helyi feldolgozó indítása vagy párosítása sikertelen. Ellenőrizd a telepítést, a lenyomatot és a helyi portot. Nem történt szerveres tartalékfeldolgozás.', 'Konfigurált asztali futtatókörnyezet (ellenőrzés indításkor).', 'A Studio által indított feldolgozó fut.'],
  de: ['Diese Desktop-Version verwendet eine lokal installierte, per SHA-256 fixierte Laufzeit. Publikationswerkzeuge sind nicht enthalten.', 'Lokalen Prozessor starten und koppeln', 'Von Studio gestarteten Prozessor stoppen', 'Der Desktop-Prozessor ist nicht konfiguriert oder nicht verfügbar. Manuelle Kopplung bleibt möglich.', 'Auf Mobilgeräten ist kein nativer Publikationsprozessor enthalten. Die Browser-Vorschau ist lokal; andere Vorgänge benötigen einen unterstützten Prozessor.', 'Start oder Kopplung fehlgeschlagen. Prüfe Installation, Prüfsumme und lokalen Port. Kein Server-Fallback.', 'Konfigurierte Desktop-Laufzeit (Prüfung beim Start).', 'Der von Studio gestartete Prozessor läuft.'],
};
const signedStoreText = {
  en: ['Operator-installed signed package store. All signed files are checked before startup; other configured OS tools remain external.',
    'This distribution has no enabled signed-package trust key. No native package fallback.',
    'Signed store configured; signature and payload verification are required at startup.',
    'Signed package generation', 'No active verified package is running.'],
  hu: ['Rendszergazda által telepített, aláírt csomagtár. Indításkor minden aláírt fájl ellenőrzésre kerül; a külön beállított rendszereszközök külső függőségek maradnak.',
    'Ebben a kiadásban nincs engedélyezett csomag-aláírási bizalmi kulcs. Nincs automatikus helyettesítő feldolgozó.',
    'Aláírt csomagtár konfigurálva; az aláírás és a csomagtartalom ellenőrzése indításkor kötelező.',
    'Aláírt csomaggeneráció', 'Nem fut ellenőrzött csomaggeneráció.'],
  de: ['Administrierter signierter Paketspeicher. Alle signierten Dateien werden beim Start geprüft; separat konfigurierte Systemwerkzeuge bleiben extern.',
    'Für diese Distribution ist kein Paket-Vertrauensschlüssel aktiviert. Kein automatischer Ersatzprozessor.',
    'Signierter Paketspeicher konfiguriert; Signatur und Paketinhalt werden beim Start geprüft.',
    'Signierte Paketgeneration', 'Keine geprüfte Paketgeneration läuft.'],
};
const packageText = {
  en: {
    title: 'Local signed package manager',
    intro: 'Select a locally available, approved signed package folder. Installation does not start processing or download anything.',
    install: 'Install or update signed package…', rollback: 'Restore previous package…',
    selected: 'Selected generation (verified at startup)', previous: 'Previous generation',
    empty: 'No local signed package installed for this build.',
    unavailable: 'Signed package installation is not enabled for this build or distribution.',
    external: 'An operator-configured store is selected. Manage it outside Studio.',
    blocked: 'Package store is locked or invalid. Stop other processors and check the installation.',
    stop: 'Stop the local processor before changing packages.',
    installed: 'Package selected. Start and pair the local processor to use it.',
    restored: 'Previous package selected. Start and pair the local processor to use it.',
    failed: 'Package change did not complete. Check the signature, compatibility, release counter and store lock.',
  },
  hu: {
    title: 'Aláírt helyi csomagok kezelése',
    intro: 'Válassz a gépen elérhető, jóváhagyott aláírt csomagkönyvtárat. A telepítés nem indít feldolgozást és nem tölt le semmit.',
    install: 'Aláírt csomag telepítése vagy frissítése…', rollback: 'Korábbi csomag visszaállítása…',
    selected: 'Kijelölt generáció (ellenőrzés indításkor)', previous: 'Korábbi generáció',
    empty: 'Ehhez a Studio-buildhez nincs telepített aláírt helyi csomag.',
    unavailable: 'Ebben a buildben vagy terjesztési csatornában nincs engedélyezve az aláírt csomag telepítése.',
    external: 'Rendszergazda által beállított csomagtár van kijelölve. A Stúdión kívül kezelhető.',
    blocked: 'A csomagtár zárolt vagy érvénytelen. Állítsd le a többi feldolgozót, és ellenőrizd a telepítést.',
    stop: 'Csomagmódosítás előtt állítsd le a helyi feldolgozót.',
    installed: 'Csomag kijelölve. A használathoz indítsd el és párosítsd a helyi feldolgozót.',
    restored: 'Korábbi csomag kijelölve. A használathoz indítsd el és párosítsd a helyi feldolgozót.',
    failed: 'A csomagmódosítás nem fejeződött be. Ellenőrizd az aláírást, a kompatibilitást, a kiadási sorszámot és a zárolást.',
  },
  de: {
    title: 'Lokale signierte Pakete verwalten',
    intro: 'Wähle einen lokal verfügbaren, freigegebenen signierten Paketordner. Die Installation startet keine Verarbeitung und lädt nichts herunter.',
    install: 'Signiertes Paket installieren oder aktualisieren…', rollback: 'Vorheriges Paket wiederherstellen…',
    selected: 'Ausgewählte Generation (Prüfung beim Start)', previous: 'Vorherige Generation',
    empty: 'Kein lokales signiertes Paket für diesen Build installiert.',
    unavailable: 'Die Installation signierter Pakete ist für diesen Build oder Vertriebskanal nicht aktiviert.',
    external: 'Ein administrierter Paketspeicher ist ausgewählt. Verwalte ihn außerhalb von Studio.',
    blocked: 'Der Paketspeicher ist gesperrt oder ungültig. Stoppe weitere Prozessoren und prüfe die Installation.',
    stop: 'Stoppe den lokalen Prozessor vor Paketänderungen.',
    installed: 'Paket ausgewählt. Starte und kopple den lokalen Prozessor zur Nutzung.',
    restored: 'Vorheriges Paket ausgewählt. Starte und kopple den lokalen Prozessor zur Nutzung.',
    failed: 'Paketänderung nicht abgeschlossen. Prüfe Signatur, Kompatibilität, Versionszähler und Sperre.',
  },
};
const reportText = {
  en: {
    check: 'Check local dependencies', failed: 'Local dependency report unavailable. Check the pairing code, processor version or busy state.',
    intro: 'Detected prerequisites only; Chromium, fonts, exact print profiles and actual output are not verified.',
    runtime: 'Node.js runtime', node24: '24.x detected', unsupported: 'Unsupported Node.js major version',
    states: { detected: 'Prerequisites detected', 'missing-or-incompatible': 'Missing or incompatible', 'not-checked': 'Not checked' },
    operations: ['PDF rendering (CLI)', 'PDF page inspection', 'PDF page extraction', 'PDF import', 'JATS validation packages', 'EPUBCheck', 'PDF/X production', 'Press proofs'],
    recipe: 'Exact npm dependency recipe',
  },
  hu: {
    check: 'Helyi függőségek ellenőrzése', failed: 'A helyi függőségjelentés nem érhető el. Ellenőrizd a kódot, a feldolgozó verzióját vagy foglaltságát.',
    intro: 'Az észlelt előfeltételek állapota. A Chromium, a betűkészletek, a pontos nyomdai profilok és a tényleges kimenet nincsenek ellenőrizve.',
    runtime: 'Node.js futtatókörnyezet', node24: '24.x észlelve', unsupported: 'Nem támogatott Node.js főverzió',
    states: { detected: 'Előfeltételek észlelve', 'missing-or-incompatible': 'Hiányzik vagy nem kompatibilis', 'not-checked': 'Nincs ellenőrizve' },
    operations: ['PDF-előállítás (CLI)', 'PDF-oldalak vizsgálata', 'PDF-oldalak kivágása', 'PDF-import', 'JATS-validálási csomagok', 'EPUBCheck', 'PDF/X-előállítás', 'Nyomdai próbák'],
    recipe: 'Rögzített npm-függőséglista',
  },
  de: {
    check: 'Lokale Abhängigkeiten prüfen', failed: 'Lokaler Abhängigkeitsbericht nicht verfügbar. Prüfe Kopplungscode, Prozessorversion oder Auslastung.',
    intro: 'Nur erkannte Voraussetzungen; Chromium, Schriften, genaue Druckprofile und tatsächliche Ausgaben sind nicht geprüft.',
    runtime: 'Node.js-Laufzeit', node24: '24.x erkannt', unsupported: 'Nicht unterstützte Node.js-Hauptversion',
    states: { detected: 'Voraussetzungen erkannt', 'missing-or-incompatible': 'Fehlt oder inkompatibel', 'not-checked': 'Nicht geprüft' },
    operations: ['PDF-Erstellung (CLI)', 'PDF-Seitenprüfung', 'PDF-Seitenextraktion', 'PDF-Import', 'JATS-Validierungspakete', 'EPUBCheck', 'PDF/X-Produktion', 'Druckproofs'],
    recipe: 'Liste festgelegter npm-Abhängigkeiten',
  },
};
function useLabels() {
  const { locale } = useTranslation();
  return text[locale.split('-')[0] as keyof typeof text] ?? text.en;
}
export function PublicationProcessorSettings() {
  const labels = useLabels();
  return <button type="button" onClick={configureProcessor}>{labels[0]}</button>;
}
export function PublicationProcessorDialog() {
  const open = useSyncExternalStore(subscribeProcessorChoice, needsProcessorChoice);
  return open ? <ProcessorChoice /> : null;
}
function ProcessorChoice() {
  const labels = useLabels();
  const { locale } = useTranslation();
  const nativeLabels = nativeText[locale.split('-')[0] as keyof typeof nativeText] ?? nativeText.en;
  const platform = getStudioPlatform();
  const signedLabels = signedStoreText[locale.split('-')[0] as keyof typeof signedStoreText] ?? signedStoreText.en;
  const reportLabels = reportText[locale.split('-')[0] as keyof typeof reportText] ?? reportText.en;
  const [report, setReport] = useState<WorkstationCapabilities | null>(null);
  const [reportError, setReportError] = useState(false);
  const [capability, setCapability] = useState<NativeWorkstationCapability | null>(null);
  const packageLabels = packageText[locale.split('-')[0] as keyof typeof packageText] ?? packageText.en;
  const [packageMessage, setPackageMessage] = useState<'installed' | 'restored' | 'failed' | null>(null);
  const [packageBusy, setPackageBusy] = useState(false);
  const [nativeError, setNativeError] = useState(false);
  const base = import.meta.env.BASE_URL + 'local-typesetter/';
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { controller.current?.abort(); element?.close(); };
  }, []);
  useEffect(() => {
    let current = true;
    void inspectNativeWorkstation().then(result => { if (current) setCapability(result); });
    return () => { current = false; };
  }, []);
  async function startNative() {
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setNativeError(false); setError(false);
    let launch: NativeWorkstationLaunch | undefined;
    try {
      launch = await startNativeWorkstation();
      request.signal.throwIfAborted();
      await connectWorkstation(launch.code, AbortSignal.any([request.signal, AbortSignal.timeout(10000)]));
    } catch {
      if (launch?.started) await stopNativeWorkstation(launch.code).catch(() => {});
      if (!request.signal.aborted) {
        setCapability(await inspectNativeWorkstation());
        setBusy(false); setNativeError(true);
      }
    }
  }
  async function stopNative() {
    setBusy(true); setNativeError(false);
    setReport(null); setReportError(false);
    try { await stopNativeWorkstation(); clearPublicationProcessorSelection(); }
    catch { setNativeError(true); }
    finally { setCapability(await inspectNativeWorkstation()); setBusy(false); }
  }
  async function changePackage(action: 'install' | 'rollback') {
    setBusy(true); setPackageBusy(true); setPackageMessage(null); setNativeError(false);
    try {
      const changed = await (action === 'install'
        ? installNativeWorkstationPackage(locale)
        : rollbackNativeWorkstationPackage(locale));
      if (changed) {
        clearPublicationProcessorSelection();
        setCode(''); setReport(null); setReportError(false);
        setPackageMessage(action === 'install' ? 'installed' : 'restored');
      }
    } catch { setPackageMessage('failed'); }
    finally {
      setCapability(await inspectNativeWorkstation());
      setPackageBusy(false); setBusy(false);
    }
  }
  async function checkDependencies() {
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setReport(null); setReportError(false);
    try {
      const result = await inspectWorkstationCapabilities(code.trim(), AbortSignal.any([request.signal, AbortSignal.timeout(30000)]));
      if (!request.signal.aborted) setReport(result);
    } catch {
      if (!request.signal.aborted) setReportError(true);
    } finally { if (!request.signal.aborted) setBusy(false); }
  }
  async function connect() {
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setError(false);
    try { await connectWorkstation(code.trim(), AbortSignal.any([request.signal, AbortSignal.timeout(10000)])); }
    catch { if (!request.signal.aborted) { setBusy(false); setError(true); } }
  }
  return <dialog ref={dialog} aria-labelledby="publication-processor-title" onCancel={e => { e.preventDefault(); if (!packageBusy) cancelProcessorChoice(); }}>
    <form onSubmit={e => { e.preventDefault(); void connect(); }}>
      <h2 id="publication-processor-title">{labels[0]}</h2><p>{labels[1]}</p>
      <p><a download="workstation.mjs" href={base + 'workstation.mjs'}>workstation.mjs</a> · <a target="_blank" rel="noreferrer" href={base + 'workstation.md'}>README</a> · <a download="package.json" href={base + 'workstation.package.json'}>{reportLabels.recipe}</a></p>
      <p><code>node workstation.mjs {window.location.origin}</code></p>
      <label>{labels[2]} <input type="password" autoComplete="off" value={code} disabled={busy} onChange={e => { setCode(e.target.value); setReport(null); setReportError(false); }} /></label>
      <button disabled={busy || !code.trim()}>{labels[3]}</button>
      {error && <p role="alert">{labels[6]}</p>}
    </form>
    <button type="button" disabled={busy || (!code.trim() && !hasPairedWorkstation())} onClick={() => { void checkDependencies(); }}>{reportLabels.check}</button>
    {reportError && <p role="alert">{reportLabels.failed}</p>}
    {report && <section aria-label={reportLabels.check} aria-live="polite">
      <p>{reportLabels.intro}</p>
      <dl>
        <dt>{reportLabels.runtime}</dt><dd>{reportLabels[report.runtime]}</dd>
        {workstationOperations.map((operation, index) => <div key={operation}>
          <dt>{reportLabels.operations[index]}</dt><dd>{reportLabels.states[report.operations[operation]]}</dd>
        </div>)}
      </dl>
    </section>}
    {platform === 'desktop' && <section aria-label={nativeLabels[1]}>
      {capability?.signedStore ? <>
        <p>{signedLabels[0]}</p>
        <p>{!capability.signedStoreTrustConfigured ? signedLabels[1] :
          capability.runningPackageSequence != null ? signedLabels[3] + ': ' + capability.runningPackageSequence :
          capability.configured ? signedLabels[2] : nativeLabels[3]}</p>
        {capability.runningPackageSequence == null && <p>{signedLabels[4]}</p>}
      </> : <>
        <p>{nativeLabels[0]}</p>
        <p>{capability?.running ? nativeLabels[7] : capability?.configured ? nativeLabels[6] : nativeLabels[3]}</p>
      </>}
      {(capability?.configured || capability?.running) && <button type="button" disabled={busy} onClick={() => { void startNative(); }}>{nativeLabels[1]}</button>}
      {capability?.running && <button type="button" disabled={busy} onClick={() => { void stopNative(); }}>{nativeLabels[2]}</button>}
      {nativeError && <p role="alert">{nativeLabels[5]}</p>}
      {capability?.packageStoreStatus && <section aria-label={packageLabels.title}>
        <h3>{packageLabels.title}</h3>
        {capability.packageStoreStatus === 'external' ? <p>{packageLabels.external}</p> :
          !capability.packageManagementEnabled ? <p>{packageLabels.unavailable}</p> : <>
            <p>{packageLabels.intro}</p>
            {capability.packageStoreStatus === 'empty' && <p>{packageLabels.empty}</p>}
            {capability.packageStoreStatus === 'invalid-or-locked' && <p>{packageLabels.blocked}</p>}
            {capability.selectedPackageSequence != null && <p>{packageLabels.selected}: {capability.selectedPackageSequence}</p>}
            {capability.previousPackageSequence != null && <p>{packageLabels.previous}: {capability.previousPackageSequence}</p>}
            {capability.running && <p>{packageLabels.stop}</p>}
            <button type="button" disabled={busy || capability.running || capability.packageStoreStatus === 'busy' || capability.packageStoreStatus === 'invalid-or-locked'} onClick={() => { void changePackage('install'); }}>{packageLabels.install}</button>
            {capability.previousPackageSequence != null && <button type="button" disabled={busy || capability.running} onClick={() => { void changePackage('rollback'); }}>{packageLabels.rollback}</button>}
          </>}
        {packageMessage && <p role={packageMessage === 'failed' ? 'alert' : 'status'}>{packageLabels[packageMessage]}</p>}
      </section>}
    </section>}
    {(platform === 'android' || platform === 'ios') && <p>{nativeLabels[4]}</p>}
    <button type="button" disabled={busy} onClick={selectServerProcessor}>{labels[4]}</button>
    <button type="button" disabled={packageBusy} onClick={cancelProcessorChoice}>{labels[5]}</button>
  </dialog>;
}
