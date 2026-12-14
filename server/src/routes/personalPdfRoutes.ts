import { randomUUID } from 'node:crypto';
import { personalPdfAccess } from '../services/privatePdfAccess.js';
import { Router, type ErrorRequestHandler, type Response } from 'express';
import { requireSession, type AuthenticatedRequest } from '../middleware/requireSession.js';

const path = '/api/v1/publication/personal-pdf';

function deny(response: Response, status: number) {
  response.status(status).json({ error: { code: 'PERSONAL_PDF_DENIED' } });
}

// The browser chooses the provider and asks for consent. Studio only confirms
// the deployment and current account, even when server processing is disabled.
export function createPersonalPdfRouter(environment: NodeJS.ProcessEnv = process.env): Router {
  const authorize = personalPdfAccess(environment);
  const router = Router();
  router.all(path, (request, response, next) => {
    response.setHeader('X-Request-Id', randomUUID());
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.method !== 'GET' || request.originalUrl !== path || request.headers['transfer-encoding'] ||
        Number(request.headers['content-length'] ?? 0) !== 0) return deny(response, 400);
    next();
  }, requireSession, (request: AuthenticatedRequest, response) => {
    const userId = request.authUserId;
    const result = userId && authorize(userId);
    if (!result) return deny(response, 403);
    response.json(result);
  });
  const failClosed: ErrorRequestHandler = (_error, _request, response, _next) => deny(response, 503);
  router.use(failClosed);
  return router;
}
