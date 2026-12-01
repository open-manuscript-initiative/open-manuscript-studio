import type { OmiManuscript } from '../types/omi';
import { VALIDATION_CHECKS, VALIDATION_PROFILES, fingerprintValidationSubject, type ValidationProfile, type ValidationReport, type ValidationSubject, type ValidationSeverity, type ValidationCheckStatus } from '../model/validation';
import { OMI_STATE_DIGEST_CANONICALIZATION } from '../model/stateDigest';
import { assertValidationReport } from './validationReport';

const REPRESENTATION = 'studio-working-manuscript';
const EVIDENCE_CANONICALIZATION = 'studio-validation-evidence-json-v1';
const MAX_PER_CHECK = 64;
interface CheckRef { id: string; version: string }
interface Digest { algorithm: 'sha256'; value: string; canonicalization: string }
export interface WorkingStateReviewReport {
  profile: 'urn:omi:profile:validation-report-review:0.1.0';
  id: string;
  createdAt: string;
  manifest: { id: string; version: string; checks: CheckRef[] };
  subject: { kind: 'working-state'; representation: string; manuscriptId?: string; headRevisionId?: string; stateDigest: Digest; evidenceDigest: Digest };
  checks: (CheckRef & { status: ValidationCheckStatus; complete: boolean; truncated: boolean; knownError: boolean; diagnosticIds: string[] })[];
  diagnostics: { id: string; checkId: string; checkVersion: string; code: string; severity: ValidationSeverity; path: string }[];
  summary: { outcome: 'valid' | 'invalid' | 'indeterminate'; complete: boolean; errors: number; warnings: number; info: number };
  exclusions: string[];
}

export function workingStateReviewManifest(profile: ValidationProfile): WorkingStateReviewReport['manifest'] {
  return {
    id: 'urn:omi:studio:working-state:' + profile,
    version: '0.1.0',
    checks: VALIDATION_PROFILES[profile].map(id => ({ id, version: VALIDATION_CHECKS[id].version })),
  };
}

function boundedString(value: string): boolean {
  return value.length <= 512 && !Array.from(value).some(character => {
    const point = character.codePointAt(0)!;
    return point >= 0xd800 && point <= 0xdfff;
  });
}
function reviewSubject(subject: ValidationSubject): WorkingStateReviewReport['subject'] {
  for (const id of [subject.manuscriptId, subject.headRevisionId]) {
    if (id !== null && (!boundedString(id) || !id.trim())) throw new Error('INVALID_WORKING_STATE_BINDING');
  }
  return {
    kind: 'working-state', representation: REPRESENTATION,
    ...(subject.manuscriptId !== null ? { manuscriptId: subject.manuscriptId } : {}),
    ...(subject.headRevisionId !== null ? { headRevisionId: subject.headRevisionId } : {}),
    stateDigest: { algorithm: 'sha256', value: subject.stateDigest, canonicalization: OMI_STATE_DIGEST_CANONICALIZATION },
    evidenceDigest: { algorithm: 'sha256', value: subject.evidenceDigest, canonicalization: EVIDENCE_CANONICALIZATION },
  };
}

/** Recompute the same working-state and history evidence binding independently
 * of an exported report. A matching digest does not authenticate its author. */
export function currentWorkingStateReviewSubject(manuscript: OmiManuscript): WorkingStateReviewReport['subject'] {
  return reviewSubject(fingerprintValidationSubject(manuscript));
}

/** Translate trusted local validation observations; never use an imported
 * report to authorize a workspace write. Retain known errors even if findings
 * were truncated, and keep a fixed manifest independent of report claims. */
export function buildWorkingStateReviewReport(local: ValidationReport): WorkingStateReviewReport {
  assertValidationReport(local);
  const manifest = workingStateReviewManifest(local.profile);
  const diagnostics: WorkingStateReviewReport['diagnostics'] = [];
  const checks: WorkingStateReviewReport['checks'] = manifest.checks.map((ref, index) => {
    const check = local.checks[index]!;
    const linked = local.diagnostics.filter(item => item.checkId === ref.id);
    // Prioritize error findings when applying the wire report's 512-item bound.
    const ordered = [...linked.filter(item => item.severity === 'error'), ...linked.filter(item => item.severity !== 'error')];
    const diagnosticIds: string[] = [];
    let truncated = check.truncated || ordered.length > MAX_PER_CHECK;
    for (const item of ordered.slice(0, MAX_PER_CHECK)) {
      const code = item.code.toUpperCase();
      const usableCode = /^[A-Z][A-Z0-9_.-]{0,127}$/.test(code);
      const usablePath = boundedString(item.path) && /^(?:\/(?:[^~/]|~[01])*)*$/.test(item.path);
      if (!usableCode || !usablePath) truncated = true;
      diagnostics.push({ id: item.id, checkId: ref.id, checkVersion: ref.version,
        code: usableCode ? code : 'UNREPRESENTABLE_DIAGNOSTIC',
        severity: item.severity, path: usablePath ? item.path : '' });
      diagnosticIds.push(item.id);
    }
    const knownError = check.status === 'fail';
    const complete = check.complete && !truncated;
    const status = knownError ? 'fail' : check.status === 'error' ? 'error' : complete ? 'pass' : 'skipped';
    return { ...ref, status, complete, truncated, knownError, diagnosticIds };
  });
  const complete = checks.every(check => check.complete && !check.truncated);
  return {
    profile: 'urn:omi:profile:validation-report-review:0.1.0',
    id: 'studio-working-' + local.id, createdAt: local.createdAt, manifest,
    subject: reviewSubject(local.subject), checks, diagnostics,
    summary: { outcome: checks.some(check => check.knownError) ? 'invalid' : complete ? 'valid' : 'indeterminate',
      complete, errors: diagnostics.filter(item => item.severity === 'error').length,
      warnings: diagnostics.filter(item => item.severity === 'warning').length,
      info: diagnostics.filter(item => item.severity === 'info').length },
    exclusions: [...local.exclusions,
      'Studio local validation only; no independent validator or complete OMI conformance assessment.',
      'No source-to-target semantic equivalence, authentication or durable storage evidence.',
      ...(local.profile === 'authoring' ? ['Portable exchange schema, binary asset payloads and publication preflight are not checked.'] : []),
      'Diagnostic target and related identifiers are omitted; wire findings are bounded to 64 per check.',
    ],
  };
}
