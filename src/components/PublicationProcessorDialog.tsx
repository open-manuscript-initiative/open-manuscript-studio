import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from '../i18n';
import { cancelProcessorChoice, configureProcessor, connectWorkstation, needsProcessorChoice, selectServerProcessor, subscribeProcessorChoice } from '../services/publicationProcessor';

const text = {
  en: ['PDF processing', 'For local PDF processing, import or publication validation, start the workstation processor and enter its session code. Selecting the Studio server authorizes supported shared processing for this tab.', 'Pairing code', 'Use this computer', 'Use Studio server for this tab', 'Cancel', 'Could not connect. Check the code, the Studio origin and local network access.'],
  hu: ['PDF-feldolgozás', 'Helyi PDF-feldolgozáshoz, importáláshoz vagy kiadványvalidáláshoz indítsd el a munkaállomás-feldolgozót, majd add meg a munkamenet kódját. A szerver választása az ezen a lapon támogatott központi feldolgozást engedélyezi.', 'Párosítási kód', 'Feldolgozás ezen a gépen', 'A Studio szerverének használata ezen a lapon', 'Mégse', 'Nem sikerült kapcsolódni. Ellenőrizd a kódot, a Studio címét és a helyi hálózat elérhetőségét.'],
  de: ['PDF-Verarbeitung', 'Starte für lokale PDF-Verarbeitung, Import oder Publikationsvalidierung den Arbeitsplatz-Prozessor und gib seinen Sitzungscode ein. Die Serverauswahl erlaubt unterstützte zentrale Verarbeitung für diesen Tab.', 'Kopplungscode', 'Auf diesem Computer verarbeiten', 'Studio-Server für diesen Tab verwenden', 'Abbrechen', 'Verbindung fehlgeschlagen. Prüfe Code, Studio-Adresse und lokalen Netzwerkzugriff.'],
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
    <button type="button" disabled={busy} onClick={selectServerProcessor}>{labels[4]}</button>
    <button type="button" onClick={cancelProcessorChoice}>{labels[5]}</button>
  </dialog>;
}
