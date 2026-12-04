/** Presentation only. Never use these states to authorize resources or server operations. */
export const servicePreviewCatalogue = [
  { feature: 'managed-editorial', minimumPlan: 'journal' },
  { feature: 'assignment-reporting', minimumPlan: 'journal' },
  { feature: 'managed-prepress', minimumPlan: 'publisher' },
  { feature: 'publisher-workflows', minimumPlan: 'publisher' },
  { feature: 'managed-storage', minimumPlan: 'institutional' },
  { feature: 'institutional-sso', minimumPlan: 'institutional' },
  { feature: 'institutional-administration', minimumPlan: 'institutional' },
  { feature: 'institutional-api', minimumPlan: 'institutional' },
] as const;
export type ServicePreviewFeature = typeof servicePreviewCatalogue[number]['feature'];
export type ServicePreviewState = 'loading' | 'unavailable' | 'inactive' | 'expired' | 'upcoming' | 'higher-plan' | 'trial' | 'active';
export interface ServicePreviewAccess {
  eligible: boolean;
  features: readonly string[];
  subscriptionStatus?: string | null;
  notice?: { status: string } | null;
}
export function servicePreviewState(feature: ServicePreviewFeature, access: ServicePreviewAccess | null, phase: 'loading' | 'ready' | 'unavailable'): ServicePreviewState {
  if (phase !== 'ready') return phase;
  if (!access) return 'inactive';
  if (!access.eligible) {
    if (access.notice?.status === 'expired') return 'expired';
    if (access.notice?.status === 'upcoming') return 'upcoming';
    return 'inactive';
  }
  if (!access.features.includes(feature)) return 'higher-plan';
  return access.subscriptionStatus === 'trial' ? 'trial' : 'active';
}
