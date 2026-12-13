import { z } from 'zod';
import { serverComputePolicySchema } from '../config/serverComputePolicy.js';
import {
  pressValidationConnectionReportSchema,
  pressValidationConnectionRequestSchema,
} from '../services/pressValidationConnection.js';

/** Snapshot only the v1 discovery and connection DTOs, not the worker protocol. */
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
  return {
    openapi: '3.1.0', info: { title: 'Studio publication compute policy and press validation connection', version: '1.0.0-draft.1' },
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
    },
    components: {
      securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'omi_session' }, bearer: { type: 'http', scheme: 'bearer' } },
      schemas: {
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
