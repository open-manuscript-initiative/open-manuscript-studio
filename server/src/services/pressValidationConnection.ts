import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { buildPdfWorkerEnvironment } from '../security/pdfWorkerEnvironment.js';
import { runPdfSubprocess } from '../security/pdfSubprocess.js';
import { workstationCancellationCheckpoint } from '../security/workstationCancellation.js';
import { createPublicationStageDirectory, removePublicationStageDirectory } from '../security/workstationWorkspace.js';
import { MAX_PRESS_VALIDATION_CONNECTION_INPUT_BYTES, MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES } from '../security/pdfWorkerTransport.js';

const standard = z.enum(['pdfx-4', 'pdfx-1a']);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const identity = z.string().min(1).max(120).refine(value => value === value.trim()
  && Array.from(value).every(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127));
const engine = z.object({ name: identity, version: identity }).strict();
const profile = z.object({ standard, sha256, sampleConfigured: z.boolean() }).strict();
const sample = z.object({ standard, sha256, status: z.enum(['passed', 'failed']) }).strict();
const resultFields = {
  action: z.enum(['inspect', 'test']),
  standard: standard.optional(),
  status: z.enum(['not-configured', 'unavailable', 'available', 'sample-not-configured', 'sample-passed', 'sample-failed']),
  engine: engine.optional(),
  profiles: z.array(profile).max(2),
  sample: sample.optional(),
};
export const pressValidationConnectionRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('inspect') }).strict(),
  z.object({ action: z.literal('test'), standard }).strict(),
]);
export type PressValidationConnectionRequest = z.infer<typeof pressValidationConnectionRequestSchema>;

/** Fixed selectors only: no user paths, commands, credentials or PDF bytes. */
export function parsePressValidationConnectionRequest(input: Buffer): PressValidationConnectionRequest {
  if (!Buffer.isBuffer(input) || input.length === 0 || input.length > MAX_PRESS_VALIDATION_CONNECTION_INPUT_BYTES) {
    throw new Error('Invalid press validation connection request.');
  }
  return pressValidationConnectionRequestSchema.parse(JSON.parse(input.toString('utf8')));
}

function coherent(value: z.infer<z.ZodObject<typeof resultFields>>): boolean {
  if ((value.action === 'test') !== (value.standard !== undefined)) return false;
  if (new Set(value.profiles.map(item => item.standard)).size !== value.profiles.length) return false;
  if (value.status === 'not-configured' || value.status === 'unavailable') {
    return value.engine === undefined && value.profiles.length === 0 && value.sample === undefined;
  }
  if (!value.engine || value.profiles.length === 0) return false;
  if (value.action === 'inspect') return value.status === 'available' && value.sample === undefined;
  if (value.status === 'available') return false;
  const selected = value.profiles.find(item => item.standard === value.standard);
  if (!selected) return false;
  if (value.status === 'sample-not-configured') return !selected.sampleConfigured && value.sample === undefined;
  const specimen = value.sample;
  return selected.sampleConfigured && specimen !== undefined && specimen.standard === value.standard
    && ((value.status === 'sample-passed' && specimen.status === 'passed')
      || (value.status === 'sample-failed' && specimen.status === 'failed'));
}

const adapterSchema = z.object({ protocol: z.literal('omi-press-validator-adapter/1'), ...resultFields }).strict()
  .refine(coherent, 'Contradictory validator adapter evidence.')
  .refine(value => value.status !== 'not-configured' && value.status !== 'unavailable', 'Unavailable adapter evidence.');
export const pressValidationConnectionReportSchema = z.object({
  protocol: z.literal('omi-press-validation-connection/1'),
  checkedAt: z.string().datetime({ precision: 3 }),
  policy: z.enum(['optional', 'required', 'invalid']),
  ...resultFields,
}).strict().refine(coherent, 'Contradictory validator connection evidence.')
  .refine(value => value.policy !== 'invalid' || value.status === 'unavailable', 'Invalid policy evidence.');
export type PressValidationConnectionReport = z.infer<typeof pressValidationConnectionReportSchema>;

/** The API must revalidate the worker's bounded result against its exact request. */
export function validatePressValidationConnectionReport(value: unknown, request: PressValidationConnectionRequest): PressValidationConnectionReport {
  const report = pressValidationConnectionReportSchema.parse(value);
  if (report.action !== request.action || report.standard !== (request.action === 'test' ? request.standard : undefined)) {
    throw new Error('Mismatched validator connection response.');
  }
  return report;
}

async function readAdapterReport(path: string): Promise<unknown> {
  // Refuse links and non-regular files. Read at most the fixed report limit,
  // even when a faulty installed adapter grows its output after stat().
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size === 0 || info.size > MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES) throw new Error('Invalid adapter report.');
    const buffer = Buffer.alloc(MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES + 1);
    const result = await file.read(buffer, 0, buffer.length, 0);
    if (result.bytesRead === 0 || result.bytesRead > MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES) throw new Error('Invalid adapter report.');
    return JSON.parse(buffer.subarray(0, result.bytesRead).toString('utf8'));
  } finally { await file.close(); }
}

/** Run only in the selected workstation or isolated worker, never in the API.
 * A protocol-less older adapter remains usable for normal PDF export; this
 * optional connection probe simply reports unavailable. No fallback is made.
 */
export async function executePressValidationConnection(input: Buffer): Promise<Buffer> {
  const request = parsePressValidationConnectionRequest(input);
  workstationCancellationCheckpoint();
  const configuredPolicy = process.env.PRINT_PDFX_VALIDATION_POLICY ?? 'optional';
  const policy = configuredPolicy === 'optional' || configuredPolicy === 'required' ? configuredPolicy : 'invalid';
  const base: Omit<PressValidationConnectionReport, 'status' | 'profiles' | 'engine' | 'sample'> = {
    protocol: 'omi-press-validation-connection/1' as const,
    action: request.action,
    ...(request.action === 'test' ? { standard: request.standard } : {}),
    checkedAt: new Date().toISOString(), policy,
  };
  const unavailable = () => ({ ...base, status: 'unavailable' as const, profiles: [] });
  let report: PressValidationConnectionReport = unavailable();
  const executable = process.env.PRINT_PDFX_VALIDATOR_BIN;
  if (policy !== 'invalid' && executable === undefined) {
    report = { ...base, status: 'not-configured', profiles: [] };
  } else if (policy !== 'invalid' && executable && isAbsolute(executable) && !executable.includes('\0')) {
    const directory = await createPublicationStageDirectory('omi-press-connection-');
    try {
      const reportPath = join(directory, 'connection.json');
      const args = request.action === 'inspect' ? ['--probe', reportPath] : ['--test', request.standard, reportPath];
      // One bounded invocation. The adapter's test has at most two 10-second
      // version checks and one 100-second specimen check; total budget 120s.
      const result = await runPdfSubprocess(executable, args, {
        cwd: directory, env: buildPdfWorkerEnvironment('poppler'),
        timeoutMs: request.action === 'inspect' ? 20_000 : 120_000, maxOutputChars: 4096,
      });
      if (result.exitCode !== 0) throw new Error('Validator connection unavailable.');
      const adapter = adapterSchema.parse(await readAdapterReport(reportPath));
      report = validatePressValidationConnectionReport({ ...base,
        action: adapter.action, ...(adapter.standard ? { standard: adapter.standard } : {}),
        status: adapter.status, profiles: adapter.profiles,
        ...(adapter.engine ? { engine: adapter.engine } : {}),
        ...(adapter.sample ? { sample: adapter.sample } : {}),
      }, request);
    } catch {
      // Never expose raw subprocess text, local paths or license details.
      workstationCancellationCheckpoint();
      report = unavailable();
    } finally { await removePublicationStageDirectory(directory); }
  }
  workstationCancellationCheckpoint();
  return Buffer.from(JSON.stringify(validatePressValidationConnectionReport({ ...report, checkedAt: new Date().toISOString() }, request)));
}
