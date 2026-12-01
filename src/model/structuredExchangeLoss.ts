import type { ExchangeReport } from './exchange';
import type { MetadataConversionObservation } from './metadataConversion';

export interface AdapterLossObservation {
  code: string;
  targetId: string;
  severity: 'warning';
}
export interface StructuredLossFinding {
  origin: 'semantic' | 'metadata';
  code: string;
  locator: string;
  disposition: 'loss' | 'normalized' | 'unverified' | 'preserved';
}
export interface StructuredLossSummary {
  profile: 'urn:omi:studio:structured-loss-observations:0.1.0';
  evidence: 'adapter-reported';
  coverage: 'incomplete';
  sourceDigest: string;
  candidateDigest: string | null;
  findings: StructuredLossFinding[];
  counts: Record<StructuredLossFinding['disposition'], number>;
  unclassifiedEvents: number;
  totalMaterialLosses: null;
  lossless: false;
}

const semanticCodes = new Set([
  'source-attribution-not-preserved', 'citation-relationship-not-preserved',
  'cross-reference-relationship-not-preserved', 'note-not-preserved',
  'note-role-projected-as-text', 'note-role-projected-as-footnote', 'visual-object-projected-as-text',
]);
const validCode = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value);
const validLocator = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 512 && !Array.from(value).some(character => { const code = character.charCodeAt(0); return code < 32 || code === 127; });
export function collectAdapterLossObservations(result: unknown): AdapterLossObservation[] {
  if (!result || typeof result !== 'object') return [];
  const output: AdapterLossObservation[] = [];
  for (const key of ['semanticLosses', 'diagnostics'] as const) {
    const values = (result as Record<string, unknown>)[key];
    if (!Array.isArray(values)) continue;
    for (const item of values) {
      if (!item || typeof item !== 'object' || !validCode(item.code) || !validLocator(item.targetId) || item.severity !== 'warning') continue;
      // Generic diagnostics do not imply semantic loss. Typed loss arrays
      // retain unknown codes as unverified, not as known material losses.
      if (key === 'diagnostics' && !semanticCodes.has(item.code)) continue;
      output.push({ code: item.code, targetId: item.targetId, severity: 'warning' });
    }
  }
  return output;
}

const metadataDisposition: Record<MetadataConversionObservation['disposition'], StructuredLossFinding['disposition']> = {
  omitted: 'loss', normalized: 'normalized', preserved: 'preserved', unverified: 'unverified',
};
/** Deterministic local projection, not the canonical loss-report wire schema.
 * Never infer loss from free-text warnings or infer completeness from counts.
 * No warning messages or authored text are copied into this projection.
 */
export function summarizeStructuredLoss(report: ExchangeReport): StructuredLossSummary {
  const unique = new Map<string, StructuredLossFinding>();
  const add = (finding: StructuredLossFinding) => {
    unique.set(JSON.stringify([finding.origin, finding.code, finding.locator, finding.disposition]), finding);
  };
  for (const item of report.adapterLossObservations ?? []) {
    if (!validCode(item.code) || !validLocator(item.targetId)) continue;
    add({ origin: 'semantic', code: item.code, locator: item.targetId,
      disposition: semanticCodes.has(item.code) ? 'loss' : 'unverified' });
  }
  for (const item of report.metadataConversion ?? []) {
    if (!validCode(item.code) || !validLocator(item.sourceLocator) || !Object.hasOwn(metadataDisposition, item.disposition)) continue;
    add({ origin: 'metadata', code: item.code, locator: item.sourceLocator, disposition: metadataDisposition[item.disposition] });
  }
  const findings = [...unique.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, item]) => item);
  const counts = { loss: 0, normalized: 0, unverified: 0, preserved: 0 };
  for (const finding of findings) counts[finding.disposition]++;
  return { profile: 'urn:omi:studio:structured-loss-observations:0.1.0', evidence: 'adapter-reported',
    coverage: 'incomplete', sourceDigest: report.source.digest,
    candidateDigest: report.output?.digest ?? report.preparedCandidate?.digest ?? null,
    findings, counts,
    unclassifiedEvents: report.events.filter(event => event.severity !== 'info').length,
    totalMaterialLosses: null, lossless: false };
}
