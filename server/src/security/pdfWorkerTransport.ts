import { request } from 'node:http';
import { isAbsolute } from 'node:path';

export type PdfWorkerTask = 'import' | 'render' | 'slice' | 'page-text' | 'epub-check' | 'press' | 'press-proof' | 'press-validation';
// Only an inspect/test command crosses this boundary, never a document or path.
export const MAX_PRESS_VALIDATION_CONNECTION_INPUT_BYTES = 1024;
export const MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES = 16 * 1024;
export const PRESS_VALIDATION_CONNECTION_TIMEOUT_MS = 130_000;
// Separate bounded binary proof contract. Never route a proof to ordinary render.
export const MAX_PRESS_PROOF_INPUT_BYTES = 32 * 1024 * 1024 + 4096;
export const MAX_PRESS_PROOF_OUTPUT_BYTES = 24 * 1024 * 1024;
export const PRESS_PROOF_TIMEOUT_MS = 110_000;
export const MAX_EPUB_CHECK_BYTES = 32 * 1024 * 1024;
export const PRESS_WORKER_TIMEOUT_MS = 600_000;
// Wire contract, not the application release number or a certification claim.
export const PRESS_WORKER_CAPABILITY = 'press-report/2';

// Fixed public diagnostics. Neither subprocess output nor arbitrary worker text
// may become an API error code.
export const PRESS_FAILURE_CODES = [
  'PRESS_VALIDATION_POLICY_FAILED', 'PRESS_SOURCE_RENDER_FAILED', 'PRESS_ICC_FAILED',
  'PRESS_PREPARATION_FAILED', 'PRESS_GHOSTSCRIPT_FAILED', 'PRESS_ARTIFACT_FAILED',
  'PRESS_STRUCTURE_FAILED', 'PRESS_PARTIAL_PREFLIGHT_FAILED', 'PRESS_PDFX_VALIDATION_FAILED',
  'PRESS_WORKER_TIMEOUT',
] as const;
export type PressFailureCode = typeof PRESS_FAILURE_CODES[number];
export function isPressFailureCode(value: unknown): value is PressFailureCode {
  return typeof value === 'string' && (PRESS_FAILURE_CODES as readonly string[]).includes(value);
}
export class PressStageError extends Error {
  constructor(readonly code: PressFailureCode, cause: unknown) {
    // Preserve existing internal diagnostics for callers/tests, never serialize
    // this message across the worker boundary.
    super(cause instanceof Error ? cause.message : 'Press stage failed.', { cause });
    this.name = 'PressStageError';
  }
}

export class PdfWorkerHttpError extends Error {
  constructor(readonly status: number, detail: string, readonly pressFailureCode?: PressFailureCode) {
    super(`Isolated PDF worker failed (${status}): ${detail}`);
    this.name = 'PdfWorkerHttpError';
  }
}
const MAX_IMPORT_BYTES = 100 * 1024 * 1024;
const MAX_RENDER_INPUT_BYTES = 48 * 1024 * 1024;
const MAX_RENDER_OUTPUT_BYTES = 96 * 1024 * 1024;
const MAX_LAYOUT_BYTES = 128 * 1024 * 1024;

/** Unix socket is only a transport: OS sandbox and ACL are deployment duties. */
export function configuredPdfWorkerSocket(environment: NodeJS.ProcessEnv = process.env): string | null {
  const path = environment.PDF_WORKER_SOCKET;
  if (!path) {
    if (environment.NODE_ENV === 'production' || environment.PDF_WORKER_REQUIRED === 'true') {
      throw new Error('Isolated PDF processing is required but PDF_WORKER_SOCKET is missing');
    }
    return null;
  }
  if (!isAbsolute(path) || path.includes('\0') || path.length > 102) {
    throw new Error('PDF_WORKER_SOCKET must be a short absolute Unix socket path.');
  }
  if (process.platform === 'win32') {
    throw new Error('PDF_WORKER_SOCKET requires a Unix host.');
  }
  return path;
}

/** Legacy 404 is allowed only during an explicitly optional rolling upgrade.
 * No document, owner identity or configuration is sent in this probe. */
export async function probePressWorkerCapability(socketPath: string, required: boolean): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    const incompatible = () => new PdfWorkerHttpError(409, 'Incompatible press worker contract.');
    const req = request({ socketPath, path: '/v1/press-capability', method: 'GET', agent: false }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 128) { const error = incompatible(); reject(error); req.destroy(error); }
        else chunks.push(chunk);
      });
      response.on('aborted', () => reject(new Error('Press worker capability response aborted.')));
      response.on('error', reject);
      response.on('end', () => {
        if (response.statusCode === 404 && !required) resolve(false);
        else if (response.statusCode === 200 && Buffer.concat(chunks).toString('utf8') === PRESS_WORKER_CAPABILITY) resolve(true);
        else if (response.statusCode === 503) reject(new Error('Press worker capability unavailable.'));
        else reject(incompatible());
      });
    });
    const timer = setTimeout(() => { const error = new Error('Isolated PDF worker timed out.'); reject(error); req.destroy(error); }, 5000);
    req.once('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end();
  });
}

export async function dispatchPdfWorkerTask(
  task: PdfWorkerTask,
  input: Uint8Array,
  ownerUserId: string,
  socketPath: string,
  timeoutMs: number,
): Promise<Buffer> {
  const maxInput = task === 'press-validation' ? MAX_PRESS_VALIDATION_CONNECTION_INPUT_BYTES : task === 'press-proof' ? MAX_PRESS_PROOF_INPUT_BYTES : task === 'epub-check' ? MAX_EPUB_CHECK_BYTES : task === 'import' ? MAX_IMPORT_BYTES : task === 'slice' ? MAX_RENDER_OUTPUT_BYTES + 8 : task === 'page-text' ? MAX_RENDER_OUTPUT_BYTES : MAX_RENDER_INPUT_BYTES;
  const maxOutput = task === 'press-validation' ? MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES : task === 'press-proof' ? MAX_PRESS_PROOF_OUTPUT_BYTES : task === 'epub-check' ? 4096 : task === 'import' ? MAX_LAYOUT_BYTES : task === 'page-text' ? 16 * 1024 * 1024 : MAX_RENDER_OUTPUT_BYTES;
  if (!input.byteLength || input.byteLength > maxInput) {
    throw new Error('Isolated PDF worker input exceeds the configured size limit.');
  }
  if (!/^[A-Za-z0-9:_-]{1,128}$/.test(ownerUserId)) {
    throw new Error('Invalid PDF worker owner identifier.');
  }
  let modernPress = false;
  if (task === 'press') {
    const policy = process.env.PDF_WORKER_PRESS_CAPABILITY_REQUIRED ?? 'false';
    if (policy !== 'false' && policy !== 'true') throw new Error('Invalid press worker capability policy.');
    modernPress = await probePressWorkerCapability(socketPath, policy === 'true');
  }
  return new Promise<Buffer>((resolve, reject) => {
    let completed = false;
    const fail = (error: Error) => {
      if (completed) return;
      completed = true;
      reject(error);
    };
    const req = request({
      socketPath,
      path: task === 'press-validation' ? '/v1/press-validation' : task === 'press-proof' ? '/v1/press-proof' : task === 'press' ? '/v1/press' : task === 'epub-check' ? '/v1/epub-check' : task === 'import' ? '/v1/import' : task === 'slice' ? '/v1/slice' : task === 'page-text' ? '/v1/page-text' : '/v1/render',
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(input.byteLength),
        'x-omi-pdf-user': ownerUserId,
        ...(modernPress ? { 'x-omi-press-capability': PRESS_WORKER_CAPABILITY } : {}),
      },
    }, (response) => {
      if (modernPress && response.statusCode === 200 && response.headers['x-omi-press-capability'] !== PRESS_WORKER_CAPABILITY) {
        const error = new PdfWorkerHttpError(409, 'Press worker contract changed during request.');
        fail(error); req.destroy(error); return;
      }
      const pieces: Buffer[] = [];
      let total = 0;
      response.on('data', (piece: Buffer) => {
        total += piece.byteLength;
        if (total > maxOutput) {
          req.destroy(new Error('Isolated PDF worker response exceeds the size limit.'));
          return;
        }
        pieces.push(piece);
      });
      response.on('end', () => {
        if (completed) return;
        completed = true;
        const bytes = Buffer.concat(pieces, total);
        if (response.statusCode !== 200) {
          const detail = bytes.toString('utf8', 0, 240);
          const diagnostic = task === 'press' && response.statusCode === 422 &&
            response.headers['x-omi-press-capability'] === PRESS_WORKER_CAPABILITY &&
            bytes.length <= 64 && isPressFailureCode(detail) ? detail : undefined;
          reject(new PdfWorkerHttpError(response.statusCode ?? 502,
            task === 'press' ? 'Press worker request failed.' : detail, diagnostic));
        } else {
          resolve(bytes);
        }
      });
      response.on('error', fail);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Isolated PDF worker timed out.')));
    req.on('error', fail);
    req.end(Buffer.from(input.buffer, input.byteOffset, input.byteLength));
  });
}
