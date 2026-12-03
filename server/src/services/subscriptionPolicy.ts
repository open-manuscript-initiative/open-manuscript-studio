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

// These inputs are constructed from already-authorized server records, never client claims.
export type InstitutionServiceActor =
  | { kind: 'member'; institutionId: string; membershipId: string; userId: string }
  | { kind: 'credential'; institutionId: string; credentialId: string; requiredScope: 'members:read' | 'members:write' };
export type InstitutionServiceObservationSnapshot = {
  institutionId: string;
  institutionActive: boolean;
  subscription: SubscriptionSnapshot | null;
} & (
  | { kind: 'member'; membershipId: string; userId: string; accountActive: boolean; role: string; explicitlyGranted: boolean }
  | { kind: 'credential'; credentialId: string; credentialActive: boolean; expiresAt: Date | null; scopes: readonly string[] }
);
export type InstitutionServiceObservation = 'eligible' | 'not-eligible' | 'unavailable';

/** An observation does not grant or deny access; resource authorization is separate. */
export function evaluateInstitutionServiceObservation(actor: InstitutionServiceActor, row: InstitutionServiceObservationSnapshot | null, now: Date): InstitutionServiceObservation {
  if (!row || row.institutionId !== actor.institutionId || !row.institutionActive) return 'not-eligible';
  if (actor.kind === 'member' && row.kind === 'member') {
    if (row.userId !== actor.userId || row.membershipId !== actor.membershipId || !['ADMIN', 'OWNER'].includes(row.role)) return 'not-eligible';
    const access = resolveInstitutionalServiceAccess({ accountActive: row.accountActive, institutionActive: row.institutionActive, explicitlyGranted: row.explicitlyGranted, subscription: row.subscription }, now);
    return access.features.includes('institutional-administration') ? 'eligible' : 'not-eligible';
  }
  if (actor.kind === 'credential' && row.kind === 'credential') {
    if (row.credentialId !== actor.credentialId || !row.credentialActive || (row.expiresAt !== null && !(now < row.expiresAt)) || !row.scopes.includes(actor.requiredScope)) return 'not-eligible';
    // Machine credentials have no personal membership; the separately verified scope is mandatory.
    const access = resolveInstitutionalServiceAccess({ accountActive: true, institutionActive: row.institutionActive, explicitlyGranted: true, subscription: row.subscription }, now);
    return access.features.includes('institutional-api') ? 'eligible' : 'not-eligible';
  }
  return 'not-eligible';
}

export async function observeInstitutionServiceAccess(enabled: boolean, actor: InstitutionServiceActor, load: (actor: InstitutionServiceActor) => Promise<InstitutionServiceObservationSnapshot | null>, now: () => Date = () => new Date()): Promise<InstitutionServiceObservation | null> {
  if (!enabled) return null;
  try { return evaluateInstitutionServiceObservation(actor, await load(actor), now()); }
  catch { return 'unavailable'; }
}
