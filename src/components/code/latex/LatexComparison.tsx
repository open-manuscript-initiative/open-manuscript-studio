import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { publicationProvenanceBudget } from '../../../services/publicationProvenanceBudget';
import { useStudioStore } from '../../../app/useStudioStore';
import { latexReviewCopy } from '../../../i18n/latexReview';
import { assembleLatex } from '../../../editor/latexFiles';
import type { Projection } from '../../../editor/latexManuscript';
import { exportLatexPackage, originalFiles, projectMain } from '../../../editor/latexSource';
import type { compareLatexPdfs } from '../../../services/latexPdfComparison';
import type { Pairing } from '../runtime/toolchain';
import { LatexRuntime } from './LatexResources';

type Comparison = Awaited<ReturnType<typeof compareLatexPdfs>>;
type Inputs = { original: Blob; studio: Blob };

function Report({ result, lang, choose }: { result: Comparison; lang: string; choose: (n: number) => void }) {
  const copy = latexReviewCopy(lang);
  const { text, image, pages } = result;
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (canvas.current && image) canvas.current.getContext('2d')?.putImageData(image.data, 0, 0);
  }, [image]);
  return <section aria-label={copy.diff}>
    <p>{copy.original} · {result.originalPages} · {copy.studio} · {result.studioPages}</p>
    <p>{copy.words} · {text.original} / {text.studio}</p>
    {(!text.original || !text.studio) && <p>{copy.text}</p>}
    {text.reordered && <p>{copy.order}</p>}
    <div>{copy.missing} · {text.missing.count} <del>{text.missing.sample.join(' ')}</del></div>
    <div>{copy.extra} · {text.extra.count} <ins>{text.extra.sample.join(' ')}</ins></div>
    <strong>{copy.diff} · {pages.length}</strong>
    {!pages.length && !text.missing.count && !text.extra.count && !text.reordered && !!text.original && <p>{copy.same}</p>}
    <ol>{pages.map(page => <li key={page.page}>
      <button type="button" disabled={page.missing} aria-pressed={page.page === image?.page} onClick={() => choose(page.page)}>
        {page.page} · {page.missing ? copy.absent : copy.pixels + ' ' + page.changed + ' (' + (page.changed * 100 / page.total).toFixed(2) + '%)'}
        {page.resized && ' · ' + copy.size}{page.textChanged && ' · Aa'}
      </button>
    </li>)}</ol>
    {image && <figure><figcaption>{copy.diff} · {image.page}</figcaption>
      <canvas ref={canvas} width={image.data.width} height={image.data.height} aria-label={copy.diff + ' ' + image.page} />
    </figure>}
  </section>;
}

function ComparePair({ original, studio, lang }: Inputs & { lang: string }) {
  const copy = latexReviewCopy(lang);
  const [page, choose] = useState<number>();
  const [report, setReport] = useState<Comparison>();
  const [error, fail] = useState(false);
  const [progress, update] = useState('');
  useEffect(() => {
    const work = new AbortController();
    const { signal } = work;
    fail(false);
    update('…');
    void import('../../../services/latexPdfComparison').then(({ compareLatexPdfs }) =>
      compareLatexPdfs(original, studio, signal, (n, count) => update(n + ' / ' + count), page)
    ).then(result => {
      if (!signal.aborted) {
        setReport(previous => page && previous ? { ...previous, image: result.image } : result);
        update('');
      }
    }).catch(() => { if (!signal.aborted) { fail(true); update(''); } });
    return () => work.abort();
  }, [original, studio, page]);
  return <>
    {progress && <p role="status">{copy.running} · {progress}</p>}
    {error && <p role="alert">{copy.failed}</p>}
    {report && <Report result={report} lang={lang} choose={choose} />}
  </>;
}

export function LatexComparison({ base, index, lang, current, pairing, pair }: {
  base: Projection; index: number; lang: string; current: () => boolean;
  pairing?: Pairing; pair: (value?: Pairing) => void;
}) {
  const copy = latexReviewCopy(lang);
  const sources = useMemo(() => {
    try {
      const main = projectMain(base, index);
      if (!main) return { main: 'main.tex', files: originalFiles(base, index), assets: [], used: ['main.tex'] };
      const stored = exportLatexPackage(base, index, true);
      return { main, ...stored, used: assembleLatex(stored.files, main).used };
    } catch { return; }
  }, [base, index]);
  const [original, setOriginal] = useState<Blob>();
  const [compiled, setCompiled] = useState<Blob>();
  const [studio, setStudio] = useState<Blob>();
  const file = useRef<HTMLInputElement>(null);
  const title = useStudioStore(state => state.manuscript.title.trim());
  const [rendering, setRendering] = useState(false);
  const [failed, fail] = useState(false);
  const work = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => work.current?.abort(), []);
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }); }, []);
  async function render() {
    if (!title || !current() || work.current || !window.confirm(copy.consent)) return;
    const controller = new AbortController();
    const signal = controller.signal;
    work.current = controller;
    setRendering(true); setStudio(undefined); fail(false);
    if (file.current) file.current.value = '';
    try {
      publicationProvenanceBudget.assertAvailable();
      const manuscript = useStudioStore.getState().manuscript;
      const [{ capturePublicationProcessor }, { buildPdfArtifactDocument, pdfFileName }, { renderPdfArtifact }] =
        await Promise.all([import('../../../services/publicationProcessor'), import('../../../services/exportPdf'),
          import('../../../services/vivliostylePdfApi')]);
      const processor = await capturePublicationProcessor(signal);
      function check() {
        signal.throwIfAborted();
        processor.assertCurrent();
        if (!current() || useStudioStore.getState().manuscript !== manuscript) throw Error('stale');
      }
      check();
      const html = await buildPdfArtifactDocument(manuscript);
      check();
      const pdf = await renderPdfArtifact(html, pdfFileName(manuscript, 'print'), signal, processor);
      check();
      setStudio(pdf.blob);
    } catch { if (!signal.aborted) fail(true); }
    finally { work.current = null; setRendering(false); }
  }
  const left = original ?? compiled;
  // A new pair must never show the prior pair's metrics or selected page.
  const key = useMemo(() => left && studio ? crypto.randomUUID() : '', [left, studio]);
  return <section className="tex-compare" ref={ref} aria-label={copy.compareAgain}>
    <strong>{copy.compare}</strong><p>{copy.choose}</p>
    <label>{copy.original} <input type="file" accept=".pdf,application/pdf"
      onChange={e => setOriginal(e.target.files?.[0])} /></label>
    {sources && !original && <LatexRuntime input={sources} pairing={pairing} pair={pair} lang={lang}
      disabled={false} compileOnly={setCompiled} />}
    <label>{copy.studio} <input type="file" accept=".pdf,application/pdf" ref={file} disabled={rendering}
      onChange={e => { setStudio(e.target.files?.[0]); fail(false); }} /></label>
    {rendering ? <button type="button" onClick={() => work.current?.abort()}>{copy.stop}</button> :
      <button type="button" disabled={!title} onClick={() => void render()}>{copy.render}</button>}
    {!title && <p>{copy.titleRequired}</p>}
    {failed && <p role="alert">{copy.failed}</p>}
    <p>{copy.limits}</p>
    {left && studio && <ComparePair key={key} original={left} studio={studio} lang={lang} />}
  </section>;
}
