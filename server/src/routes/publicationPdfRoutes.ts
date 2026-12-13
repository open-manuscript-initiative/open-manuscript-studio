import { pressRequestSchema, renderPressPdf, decodePressProofRequest } from '../services/pressPdf.js';
import { Router, raw } from 'express';
import type { IncomingMessage } from 'node:http';
import { configuredPdfWorkerSocket, dispatchPdfWorkerTask, PdfWorkerHttpError, isPressFailureCode, MAX_PRESS_PROOF_INPUT_BYTES, PRESS_PROOF_TIMEOUT_MS, PRESS_VALIDATION_CONNECTION_TIMEOUT_MS } from '../security/pdfWorkerTransport.js';
import { encodeIssuePdfSlice, MAX_ISSUE_PDF_BYTES } from '../services/issuePdfSlice.js';
import { z } from 'zod';

import { requireSession, type AuthenticatedRequest } from '../middleware/requireSession.js';
import { requireServerCompute } from '../middleware/serverComputePolicy.js';
import { parsePressValidationConnectionRequest, validatePressValidationConnectionReport } from '../services/pressValidationConnection.js';
import {
  MAX_VIVLIOSTYLE_HTML_BYTES,
  validateVivliostyleHtmlInput,
  VivliostylePdfError,
  renderVivliostylePdf,
} from '../services/vivliostylePdfRenderer.js';

export const publicationPdfRouter = Router();
// Expose only this operation under v1, with the same handler for older clients.
export const pressValidationConnectionRouter = Router();
publicationPdfRouter.use(pressValidationConnectionRouter);

const requestSchema = z.object({
  html: z
    .string()
    .min(1)
    .refine(
      (value) => Buffer.byteLength(value, 'utf8') <= MAX_VIVLIOSTYLE_HTML_BYTES,
      'PDF source HTML is too large.',
    ),
  fileName: z.string().trim().min(1).max(240).optional(),
});

publicationPdfRouter.post(
  '/render/pdf',
  requireSession,
  requireServerCompute('renderPdf'),
  async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');

    const parsed = requestSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({
        error: {
          code: 'INVALID_PDF_RENDER_REQUEST',
          message: 'Provide self-contained HTML within the PDF rendering size limit.',
        },
      });
      return;
    }

    try {
      // The shared Unix-socket worker enforces per-user admission across API
      // replicas; never allow a caller to choose the queue identity.
      const userId = (request as AuthenticatedRequest).authUserId;
      if (!userId) { response.sendStatus(401); return; }
      const artifact = await renderVivliostylePdf(parsed.data.html, userId);
      const fileName = safePdfFileName(parsed.data.fileName);

      response.status(200);
      response.setHeader('Content-Type', 'application/pdf');
      response.setHeader(
        'Content-Disposition',
        `attachment; filename="${fileName}"`,
      );
      response.setHeader('X-OMI-PDF-Renderer', artifact.renderer);
      response.setHeader(
        'X-OMI-PDF-Renderer-Version',
        artifact.rendererVersion,
      );
      response.send(Buffer.from(artifact.bytes));
    } catch (error) {
      if (error instanceof VivliostylePdfError) {
        const status = error.code === 'PDF_INPUT_UNSAFE'
          ? 400
          : error.code === 'PDF_RENDERER_UNAVAILABLE'
            ? 503
            : 422;
        response.status(status).json({
          error: {
            code: error.code,
            message: error.message,
          },
        });
        return;
      }

      console.error('Vivliostyle PDF rendering failed:', error);
      response.status(503).json({
        error: {
          code: 'PDF_RENDERER_UNAVAILABLE',
          message: 'The PDF renderer is temporarily unavailable.',
        },
      });
    }
  },
);

function safePdfFileName(value: string | undefined): string {
  const normalized = stripControlCharacters(value ?? 'manuscript.pdf')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._ -]+/g, '-')
    .replace(/[\\/:"<>|?*]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  const base = normalized || 'manuscript.pdf';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

function stripControlCharacters(value: string): string {
  return Array.from(value)
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code > 0x1f && code !== 0x7f;
    })
    .join('');
}


// Never invoke a PDF parser inside the API process, even in development.
publicationPdfRouter.post('/slice/pdf', requireSession,
  requireServerCompute('slicePdf'),
  raw({ type: 'application/pdf', limit: MAX_ISSUE_PDF_BYTES, inflate: false }),
  async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const owner = (request as AuthenticatedRequest).authUserId;
    if (!owner) { response.sendStatus(401); return; }
    const query = z.object({ firstPage: z.string().regex(/^[1-9][0-9]{0,3}$/), lastPage: z.string().regex(/^[1-9][0-9]{0,3}$/) }).safeParse(request.query);
    if (!query.success || !Buffer.isBuffer(request.body)) {
      response.status(400).json({ error: { code: 'INVALID_PDF_SLICE', message: 'Provide a PDF and an inclusive physical page range.' } });
      return;
    }
    let input: Buffer;
    try {
      input = encodeIssuePdfSlice(request.body, Number(query.data.firstPage), Number(query.data.lastPage));
    } catch {
      response.status(400).json({ error: { code: 'INVALID_PDF_SLICE', message: 'Invalid PDF or page range.' } });
      return;
    }
    try {
      const socket = configuredPdfWorkerSocket();
      if (!socket) throw new Error('Missing worker');
      const bytes = await dispatchPdfWorkerTask('slice', input, owner, socket, 190_000);
      if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('Invalid output');
      response.status(200).type('application/pdf').attachment('article.pdf').send(bytes);
    } catch {
      response.status(503).json({ error: { code: 'PDF_SLICE_FAILED', message: 'The isolated PDF extraction could not complete. Check the physical page range and worker availability.' } });
    }
  });


publicationPdfRouter.post('/inspect/pdf-pages', requireSession,
  requireServerCompute('inspectPdf'),
  raw({ type: 'application/pdf', limit: MAX_ISSUE_PDF_BYTES, inflate: false }),
  async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const owner = (request as AuthenticatedRequest).authUserId;
    if (!owner) { response.sendStatus(401); return; }
    const body: unknown = request.body;
    // Express may supply JSON, form data or no body instead of raw bytes.
    // Exclude strings and arrays explicitly before using Buffer-only operations.
    if (!request.is('application/pdf') || typeof body !== 'object' || body === null ||
        Array.isArray(body) || !Buffer.isBuffer(body)) {
      response.status(400).json({ error: { code: 'INVALID_ISSUE_PDF', message: 'Provide the rendered issue PDF.' } });
      return;
    }
    const byteLength = Buffer.byteLength(body);
    if (byteLength < 5 || byteLength > MAX_ISSUE_PDF_BYTES ||
        body.compare(Buffer.from('%PDF-', 'ascii'), 0, 5, 0, 5) !== 0) {
      response.status(400).json({ error: { code: 'INVALID_ISSUE_PDF', message: 'Provide the rendered issue PDF.' } });
      return;
    }
    try {
      const socket = configuredPdfWorkerSocket();
      if (!socket) throw new Error('Missing worker');
      const bytes = await dispatchPdfWorkerTask('page-text', body, owner, socket, 140_000);
      const parsed = z.object({ pageCount: z.number().int().min(1).max(2000), pages: z.array(z.string()).min(1).max(2000) }).parse(JSON.parse(bytes.toString('utf8')));
      if (parsed.pages.length !== parsed.pageCount) throw new Error('Invalid page evidence');
      response.status(200).json(parsed);
    } catch {
      response.status(503).json({ error: { code: 'PDF_PAGE_INSPECTION_FAILED', message: 'The isolated worker could not inspect the PDF pages.' } });
    }
  });

// Content-free connection discovery and an operator-installed specimen use the
// same explicitly enabled press worker and per-owner quota as press production.
// The API never executes the validator or accepts a tool/profile/sample path.
pressValidationConnectionRouter.post('/validate/press-connection', requireSession, requireServerCompute('pressPdf'), async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  let command;
  try {
    if (Object.keys(request.query).length) throw new Error('Unexpected query.');
    command = parsePressValidationConnectionRequest(Buffer.from(JSON.stringify(request.body ?? null)));
  } catch {
    response.status(400).json({ error: { code: 'INVALID_PRESS_VALIDATION_CONNECTION_REQUEST', message: 'Choose connection inspection or an installed test specimen.' } });
    return;
  }
  const owner = (request as AuthenticatedRequest).authUserId;
  if (!owner) { response.sendStatus(401); return; }
  try {
    const socket = configuredPdfWorkerSocket();
    if (!socket) throw new Error('Missing isolated worker.');
    const output = await dispatchPdfWorkerTask('press-validation', Buffer.from(JSON.stringify(command)), owner, socket, PRESS_VALIDATION_CONNECTION_TIMEOUT_MS);
    const report = validatePressValidationConnectionReport(JSON.parse(output.toString('utf8')), command);
    response.status(200).json(report);
  } catch (error) {
    const busy = error instanceof PdfWorkerHttpError && error.status === 503;
    if (busy) response.setHeader('Retry-After', '3');
    response.status(503).json({ error: { code: busy ? 'PRESS_VALIDATION_CONNECTION_BUSY' : 'PRESS_VALIDATION_CONNECTION_UNAVAILABLE',
      message: 'The selected press worker could not verify the connection. Check its installed tools and settings.' } });
  }
});

// PDF/X conversion remains inside the same network-denied worker and owner quota.
publicationPdfRouter.post('/render/press', requireSession, requireServerCompute('pressPdf'), async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const parsed = pressRequestSchema.safeParse(request.body);
  if (!parsed.success || validateVivliostyleHtmlInput(parsed.data.html)) {
    response.status(400).json({ error: { code: 'INVALID_PRESS_REQUEST', message: 'Invalid print settings or unsafe PDF source.' } }); return;
  }
  const owner = (request as AuthenticatedRequest).authUserId;
  if (!owner) { response.sendStatus(401); return; }
  const started = Date.now();
  try {
    const output = await renderPressPdf(parsed.data.html, parsed.data.settings, owner, parsed.data.sourceGamutPage, parsed.data.retainGamutSource===true && process.env.PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED==='true' && process.env.PRINT_SOURCE_GAMUT_MAP_ENABLED==='true' && process.env.PRINT_PROOF_ENABLED==='true');
    response.type('application/json').send(output);
  } catch (error) {
    const code = error instanceof PdfWorkerHttpError && error.status === 409 ? 'PRESS_WORKER_INCOMPATIBLE'
      : error instanceof PdfWorkerHttpError && error.status === 503 ? 'PRESS_WORKER_BUSY'
      : error instanceof PdfWorkerHttpError && error.status === 422 ? (isPressFailureCode(error.pressFailureCode) ? error.pressFailureCode : 'PRESS_PROCESSING_FAILED')
      : error instanceof Error && error.message === 'Isolated PDF worker timed out.' ? 'PRESS_WORKER_TIMEOUT'
      : 'PRESS_OUTPUT_UNAVAILABLE';
    // Stable, non-sensitive codes only; never log document content or worker response text.
    console.warn(`[press-api] ${code} elapsedMs=${Date.now() - started}`);
    response.status(503).json({ error: { code, message: 'Press PDF could not be produced. Check the isolated worker and server diagnostics.' } });
  }
});


// Limit proof uploads before the raw body parser, in addition to the worker's
// shared cross-replica execution quota. The owner is the authenticated user.
const activeProofUploads = new Set<string>();
// Use only the raw parser's binary verify callback, never Express's generic
// request.body (which may be populated by another parser with arbitrary types).
const verifiedProofBodies = new WeakMap<IncomingMessage, Buffer>();
publicationPdfRouter.post('/render/press-proof', requireSession,
  requireServerCompute('pressProof'),
  (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const owner = (request as AuthenticatedRequest).authUserId;
    if (!owner) { response.sendStatus(401); return; }
    if (process.env.PRINT_PROOF_ENABLED !== 'true') {
      response.status(503).json({ error: { code: 'PRESS_PROOF_UNAVAILABLE' } }); return;
    }
    const lengthHeader = request.headers['content-length'];
    const length = typeof lengthHeader === 'string' && /^[0-9]+$/.test(lengthHeader) ? Number(lengthHeader) : Number.NaN;
    if (!request.is('application/octet-stream') || !Number.isSafeInteger(length) || length < 10 ||
        length > MAX_PRESS_PROOF_INPUT_BYTES || request.headers['transfer-encoding']) {
      response.status(400).json({ error: { code: 'INVALID_PRESS_PROOF_REQUEST' } }); return;
    }
    if (activeProofUploads.size >= 2 || activeProofUploads.has(owner)) {
      response.status(503).setHeader('Retry-After', '3');
      response.json({ error: { code: 'PRESS_PROOF_BUSY' } }); return;
    }
    activeProofUploads.add(owner);
    const release = () => { activeProofUploads.delete(owner); };
    // A close and a finish may both fire. Remove both listeners at first release.
    const done = () => { response.off('finish', done); response.off('close', done); release(); };
    response.once('finish', done); response.once('close', done);
    next();
  },
  raw({ type: 'application/octet-stream', limit: MAX_PRESS_PROOF_INPUT_BYTES, inflate: false,
    verify: (request, _response, bytes) => {
      if (!Buffer.isBuffer(bytes)) throw new Error('Invalid raw proof body.');
      verifiedProofBodies.set(request, bytes);
    },
  }),
  async (request, response) => {
    const owner = (request as AuthenticatedRequest).authUserId;
    if (!owner) { response.sendStatus(401); return; }
    const body = verifiedProofBodies.get(request);
    verifiedProofBodies.delete(request);
    if (!body) {
      response.status(400).json({ error: { code: 'INVALID_PRESS_PROOF_REQUEST' } }); return;
    }
    try {
      const { metadata } = decodePressProofRequest(body);
      if ((metadata.mode === 'overprint-comparison' && process.env.PRINT_OVERPRINT_COMPARISON_ENABLED !== 'true') ||
          (metadata.mode === 'monitor-proof' && process.env.PRINT_MONITOR_PROOF_ENABLED !== 'true') ||
          (metadata.mode==='source-gamut-map' && (process.env.PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED!=='true'||process.env.PRINT_SOURCE_GAMUT_MAP_ENABLED!=='true'))) {
        response.status(503).json({ error: { code: 'PRESS_PROOF_UNAVAILABLE' } }); return;
      }
    } catch {
      response.status(400).json({ error: { code: 'INVALID_PRESS_PROOF_REQUEST' } }); return;
    }
    try {
      const socket = configuredPdfWorkerSocket();
      if (!socket) throw new Error('Missing isolated worker.');
      const bytes = await dispatchPdfWorkerTask('press-proof', body, owner, socket, PRESS_PROOF_TIMEOUT_MS);
      if (!response.destroyed) response.status(200).type('application/octet-stream').send(bytes);
    } catch (error) {
      const code = error instanceof PdfWorkerHttpError && error.status === 503 ? 'PRESS_PROOF_BUSY' : 'PRESS_PROOF_UNAVAILABLE';
      if (!response.destroyed) response.status(503).json({ error: { code } });
    }
  });
