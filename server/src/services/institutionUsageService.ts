import { identityPrisma } from '../lib/identityPrisma.js';
import { utcUsageMonth, usageIncrement, type UsageMetric } from './institutionUsagePolicy.js';
import type { InstitutionServiceObservation } from './subscriptionPolicy.js';

// Aggregate only. A successful observed HTTP operation is one count, not a billable event.
export async function recordInstitutionUsage(institutionId: string, metric: UsageMetric, observation: InstitutionServiceObservation, now: Date): Promise<void> {
  const month = utcUsageMonth(now);
  const increment = usageIncrement(observation);
  await identityPrisma.$executeRaw`INSERT INTO institution_monthly_service_usage (institution_id, month, metric, eligible_count, ineligible_count, unavailable_count)
    VALUES (${institutionId}::uuid, ${month}, ${metric}, ${increment.eligible}::bigint, ${increment.ineligible}::bigint, ${increment.unavailable}::bigint)
    ON CONFLICT (institution_id, month, metric) DO UPDATE SET
      eligible_count = institution_monthly_service_usage.eligible_count + EXCLUDED.eligible_count,
      ineligible_count = institution_monthly_service_usage.ineligible_count + EXCLUDED.ineligible_count,
      unavailable_count = institution_monthly_service_usage.unavailable_count + EXCLUDED.unavailable_count`;
}
