import { capturePublicationProcessor, type PublicationProcessorSession } from './publicationProcessor';

const MAX_PDF_BYTES = 96 * 1024 * 1024;
const MAX_PAGE_EVIDENCE_BYTES = 16 * 1024 * 1024;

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
