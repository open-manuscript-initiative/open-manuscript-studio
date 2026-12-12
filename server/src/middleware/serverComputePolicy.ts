import type { RequestHandler } from 'express';

import {
  serverComputePolicy,
  type ServerComputeOperation,
  type ServerComputePolicy,
} from '../config/serverComputePolicy.js';

/** Apply after session authentication, before parsing or worker admission. */
export function requireServerCompute(
  operation: ServerComputeOperation,
  policy: ServerComputePolicy = serverComputePolicy,
): RequestHandler {
  return (_request, response, next) => {
    if (policy.operations[operation]) {
      next();
      return;
    }
    response.setHeader('Cache-Control', 'no-store');
    response.status(503).json({
      error: {
        code: 'SERVER_COMPUTE_DISABLED',
        message: 'This server does not allow the requested document processing operation.',
        operation,
      },
    });
  };
}
