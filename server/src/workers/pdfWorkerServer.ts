import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPdfWorkerEnvironment } from '../security/pdfWorkerEnvironment.js';
import { executeEpubCheck } from '../services/epubCheckExecutor.js';
import { MAX_EPUB_CHECK_BYTES, PRESS_WORKER_TIMEOUT_MS, PRESS_WORKER_CAPABILITY, PressStageError, isPressFailureCode, MAX_PRESS_PROOF_INPUT_BYTES, MAX_PRESS_PROOF_OUTPUT_BYTES, PRESS_PROOF_TIMEOUT_MS, MAX_PRESS_VALIDATION_CONNECTION_INPUT_BYTES, MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES, PRESS_VALIDATION_CONNECTION_TIMEOUT_MS } from '../security/pdfWorkerTransport.js';
import { runPdfSubprocess } from '../security/pdfSubprocess.js';
import { executeIssuePdfSlice, executeIssuePdfPageText, MAX_ISSUE_PDF_BYTES, MAX_ISSUE_PAGE_TEXT_BYTES } from '../services/issuePdfSlice.js';
import { pdfRenderWorkerTimeoutMs, renderVivliostylePdfLocally } from '../services/vivliostylePdfRenderer.js';

const MAX_IMPORT_BYTES = 100 * 1024 * 1024;
const MAX_RENDER_BYTES = 48 * 1024 * 1024;
const MAX_LAYOUT_BYTES = 128 * 1024 * 1024;
const MAX_RENDER_PDF_BYTES = 96 * 1024 * 1024;
const MAX_CONCURRENT = 2;
const MAX_PER_OWNER = 1;
export type PdfWorkerOperation = 'import' | 'render' | 'slice' | 'page-text' | 'epub-check' | 'press' | 'press-proof' | 'press-validation';
export type PdfJobExecutor = (kind: PdfWorkerOperation, bytes: Buffer) => Promise<Buffer>;

export async function executePdfWorkerJob(kind: PdfWorkerOperation, bytes: Buffer): Promise<Buffer> {
  if (kind === 'press-validation') {
    const { executePressValidationConnection } = await import('../services/pressValidationConnection.js');
    return executePressValidationConnection(bytes);
  }
  if (kind === 'press-proof') {
    const { executePressProof } = await import('../services/pressPdf.js');
    return executePressProof(bytes);
  }
  if (kind === 'press') {
    // Keep existing worker operations usable before optional press dependencies are installed.
    const { executePressPdf } = await import('../services/pressPdf.js');
    return executePressPdf(bytes);
  }
  if (kind === 'epub-check') return executeEpubCheck(bytes);
  if (kind === 'slice') return executeIssuePdfSlice(bytes);
  if (kind === 'page-text') return executeIssuePdfPageText(bytes);
  if (kind === 'render') {
    const artifact = await renderVivliostylePdfLocally(bytes.toString('utf8'));
    const output = Buffer.from(artifact.bytes.buffer, artifact.bytes.byteOffset, artifact.bytes.byteLength);
    if (output.length > MAX_RENDER_PDF_BYTES || output.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new Error('PDF renderer produced an invalid or oversized artifact.');
    }
    return output;
  }
  if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('Invalid PDF input.');
  }
  const directory = await mkdtemp(join(tmpdir(), 'omi-sandbox-pdf-'));
  try {
    const input = join(directory, 'input.pdf');
    const output = join(directory, 'layout.html');
    await writeFile(input, bytes, { mode: 0o600, flag: 'wx' });
    // Poppler also runs in a private POSIX process group. The same bounded
    // executor cleans up descendants if a parser times out or exits early.
    const poppler = await runPdfSubprocess('pdftotext', ['-bbox-layout', '-enc', 'UTF-8', input, output], {
      cwd: directory,
      timeoutMs: 120_000,
      maxOutputChars: 64 * 1024,
      env: buildPdfWorkerEnvironment('poppler'),
    });
    if (poppler.exitCode !== 0) throw new Error('PDF parser failed.');
    const result = await readFile(output);
    if (!result.length || result.length > MAX_LAYOUT_BYTES) throw new Error('PDF layout output is missing or too large.');
    return result;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/**
 * One worker socket service is the shared cross-API-replica admission gate.
 * The AF_UNIX path must be ACL-restricted by systemd and NOT TCP-exposed.
 */
export function createPdfWorkerServer(execute: PdfJobExecutor = executePdfWorkerJob): Server {
  const active = new Map<string, number>();
  let running = 0;

  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    if (request.method === 'GET' && request.url === '/v1/press-capability') {
      // Only a fixed contract marker crosses the socket. Never expose tools,
      // paths, policy, environment or document data here.
      try {
        const press = await import('../services/pressPdf.js');
        if (press.PRESS_REPORT_CAPABILITY !== PRESS_WORKER_CAPABILITY) {
          response.writeHead(409, { 'cache-control': 'no-store' }).end();
          return;
        }
        response.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(PRESS_WORKER_CAPABILITY);
      } catch {
        response.writeHead(503, { 'cache-control': 'no-store' }).end();
      }
      return;
    }
    const kind: PdfWorkerOperation | null = request.method === 'POST' && request.url === '/v1/import'
      ? 'import'
      : request.method === 'POST' && request.url === '/v1/render'
        ? 'render'
        : request.method === 'POST' && request.url === '/v1/slice' ? 'slice' : request.method === 'POST' && request.url === '/v1/page-text' ? 'page-text' : request.method === 'POST' && request.url === '/v1/epub-check' ? 'epub-check' : request.method === 'POST' && request.url === '/v1/press' ? 'press' : request.method === 'POST' && request.url === '/v1/press-proof' ? 'press-proof' : request.method === 'POST' && request.url === '/v1/press-validation' ? 'press-validation' : null;
    if (!kind) { response.writeHead(404).end(); return; }

    if (kind === 'press' && request.headers['x-omi-press-capability'] !== undefined) {
      try {
        const press = await import('../services/pressPdf.js');
        if (request.headers['x-omi-press-capability'] !== PRESS_WORKER_CAPABILITY ||
            press.PRESS_REPORT_CAPABILITY !== PRESS_WORKER_CAPABILITY) {
          response.writeHead(409, { 'cache-control': 'no-store' }).end('Incompatible press worker contract.');
          return;
        }
      } catch {
        response.writeHead(422, { 'cache-control': 'no-store' }).end('Isolated PDF processing failed.');
        return;
      }
    }
    const owner = request.headers['x-omi-pdf-user'];
    if (typeof owner !== 'string' || !/^[A-Za-z0-9:_-]{1,128}$/.test(owner)) {
      response.writeHead(400).end('Invalid worker owner.'); return;
    }
    const lengthHeader = request.headers['content-length'];
    const maxInput = kind === 'press-validation' ? MAX_PRESS_VALIDATION_CONNECTION_INPUT_BYTES : kind === 'press-proof' ? MAX_PRESS_PROOF_INPUT_BYTES : kind === 'epub-check' ? MAX_EPUB_CHECK_BYTES : kind === 'import' ? MAX_IMPORT_BYTES : kind === 'slice' ? MAX_ISSUE_PDF_BYTES + 8 : kind === 'page-text' ? MAX_ISSUE_PDF_BYTES : MAX_RENDER_BYTES;
    const length = typeof lengthHeader === 'string' ? Number(lengthHeader) : Number.NaN;
    if (!Number.isSafeInteger(length) || length < 1 || length > maxInput || request.headers['transfer-encoding']) {
      response.writeHead(413).end('Invalid worker input length.'); return;
    }
    if (running >= MAX_CONCURRENT || (active.get(owner) ?? 0) >= MAX_PER_OWNER) {
      if (kind === 'press') console.warn('[press-worker] capacity exhausted');
      response.writeHead(503, { 'retry-after': '3' }).end('PDF worker capacity is exhausted.'); return;
    }

    running += 1;
    active.set(owner, (active.get(owner) ?? 0) + 1);
    const parts: Buffer[] = [];
    let total = 0;
    try {
      for await (const chunk of request) {
        const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += data.byteLength;
        if (total > length || total > maxInput) throw new Error('PDF input exceeds declared length.');
        parts.push(data);
      }
      if (total !== length) throw new Error('Incomplete PDF worker request.');
      // Pagination can take longer than the upload socket's idle timeout.
      // Set the processing deadline only after an admitted job is fully received.
      if (kind === 'render') response.setTimeout(pdfRenderWorkerTimeoutMs());
      if (kind === 'press') response.setTimeout(PRESS_WORKER_TIMEOUT_MS + 10_000);
      if (kind === 'press-proof') response.setTimeout(PRESS_PROOF_TIMEOUT_MS + 5_000);
      if (kind === 'press-validation') response.setTimeout(PRESS_VALIDATION_CONNECTION_TIMEOUT_MS + 5_000);
      const input = Buffer.concat(parts, total);
      if (kind === 'press-validation') {
        const { parsePressValidationConnectionRequest } = await import('../services/pressValidationConnection.js');
        parsePressValidationConnectionRequest(input);
      }
      const output = await execute(kind, input);
      const maxOutput = kind === 'press-validation' ? MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES : kind === 'press-proof' ? MAX_PRESS_PROOF_OUTPUT_BYTES : kind === 'epub-check' ? 4096 : kind === 'import' ? MAX_LAYOUT_BYTES : kind === 'page-text' ? MAX_ISSUE_PAGE_TEXT_BYTES : MAX_RENDER_PDF_BYTES;
      if (!Buffer.isBuffer(output) || !output.length || output.byteLength > maxOutput) {
        throw new Error('Invalid PDF worker output.');
      }
      if (!response.destroyed) {
        response.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': output.byteLength,
          'cache-control': 'no-store',
          ...(kind === 'press' ? { 'x-omi-press-capability': PRESS_WORKER_CAPABILITY } : {}),
        }).end(output);
      }
    } catch (error) {
      if (kind === 'press') console.warn('[press-worker] processing failed');
      if (!response.destroyed && !response.headersSent) {
        const diagnostic = kind === 'press' && error instanceof PressStageError && isPressFailureCode(error.code) ? error.code : undefined;
        response.writeHead(422, { 'cache-control': 'no-store',
          ...(diagnostic ? { 'x-omi-press-capability': PRESS_WORKER_CAPABILITY } : {}),
        }).end(diagnostic ?? 'Isolated PDF processing failed.');
      } else if (!response.destroyed) {
        response.destroy();
      }
    } finally {
      running -= 1;
      const remaining = (active.get(owner) ?? 1) - 1;
      if (remaining > 0) active.set(owner, remaining);
      else active.delete(owner);
    }
  });
  server.requestTimeout = 150_000;
  server.headersTimeout = 15_000;
  server.timeout = 150_000;
  server.maxRequestsPerSocket = 50;
  return server;
}

if (process.argv[1]?.endsWith('pdfWorkerServer.js')) {
  // systemd .socket with Accept=no passes the listening Unix socket as FD 3.
  // The service itself opens no TCP listener and requires no API .env.
  if (process.env.LISTEN_FDS !== '1' || Number(process.env.LISTEN_PID) !== process.pid) {
    throw new Error('PDF worker must be launched through its systemd Unix socket unit.');
  }
  createPdfWorkerServer().listen({ fd: 3 });
}
