import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export default function LatexPdf({ pdf, page, select, error }: {
  pdf: Blob; page: number; select: (n: number) => void; error: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [doc, loaded] = useState<pdfjs.PDFDocumentProxy>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    let stale = false, task: pdfjs.PDFDocumentLoadingTask | undefined;
    void pdf.arrayBuffer().then(buffer => {
      if (stale) return;
      task = pdfjs.getDocument({ data: new Uint8Array(buffer), disableAutoFetch: true, disableFontFace: true,
        useWorkerFetch: false, maxImageSize: 16000000, useWasm: false });
      return task.promise.then(value => { if (!stale) loaded(value); });
    }).catch(() => { if (!stale) fail(true); });
    return () => { stale = true; void task?.destroy(); };
  }, [pdf]);
  useEffect(() => {
    if (!doc) return;
    let stale = false, task: pdfjs.RenderTask | undefined;
    void doc.getPage(page).then(item => {
      if (stale || !ref.current) return;
      const canvas = ref.current;
      const size = item.getViewport({ scale: 1 });
      const viewport = item.getViewport({ scale: Math.min(1400 / size.width, 2000 / size.height) });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      task = item.render({ canvas, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE });
      return task.promise;
    }).catch(() => { if (!stale) fail(true); });
    return () => { stale = true; task?.cancel(); };
  }, [doc, page]);
  return failed ? <p role="alert">{error}</p> : <>
    {doc && <div>
      <button type="button" disabled={page <= 1} onClick={() => select(page - 1)}>‹</button>
      {page} / {doc.numPages}
      <button type="button" disabled={page >= doc.numPages} onClick={() => select(page + 1)}>›</button>
    </div>}
    <canvas ref={ref} style={{ width: '100%', height: 'auto', display: 'block' }} />
  </>;
}
