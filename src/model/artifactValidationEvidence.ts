import type { ExchangeFormat } from './exchange';

// OMI-SPEC-180 report-review wire representation (0.1.0).
// The manifest identifies only the checks actually implemented here.
export interface ArtifactValidationReport {
  profile: 'urn:omi:profile:validation-report-review:0.1.0';
  id: string;
  createdAt: string;
  manifest: { id: string; version: '0.1.0'; checks: { id: string; version: '0.1.0' }[] };
  subject: {
    kind: 'raw-file';
    representation: string;
    stateDigest: { algorithm: 'sha256'; value: string; canonicalization: 'raw-file-bytes' };
  };
  checks: {
    id: string; version: '0.1.0'; status: 'pass' | 'fail' | 'skipped';
    complete: boolean; truncated: false; knownError: boolean; diagnosticIds: string[];
  }[];
  diagnostics: {
    id: string; checkId: string; checkVersion: '0.1.0'; code: string;
    severity: 'error' | 'warning'; path: '';
  }[];
  summary: { outcome: 'valid' | 'invalid' | 'indeterminate'; complete: boolean; errors: number; warnings: number; info: 0 };
  exclusions: string[];
}
export interface ArtifactValidationEvidence {
  role: 'source' | 'target';
  report: ArtifactValidationReport;
}
const envelopeFormats = new Set<ExchangeFormat>(['omi', 'omi-json', 'docx', 'odt', 'idml', 'epub', 'html', 'jats', 'pdf']);

export function artifactValidationManifest(format: ExchangeFormat): ArtifactValidationReport['manifest'] {
  return {
    id: 'urn:omi:studio:artifact-preflight:' + format,
    version: '0.1.0',
    checks: [
      { id: format === 'omi-json' ? 'studio-portable-json-parser' : 'studio-artifact-envelope', version: '0.1.0' },
      { id: 'independent-native-validation', version: '0.1.0' },
      { id: 'semantic-preservation', version: '0.1.0' },
    ],
  };
}

/** Consume the result of the existing local preflight and its actual raw-byte
 * digest, not a purported native-validator verdict supplied by an adapter.
 * A nonempty unsupported format is not a successful format check.
 * Full independent validation and semantic comparison have not run here. */
export function buildArtifactValidationEvidence(
  role: ArtifactValidationEvidence['role'], format: ExchangeFormat,
  artifactDigest: string, nonempty: boolean, envelopeAccepted: boolean,
  createdAt: string,
): ArtifactValidationEvidence {
  if (!/^sha256:[a-f0-9]{64}$/.test(artifactDigest)) throw new Error('INVALID_ARTIFACT_DIGEST');
  const manifest = artifactValidationManifest(format);
  const diagnostics: ArtifactValidationReport['diagnostics'] = [];
  const checks: ArtifactValidationReport['checks'] = manifest.checks.map((ref, index) => {
    const status = index !== 0 ? 'skipped' : !nonempty || !envelopeAccepted ? 'fail' : envelopeFormats.has(format) ? 'pass' : 'skipped';
    const code = status === 'pass' ? null : status === 'fail' ? 'ARTIFACT_PREFLIGHT_FAILED'
      : index === 0 ? 'FORMAT_PREFLIGHT_UNAVAILABLE'
        : index === 1 ? 'INDEPENDENT_NATIVE_VALIDATION_NOT_RUN' : 'SEMANTIC_PRESERVATION_NOT_ASSESSED';
    const diagnosticIds: string[] = [];
    if (code) {
      const id = 'finding-' + index;
      diagnostics.push({ id, checkId: ref.id, checkVersion: ref.version, code,
        severity: status === 'fail' ? 'error' : 'warning', path: '' });
      diagnosticIds.push(id);
    }
    return { ...ref, status, complete: status !== 'skipped', truncated: false, knownError: status === 'fail', diagnosticIds };
  });
  const errors = diagnostics.filter(item => item.severity === 'error').length;
  return { role, report: {
    profile: 'urn:omi:profile:validation-report-review:0.1.0',
    id: 'studio-' + role + '-' + format + '-' + artifactDigest.slice(7),
    createdAt, manifest,
    subject: { kind: 'raw-file', representation: format,
      stateDigest: { algorithm: 'sha256', value: artifactDigest.slice(7), canonicalization: 'raw-file-bytes' } },
    checks, diagnostics,
    summary: { outcome: errors ? 'invalid' : 'indeterminate', complete: false,
      errors, warnings: diagnostics.length - errors, info: 0 },
    exclusions: [
      'Local preflight only; no independent validator or full native conformance.',
      'No security, privacy, accessibility, rendering or semantic equivalence assessment.',
      'No authentication, durable storage or authorization evidence.',
    ],
  } };
}
