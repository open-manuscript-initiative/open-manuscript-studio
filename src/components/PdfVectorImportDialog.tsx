import { ChevronLeft, ChevronRight, FileInput } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '../i18n';
import { getPdfVectorCopy } from '../i18n/pdfVectorImport';
import { prefillExternalSource } from '../model/externalObjectSources';
import { createImageBlock } from '../model/visualBlocks';
import type { PagePreview, PreviewError } from '../services/pdfVectorPreview';
import type { OmiBlock } from '../types/omi';
import '../styles/pdf-vector-import.css';

interface Props {
  file: File;
  saving: boolean;
  failed: boolean;
  labels: { own: string; source: string };
  onCancel: () => void;
  onInsert: (draft: { block: OmiBlock; source: string; selfAuthoredExternal: boolean }, current: () => boolean) => Promise<void>;
}

export function PdfVectorImportDialog({ file, labels, onCancel, onInsert, saving, failed }: Props) {
  const { locale } = useTranslation();
  const copy = getPdfVectorCopy(locale);
  const dialog = useRef<HTMLDialogElement>(null);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState('1');
  const [outlines, setOutlines] = useState(true);
  const [result, setResult] = useState<PagePreview>();
  const [error, setError] = useState<PreviewError>();
  const [accepted, setAccepted] = useState(false);
  const [own, setOwn] = useState(false);
  const [citation, setCitation] = useState<string>();
  const number = Number(page);
  const valid = Number.isInteger(number) && number >= 1 && number <= (count || 1);
  const part = `${copy.page} ${number}`;
  const source = citation ?? prefillExternalSource(file.name, part);
  const warn = !!result && (result.differs || result.warnings.length > 0);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { element.close(); };
  }, []);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = setTimeout(() => { controller.abort(); setError('timeout'); }, 30_000);
    const start = setTimeout(async () => {
      try {
        const { previewPdfVectors } = await import('../services/pdfVectorPreview');
        const preview = await previewPdfVectors(file, number, outlines, signal, setCount);
        if (!signal.aborted) setResult(preview);
      } catch (reason) {
        if (!signal.aborted) setError(reason instanceof Error && 'reason' in reason ? reason.reason as PreviewError : 'invalid');
      } finally { clearTimeout(timeout); }
    }, 140);
    return () => { clearTimeout(start); clearTimeout(timeout); controller.abort(); };
  }, [file, number, outlines, valid]);

  function select(value: string, include = outlines) {
    if (Number(value) !== number || include !== outlines) {
      setResult(undefined);
      setAccepted(false);
      setError(undefined);
    }
    setPage(value);
    setOutlines(include);
  }

  const ready = valid && result?.src && (!warn || accepted) && (own || source.trim()) && !saving;
  async function insert() {
    if (!ready || !result) return;
    const block = createImageBlock({
      src: result.src, mediaType: 'image/svg+xml', fileName: `figure-${number}.svg`,
      alt: `${copy.result} · ${part}`, width: result.width, height: result.height,
      provenance: { sourceFormat: 'pdf', sourcePart: part, importedAt: new Date().toISOString() },
    });
    await onInsert({ block, source, selfAuthoredExternal: own }, () => !!dialog.current?.open);
  }

  return (
    <dialog ref={dialog} className="omi-pdf-import" aria-label={copy.title} onCancel={onCancel}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
      <header><FileInput size={20} aria-hidden="true" /><h3>{copy.title}</h3><span>{file.name}</span></header>
      <section>
        <div className="omi-pdf-controls">
          <button type="button" aria-label={copy.previous} disabled={saving || !valid || number <= 1} onClick={() => select(String(number - 1))}><ChevronLeft size={16} /></button>
          <label>{copy.page}<input type="number" value={page} min={1} max={count || 1} disabled={!count || saving}
            onChange={event => select(event.target.value)} aria-invalid={!valid} /></label>
          <span>/ {count || '…'}</span>
          <button type="button" aria-label={copy.next} disabled={saving || !valid || number >= count} onClick={() => select(String(number + 1))}><ChevronRight size={16} /></button>
          <label><input type="checkbox" checked={outlines} disabled={saving} onChange={event => select(page, event.target.checked)} />{copy.outlines}</label>
        </div>
        {valid && !result && !error && <p role="status">{copy.loading}</p>}
        {result && <>
          <div className="omi-pdf-comparison">
            <figure><figcaption>{copy.original}</figcaption><img alt={copy.original} src={result.original} /></figure>
            <figure><figcaption>{copy.result}</figcaption>{result.src ? <img alt={copy.result} src={result.src} /> : <p>{result.blank ? copy.blank : copy.empty}</p>}</figure>
          </div>
          <strong role="status">{copy.paths} {result.paths} · {copy.glyphs} {result.glyphs}</strong>
          {warn && <div className="omi-pdf-differences">
            <p>{[...result.warnings.map(key => copy[key]), result.differs ? copy.differs : ''].join(' ')}</p>
            {result.src && <label><input type="checkbox" checked={accepted} disabled={saving} onChange={event => setAccepted(event.target.checked)} />{copy.acknowledge}</label>}
          </div>}
          {result.src && <>
            <p>{copy.notice}</p>
            <label><input type="checkbox" checked={own} disabled={saving} onChange={event => setOwn(event.target.checked)} />{labels.own}</label>
            {!own && <label>{labels.source}<input type="text" required value={source} disabled={saving} onChange={event => setCitation(event.target.value)} /></label>}
          </>}
        </>}
        {error && <p role="alert">{copy[error]}</p>}
        {failed && <p role="alert">{copy.failed}</p>}
      </section>
      <footer>
        <button type="button" onClick={onCancel}>{copy.cancel}</button>
        <button className="omi-pdf-accept" type="button" disabled={!ready} onClick={insert}>{copy.insert}</button>
      </footer>
    </dialog>
  );
}
