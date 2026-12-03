// Internal, unapproved estimate catalogue. Never use to charge or grant service access.
export const draftCatalogueVersion = 'draft-2026-12-03';
export const draftPricedPlans = ['journal', 'publisher', 'institutional'] as const;
export const draftBillingIntervals = ['monthly', 'yearly'] as const;
export const draftPriceCatalogue = {
  journal: { monthly: 2900, yearly: 29000 },
  publisher: { monthly: 7900, yearly: 79000 },
  institutional: { monthly: 14900, yearly: 149000 },
} as const;
export function isBillingDate(value: string): boolean {
  if (value.length !== 10 || !/^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
export function buildBillingDraft(input: { planCode: typeof draftPricedPlans[number]; billingInterval: typeof draftBillingIntervals[number]; periodStart: string }) {
  if (!isBillingDate(input.periodStart) || !draftPricedPlans.includes(input.planCode) || !draftBillingIntervals.includes(input.billingInterval)) return null;
  const start = new Date(input.periodStart + 'T00:00:00Z');
  const months = input.billingInterval === 'monthly' ? 1 : 12;
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(start.getUTCDate(), last));
  const periodEnd = end.toISOString().slice(0,10);
  if (!isBillingDate(periodEnd)) return null;
  return { ...input, periodEnd, currency: 'EUR' as const, amountMinor: draftPriceCatalogue[input.planCode][input.billingInterval], catalogueVersion: draftCatalogueVersion };
}
