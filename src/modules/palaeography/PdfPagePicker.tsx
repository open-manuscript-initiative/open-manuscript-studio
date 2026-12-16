import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, FileText, X } from 'lucide-react';
import type { Copy } from './copy';
import { pdfCopy } from './pdfCopy';
import { PdfFailure } from './pdfPage';
import type { PdfSource } from './pdfSource';

interface Props {
  source: PdfSource; initial: number; c: Copy; close(): void; open(number: number): void;
}

export function PdfPagePicker({ source, initial, c, close, open }: Props) {
  const title = useId(), dialog = useRef<HTMLDialogElement>(null);
  const t = pdfCopy(c.locale);
  const [input, setInput] = useState(String(initial));
  const [url, setUrl] = useState(''), [error, setError] = useState('');
  const number = Number(input);
  const valid = Number.isSafeInteger(number) && number >= 1 && number <= source.count;
  function choose(value: string) { setUrl(''); setError(''); setInput(value); }
  useLayoutEffect(() => {
    const target = dialog.current!;
    target.showModal();
    return () => target.close();
  }, []);
  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    let preview = '';
    const timer = setTimeout(() => {
      void source.render(number, true, controller.signal).then(file => {
        if (controller.signal.aborted) return;
        preview = URL.createObjectURL(file);
        setUrl(preview);
      }).catch(e => {
        if (!controller.signal.aborted) setError(e instanceof PdfFailure ? t[e.code] : t.pdfRender);
      });
    }, 140);
    return () => { controller.abort(); clearTimeout(timer); if (preview) URL.revokeObjectURL(preview); };
  }, [source, input, number, valid, t]);

  return createPortal(<dialog className="paleo-dialog paleo-pdf" ref={dialog} aria-labelledby={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}>
    <header className="paleo-row"><h2 id={title}><FileText size={18}/>{t.title}</h2>
      <span title={source.name}>{source.name}</span>
      <button type="button" className="paleo-push" aria-label={c.close} onClick={close}><X size={17}/></button>
    </header>
    <div className="paleo-row paleo-tools">
      <button type="button" disabled={!valid || number <= 1} aria-label={t.previous} onClick={() => choose(String(number - 1))}><ChevronLeft size={16}/></button>
      <label>{t.page}<input type="number" min={1} max={source.count} value={input} onChange={e => choose(e.target.value)}/></label>
      <b>/ {source.count}</b>
      <button type="button" disabled={!valid || number >= source.count} aria-label={t.next} onClick={() => choose(String(number + 1))}><ChevronRight size={16}/></button>
      <button type="button" disabled={!valid || !url} className="paleo-primary paleo-push" onClick={() => open(number)}>{t.open}</button>
    </div>
    <div className="paleo-pdf-preview">
      {url ? <img src={url} alt={t.page + ' ' + number}/> : <span role={error || !valid ? 'alert' : 'status'}>{error || (valid ? c.busy : t.range)}</span>}
    </div>
    <div className="paleo-pdf-help"><p>{t.help}</p><small>{t.privacy}</small></div>
  </dialog>, document.body);
}
