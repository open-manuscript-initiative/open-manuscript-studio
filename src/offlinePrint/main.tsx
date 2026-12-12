import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { LocalPublicationPages } from '../components/LocalPublicationPages';
import { offlineLimits, readOfflinePrintFile } from './read';

const messages = {
  hu: {
    previousPage: 'Előző oldal', nextPage: 'Következő oldal', pdfPage: 'PDF-oldal',
    title: 'Offline nyomtatás', choose: 'OMI-fájl megnyitása', close: 'Fájl bezárása', back: 'Studio újratöltése',
    info: 'A fájl csak ebben az ablakban nyílik meg, olvasásra. A képeket tartalmazó kiadványhoz válaszd a teljes .omi csomagot.',
    style: 'A fájl nem tartalmaz tördelési stílust. Az előnézet az alapstílust használja.',
    loading: 'A kiadvány ellenőrzése és tördelése…', error: 'A kiadvány nem nyitható meg. Ellenőrizd a formátumot, a fájlméretet és a beágyazott képeket.',
  },
  en: {
    previousPage: 'Previous page', nextPage: 'Next page', pdfPage: 'PDF page',
    title: 'Offline printing', choose: 'Open OMI file', close: 'Close file', back: 'Reload Studio',
    info: 'The file opens for reading in this window only. For publications with images, choose the complete .omi package.',
    style: 'This file has no saved layout style. The preview uses the default style.',
    loading: 'Checking and typesetting the publication…', error: 'Unable to open the publication. Check the format, file size and embedded images.',
  },
  de: {
    previousPage: 'Vorherige Seite', nextPage: 'Nächste Seite', pdfPage: 'PDF-Seite',
    title: 'Offline drucken', choose: 'OMI-Datei öffnen', close: 'Datei schließen', back: 'Studio neu laden',
    info: 'Die Datei wird nur in diesem Fenster zum Lesen geöffnet. Für Publikationen mit Bildern das vollständige .omi-Paket wählen.',
    style: 'Diese Datei enthält keinen Layoutstil. Die Vorschau verwendet den Standardstil.',
    loading: 'Publikation wird geprüft und gesetzt…', error: 'Öffnen fehlgeschlagen. Format, Dateigröße und eingebettete Bilder prüfen.',
  },
};

function OfflinePrint() {
  const [locale, setLocale] = useState(() => navigator.language.split('-')[0]);
  const language = locale === 'hu' || locale === 'de' ? locale : 'en';
  const copy = messages[language];
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof readOfflinePrintFile>>>();
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);

  function close() {
    generation.current++;
    setPreview(undefined);
    setStatus('idle');
  }
  useEffect(() => {
    document.title = copy.title + ' · Open Manuscript Studio';
    document.documentElement.lang = language;
  }, [copy, language]);
  useEffect(() => {
    // Drop the iframe and the selected file even on back/forward cache restores.
    const forget = () => flushSync(close);
    window.addEventListener('pagehide', forget);
    return () => window.removeEventListener('pagehide', forget);
  }, []);

  async function open(file: File) {
    const current = ++generation.current;
    setStatus('loading');
    try {
      const result = await readOfflinePrintFile(file);
      if (current !== generation.current) return;
      setPreview(result);
      setStatus('idle');
    } catch {
      if (current === generation.current) setStatus('error');
    }
  }

  return <>
    <header>
      <strong>Open Manuscript Studio</strong>
      {preview ? <button onClick={close}>{copy.close}</button> :
        <select aria-label="Language" value={language} onChange={event => setLocale(event.target.value)}>
          <option value="hu">Magyar</option><option value="en">English</option><option value="de">Deutsch</option>
        </select>}
    </header>
    {preview ? <>
      {preview.defaultStyle && <small>{copy.style}</small>}
      <LocalPublicationPages title={preview.title || copy.title} html={preview.html} locale={language}
        copy={{ ...copy, previewFailed: copy.error, preparingSource: copy.loading }} />
    </> : <main>
      <h1>{copy.title}</h1>
      <p>{copy.info}</p>
      <input type="file" ref={input} hidden autoComplete="off" accept=".omi,.json" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void open(file);
      }} />
      <button className="open" disabled={status === 'loading'} onClick={() => input.current?.click()}>{copy.choose}</button>
      <small>.omi ≤ {offlineLimits.package / 1048576} MiB · .omi.json ≤ {offlineLimits.json / 1048576} MiB</small>
      {status === 'loading' && <p role="status">{copy.loading}</p>}
      {status === 'error' && <p role="alert">{copy.error}</p>}
      <a href="./">{copy.back}</a>
    </main>}
  </>;
}

createRoot(document.getElementById('offline-print')!).render(<OfflinePrint />);
