import { readExactResponseBytes } from './boundedResponseBlob';
import { publicationProvenanceBudget, utf8ByteLength } from './publicationProvenanceBudget';
import { validationSha256 } from './validationResponse';

export const PDF_COMPUTE_PROFILE = 'render-pdf/1';
export const MAX_PDF_BYTES = 96 * 1024 * 1024;
const limits = Object.freeze({
  operation: 'renderPdf', input: 'application/json', output: 'application/pdf',
  maxHtmlBytes: 48 * 1024 * 1024, maxRequestBytes: 96 * 1024 * 1024, maxOutputBytes: MAX_PDF_BYTES,
  renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
} as const);

export interface PdfRenderResult {
  blob: Blob;
  renderer: string;
  rendererVersion: string;
}

/** One operation on an already selected provider. No URLs, credentials or
 * arbitrary headers are accepted from publication callers. */
export interface PdfComputeProvider {
  readonly profile: typeof PDF_COMPUTE_PROFILE | 'unsupported';
  readonly capabilities: Readonly<{
    operation: 'renderPdf'; input: 'application/json'; output: 'application/pdf';
    maxHtmlBytes: number; maxRequestBytes: number; maxOutputBytes: number;
    renderer: string; rendererVersion: string;
  }> | null;
  renderPdf(html: string, fileName: string, signal?: AbortSignal): Promise<PdfRenderResult>;
}

export type PdfJobBinding = Readonly<{ job: string; input: string }>;
type Submit = (body: string, binding: PdfJobBinding, signal: AbortSignal) => Promise<Response>;
type Failure = 'unsupported' | 'size' | 'authorization' | 'busy' | 'failed' | 'integrity';
const messages: Record<Failure, string> = {
  unsupported: 'This processor advertises an unsupported PDF profile. No document was sent.',
  size: 'The PDF source exceeds the processor input limit. No document was sent.',
  authorization: 'PDF processing was denied. Check the workstation pairing.',
  busy: 'The PDF processor is busy. Retry when it is available.',
  failed: 'PDF processing failed. Check the workstation tools and settings.',
  integrity: 'The PDF could not be verified against this request. The result was discarded.',
};

export class PdfComputeError extends Error {
  readonly reason: Failure;
  constructor(reason: Failure) {
    super(messages[reason]);
    this.name = 'PdfComputeError';
    this.reason = reason;
  }
}

// Escaping control characters can expand a valid HTML input sixfold. For
// large inputs count the serialized bytes in bounded pieces before allocating
// the request. Keep surrogate pairs together at each piece boundary.
function checkSourceSize(html: string, fileName: string) {
  if (html.length > limits.maxHtmlBytes || fileName.length > limits.maxRequestBytes ||
      utf8ByteLength(html) > limits.maxHtmlBytes) throw new PdfComputeError('size');
  let remaining = limits.maxRequestBytes - '{"html":"","fileName":""}'.length;
  if (6 * (html.length + fileName.length) <= remaining) return;
  for (const source of [html, fileName]) {
    for (let start = 0; start < source.length;) {
      let end = Math.min(start + 65_536, source.length);
      const last = source.charCodeAt(end - 1);
      if (end < source.length && last >= 0xd800 && last <= 0xdbff) end--;
      remaining -= utf8ByteLength(JSON.stringify(source.slice(start, end))) - 2;
      if (remaining < 0) throw new PdfComputeError('size');
      start = end;
    }
  }
}

async function bindInput(body: string): Promise<PdfJobBinding> {
  const size = utf8ByteLength(body);
  if (size > limits.maxRequestBytes) throw new PdfComputeError('size');
  const reservation = publicationProvenanceBudget.acquire();
  try {
    reservation.reserve(size);
    const input = await validationSha256(new TextEncoder().encode(body));
    const job = Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    return Object.freeze({ job, input });
  } finally { reservation.release(); }
}

function expectedOutput(response: Response, binding: PdfJobBinding) {
  // Never surface diagnostics from another process or accept partial content.
  if (response.status === 401 || response.status === 403) throw new PdfComputeError('authorization');
  if (response.status === 429) throw new PdfComputeError('busy');
  if (!response.ok) throw new PdfComputeError('failed');
  const headers = response.headers;
  const output = headers.get('X-OMI-Compute-Output');
  const length = Number(headers.get('Content-Length'));
  if (response.status !== 200 || response.redirected ||
      headers.get('X-OMI-Compute-Profile') !== PDF_COMPUTE_PROFILE ||
      headers.get('X-OMI-Compute-Job') !== binding.job ||
      headers.get('X-OMI-Compute-Input') !== binding.input ||
      !output || !/^[a-f0-9]{64}$/.test(output) ||
      !Number.isSafeInteger(length) || length < 5 || length > limits.maxOutputBytes ||
      headers.get('Content-Length') !== String(length) ||
      headers.get('Content-Type') !== limits.output ||
      headers.get('X-OMI-PDF-Renderer') !== limits.renderer ||
      headers.get('X-OMI-PDF-Renderer-Version') !== limits.rendererVersion) {
    throw new PdfComputeError('integrity');
  }
  return { length, output };
}

/** The selected transport owns the destination, admission and cancellation.
 * Both transports verify exact render-pdf/1 artifacts before use. */
export function verifiedPdfProvider(
  profile: PdfComputeProvider['profile'], assertCurrent: () => void, submit: Submit,
): PdfComputeProvider {
  return Object.freeze({
    profile,
    capabilities: profile === PDF_COMPUTE_PROFILE ? limits : null,
    async renderPdf(html: string, fileName: string, signal?: AbortSignal) {
      // Covers admission, tool startup/render, delivery and verification.
      const timeout = AbortSignal.timeout(20 * 60_000);
      const bounded = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const check = () => { bounded.throwIfAborted(); assertCurrent(); };
      check();
      if (profile !== PDF_COMPUTE_PROFILE) throw new PdfComputeError('unsupported');
      checkSourceSize(html, fileName);
      const body = JSON.stringify({ html, fileName });
      const binding = await bindInput(body);
      check();
      const response = await submit(body, binding, bounded);
      try {
        check();
        const { length, output } = expectedOutput(response, binding);
        const reservation = publicationProvenanceBudget.acquire();
        try {
          reservation.reserve(length);
          const bytes = await readExactResponseBytes(response, length, limits.maxOutputBytes, bounded);
          check();
          const decoder = new TextDecoder();
          if (decoder.decode(bytes.subarray(0, 5)) !== '%PDF-' ||
              !/%%EOF[\t\n\f\r ]*$/.test(decoder.decode(bytes.subarray(-1024)))) throw new PdfComputeError('integrity');
          const actual = await validationSha256(bytes);
          check();
          if (actual !== output) throw new PdfComputeError('integrity');
          return { blob: new Blob([bytes], { type: limits.output }),
            renderer: limits.renderer, rendererVersion: limits.rendererVersion };
        } finally { reservation.release(); }
      } catch (error) {
        void response.body?.cancel().catch(() => {});
        throw error;
      }
    },
  });
}

// Keep the existing workstation API for current local sessions.
export const workstationPdfProvider = verifiedPdfProvider;
