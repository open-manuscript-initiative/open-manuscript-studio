import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import bilevelUrl from 'pdfjs-dist/wasm/jbig2.wasm?url';
import jpeg2000Url from 'pdfjs-dist/wasm/openjpeg.wasm?url';
import { sha256Hex } from '../../model/assets';
import { IMAGE_EDIT_MAX_SOURCE_BYTES } from '../../model/imageEditing';
import { PDF_MAX_BYTES, PDF_MAX_PAGES, PdfFailure, pdfScale, type PdfRef } from './pdfPage';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// Scanned archives often use CCITT Group 4, JBIG2 or JPEG 2000. Resolve
// just those PDF.js decoders from the installed bundle, never a document URL.
class ArchiveCodecs {
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    const url = filename === 'jbig2.wasm' ? bilevelUrl : filename === 'openjpeg.wasm' ? jpeg2000Url : undefined;
    if (kind !== 'wasmUrl' || !url) throw new Error('Unsupported PDF resource');
    const result = await fetch(url, { redirect: 'error' });
    if (!result.ok) throw new Error('Unavailable PDF decoder');
    return new Uint8Array(await result.arrayBuffer());
  }
}

export type PdfSource = Awaited<ReturnType<typeof openPdf>>;

// A single local decoder lives until the source is replaced or the workspace
// closes. Only the requested page is rendered. Never resolve a remote URL.
export async function openPdf(file: File, parent: AbortSignal, expected?: PdfRef) {
  parent.throwIfAborted();
  if (file.size > PDF_MAX_BYTES) throw new PdfFailure('pdfSize');
  if (!(await file.slice(0, 1024).text()).includes('%PDF-')) throw new PdfFailure('pdfInvalid');
  const data = new Uint8Array(await file.arrayBuffer());
  parent.throwIfAborted();
  const sha256 = await sha256Hex(data);
  parent.throwIfAborted();
  if (expected && sha256 !== expected.sha256) throw new PdfFailure('mismatch');
  const task = pdfjs.getDocument({
    data, disableWorkerRendering: true, stopAtErrors: true, enableXfa: false,
    disableFontFace: true, useWorkerFetch: false, useSystemFonts: false, useWasm: true,
    BinaryDataFactory: ArchiveCodecs,
    maxImageSize: 64_000_000, canvasMaxAreaInBytes: 64_000_000,
  });
  const lifetime = new AbortController();
  const loading = AbortSignal.any([parent, AbortSignal.timeout(45_000)]);
  function dispose() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    void task.destroy().catch(() => undefined);
  }
  loading.addEventListener('abort', dispose, { once: true });
  let doc: pdfjs.PDFDocumentProxy;
  try {
    doc = await task.promise;
    const permissions = await doc.getPermissions();
    loading.throwIfAborted();
    if (permissions && !permissions.has(pdfjs.PermissionFlag.COPY)) throw new PdfFailure('pdfLocked');
    if (!doc.numPages || doc.numPages > PDF_MAX_PAGES) throw new PdfFailure('pdfLimit');
    if (expected && doc.numPages !== expected.count) throw new PdfFailure('mismatch');
  } catch (e) {
    dispose();
    if (loading.aborted) throw new PdfFailure('pdfTimeout');
    if (e instanceof PdfFailure) throw e;
    throw new PdfFailure(e instanceof Error && e.name === 'PasswordException' ? 'pdfLocked' : 'pdfInvalid');
  } finally { loading.removeEventListener('abort', dispose); }

  async function rasterize<T>(number: number, preview: boolean, parent: AbortSignal,
    consume: (canvas: HTMLCanvasElement) => Promise<T>) {
    const signal = AbortSignal.any([parent, lifetime.signal, AbortSignal.timeout(45_000)]);
    signal.throwIfAborted();
    if (!Number.isInteger(number) || number < 1 || number > doc.numPages) throw new PdfFailure('pdfRender');
    const canvas = document.createElement('canvas');
    let page: pdfjs.PDFPageProxy | undefined;
    let painting: pdfjs.RenderTask | undefined;
    const cancel = () => painting?.cancel();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      page = await doc.getPage(number);
      signal.throwIfAborted();
      const bounds = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: pdfScale(bounds.width, bounds.height, preview) });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      painting = page.render({ canvas, viewport, background: '#fff', annotationMode: pdfjs.AnnotationMode.DISABLE });
      await painting.promise;
      signal.throwIfAborted();
      const result = await consume(canvas);
      signal.throwIfAborted();
      return result;
    } catch {
      throw new PdfFailure(signal.aborted ? 'pdfTimeout' : 'pdfRender');
    } finally {
      signal.removeEventListener('abort', cancel);
      canvas.width = canvas.height = 0;
      page?.cleanup();
    }
  }
  function render(number: number, preview: boolean, parent: AbortSignal) {
    return rasterize(number, preview, parent, async canvas => {
      const blob = await new Promise<Blob | null>(resolve => { canvas.toBlob(resolve, 'image/png'); });
      if (!blob || blob.size > IMAGE_EDIT_MAX_SOURCE_BYTES) throw new PdfFailure('pdfRender');
      return new File([blob], 'pdf-page-' + number + '.png', { type: 'image/png' });
    });
  }
  return { name: file.name.trim().slice(0, 512) || 'archive.pdf', count: doc.numPages, sha256, render, rasterize, dispose };
}
