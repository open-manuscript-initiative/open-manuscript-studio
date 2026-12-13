import { Router, raw, type ErrorRequestHandler, type Response } from 'express';
import { z } from 'zod';
import { readInstitutionalPdfPolicy } from '../config/institutionalPdf.js';
import { identityPrisma } from '../lib/identityPrisma.js';
import { requireSession, type AuthenticatedRequest } from '../middleware/requireSession.js';

const path = '/api/v1/publication/institutional-pdf';
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const approval = z.strictObject({
  userId: z.uuid(), origin: z.string(), region: z.string(), job: z.string().regex(/^[0-9a-f]{32}$/),
  input: digest, proof: digest, approved: z.literal(true),
});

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

// A profile affiliation may be self-declared. Check the trusted record anew
// on every attempt, including the grant after discovery and user confirmation.
async function authorizedMember(userId: string, policy: NonNullable<ReturnType<typeof readInstitutionalPdfPolicy>>) {
  const { institutionId } = policy;
  const membership = await identityPrisma.institutionMembership.findUnique({
    where: { userId_institutionId: { userId, institutionId } },
    select: {
      id: true, role: true, serviceGrant: { select: { enabled: true } }, user: { select: { status: true } },
      institution: { select: { status: true } },
    },
  });
  // Invitation acceptance alone does not grant compute. Recreating a
  // membership creates a different ID. A revoked service grant vetoes access.
  return membership && policy.allowsMember(membership.id) && membership.serviceGrant?.enabled !== false &&
    ['OWNER', 'ADMIN', 'MEMBER'].includes(membership.role) &&
    membership.user.status === 'ACTIVE' && membership.institution.status === 'ACTIVE';
}

/** Authorization only. Mount after the cookie Origin guard and before global
 * parsers. No legacy alias, document parser, outbound requests or worker. */
export function createInstitutionalPdfRouter(policy = readInstitutionalPdfPolicy(process.env)): Router {
  const router = Router();
  router.all(path, (request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.originalUrl !== path || !['GET', 'POST'].includes(request.method) ||
        (request.method === 'GET' && (request.headers['transfer-encoding'] ||
          Number(request.headers['content-length'] ?? 0) !== 0))) return deny(response, 400);
    next();
  });

  router.get(path, requireSession, async (request: AuthenticatedRequest, response) => {
    const userId = request.authUserId;
    if (!policy || !userId || !await authorizedMember(userId, policy)) return deny(response);
    response.json({ ...policy.destination, userId });
  });

  // Authenticate after receiving the small metadata envelope so that a slow
  // upload cannot keep an earlier session check valid until issuance.
  router.post(path, raw({ type: 'application/json', limit: 1024, inflate: false }), requireSession,
    async (request: AuthenticatedRequest, response) => {
      const userId = request.authUserId;
      if (!policy || !userId) return deny(response);
      const data = readApproval(request.body);
      if (!data) return deny(response, 400);
      if (data.userId !== userId || data.origin !== policy.destination.origin || data.region !== policy.destination.region ||
          !await authorizedMember(userId, policy)) return deny(response);
      const permit = policy.issue(data.job, data.input, data.proof);
      if (!permit) return deny(response);
      response.json({ permit });
    });

  // Express parser errors may carry an untrusted request body. Do not send
  // error details to the client or route them to the application log.
  const failClosed: ErrorRequestHandler = (error, _request, response, _next) => {
    deny(response, error?.type === 'entity.too.large' ? 413 : error?.type === 'encoding.unsupported' ? 415 : 503);
  };
  router.use(failClosed);
  return router;
}
