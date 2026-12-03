/** Hosted service catalogue, not a document authorization mechanism. No billing or enforcement in this pilot. */
export const subscriptionPlanCodes = ['journal', 'publisher', 'institutional', 'enterprise'] as const;
export const subscriptionStatuses = ['trial', 'active', 'suspended', 'cancelled'] as const;
export const personalFeatures = ['authoring', 'research', 'references', 'personal-layout', 'import-export', 'own-document-access', 'personal-publishing'] as const;
const journal = ['managed-editorial', 'assignment-reporting'] as const;
const publisher = [...journal, 'managed-prepress', 'publisher-workflows'] as const;
const institutional = [...publisher, 'managed-storage', 'institutional-sso', 'institutional-administration', 'institutional-api'] as const;
export const planFeatures = { journal, publisher, institutional, enterprise: institutional } as const;
export type PlanCode = typeof subscriptionPlanCodes[number];
export type SubscriptionStatus = typeof subscriptionStatuses[number];
export type InstitutionalFeature = typeof institutional[number];
export interface SubscriptionSnapshot { planCode: string; status: string; startsAt: Date; endsAt: Date }
export function resolveInstitutionalServiceAccess(input: { accountActive: boolean; institutionActive: boolean; explicitlyGranted: boolean; subscription: SubscriptionSnapshot | null }, now: Date) {
  const sub = input.subscription;
  if (!input.accountActive || !input.institutionActive || !input.explicitlyGranted || !sub) return { eligible: false, features: [] as readonly InstitutionalFeature[] };
  if (!subscriptionPlanCodes.includes(sub.planCode as PlanCode) || !['trial', 'active'].includes(sub.status) || !(sub.startsAt <= now && now < sub.endsAt)) return { eligible: false, features: [] as readonly InstitutionalFeature[] };
  return { eligible: true, features: planFeatures[sub.planCode as PlanCode] as readonly InstitutionalFeature[] };
}

// Free trial duration is server-owned; clients cannot choose dates or renew it.
export const trialDurationDays = 30;
export const manualSubscriptionStatuses = ['active', 'suspended', 'cancelled'] as const;
export function canStartInstitutionTrial(input: { institutionActive: boolean; trialStartedAt: Date | null; hasSubscription: boolean }): boolean {
  return input.institutionActive && input.trialStartedAt === null && !input.hasSubscription;
}
export function institutionTrialWindow(now: Date) {
  return { startsAt: new Date(now.getTime()), endsAt: new Date(now.getTime() + trialDurationDays * 86400000) };
}
