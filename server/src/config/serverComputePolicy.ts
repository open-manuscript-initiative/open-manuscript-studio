import 'dotenv/config';

import { z } from 'zod';

const enabledByDefault = () => z.enum(['true', 'false'])
  .default('true')
  .transform((value) => value === 'true');

// Reused by the full environment schema so typos fail at API startup.
export const serverComputeEnvironmentSchema = z.object({
  STUDIO_COMPUTE_MODE: z.enum(['shared', 'coordination-only']).default('shared'),
  STUDIO_REMOTE_RENDER_ENABLED: enabledByDefault(),
  STUDIO_REMOTE_IMPORT_ENABLED: enabledByDefault(),
  STUDIO_REMOTE_CONVERSION_ENABLED: enabledByDefault(),
  STUDIO_REMOTE_VALIDATION_ENABLED: enabledByDefault(),
});

export type ServerComputeOperation =
  | 'renderPdf'
  | 'pressPdf'
  | 'pressProof'
  | 'inspectPdf'
  | 'slicePdf'
  | 'importPdf'
  | 'validateJats';

export interface ServerComputePolicy {
  readonly protocol: 'omi-server-compute-policy/1';
  readonly mode: 'shared' | 'coordination-only';
  readonly operations: Readonly<Record<ServerComputeOperation, boolean>>;
}

/** Operator permission only; this does not assert worker/tool availability. */
export function readServerComputePolicy(environment: Record<string, unknown>): ServerComputePolicy {
  const config = serverComputeEnvironmentSchema.parse(environment);
  const shared = config.STUDIO_COMPUTE_MODE === 'shared';
  const render = shared && config.STUDIO_REMOTE_RENDER_ENABLED;
  const conversion = shared && config.STUDIO_REMOTE_CONVERSION_ENABLED;
  return Object.freeze({
    protocol: 'omi-server-compute-policy/1',
    mode: config.STUDIO_COMPUTE_MODE,
    operations: Object.freeze({
      renderPdf: render,
      pressPdf: render && conversion,
      pressProof: conversion,
      inspectPdf: conversion,
      slicePdf: conversion,
      importPdf: shared && config.STUDIO_REMOTE_IMPORT_ENABLED,
      validateJats: shared && config.STUDIO_REMOTE_VALIDATION_ENABLED,
    }),
  });
}

// A restart applies policy changes. Do not depend on database/auth configuration
// here: the same boundary also protects routers mounted independently in tests.
export const serverComputePolicy = readServerComputePolicy(process.env);
