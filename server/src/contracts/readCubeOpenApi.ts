import { z } from 'zod';
import { readCubeConnectionResponse, readCubeGrantRequest, readCubeGrantResponse, readCubeSyncRequest, readCubeSyncResponse, readCubeError } from './readCubeContract.js';

export function readCubeOpenApi() {
  const json = (schema: unknown) => ({ content: { 'application/json': { schema } } });
  const errors = Object.fromEntries([400, 401, 403, 409, 429, 502, 503].map(code => [
    String(code), { description: 'Request denied or unavailable; never automatically replay.', ...json(z.toJSONSchema(readCubeError)) },
  ]));
  const operation = (operationId: string, result: z.ZodType, request?: z.ZodType) => ({
    operationId, security: [{ session: [] }, { bearer: [] }],
    ...(request ? { requestBody: { required: true, ...json(z.toJSONSchema(request)) } } : {}),
    responses: { '200': { description: 'Read-only personal library operation.',
      headers: { 'Cache-Control': { schema: { const: 'no-store' } } }, ...json(z.toJSONSchema(result)) }, ...errors },
  });
  const path = '/api/v1/integrations/readcube/enterprise';
  return {
    openapi: '3.1.0', info: { title: 'Studio ReadCube Enterprise (Preview)', version: '1.0.0-draft.1' },
    paths: {
      [path]: { get: operation('readCubeConnection', readCubeConnectionResponse) },
      [path + '/grant']: { post: operation('issueReadCubeGrant', readCubeGrantResponse, readCubeGrantRequest) },
      [path + '/sync']: { post: operation('syncReadCube', readCubeSyncResponse, readCubeSyncRequest) },
    },
    components: { securitySchemes: {
      session: { type: 'apiKey', in: 'cookie', name: 'omi_session' },
      bearer: { type: 'http', scheme: 'bearer' },
    } },
  };
}
