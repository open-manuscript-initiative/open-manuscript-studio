import { randomUUID } from 'node:crypto';
import { Router, raw, type ErrorRequestHandler, type Response } from 'express';
import { approval } from '../contracts/privatePdf.js';
import { readInstitutionalPdfPolicy } from '../config/institutionalPdf.js';
import { findPdfMembership } from '../repositories/pdfMembership.js';
import { institutionalPdfAccess } from '../services/privatePdfAccess.js';
import { requireSession, type AuthenticatedRequest } from '../middleware/requireSession.js';

const path = '/api/v1/publication/institutional-pdf';
// Require one compact UTF-8 JSON object, including exactly one of each field.
// JSON.parse by itself would accept duplicate fields and retain the last one.
function readApproval(body: unknown) {
  if (!Buffer.isBuffer(body)) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body);
    const data: unknown = JSON.parse(text);
    if (JSON.stringify(data) !== text) return null;
    return approval.parse(data);
  } catch { return null; }
}

function deny(response: Response, status = 403) {
  response.status(status).json({ error: { code: 'INSTITUTIONAL_PDF_DENIED' } });
}

/** Authorization only. Mount after the cookie Origin guard and before global
 * parsers. No legacy alias, document parser, outbound requests or worker. */
export function createInstitutionalPdfRouter(policy = readInstitutionalPdfPolicy(process.env)): Router {
  const router = Router();
  const authorize = institutionalPdfAccess(policy, findPdfMembership);
  router.all(path, (request, response, next) => {
    response.setHeader('X-Request-Id', randomUUID());
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.originalUrl !== path || !['GET', 'POST'].includes(request.method) ||
        (request.method === 'GET' && (request.headers['transfer-encoding'] ||
          Number(request.headers['content-length'] ?? 0) !== 0))) return deny(response, 400);
    next();
  });

  router.get(path, requireSession, async (request: AuthenticatedRequest, response) => {
    const userId = request.authUserId;
    const result = userId && await authorize(userId);
    if (!result) return deny(response);
    response.json(result);
  });

  // Authenticate after receiving the small metadata envelope so that a slow
  // upload cannot keep an earlier session check valid until issuance.
  router.post(path, raw({ type: 'application/json', limit: 1024, inflate: false }), requireSession,
    async (request: AuthenticatedRequest, response) => {
      const userId = request.authUserId;
      if (!policy || !userId) return deny(response);
      const data = readApproval(request.body);
      if (!data) return deny(response, 400);
      const result = await authorize(userId, data);
      if (!result) return deny(response);
      response.json(result);
    });

  // Express parser errors may carry an untrusted request body. Do not send
  // error details to the client or route them to the application log.
  const failClosed: ErrorRequestHandler = (error, _request, response, _next) => {
    deny(response, error?.type === 'entity.too.large' ? 413 : error?.type === 'encoding.unsupported' ? 415 : 503);
  };
  router.use(failClosed);
  return router;
}
