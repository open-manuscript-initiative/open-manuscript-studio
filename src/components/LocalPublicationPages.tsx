import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { bundledPrintViewer, staticViewerSource, localPublicationViewer, type ViewerFrameSource } from '../services/localPublicationViewer';
import type { printProductionCopy } from '../i18n/printProduction';

const labels = {
  en: { prepare: 'Prepare all pages for printing', print: 'Print / Save as PDF', retry: 'Retry local preview', cancel: 'Cancel full pagination', timeout: 'Local pagination timed out.', local: 'Processing on this device' },
  hu: { prepare: 'Az összes oldal előkészítése nyomtatásra', print: 'Nyomtatás / Mentés PDF-ként', retry: 'Helyi előnézet újrapróbálása', cancel: 'Teljes tördelés megszakítása', timeout: 'A helyi tördelés túllépte az időkorlátot.', local: 'Feldolgozás ezen az eszközön' },
  de: { prepare: 'Alle Seiten zum Drucken vorbereiten', print: 'Drucken / Als PDF speichern', retry: 'Lokale Vorschau erneut versuchen', cancel: 'Vollständige Paginierung abbrechen', timeout: 'Zeitüberschreitung bei der lokalen Paginierung.', local: 'Verarbeitung auf diesem Gerät' },
};

type PreviewState = { current: number; ready: boolean; printable: boolean; last: boolean; total: number | null };
type Phase = 'loading' | 'connecting' | 'rendering' | 'ready' | 'failed';
type Props = {
  html: string;
  title: string;
  locale: string;
  copy: Pick<ReturnType<typeof printProductionCopy>, 'previousPage' | 'nextPage' | 'pdfPage' | 'previewFailed' | 'preparingSource'>;
  preparePrint?: boolean;
  tools?: ReactNode;
};
const initialState: PreviewState = { current: 1, ready: false, printable: false, last: false, total: null };
const STARTUP_TIMEOUT_MS = 15_000;
const EMBEDDED_HANDSHAKE_MS = 1500;
const FIRST_PAGE_TIMEOUT_MS = 90_000;
const FULL_PAGINATION_TIMEOUT_MS = 180_000;

function readState(value: unknown, all: boolean): PreviewState | null {
  if (!value || typeof value !== 'object') return null;
  const data = value as Record<string, unknown>;
  if (data.type !== 'state' || typeof data.current !== 'number' || !Number.isSafeInteger(data.current) || data.current < 1 ||
      typeof data.ready !== 'boolean' || typeof data.last !== 'boolean' || typeof data.printable !== 'boolean') return null;
  const total = data.total;
  if (total !== null && (typeof total !== 'number' || !Number.isSafeInteger(total) || total < data.current)) return null;
  if (data.printable !== (all && data.ready && total !== null) || (!all && total !== null)) return null;
  return { current: data.current, ready: data.ready, last: data.last, printable: data.printable, total };
}

// The source is an immutable preview snapshot. Each attempt owns its own iframe,
// message channel and deadline; an old on-demand viewer cannot authorize printing.
export function LocalPublicationPages({ html, title, locale, copy, tools, preparePrint = false }: Props) {
  const [all, setAll] = useState(preparePrint);
  const [attempt, setAttempt] = useState(0);
  const [staticViewer, setStaticViewer] = useState(false);
  return <LocalPublicationSession key={String(all) + ':' + attempt + ':' + staticViewer} html={html} title={title} locale={locale}
    copy={copy} tools={tools} staticViewer={staticViewer} onStaticViewer={() => setStaticViewer(true)}
    all={all} onPrepare={() => setAll(true)} onCancel={() => setAll(false)}
    onRetry={() => setAttempt(value => value + 1)} />;
}

function LocalPublicationSession({ html, title, locale, copy, tools, all, staticViewer, onStaticViewer, onPrepare, onCancel, onRetry }: Omit<Props, 'preparePrint'> & {
  staticViewer: boolean; onStaticViewer: () => void;
  all: boolean; onPrepare: () => void; onCancel: () => void; onRetry: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [viewer, setViewer] = useState<ViewerFrameSource | null>(null);
  const loading = useRef<AbortController | null>(null);
  const channel = useRef<MessagePort | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const phase = useRef<Phase>('loading');
  const [state, setState] = useState<PreviewState>(initialState);
  const [failure, setFailure] = useState<'error' | 'timeout' | null>(null);
  const label = labels[locale.split(/[-_]/)[0] as keyof typeof labels] ?? labels.en;

  const dispose = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    loading.current?.abort();
    loading.current = null;
    channel.current?.close();
    channel.current = null;
  }, []);
  const fail = useCallback((reason: 'error' | 'timeout') => {
    if (phase.current === 'failed') return;
    phase.current = 'failed';
    dispose();
    setFailure(reason);
    setState(initialState);
  }, [dispose]);
  const armDeadline = useCallback((milliseconds: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => fail('timeout'), milliseconds);
  }, [fail]);
  useEffect(() => {
    phase.current = 'loading';
    armDeadline(STARTUP_TIMEOUT_MS);
    if (staticViewer) {
      setViewer(staticViewerSource);
    } else {
      const controller = new AbortController();
      loading.current = controller;
      void localPublicationViewer(controller.signal).then(source => {
        if (!controller.signal.aborted) setViewer(source);
      }, () => {
        if (!controller.signal.aborted) fail('error');
      });
    }
    return dispose;
  }, [armDeadline, dispose, fail, staticViewer]);

  function connect() {
    if (phase.current !== 'loading') {
      // Unexpected navigation/reload must not inherit the previous viewer state.
      fail('error');
      return;
    }
    const target = frame.current?.contentWindow;
    if (!target) { fail('error'); return; }
    phase.current = 'connecting';
    const { port1, port2 } = new MessageChannel();
    channel.current = port1;
    if (!bundledPrintViewer && viewer && 'srcDoc' in viewer && navigator.onLine !== false) {
      // A host CSP can forbid even a hash-pinned script in srcdoc. Only
      // switch to the static sandbox before sending any manuscript content.
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        if (phase.current === 'connecting' && channel.current === port1) {
          if (navigator.onLine === false) { fail('timeout'); return; }
          dispose();
          onStaticViewer();
        }
      }, EMBEDDED_HANDSHAKE_MS);
    } else armDeadline(STARTUP_TIMEOUT_MS);
    port1.onmessageerror = () => fail('error');
    port1.onmessage = ({ data }) => {
      if (channel.current !== port1 || phase.current === 'failed') return;
      if (data?.type === 'connected' && phase.current === 'connecting') {
        phase.current = 'rendering';
        armDeadline(all ? FULL_PAGINATION_TIMEOUT_MS : FIRST_PAGE_TIMEOUT_MS);
        port1.postMessage({ type: 'open', html, preparePrint: all });
      } else if (data?.type === 'error') {
        fail('error');
      } else if (data?.type === 'state' && (phase.current === 'rendering' || phase.current === 'ready')) {
        const next = readState(data, all);
        if (!next) { fail('error'); return; }
        if (all ? next.printable : next.ready) {
          phase.current = 'ready';
          window.clearTimeout(timer.current);
          timer.current = undefined;
        } else if (phase.current === 'ready') {
          phase.current = 'rendering';
          armDeadline(all ? FULL_PAGINATION_TIMEOUT_MS : FIRST_PAGE_TIMEOUT_MS);
        }
        setState(next);
      }
    };
    // Opaque sandbox origins can only receive the initial port with target "*".
    try { target.postMessage('omi-typesetter/1', '*', [port2]); }
    catch { port2.close(); fail('error'); }
  }

  const busy = !state.ready || (all && !state.printable);
  function send(type: 'previous' | 'next' | 'print') {
    if (phase.current === 'ready') channel.current?.postMessage({ type });
  }
  return <>
    <div className="press-pdf-toolbar">
      <button type="button" disabled={busy || state.current <= 1} onClick={() => send('previous')}>{copy.previousPage}</button>
      <output aria-label={copy.pdfPage}>{state.current}{state.total !== null ? ' / ' + state.total : ''}</output>
      <button type="button" disabled={busy || state.last} onClick={() => send('next')}>{copy.nextPage}</button>
      <button type="button" disabled={busy || failure !== null} onClick={() => {
        if (state.printable) send('print');
        else onPrepare();
      }}>{state.printable ? label.print : label.prepare}</button>
      {all && busy && <button type="button" onClick={onCancel}>{label.cancel}</button>}
      {failure && <button type="button" onClick={onRetry}>{label.retry}</button>}
      <span>{label.local}</span>
      <a href={import.meta.env.BASE_URL + 'local-typesetter/source.html'} target="_blank" rel="noreferrer">Vivliostyle</a>
      {tools}
    </div>
    {failure ? <p role="alert">{failure === 'timeout' ? label.timeout : copy.previewFailed}</p> :
      busy && <p role="status">{copy.preparingSource}</p>}
    {!failure && viewer && <iframe ref={frame} className="local-publication-pages" title={title} referrerPolicy="no-referrer"
      sandbox="allow-scripts allow-modals allow-popups allow-popups-to-escape-sandbox"
      {...viewer} onLoad={connect} />}
  </>;
}
