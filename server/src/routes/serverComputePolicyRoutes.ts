import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';

import {
  serverComputePolicy,
  type ServerComputeOperation,
  type ServerComputePolicy,
} from '../config/serverComputePolicy.js';
import { requireSession } from '../middleware/requireSession.js';
import { requireServerCompute } from '../middleware/serverComputePolicy.js';

function publicationPaths(suffix: string): [string, string] {
  return ['/api/v1/publication/' + suffix, '/api/publication/' + suffix];
}
const policyPaths = publicationPaths('compute-policy');
const connectionPaths = publicationPaths('validate/press-connection');
const processingRoutes: ReadonlyArray<readonly [string | string[], ServerComputeOperation]> = [
  ['/api/publication/render/pdf', 'renderPdf'],
  ['/api/publication/render/press', 'pressPdf'],
  [connectionPaths, 'pressPdf'],
  ['/api/publication/render/press-proof', 'pressProof'],
  ['/api/publication/inspect/pdf-pages', 'inspectPdf'],
  ['/api/publication/slice/pdf', 'slicePdf'],
  ['/api/import/pdf', 'importPdf'],
  ['/api/publication/validate/jats', 'validateJats'],
];

/** Mount before every body parser, including the global JSON parser. */
export function createServerComputePolicyRouter(
  policy: ServerComputePolicy = serverComputePolicy,
  onLegacyRequest?: (route: string) => void,
): Router {
  const router = Router();
  const boundary = (successor: string): RequestHandler => (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Request-Id', randomUUID());
    if (!request.path.toLowerCase().startsWith('/api/v1/')) {
      response.setHeader('Deprecation', '@1797120000'); // 2026-12-13 UTC; no removal date.
      response.setHeader('Link', `<${successor}>; rel="successor-version"`);
      onLegacyRequest?.(successor); // Static route only, never request data.
    }
    next();
  };
  router.get(policyPaths, boundary(policyPaths[0]), (_request, response) => {
    response.status(200).json(policy);
  });
  router.post(connectionPaths, boundary(connectionPaths[0]));

  // Enabled routes keep their existing authentication and admission path.
  // Disabled routes authenticate before refusal, without consuming the body.
  // Use exact POST routes so import status/result reads stay available.
  for (const [path, operation] of processingRoutes) {
    if (!policy.operations[operation]) {
      router.post(path, requireSession, requireServerCompute(operation, policy));
    }
  }
  return router;
}
