import { DEFAULT_IMAGE_EDITS } from '../../model/imageEditing';
import { imageEditingRenderPlan, paintImageEditingCanvas } from '../../services/imageEditingWorkerProtocol';
import { EDGE } from './matching';
import { orientedSize, rotatedCanvas, toView } from './orientation';
import { mapBox, type Box, type Project } from './model';
import { knownLeaf, scanRange, type PdfReport } from './pdfMatches';
import { pdfPageId } from './pdfPage';
import type { PdfSource } from './pdfSource';
import { prepareInk, searchReading } from './recognition';

// Keep small local crops, never a set of full-page canvases or source files.
function thumbnail(image: HTMLCanvasElement, b: Box) {
  const scale = Math.min(160 / b.width, 64 / b.height, 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(b.width * scale));
  canvas.height = Math.max(1, Math.round(b.height * scale));
  try {
    canvas.getContext('2d')!.drawImage(image, b.x, b.y, b.width, b.height, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', .88);
  } finally { canvas.width = canvas.height = 0; }
}

export function searchVolume(source: PdfSource, project: Project, report: PdfReport, signal: AbortSignal,
  progress: (report: PdfReport) => void) {
  if (report.sha256 !== source.sha256 || report.count !== source.count) throw new Error('Different PDF');
  return scanRange(report, signal, async ref => {
    // Use the ordinary reading desk's scale and resampling without encoding,
    // hashing and decoding a full-page PNG just to search it.
    const canvas = document.createElement('canvas');
    let display = canvas;
    try {
      const size = await source.rasterize(ref.number, false, signal, async image => {
        const plan = imageEditingRenderPlan(image.width, image.height, DEFAULT_IMAGE_EDITS, EDGE);
        canvas.width = plan.width; canvas.height = plan.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        await paintImageEditingCanvas(ctx, image, DEFAULT_IMAGE_EDITS, plan);
        return { width: image.width, height: image.height };
      });
      signal.throwIfAborted();
      const page = knownLeaf(project, ref, size) ?? {
        ...size, name: source.name, source: source.name, sha256: pdfPageId(ref), pdf: ref,
      };
      const angle = page.rotation ?? 0;
      display = rotatedCanvas(canvas, angle);
      const ink = await prepareInk({ canvas: display, width: display.width, height: display.height }, report.contrast, signal);
      const hits = await searchReading(project, page, ink, report.key, report.samples, signal);
      signal.throwIfAborted();
      return hits.map(hit => ({ ...hit, ref, size,
        preview: thumbnail(display, mapBox(toView(hit.box, size, angle), orientedSize(size, angle), ink)) }));
    } finally {
      if (display !== canvas) display.width = display.height = 0;
      canvas.width = canvas.height = 0;
    }
  }, progress);
}
