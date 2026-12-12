import { useState } from 'react';
import { isNativeStudioRuntime } from '../platform/nativeServerSelection';
import { kit } from '../offlinePrint/cache';
import { enableOfflinePrinting, offlinePrintState, offlineProgram, removeOfflinePrinting } from '../offlinePrint/registration';

const labels = {
  hu: {
    title: 'Offline nyomtatás', enable: 'Bekapcsolás', remove: 'Eltávolítás', repair: 'Frissítés', open: 'Helyi fájl megnyitása',
    help: 'A böngésző csak a nyomtatóprogramot menti. A kéziratot külön mentsd .omi fájlként.',
    ready: 'Használatra kész. Internet nélkül nyisd meg a Studio kezdőlapját ugyanebben a böngészőben, és válaszd ki a mentett fájlt.',
    busy: 'Ellenőrzés…', error: 'A beállítás nem sikerült. Ellenőrizd az internetkapcsolatot és a böngésző tárhelyét.',
  },
  en: {
    title: 'Offline printing', enable: 'Enable', remove: 'Remove', repair: 'Update', open: 'Open local file',
    help: 'The browser saves only the print program. Save your manuscript separately as an .omi file.',
    ready: 'Ready. When offline, visit the Studio home page in this browser and select your saved file.',
    busy: 'Checking…', error: 'Could not change offline printing. Check your connection and browser storage.',
  },
  de: {
    title: 'Offline drucken', enable: 'Aktivieren', remove: 'Entfernen', repair: 'Aktualisieren', open: 'Lokale Datei öffnen',
    help: 'Der Browser speichert nur das Druckprogramm. Das Manuskript separat als .omi-Datei speichern.',
    ready: 'Bereit. Öffne offline die Studio-Startseite in diesem Browser und wähle die gespeicherte Datei aus.',
    busy: 'Prüfung…', error: 'Einstellung fehlgeschlagen. Verbindung und Browserspeicher prüfen.',
  },
};

export function OfflinePrintSettings({ locale }: { locale: string }) {
  const copy = labels[locale.split(/[-_]/)[0] as keyof typeof labels] ?? labels.en;
  const [state, setState] = useState<Awaited<ReturnType<typeof offlinePrintState>>>('off');
  const [status, setStatus] = useState<'idle' | 'busy' | 'error'>('idle');
  if (isNativeStudioRuntime() || !window.isSecureContext || !('serviceWorker' in navigator) ||
      !('caches' in window) || !globalThis.crypto?.subtle || !('srcdoc' in HTMLIFrameElement.prototype)) return null;

  async function update(action?: () => Promise<void>) {
    if (status === 'busy') return;
    setStatus('busy');
    try {
      await action?.();
      setState(await offlinePrintState());
      setStatus('idle');
    } catch { setStatus('error'); }
  }

  return <details className="offline-print-settings" onToggle={event => {
    if (event.currentTarget.open) void update();
  }}>
    <summary>{copy.title}</summary>
    <p role={status === 'error' ? 'alert' : 'status'}>{status === 'busy' ? copy.busy :
      status === 'error' ? copy.error : state === 'ready' ? copy.ready : copy.help}</p>
    {status !== 'busy' && <>
      {state === 'ready' ? <a href={offlineProgram.url} target="_blank" rel="noreferrer">{copy.open}</a> :
        <button type="button" onClick={() => void update(enableOfflinePrinting)}>
          {state === 'off' ? copy.enable : copy.repair} ({(kit.size / 1048576).toFixed(1)} MiB)
        </button>}
      {state !== 'off' && <button type="button" onClick={() => void update(removeOfflinePrinting)}>{copy.remove}</button>}
    </>}
  </details>;
}
