import { useEffect, useRef, useState } from 'react';
import { printProductionCopy } from '../i18n/printProduction';

const labels = {
  en: ['Prepare all pages for printing', 'Print / Save as PDF'],
  hu: ['Az összes oldal előkészítése nyomtatásra', 'Nyomtatás / Mentés PDF-ként'],
  de: ['Alle Seiten zum Drucken vorbereiten', 'Drucken / Als PDF speichern'],
};

export function LocalPublicationPages({ html, title, locale, preparePrint = false }: { html: string; title: string; locale: string; preparePrint?: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const channel = useRef<MessagePort | null>(null);
  const startupTimer = useRef<number | undefined>(undefined);
  const [state, setState] = useState({ current: 1, ready: false, printable: false, last: false });
  const [preparing, setPreparing] = useState(preparePrint);
  const [failed, setFailed] = useState(false);
  const copy = printProductionCopy(locale);
  const label = labels[locale.split('-')[0] as keyof typeof labels] ?? labels.en;
  useEffect(() => () => {
    window.clearTimeout(startupTimer.current);
    channel.current?.close();
  }, []);
  function connect() {
    channel.current?.close();
    const { port1, port2 } = new MessageChannel();
    channel.current = port1;
    window.clearTimeout(startupTimer.current);
    startupTimer.current = window.setTimeout(() => setFailed(true), 15_000);
    port1.onmessage = ({ data }) => {
      if (data.type === 'connected') { window.clearTimeout(startupTimer.current); setFailed(false); }
      else if (data.type === 'error') setFailed(true);
      else if (data.type === 'state') setState(data);
    };
    // Opaque sandbox origins can only receive the initial port with target "*".
    frame.current?.contentWindow?.postMessage('omi-typesetter/1', '*', [port2]);
    port1.postMessage({ type: 'open', html, preparePrint });
  }
  function send(type: string) { channel.current?.postMessage({ type }); }
  return <>
    <div className="press-pdf-toolbar">
      <button type="button" disabled={!state.ready || state.current <= 1} onClick={() => send('previous')}>{copy.previousPage}</button>
      <output aria-label={copy.pdfPage}>{state.current}</output>
      <button type="button" disabled={!state.ready || state.last} onClick={() => send('next')}>{copy.nextPage}</button>
      <button type="button" disabled={!state.ready || (preparing && !state.printable)} onClick={() => {
        if (state.printable) send('print');
        else { setPreparing(true); send('paginate'); }
      }}>{state.printable ? label[1] : label[0]}</button>
      <a href={import.meta.env.BASE_URL + 'local-typesetter/source.html'} target="_blank" rel="noreferrer">Vivliostyle</a>
    </div>
    {failed ? <p role="alert">{copy.previewFailed}</p> :
      (!state.ready || (preparing && !state.printable)) && <p role="status">{copy.preparingSource}</p>}
    <iframe ref={frame} className="local-publication-pages" title={title} referrerPolicy="no-referrer"
      sandbox="allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox"
      src={import.meta.env.BASE_URL + 'local-typesetter/index.html'} onLoad={connect} />
  </>;
}
