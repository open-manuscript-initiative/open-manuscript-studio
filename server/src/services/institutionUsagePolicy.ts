import type { InstitutionServiceActor, InstitutionServiceObservation } from './subscriptionPolicy.js';
export const usageMetrics = ['institutional-administration', 'institutional-api'] as const;
export type UsageMetric = typeof usageMetrics[number];
export function utcUsageMonth(now: Date): string { return now.toISOString().slice(0, 7); }
export function isUsageMonth(value: string): boolean { return value.length === 7 && /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(value); }
export function usageMetricForActor(actor: InstitutionServiceActor): UsageMetric {
  return actor.kind === 'member' ? 'institutional-administration' : 'institutional-api';
}
export function usageIncrement(observation: InstitutionServiceObservation) {
  return { eligible: observation === 'eligible' ? 1 : 0, ineligible: observation === 'not-eligible' ? 1 : 0, unavailable: observation === 'unavailable' ? 1 : 0 };
}
export function summarizeUsage(metric: UsageMetric, row?: { eligibleCount: bigint; ineligibleCount: bigint; unavailableCount: bigint; advisoryLimit: number | null }) {
  const eligible = row?.eligibleCount ?? 0n;
  const ineligible = row?.ineligibleCount ?? 0n;
  const unavailable = row?.unavailableCount ?? 0n;
  const total = eligible + ineligible + unavailable;
  const limit = row?.advisoryLimit ?? null;
  const threshold = limit === null ? 'unset' : total > BigInt(limit) ? 'exceeded' : total === BigInt(limit) ? 'reached' : 'below';
  return { metric, total: total.toString(), eligible: eligible.toString(), ineligible: ineligible.toString(), unavailable: unavailable.toString(), limit, threshold };
}
