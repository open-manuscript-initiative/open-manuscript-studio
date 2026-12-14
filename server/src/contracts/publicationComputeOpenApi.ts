import { z } from 'zod';
import { serverComputePolicySchema } from '../config/serverComputePolicy.js';
import {
  pressValidationConnectionReportSchema,
  pressValidationConnectionRequestSchema,
} from '../services/pressValidationConnection.js';

import { approval, institutionalAccess, institutionalPermit, personalAccess } from './privatePdf.js';

/** Studio API only. Provider requests and worker transports are separate protocols. */
export function publicationComputeOpenApi() {
  const json = (schema: unknown) => ({ content: { 'application/json': { schema } } });
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const noStore = { 'Cache-Control': { schema: { const: 'no-store' } } };
  const headers = {
    ...noStore,
    'X-Content-Type-Options': { schema: { const: 'nosniff' } },
    'X-Request-Id': { description: 'Server-generated correlation UUID.', schema: { type: 'string', format: 'uuid' } },
  };
  const error = (code: string) => json(z.toJSONSchema(z.strictObject({
    error: z.strictObject({ code: z.literal(code), message: z.string() }),
  })));
  const rateLimit = { description: 'Global API rate limit, before route admission.', ...error('RATE_LIMIT_EXCEEDED') };
  const privateOperation = (operationId: string, description: string, result: string, code: string) => {
    const denied = json(z.toJSONSchema(z.strictObject({ error: z.strictObject({ code: z.literal(code) }) })));
    return {
      operationId, description, security: [{ session: [] }, { bearer: [] }],
      responses: {
        '200': { description: 'Applies only to this request.', headers, ...json(ref(result)) },
        '400': { description: 'Unexpected method, query, body or approval.', headers, ...denied },
        '401': { description: 'Missing or invalid session.', headers, ...error('NOT_AUTHENTICATED') },
        '403': { description: 'Deployment, membership, approval or cookie origin denied.', headers: noStore,
          ...json({ oneOf: [denied.content['application/json'].schema,
            error('COOKIE_ORIGIN_FORBIDDEN').content['application/json'].schema] }) },
        '429': rateLimit,
        '503': { description: 'Authorization unavailable.', headers, ...denied },
      },
    };
  };
  const permit = privateOperation('issueInstitutionalPdfPermit',
    'Compact JSON only (1024 bytes maximum, no query or repeated keys). Recheck current membership and approved input pair. Do not replay.',
    'InstitutionalPdfPermit', 'INSTITUTIONAL_PDF_DENIED');
  return {
    openapi: '3.1.0', info: { title: 'Studio publication compute policy and press validation connection', version: '1.0.0-draft.2' },
    paths: {
      '/api/v1/publication/compute-policy': { get: {
        operationId: 'getServerComputePolicy', security: [],
        description: 'Public deployment permissions only, not worker readiness or an upload reservation. Coordination-only disables all operations. pressPdf requires renderPdf.',
        responses: {
          '200': { description: 'Current policy, without user or document data.', headers, ...json(ref('ServerComputePolicy')) },
          '429': rateLimit,
        },
      } },
      '/api/v1/publication/validate/press-connection': { post: {
        operationId: 'checkPressValidationConnection', security: [{ session: [] }, { bearer: [] }],
        description: 'Requires pressPdf. Inspect the configured validator or check its installed specimen. No query parameters, manuscript or uploaded sample. Never automatically replay this POST.',
        requestBody: { required: true, ...json(ref('PressValidationConnectionRequest')) },
        responses: {
          '200': { description: 'Evidence for the requested action and exact test standard only. No publication PDF is certified.',
            headers, ...json(ref('PressValidationConnectionReport')) },
          '400': { description: 'Invalid connection command or query. Malformed JSON may instead be rejected by the body parser.',
            headers, ...error('INVALID_PRESS_VALIDATION_CONNECTION_REQUEST') },
          '401': { description: 'Missing or invalid session.', headers, ...error('NOT_AUTHENTICATED') },
          '403': { description: 'Cookie origin rejected before route admission.', headers: noStore, ...error('COOKIE_ORIGIN_FORBIDDEN') },
          '413': { description: 'Request exceeds the API body parser limit.', headers },
          '429': rateLimit,
          '503': { description: 'Processing disabled, worker busy or no verifiable evidence.',
            headers: { ...headers, 'Retry-After': { description: 'Seconds, only when busy.', schema: { type: 'integer', minimum: 1 } } },
            ...json(ref('PressValidationConnectionFailure')) },
        },
      } },
      '/api/v1/publication/personal-pdf': {
        get: privateOperation('getPersonalPdfAccess',
          'Bodyless, no query. Account eligibility only; not a provider credential or confidential grant.',
          'PersonalPdfAccess', 'PERSONAL_PDF_DENIED'),
      },
      '/api/v1/publication/institutional-pdf': {
        get: privateOperation('getInstitutionalPdfAccess',
          'Bodyless, no query. Discover the configured destination without granting a job.',
          'InstitutionalPdfAccess', 'INSTITUTIONAL_PDF_DENIED'),
        post: { ...permit, requestBody: { required: true, ...json(ref('InstitutionalPdfApproval')) },
          responses: { ...permit.responses,
            '413': { description: 'Approval exceeds 1024 bytes.', headers, content: permit.responses['400'].content },
            '415': { description: 'Unsupported encoding.', headers, content: permit.responses['400'].content },
          },
        },
      },
    },
    components: {
      securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'omi_session' }, bearer: { type: 'http', scheme: 'bearer' } },
      schemas: {
        PersonalPdfAccess: z.toJSONSchema(personalAccess),
        InstitutionalPdfAccess: z.toJSONSchema(institutionalAccess),
        InstitutionalPdfApproval: z.toJSONSchema(approval),
        InstitutionalPdfPermit: z.toJSONSchema(institutionalPermit),
        ServerComputePolicy: z.toJSONSchema(serverComputePolicySchema),
        PressValidationConnectionRequest: z.toJSONSchema(pressValidationConnectionRequestSchema),
        PressValidationConnectionReport: z.toJSONSchema(pressValidationConnectionReportSchema),
        PressValidationConnectionFailure: z.toJSONSchema(z.strictObject({
          error: z.union([
            z.strictObject({ code: z.literal('SERVER_COMPUTE_DISABLED'), operation: z.literal('pressPdf'), message: z.string() }),
            z.strictObject({ code: z.enum(['PRESS_VALIDATION_CONNECTION_BUSY', 'PRESS_VALIDATION_CONNECTION_UNAVAILABLE']), message: z.string() }),
          ]),
        })),
      },
    },
  };
}
