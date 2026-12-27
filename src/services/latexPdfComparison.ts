import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { comparePixels, compareText, texTokens } from '../editor/latexComparison';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
type Page = pdfjs.PDFPageProxy;
type Difference = { page: number; resized: boolean; missing: boolean; changed: number; total: number; textChanged: boolean };
const maxBytes = 32 * 1024 * 1024;

async function paint(page: Page, width: number, height: number, scale: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false })!;
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  const task = page.render({ canvas, canvasContext: context, viewport: page.getViewport({ scale }),
    annotationMode: pdfjs.AnnotationMode.DISABLE });
  const abort = () => task.cancel();
  signal.addEventListener('abort', abort, { once: true });
  try {
    await task.promise;
    signal.throwIfAborted();
    return context.getImageData(0, 0, width, height).data;
  } finally {
    signal.removeEventListener('abort', abort);
    canvas.width = canvas.height = 0;
  }
}

/** Rasterize one page pair at a time. Never load a URL, follow PDF links,
 * save extracted manuscript text or retain a collection of page bitmaps. */
export async function compareLatexPdfs(original: Blob, studio: Blob, cancel: AbortSignal,
  progress: (page: number, count: number) => void, preview?: number) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(120000)]);
  const tasks: pdfjs.PDFDocumentLoadingTask[] = [];
  const stop = () => { for (const task of tasks.splice(0)) void task.destroy().catch(() => {}); };
  signal.throwIfAborted();
  signal.addEventListener('abort', stop, { once: true });
  async function load(pdf: Blob) {
    if (!pdf.size || pdf.size > maxBytes || await pdf.slice(0, 5).text() !== '%PDF-') throw Error('PDF size or signature');
    const data = new Uint8Array(await pdf.arrayBuffer());
    signal.throwIfAborted();
    const task = pdfjs.getDocument({ data, disableAutoFetch: true, disableWorkerRendering: true, enableXfa: false, useWorkerFetch: false,
      useWasm: false, stopAtErrors: true, maxImageSize: 16000000 });
    tasks.push(task);
    const doc = await task.promise;
    if (doc.numPages < 1 || doc.numPages > 200) throw Error('page limit');
    return doc;
  }
  let remaining = 4 * 1024 * 1024;
  async function read(page: Page | undefined, all: string[]) {
    if (!page) return [];
    const content = await page.getTextContent();
    const text = content.items.map(item => 'str' in item ? item.str : '').join(' ');
    if ((remaining -= text.length) < 0) throw Error('text budget');
    const tokens = texTokens(text);
    if (all.length + tokens.length > 250000) throw Error('token budget');
    for (const word of tokens) all.push(word);
    return tokens;
  }
  try {
    const a = await load(original), b = await load(studio);
    const count = Math.max(a.numPages, b.numPages);
    if (preview && (!Number.isInteger(preview) || preview < 1 || preview > count)) throw Error('page');
    const left: string[] = [], right: string[] = [], pages: Difference[] = [];
    let image: { page: number; data: ImageData } | undefined;
    for (let i = preview ?? 1; i <= (preview ?? count); i++) {
      signal.throwIfAborted();
      progress(i, count);
      const p = i <= a.numPages ? await a.getPage(i) : undefined;
      const q = i <= b.numPages ? await b.getPage(i) : undefined;
      try {
        const first = await read(p, left), second = await read(q, right);
        const textChanged = first.length !== second.length || first.some((word, j) => word !== second[j]);
        if (!p || !q) {
          pages.push({ page: i, resized: false, missing: true, changed: 0, total: 0, textChanged });
          continue;
        }
        const u = p.getViewport({ scale: 1 }), v = q.getViewport({ scale: 1 });
        if (![u.width, u.height, v.width, v.height].every(n => Number.isFinite(n) && n > 0 && n <= 14400)) throw Error('dimensions');
        const resized = Math.abs(u.width - v.width) > 0.5 || Math.abs(u.height - v.height) > 0.5;
        const w = Math.max(u.width, v.width), h = Math.max(u.height, v.height);
        const scale = Math.min(640 / w, 840 / h);
        const width = Math.ceil(w * scale), height = Math.ceil(h * scale);
        const { changed, total, overlay } = comparePixels(await paint(p, width, height, scale, signal),
          await paint(q, width, height, scale, signal));
        if (changed || resized || textChanged) {
          pages.push({ page: i, resized, missing: false, changed, total, textChanged });
          if (!image) image = { page: i, data: new ImageData(overlay, width, height) };
        }
      } finally { p?.cleanup(); q?.cleanup(); }
    }
    signal.throwIfAborted();
    return { pages, image, originalPages: a.numPages, studioPages: b.numPages, text: compareText(left, right) };
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
