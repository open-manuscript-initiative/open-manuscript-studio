import type { ExchangeProfile } from './exchange';

// The published candidate contracts are still pinned to the original
// specification revision, irrespective of the documentation release.
export const CANONICAL_EXCHANGE_CONTRACT = Object.freeze({
  specification: 'OMI-SPEC-340',
  specVersion: '0.7.0',
  contractVersion: '0.1.0',
  canonicalVersion: '0.3.0',
  upstreamCommit: '840e25c0c6852741ce945b030bd846901048b354',
} as const);
export type CanonicalExchangeBlocker =
  | 'ROUTE_OUTSIDE_CANONICAL_SCOPE'
  | 'MAPPING_PROFILE_UNAVAILABLE'
  | 'SOURCE_VERSION_UNKNOWN'
  | 'TARGET_VERSION_UNVERIFIED'
  | 'CANONICAL_ARTIFACT_UNBOUND'
  | 'POLICY_UNVERIFIED'
  | 'VALIDATION_EVIDENCE_UNAVAILABLE'
  | 'MANDATORY_INVARIANTS_UNPROVEN';

export interface CanonicalExchangeReadiness {
  contract: typeof CANONICAL_EXCHANGE_CONTRACT;
  status: 'not-run';
  commitAuthorized: false;
  blockers: CanonicalExchangeBlocker[];
}

const nativeFormats = new Set(['docx', 'odt', 'jats', 'html', 'epub', 'idml']);
/** Local receipts are not canonical requests or results. No promotion by
 * successful envelope inspection, delivery, or a filename extension. */
export function canonicalExchangeReadiness(mapping: ExchangeProfile): CanonicalExchangeReadiness {
  const format = mapping.direction === 'import' ? mapping.source : mapping.target;
  const blockers: CanonicalExchangeBlocker[] = nativeFormats.has(format)
    ? [
      'MAPPING_PROFILE_UNAVAILABLE',
      mapping.direction === 'import' ? 'SOURCE_VERSION_UNKNOWN' : 'TARGET_VERSION_UNVERIFIED',
      'CANONICAL_ARTIFACT_UNBOUND', 'POLICY_UNVERIFIED',
      'VALIDATION_EVIDENCE_UNAVAILABLE', 'MANDATORY_INVARIANTS_UNPROVEN',
    ]
    : ['ROUTE_OUTSIDE_CANONICAL_SCOPE'];
  return { contract: CANONICAL_EXCHANGE_CONTRACT, status: 'not-run', commitAuthorized: false, blockers };
}
