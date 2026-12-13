import 'dotenv/config';

import { z } from 'zod';

const enabledByDefault = () => z.enum(['true', 'false'])
  .default('true')
  .transform((value) => value === 'true');

const mode = z.enum(['shared', 'coordination-only']);

// Reused by the full environment schema so typos fail at API startup.
export const serverComputeEnvironmentSchema = z.object({
  STUDIO_COMPUTE_MODE: mode.default('shared'),
  STUDIO_REMOTE_RENDER_ENABLED: enabledByDefault(),
  STUDIO_REMOTE_IMPORT_ENABLED: enabledByDefault(),
  STUDIO_REMOTE_CONVERSION_ENABLED: enabledByDefault(),
  STUDIO_REMOTE_VALIDATION_ENABLED: enabledByDefault(),
});

// Zod freezes both levels on parse. Neither shape may include operator settings.
export const serverComputePolicySchema = z.strictObject({
  protocol: z.literal('omi-server-compute-policy/1'),
  mode,
  operations: z.strictObject({
    renderPdf: z.boolean(),
    pressPdf: z.boolean(),
    pressProof: z.boolean(),
    inspectPdf: z.boolean(),
    slicePdf: z.boolean(),
    importPdf: z.boolean(),
    validateJats: z.boolean(),
  }).readonly(),
}).refine(value => value.mode !== 'coordination-only' || !Object.values(value.operations).some(Boolean))
  .refine(value => !value.operations.pressPdf || value.operations.renderPdf)
  .readonly();
export type ServerComputePolicy = z.infer<typeof serverComputePolicySchema>;
export type ServerComputeOperation = keyof ServerComputePolicy['operations'];

/** Operator permission only; this does not assert worker/tool availability. */
export function readServerComputePolicy(environment: Record<string, unknown>): ServerComputePolicy {
  const config = serverComputeEnvironmentSchema.parse(environment);
  const shared = config.STUDIO_COMPUTE_MODE === 'shared';
  const render = shared && config.STUDIO_REMOTE_RENDER_ENABLED;
  const conversion = shared && config.STUDIO_REMOTE_CONVERSION_ENABLED;
  return serverComputePolicySchema.parse({
    protocol: 'omi-server-compute-policy/1',
    mode: config.STUDIO_COMPUTE_MODE,
    operations: {
      renderPdf: render,
      pressPdf: render && conversion,
      pressProof: conversion,
      inspectPdf: conversion,
      slicePdf: conversion,
      importPdf: shared && config.STUDIO_REMOTE_IMPORT_ENABLED,
      validateJats: shared && config.STUDIO_REMOTE_VALIDATION_ENABLED,
    },
  });
}

// A restart applies policy changes. Do not depend on database/auth configuration
// here: the same boundary also protects routers mounted independently in tests.
export const serverComputePolicy = readServerComputePolicy(process.env);
