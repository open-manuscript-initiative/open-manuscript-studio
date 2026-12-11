import { capturePublicationProcessor, type PublicationProcessorSession } from './publicationProcessor';
import { validationSha256 } from './validationResponse';

const MAX_PDF_BYTES = 96 * 1024 * 1024;
const MAX_PAGE_EVIDENCE_BYTES = 16 * 1024 * 1024;
export const MAX_ISSUE_BATCH_RANGES = 8;
const BATCH_MEDIA = 'application/vnd.omi.issue-pdf-slices';
const BATCH_HEADER_BYTES = 48;
const BATCH_ENTRY_BYTES = 44;
const MAX_BATCH_BYTES = MAX_PDF_BYTES + BATCH_HEADER_BYTES + MAX_ISSUE_BATCH_RANGES * BATCH_ENTRY_BYTES;
type PdfRange = { firstPage: number; lastPage: number };


async function checkPdf(blob: Blob): Promise<void> {
  if (blob.size < 5 || blob.size > MAX_PDF_BYTES || await blob.slice(0, 5).text() !== '%PDF-') {
    throw new Error('Invalid PDF bytes or size.');
  }
}

async function readPdf(response: Response): Promise<Blob> {
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf' ||
      Number(response.headers.get('content-length')) > MAX_PDF_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw new Error('The processor returned an invalid PDF response.');
  }
  const artifact = await response.blob();
  await checkPdf(artifact);
  return artifact;
}


export interface VivliostylePdfRenderResult {
  blob: Blob;
  renderer: string;
  rendererVersion: string;
}

export async function renderPdfArtifact(
  html: string,
  fileName: string,
  signal?: AbortSignal,
  session?: PublicationProcessorSession,
): Promise<VivliostylePdfRenderResult> {
  const processor = session ?? await capturePublicationProcessor(signal);
  const response = await processor.post('/render/pdf', 'application/json', 'application/pdf', JSON.stringify({ html, fileName }), signal);

  if (!response.ok) {
    throw await pdfRenderError(response);
  }

  const blob = await readPdf(response);
  signal?.throwIfAborted();
  processor.assertCurrent();
  return {
    blob,
    renderer: response.headers.get('x-omi-pdf-renderer') ?? 'vivliostyle-cli',
    rendererVersion:
      response.headers.get('x-omi-pdf-renderer-version') ?? 'unknown',
  };
}

async function pdfRenderError(response: Response): Promise<Error> {
  try {
    const payload = await response.json() as {
      error?: { message?: string };
    };
    if (payload.error?.message) return new Error(payload.error.message);
  } catch {
    // Use the stable fallback below.
  }
  return new Error(`PDF rendering failed with HTTP ${response.status}.`);
}


/** Copy physical pages of an already rendered issue; never re-render the study. */
export async function sliceRenderedIssuePdf(
  pdf: Blob, firstPage: number, lastPage: number, session?: PublicationProcessorSession,
): Promise<Blob> {
  if (!Number.isSafeInteger(firstPage) || !Number.isSafeInteger(lastPage) ||
      firstPage < 1 || lastPage < firstPage || lastPage > 2000) throw new Error('Invalid rendered issue or physical page range.');
  await checkPdf(pdf);
  const processor = session ?? await capturePublicationProcessor();
  const query = new URLSearchParams({ firstPage: String(firstPage), lastPage: String(lastPage) });
  const response = await processor.post('/slice/pdf?' + query, 'application/pdf', 'application/pdf', pdf);
  if (!response.ok) throw await pdfRenderError(response);
  const artifact = await readPdf(response);
  processor.assertCurrent();
  return artifact;
}


function assertBatchRanges(ranges: readonly PdfRange[], pageCount: number, parentSha256: string): void {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > 2000 ||
      !/^[0-9a-f]{64}$/.test(parentSha256) || ranges.length < 2 || ranges.length > MAX_ISSUE_BATCH_RANGES) {
    throw new Error('Invalid local PDF batch metadata.');
  }
  let previous = 0;
  for (const range of ranges) {
    if (!Number.isSafeInteger(range.firstPage) || !Number.isSafeInteger(range.lastPage) ||
        range.firstPage <= previous || range.lastPage < range.firstPage || range.lastPage > pageCount) {
      throw new Error('Invalid local PDF batch range.');
    }
    previous = range.lastPage;
  }
}

async function readBoundedBatch(response: Response): Promise<Blob> {
  if (!response.body ||
      response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== BATCH_MEDIA ||
      Number(response.headers.get('content-length')) > MAX_BATCH_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Invalid local PDF batch response.');
  }
  const reader = response.body.getReader();
  const parts: BlobPart[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BATCH_BYTES) throw new Error('Local PDF batch response exceeds limit.');
      // Copy only this chunk; BlobPart requires an ArrayBuffer-backed view.
      parts.push(new Uint8Array(value));
    }
    return new Blob(parts, { type: BATCH_MEDIA });
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
}

/** Validate the entire batch before returning any result. Digests bind the
 * returned bytes and exact ordered ranges, not independent PDF conformance.
 */
export async function decodeLocalIssuePdfBatch(blob: Blob, ranges: readonly PdfRange[],
    pageCount: number, parentSha256: string): Promise<Blob[]> {
  assertBatchRanges(ranges, pageCount, parentSha256);
  const headerSize = BATCH_HEADER_BYTES + ranges.length * BATCH_ENTRY_BYTES;
  if (blob.size < headerSize || blob.size > MAX_BATCH_BYTES) throw new Error('Invalid local PDF batch length.');
  const header = new Uint8Array(await blob.slice(0, headerSize).arrayBuffer());
  const view = new DataView(header.buffer);
  if (new TextDecoder().decode(header.subarray(0, 8)) !== 'OMISLICE' ||
      view.getUint32(8) !== ranges.length || view.getUint32(12) !== pageCount ||
      hex(header.subarray(16, 48)) !== parentSha256) throw new Error('Local PDF batch identity mismatch.');
  let offset = headerSize;
  let total = 0;
  const results: Blob[] = [];
  for (const [index, range] of ranges.entries()) {
    const entry = BATCH_HEADER_BYTES + index * BATCH_ENTRY_BYTES;
    const length = view.getUint32(entry + 8);
    if (view.getUint32(entry) !== range.firstPage || view.getUint32(entry + 4) !== range.lastPage ||
        length < 5 || length > MAX_PDF_BYTES - total || length > blob.size - offset) {
      throw new Error('Invalid local PDF batch entry.');
    }
    const artifact = blob.slice(offset, offset + length, 'application/pdf');
    await checkPdf(artifact);
    if (await validationSha256(new Uint8Array(await artifact.arrayBuffer())) !== hex(header.subarray(entry + 12, entry + 44))) {
      throw new Error('Local PDF batch artifact digest mismatch.');
    }
    results.push(artifact);
    offset += length;
    total += length;
  }
  if (offset !== blob.size) throw new Error('Trailing local PDF batch bytes.');
  return results;
}

/** One source upload, one local admission, no automatic retry or fallback. */
export async function sliceRenderedIssuePdfBatch(pdf: Blob, ranges: readonly PdfRange[],
    pageCount: number, parentSha256: string, processor: PublicationProcessorSession): Promise<Blob[]> {
  if (processor.kind !== 'workstation' || !processor.batchSliceSupported) throw new Error('Local PDF batch capability unavailable.');
  const requested = ranges.map(({ firstPage, lastPage }) => ({ firstPage, lastPage }));
  assertBatchRanges(requested, pageCount, parentSha256);
  await checkPdf(pdf);
  processor.assertCurrent();
  const query = new URLSearchParams({ ranges: requested.map(r => r.firstPage + '-' + r.lastPage).join(','),
    pageCount: String(pageCount), sha256: parentSha256 });
  const response = await processor.post('/slice/pdf-batch?' + query, 'application/pdf', BATCH_MEDIA, pdf);
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Local PDF batch failed with HTTP ' + response.status + '.');
  }
  const result = await decodeLocalIssuePdfBatch(await readBoundedBatch(response), requested, pageCount, parentSha256);
  processor.assertCurrent();
  return result;
}


/** Physical pages of the exact PDF supplied by the caller, including empty pages. */
export async function inspectRenderedIssuePages(pdf: Blob, session?: PublicationProcessorSession): Promise<string[]> {
  await checkPdf(pdf);
  const processor = session ?? await capturePublicationProcessor();
  const response = await processor.post('/inspect/pdf-pages', 'application/pdf', 'application/json', pdf);
  if (!response.ok) throw await pdfRenderError(response);
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      Number(response.headers.get('content-length')) > MAX_PAGE_EVIDENCE_BYTES) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Invalid PDF page evidence response.');
  }
  const evidence = await response.blob();
  if (evidence.size > MAX_PAGE_EVIDENCE_BYTES) throw new Error('PDF page evidence exceeds limit.');
  const result = JSON.parse(await evidence.text()) as { pageCount?: unknown; pages?: unknown } | null;
  processor.assertCurrent();
  if (!result || !Array.isArray(result.pages) || !result.pages.length || result.pages.length > 2000 ||
      result.pageCount !== result.pages.length || !result.pages.every(page => typeof page === 'string')) throw new Error('Invalid PDF page evidence.');
  return result.pages as string[];
}
