import { capturePublicationProcessor, type PublicationProcessorSession } from './publicationProcessor';
import { readValidationResponse } from './validationResponse';

export const PRESS_VALIDATION_CONNECTION_PROTOCOL = 'omi-press-validation-connection/1';
export const PRESS_VALIDATION_CONNECTION_REPORT_BYTES = 16 * 1024;
export type PressValidationStandard = 'pdfx-4' | 'pdfx-1a';
export type PressValidationConnectionRequest =
  | { action: 'inspect' }
  | { action: 'test'; standard: PressValidationStandard };
export type PressValidationConnectionStatus = 'not-configured' | 'unavailable' | 'available'
  | 'sample-not-configured' | 'sample-passed' | 'sample-failed';
export interface PressValidationConnectionReport {
  readonly protocol: typeof PRESS_VALIDATION_CONNECTION_PROTOCOL;
  readonly action: 'inspect' | 'test';
  readonly standard?: PressValidationStandard;
  readonly checkedAt: string;
  readonly policy: 'optional' | 'required' | 'invalid';
  readonly status: PressValidationConnectionStatus;
  readonly engine?: Readonly<{ name: string; version: string }>;
  readonly profiles: readonly Readonly<{ standard: PressValidationStandard; sha256: string; sampleConfigured: boolean }>[];
  readonly sample?: Readonly<{ standard: PressValidationStandard; sha256: string; status: 'passed' | 'failed' }>;
}

const invalid = () => new Error('Invalid press validation connection evidence.');
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function fields(value: Record<string, unknown>, required: string[], optional: string[] = []): boolean {
  return required.every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}
const standard = (value: unknown): value is PressValidationStandard => value === 'pdfx-4' || value === 'pdfx-1a';
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const identity = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 120
  && value === value.trim() && Array.from(value).every(character => {
    const code = character.charCodeAt(0);
    return code >= 32 && code !== 127;
  });

export function parsePressValidationConnectionRequest(value: unknown): PressValidationConnectionRequest {
  if (!record(value)) throw invalid();
  if (value.action === 'inspect' && fields(value, ['action'])) return { action: 'inspect' };
  if (value.action === 'test' && fields(value, ['action', 'standard']) && standard(value.standard)) {
    return { action: 'test', standard: value.standard };
  }
  throw invalid();
}

/** A readiness result is never a certificate for the current publication. */
export function parsePressValidationConnectionReport(value: unknown, request: PressValidationConnectionRequest): PressValidationConnectionReport {
  const expected = parsePressValidationConnectionRequest(request);
  if (!record(value) || !fields(value, ['protocol', 'action', 'checkedAt', 'policy', 'status', 'profiles'],
    ['standard', 'engine', 'sample']) || value.protocol !== PRESS_VALIDATION_CONNECTION_PROTOCOL
    || value.action !== expected.action || (expected.action === 'test'
      ? value.standard !== expected.standard : Object.hasOwn(value, 'standard'))
    || typeof value.checkedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.checkedAt)
    || !Number.isFinite(Date.parse(value.checkedAt)) || new Date(value.checkedAt).toISOString() !== value.checkedAt
    || typeof value.policy !== 'string' || !['optional', 'required', 'invalid'].includes(value.policy)
    || typeof value.status !== 'string' || !['not-configured', 'unavailable', 'available', 'sample-not-configured', 'sample-passed', 'sample-failed'].includes(value.status)
    || !Array.isArray(value.profiles) || value.profiles.length > 2) throw invalid();
  const profiles = value.profiles.map(profile => {
    if (!record(profile) || !fields(profile, ['standard', 'sha256', 'sampleConfigured'])
      || !standard(profile.standard) || !digest(profile.sha256) || typeof profile.sampleConfigured !== 'boolean') throw invalid();
    return Object.freeze({ standard: profile.standard, sha256: profile.sha256, sampleConfigured: profile.sampleConfigured });
  });
  if (new Set(profiles.map(profile => profile.standard)).size !== profiles.length) throw invalid();
  let engine: PressValidationConnectionReport['engine'];
  if (Object.hasOwn(value, 'engine')) {
    if (!record(value.engine) || !fields(value.engine, ['name', 'version'])
      || !identity(value.engine.name) || !identity(value.engine.version)) throw invalid();
    engine = Object.freeze({ name: value.engine.name, version: value.engine.version });
  }
  let sample: PressValidationConnectionReport['sample'];
  if (Object.hasOwn(value, 'sample')) {
    if (!record(value.sample) || !fields(value.sample, ['standard', 'sha256', 'status'])
      || expected.action !== 'test' || value.sample.standard !== expected.standard || !digest(value.sample.sha256)
      || (value.sample.status !== 'passed' && value.sample.status !== 'failed')) throw invalid();
    sample = Object.freeze({ standard: expected.standard, sha256: value.sample.sha256, status: value.sample.status });
  }
  const status = value.status as PressValidationConnectionStatus;
  const noEngine = status === 'not-configured' || status === 'unavailable';
  if ((value.policy === 'invalid' && status !== 'unavailable')
    || (noEngine && (engine || profiles.length || sample))
    || (!noEngine && (!engine || !profiles.length))
    || (expected.action === 'inspect' && !['not-configured', 'unavailable', 'available'].includes(status))
    || (expected.action === 'test' && status === 'available')) throw invalid();
  if (expected.action === 'test' && !noEngine) {
    const profile = profiles.find(candidate => candidate.standard === expected.standard);
    if (!profile || (status === 'sample-not-configured' && (profile.sampleConfigured || sample))
      || (status === 'sample-passed' && (!profile.sampleConfigured || sample?.status !== 'passed'))
      || (status === 'sample-failed' && (!profile.sampleConfigured || sample?.status !== 'failed'))) throw invalid();
  } else if (sample) throw invalid();
  return Object.freeze({ protocol: PRESS_VALIDATION_CONNECTION_PROTOCOL, action: expected.action,
    ...(expected.action === 'test' ? { standard: expected.standard } : {}), checkedAt: value.checkedAt,
    policy: value.policy as PressValidationConnectionReport['policy'], status,
    ...(engine ? { engine } : {}), profiles: Object.freeze(profiles), ...(sample ? { sample } : {}) });
}

export interface PressValidationConnectionResult {
  readonly report: PressValidationConnectionReport;
  readonly processor: PublicationProcessorSession;
}

/** Explicit, fixed control request. No manuscript, path, executable or license is sent. */
export async function requestPressValidationConnection(
  input: PressValidationConnectionRequest,
  signal: AbortSignal,
  captured?: (processor: PublicationProcessorSession) => void,
): Promise<PressValidationConnectionResult> {
  const request = parsePressValidationConnectionRequest(input);
  signal.throwIfAborted();
  const processor = await capturePublicationProcessor(signal);
  signal.throwIfAborted();
  captured?.(processor);
  processor.assertCurrent();
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(request.action === 'inspect' ? 30_000 : 140_000)]);
  const response = await processor.post('/validate/press-connection', 'application/json', 'application/json', JSON.stringify(request), bounded);
  if (response.redirected) {
    await response.body?.cancel().catch(() => {});
    throw invalid();
  }
  const report = parsePressValidationConnectionReport(await readValidationResponse(response, PRESS_VALIDATION_CONNECTION_REPORT_BYTES, bounded), request);
  bounded.throwIfAborted();
  processor.assertCurrent();
  return Object.freeze({ report, processor });
}
