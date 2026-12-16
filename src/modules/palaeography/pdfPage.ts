import { sha256HexSync } from '../../model/stateDigest';

export const PDF_MAX_BYTES = 256 * 1024 * 1024;
export const PDF_MAX_PAGES = 100_000;
export interface PdfRef { sha256: string; number: number; count: number }

// Keep the page key independent of the browser's PNG encoding, filename
// and editable shelfmark. Two identical scans in a volume are distinct leaves.
export function pdfPageId(ref: PdfRef) {
  return sha256HexSync(new TextEncoder().encode('omi-palaeography-pdf/1:' + ref.sha256 + ':' + ref.number));
}

export function sourceLabel(page: { source: string; pdf?: PdfRef }) {
  return page.pdf ? page.source + ' · PDF ' + page.pdf.number + '/' + page.pdf.count : page.source;
}

export function pdfCandidate(file: Pick<File, 'type' | 'name'>) {
  return file.type.toLowerCase() === 'application/pdf' || /\.pdf$/i.test(file.name);
}

// PDF.js returns the rotated crop box in points at scale 1. Bound both
// canvas axes and area so the lossless working image fits the scan budget.
export function pdfScale(width: number, height: number, preview = false) {
  if (![width, height].every(n => Number.isFinite(n) && n > 0) || Math.max(width, height) / Math.min(width, height) > 100)
    throw new RangeError('Invalid PDF page dimensions');
  const scale = Math.min(300 / 72, (preview ? 1000 : 4096) / Math.max(width, height),
    Math.sqrt((preview ? 900_000 : 8_000_000) / (width * height)));
  if (!Number.isFinite(scale) || scale <= 0 || Math.min(width, height) * scale < 2)
    throw new RangeError('Unsupported PDF page dimensions');
  return scale;
}

export type PdfError = 'pdfSize' | 'pdfLocked' | 'pdfInvalid' | 'pdfRender' | 'pdfTimeout' | 'mismatch' | 'pdfLimit';
export class PdfFailure extends Error {
  readonly code: PdfError;
  constructor(code: PdfError) { super(code); this.code = code; }
}
