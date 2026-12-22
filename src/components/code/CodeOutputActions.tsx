import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react';
import { saveExportBlob } from '../../services/exportFileDelivery';
import type { OmiChartBlockData, OmiTableBlockData } from '../../types/omi';

const Review = lazy(() => import('./CodeResultReview'));
const labels = {
  hu: ['Teljes kimenet mentése (.txt)', 'Közzététel és ellenőrzés', 'A mentés sikertelen.', 'A teljes kimenet mentve.'],
  de: ['Gesamte Ausgabe speichern (.txt)', 'Veröffentlichen und prüfen', 'Speichern fehlgeschlagen.', 'Gesamte Ausgabe gespeichert.'],
  en: ['Save full output (.txt)', 'Publish and verify', 'Save failed.', 'Full output saved.'],
} as const;

export interface ResultProps {
  locale: string;
  current?: () => boolean;
  visual: OmiChartBlockData | OmiTableBlockData;
  runText: () => string;
}

export function CodeOutputActions({ output, locale, visual, runText, current }: Partial<ResultProps> & {
  output: string; locale: string;
}) {
  const language = locale.toLowerCase().split(/[-_]/)[0];
  const [save, publish, failure, success] = labels[language === 'hu' || language === 'de' ? language : 'en'];
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function saveText() {
    setBusy(true);
    setMessage('');
    try {
      const delivery = await saveExportBlob(new Blob([output], { type: 'text/plain;charset=utf-8' }), 'output.txt', () => {
        if (!mounted.current || (current && !current())) throw Error('stale');
      });
      if (delivery.saved) setMessage(success);
    } catch { setMessage(failure); }
    finally { setBusy(false); }
  }
  return <section className="code-result-actions">
    <div className="code-export-actions">
      <button type="button" disabled={busy} onClick={() => void saveText()}>{save}</button>
      {visual && runText && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{publish}</button>}
    </div>
    {message && <small role="status">{message}</small>}
    {open && visual && runText && <Suspense fallback={<span role="status">…</span>}>
      <Review locale={locale} visual={visual} runText={runText} current={current} />
    </Suspense>}
  </section>;
}
