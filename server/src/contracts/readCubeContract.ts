import { z } from 'zod';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const token = z.string().uuid();
const timestamp = z.string().datetime();

export const readCubeGrantRequest = z.strictObject({
  binding: digest,
  mode: z.enum(['connect', 'refresh']),
});
export const readCubeSyncRequest = z.strictObject({
  binding: digest,
  grant: token,
  key: z.string().regex(/^[\x21-\x7e]{1,8192}$/).optional(),
});
export const readCubeConnectionResponse = z.strictObject({
  binding: digest.nullable(), host: z.string().nullable(), connected: z.boolean(),
  connectionId: z.string().nullable(), checkedAt: timestamp.nullable(),
});
export const readCubeGrantResponse = z.strictObject({
  grant: token, expiresAt: timestamp,
});
const text = z.string();
const names = z.array(z.strictObject({ literal: text, given: text, family: text })).max(500);
export const readCubeRecord = z.strictObject({
  id: digest, title: text.min(1).max(8192), subtitle: text.optional(), type: text.optional(),
  author: names.optional(), editor: names.optional(), translator: names.optional(),
  issued: z.union([z.strictObject({ raw: text }), z.strictObject({
    'date-parts': z.array(z.array(z.number().int()).max(3)).length(1),
  })]).optional(),
  'container-title': text.optional(), publisher: text.optional(), 'publisher-place': text.optional(),
  volume: text.optional(), issue: text.optional(), page: text.optional(), language: text.optional(),
  DOI: text.optional(), ISBN: text.optional(), ISSN: text.optional(), PMID: text.optional(),
  PMCID: text.optional(), URL: text.optional(),
});
export const readCubeSyncResponse = z.strictObject({
  items: z.array(readCubeRecord).max(10000), connectionId: z.string(), checkedAt: timestamp,
});
export const readCubeError = z.strictObject({
  error: z.strictObject({ code: z.string(), message: z.string().optional() }),
});
export type ReadCubeConnection = z.infer<typeof readCubeConnectionResponse>;
export type ReadCubeGrant = z.infer<typeof readCubeGrantResponse>;
export type ReadCubeSync = z.infer<typeof readCubeSyncResponse>;
export type ReadCubeMode = z.infer<typeof readCubeGrantRequest>['mode'];
