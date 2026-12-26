import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { extractPdfVectors } from './pdfVectorImport';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type PagePreview = Awaited<ReturnType<typeof previewPdfVectors>>;
export type PreviewError = 'size' | 'locked' | 'invalid' | 'complex' | 'timeout';

export class PreviewFailure extends Error {
  readonly reason: PreviewError;
  constructor(reason: PreviewError) {
    super(reason);
    this.reason = reason;
  }
}

// A preview comparison catches unexpected losses (e.g. changes in the PDF.js
// operator list). It is only a warning heuristic, never proof of fidelity.
async function compare(canvas: HTMLCanvasElement, src: string) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d')!;
  const before = ctx.getImageData(0, 0, width, height).data;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const after = ctx.getImageData(0, 0, width, height).data;
  let changed = 0, originalInk = false, svgInk = false;
  for (let i = 0; i < before.length; i += 4) {
    if (Math.min(before[i], before[i + 1], before[i + 2]) < 250) originalInk = true;
    if (Math.min(after[i], after[i + 1], after[i + 2]) < 250) svgInk = true;
    if (Math.max(Math.abs(before[i] - after[i]), Math.abs(before[i + 1] - after[i + 1]),
      Math.abs(before[i + 2] - after[i + 2])) > 64) changed++;
  }
  return { differs: changed > Math.max(12, width * height * 0.002), blank: originalInk && !svgInk };
}

// Each selection owns its decoder. Reopening at a new page drops both cached
// image data and previously consumed font paths, even after a failed render.
export async function previewPdfVectors(file: File, number: number, outlines: boolean, signal: AbortSignal,
  onCount: (count: number) => void, allowRaster = false) {
  signal.throwIfAborted();
  if (file.size > 32 * 1024 * 1024) throw new PreviewFailure('size');
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  if (!new TextDecoder().decode(data.subarray(0, 1024)).includes('%PDF-')) throw new PreviewFailure('invalid');
  const task = pdfjs.getDocument({
    data, disableWorkerRendering: true, stopAtErrors: true, enableXfa: false,
    disableFontFace: true, useWorkerFetch: false, useSystemFonts: false, useWasm: false,
    maxImageSize: 16_000_000, canvasMaxAreaInBytes: 32_000_000,
  });
  let render: pdfjs.RenderTask | undefined;
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    render?.cancel();
    void task.destroy().catch(() => undefined);
  }
  signal.addEventListener('abort', dispose, { once: true });
  try {
    const doc = await task.promise;
    const permissions = await doc.getPermissions();
    signal.throwIfAborted();
    if (permissions && !permissions.has(pdfjs.PermissionFlag.COPY)) throw new PreviewFailure('locked');
    onCount(doc.numPages);
    const page = await doc.getPage(number);
    signal.throwIfAborted();
    const result = await extractPdfVectors(page, outlines, signal).catch(() => {
      if (!allowRaster) throw new PreviewFailure('complex');
      const { width, height } = page.getViewport({ scale: 96 / 72 });
      return { width, height, svg: '', glyphs: 0, paths: 0, warnings: [] };
    });
    signal.throwIfAborted();
    const viewport = page.getViewport({ scale: (96 / 72) * (allowRaster ? 2048 : 1024) / Math.max(result.width, result.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    // Claim an alpha surface first. PDF.js otherwise requests an opaque
    // context, which turns transparent page margins black.
    if (allowRaster) canvas.getContext('2d', { alpha: true });
    render = page.render({ canvas, viewport, ...(allowRaster && { background: 'rgba(0,0,0,0)' }), annotationMode: pdfjs.AnnotationMode.DISABLE });
    await render.promise;
    signal.throwIfAborted();
    const original = canvas.toDataURL('image/png');
    if (allowRaster) {
      const ctx = canvas.getContext('2d')!;
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
    }
    // Generated paths contain only ASCII commands, numeric data and safe IDs.
    const src = result.svg ? `data:image/svg+xml;base64,${btoa(result.svg)}` : '';
    const { differs, blank } = src ? await compare(canvas, src) : { differs: false, blank: false };
    return { original, src: blank ? '' : src, differs, blank, paths: result.paths, glyphs: result.glyphs, warnings: result.warnings,
      width: result.width, height: result.height };
  } catch (error) {
    if (error instanceof PreviewFailure) throw error;
    if (error instanceof Error && error.name === 'PasswordException') throw new PreviewFailure('locked');
    throw new PreviewFailure('invalid');
  } finally {
    signal.removeEventListener('abort', dispose);
    dispose();
  }
}

/** Standalone figure exports must be one sheet. Only decode the page tree
 * and visible dimensions, never rasterize or extract the PDF contents. */
export async function artworkPageSize(pdf: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const data = new Uint8Array(await pdf.arrayBuffer());
  signal.throwIfAborted();
  const task = pdfjs.getDocument({ data, disableWorkerRendering: true, stopAtErrors: true, enableXfa: false,
    disableFontFace: true, useWorkerFetch: false, useSystemFonts: false, useWasm: false });
  const dispose = () => { void task.destroy().catch(() => undefined); };
  const cancel = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  cancel.addEventListener('abort', dispose, { once: true });
  try {
    const doc = await task.promise;
    if (doc.numPages !== 1) return;
    const page = await doc.getPage(1);
    cancel.throwIfAborted();
    const { width, height } = page.getViewport({ scale: 25.4 / 72 });
    return { width, height };
  } finally {
    cancel.removeEventListener('abort', dispose);
    if (!cancel.aborted) dispose();
  }
}
