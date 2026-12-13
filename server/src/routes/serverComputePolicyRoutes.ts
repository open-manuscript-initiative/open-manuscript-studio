import { Router } from 'express';

import {
  serverComputePolicy,
  type ServerComputeOperation,
  type ServerComputePolicy,
} from '../config/serverComputePolicy.js';
import { requireSession } from '../middleware/requireSession.js';
import { requireServerCompute } from '../middleware/serverComputePolicy.js';

const processingRoutes: ReadonlyArray<readonly [string, ServerComputeOperation]> = [
  ['/api/publication/render/pdf', 'renderPdf'],
  ['/api/publication/render/press', 'pressPdf'],
  ['/api/publication/validate/press-connection', 'pressPdf'],
  ['/api/publication/render/press-proof', 'pressProof'],
  ['/api/publication/inspect/pdf-pages', 'inspectPdf'],
  ['/api/publication/slice/pdf', 'slicePdf'],
  ['/api/import/pdf', 'importPdf'],
  ['/api/publication/validate/jats', 'validateJats'],
];

/** Mount before every body parser, including the global JSON parser. */
export function createServerComputePolicyRouter(
  policy: ServerComputePolicy = serverComputePolicy,
): Router {
  const router = Router();
  router.get('/api/publication/compute-policy', (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.status(200).json(policy);
  });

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
