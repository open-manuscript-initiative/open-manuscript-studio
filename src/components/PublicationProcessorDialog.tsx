import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from '../i18n';
import { getStudioPlatform } from '../mobile/platform/platform';
import { inspectNativeWorkstation, startNativeWorkstation, stopNativeWorkstation, type NativeWorkstationCapability, type NativeWorkstationLaunch } from '../services/nativeWorkstation';
import { cancelProcessorChoice, configureProcessor, connectWorkstation, needsProcessorChoice, selectServerProcessor, subscribeProcessorChoice } from '../services/publicationProcessor';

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
  const [capability, setCapability] = useState<NativeWorkstationCapability | null>(null);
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
    try { await stopNativeWorkstation(); }
    catch { setNativeError(true); }
    finally { setCapability(await inspectNativeWorkstation()); setBusy(false); }
  }
  async function connect() {
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setError(false);
    try { await connectWorkstation(code.trim(), AbortSignal.any([request.signal, AbortSignal.timeout(10000)])); }
    catch { if (!request.signal.aborted) { setBusy(false); setError(true); } }
  }
  return <dialog ref={dialog} aria-labelledby="publication-processor-title" onCancel={e => { e.preventDefault(); cancelProcessorChoice(); }}>
    <form onSubmit={e => { e.preventDefault(); void connect(); }}>
      <h2 id="publication-processor-title">{labels[0]}</h2><p>{labels[1]}</p>
      <p><a download="workstation.mjs" href={base + 'workstation.mjs'}>workstation.mjs</a> · <a target="_blank" rel="noreferrer" href={base + 'workstation.md'}>README</a></p>
      <p><code>node workstation.mjs {window.location.origin}</code></p>
      <label>{labels[2]} <input type="password" autoComplete="off" value={code} onChange={e => setCode(e.target.value)} /></label>
      <button disabled={busy || !code.trim()}>{labels[3]}</button>
      {error && <p role="alert">{labels[6]}</p>}
    </form>
    {platform === 'desktop' && <section aria-label={nativeLabels[1]}>
      <p>{nativeLabels[0]}</p>
      <p>{capability?.running ? nativeLabels[7] : capability?.configured ? nativeLabels[6] : nativeLabels[3]}</p>
      {(capability?.configured || capability?.running) && <button type="button" disabled={busy} onClick={() => { void startNative(); }}>{nativeLabels[1]}</button>}
      {capability?.running && <button type="button" disabled={busy} onClick={() => { void stopNative(); }}>{nativeLabels[2]}</button>}
      {nativeError && <p role="alert">{nativeLabels[5]}</p>}
    </section>}
    {(platform === 'android' || platform === 'ios') && <p>{nativeLabels[4]}</p>}
    <button type="button" disabled={busy} onClick={selectServerProcessor}>{labels[4]}</button>
    <button type="button" onClick={cancelProcessorChoice}>{labels[5]}</button>
  </dialog>;
}
