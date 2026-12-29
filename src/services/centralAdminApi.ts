import { getStudioApiBaseUrl } from './studioServer';
import { isTauri } from '@tauri-apps/api/core';

export type CentralAdminRole = 'ADMIN' | 'OWNER';
export type InstitutionStatus = 'ACTIVE' | 'DISABLED';
export type InstitutionAdminRole = 'ADMIN' | 'OWNER';
export type InstitutionApiScope =
  | 'institution:read'
  | 'members:read'
  | 'members:write'
  | 'integrations:read'
  | 'integrations:write';

export interface CentralAdminContext {
  centralAdmin: boolean;
  role: CentralAdminRole | null;
  commercialAdminEnabled?: boolean;
}

export interface CentralInstitution {
  id: string;
  name: string;
  rorId: string | null;
  status: InstitutionStatus;
  memberCount: number;
  apiCredentialCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CentralInstitutionAdmin {
  id: string;
  userId: string;
  email: string;
  fullName: string;
  role: InstitutionAdminRole;
  institutionalEmail: string | null;
  identityId: string | null;
  identityProvider: 'ORCID' | 'OIDC' | 'SAML' | 'GITHUB' | 'SOCIAL' | null;
  identityDisplayName: string | null;
  createdAt: string;
}

export interface InstitutionApiCredential {
  id: string;
  institutionId: string;
  label: string;
  tokenPrefix: string;
  scopes: InstitutionApiScope[];
  status: 'ACTIVE' | 'REVOKED';
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface CentralAuditEvent {
  id: string;
  actorUserId: string | null;
  apiCredentialId: string | null;
  institutionId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: unknown;
  ipAddress: string | null;
  createdAt: string;
}

const NATIVE_SESSION_KEY = 'omi_native_session_token';

export type CentralEntitlementObservation = { status: 'eligible' | 'not-eligible' | 'unavailable'; features: string[]; complimentaryFeatures?: string[] };
export function getCentralEntitlementObservation(institutionId: string): Promise<CentralEntitlementObservation> {
  return request(`/api/subscriptions/institutions/${encodeURIComponent(institutionId)}/central-observation`);
}
export interface SubscriptionAccessOverview {
  mode: 'advisory';
  centralObservationEnabled?: boolean;
  personal: { plan: 'personal'; features: string[] };
  institutions: { institutionId: string; name: string; planCode: string | null; subscriptionStatus?: string | null; eligible: boolean; features: string[]; notice?: SubscriptionNotice | null; canRequestRenewal?: boolean; renewalRequest?: RenewalRequest | null; expiryEmailEnabled?: boolean; canManageExpiryEmail?: boolean }[];
}

export interface SubscriptionNotice { status: 'upcoming' | 'active' | 'expiring' | 'expired' | 'inactive'; endsAt: string; daysRemaining: number }
export interface RenewalRequest { id: string; planCode: string; billingInterval: 'monthly' | 'yearly'; subscriptionEndsAt: string; status: 'pending' | 'handled' | 'declined'; createdAt: string }
export function requestInstitutionRenewal(institutionId: string, planCode: SubscriptionPlan, billingInterval: 'monthly' | 'yearly'): Promise<unknown> {
  return request(`/api/subscriptions/institutions/${encodeURIComponent(institutionId)}/renewal-request`, { method: 'POST', body: JSON.stringify({ planCode, billingInterval }) });
}
export function getInstitutionRenewalRequest(institutionId: string): Promise<{ request: RenewalRequest | null }> {
  return request(`${subscriptionPath(institutionId)}/renewal-request`);
}
export async function closeInstitutionRenewalRequest(institutionId: string, requestId: string, status: 'handled' | 'declined'): Promise<void> {
  await request(`${subscriptionPath(institutionId)}/renewal-request/close`, { method: 'POST', body: JSON.stringify({ requestId, status }) });
}
export async function setInstitutionExpiryEmail(institutionId: string, enabled: boolean): Promise<void> {
  await request(`/api/subscriptions/institutions/${encodeURIComponent(institutionId)}/expiry-email`, { method: 'PUT', body: JSON.stringify({ enabled }) });
}
export interface SubscriptionOverviewRow { institutionId: string; name: string; institutionActive: boolean; planCode: string | null; subscriptionStatus: string | null; notice: SubscriptionNotice | null; trialUsed: boolean; renewalPending: boolean }
export function getCentralSubscriptionOverview(after?: string): Promise<{ rows: SubscriptionOverviewRow[]; nextCursor: string | null }> {
  return request('/api/central-admin/subscription-overview' + (after ? '?after=' + encodeURIComponent(after) : ''));
}
export function getSubscriptionAccess(): Promise<SubscriptionAccessOverview> {
  return request<SubscriptionAccessOverview>('/api/subscriptions/me');
}

export const subscriptionPlans = ['journal', 'publisher', 'institutional', 'enterprise'] as const;
export const subscriptionStates = ['trial', 'active', 'suspended', 'cancelled'] as const;
export type SubscriptionPlan = typeof subscriptionPlans[number];
export type SubscriptionState = typeof subscriptionStates[number];
export interface SubscriptionInput { planCode: SubscriptionPlan; status: SubscriptionState; startsAt: string; endsAt: string }
export interface ServiceMember { membershipId: string; fullName: string; email: string; role: 'MEMBER' | 'ADMIN' | 'OWNER'; accountActive: boolean; enabled: boolean; eligible: boolean }
function subscriptionPath(institutionId: string): string {
  return `/api/central-admin/institutions/${encodeURIComponent(institutionId)}`;
}
export interface InstitutionBillingProfileInput { legalName: string; billingEmail: string; countryCode: string; postalCode: string; city: string; addressLine: string; taxIdentifier: string | null }
export type DraftPricedPlan = 'journal' | 'publisher' | 'institutional';
export type DraftBillingInterval = 'monthly' | 'yearly';
export interface BillingDraftInput { planCode: DraftPricedPlan; billingInterval: DraftBillingInterval; periodStart: string }
export interface InstitutionBillingDraft extends BillingDraftInput { id: string; periodEnd: string; currency: 'EUR'; amountMinor: number; catalogueVersion: string; createdAt: string }
export interface InstitutionBillingOverview { mode: 'draft-only'; catalogueVersion: string; currency: 'EUR'; catalogue: Record<DraftPricedPlan, Record<DraftBillingInterval, number>>; profile: InstitutionBillingProfileInput | null; drafts: InstitutionBillingDraft[] }
export function getInstitutionBilling(institutionId: string): Promise<InstitutionBillingOverview> {
  return request(`${subscriptionPath(institutionId)}/billing`);
}
export async function saveInstitutionBillingProfile(institutionId: string, input: InstitutionBillingProfileInput): Promise<void> {
  await request(`${subscriptionPath(institutionId)}/billing/profile`, { method: 'PUT', body: JSON.stringify(input) });
}
export async function deleteInstitutionBillingProfile(institutionId: string): Promise<void> {
  await request(`${subscriptionPath(institutionId)}/billing/profile`, { method: 'DELETE' });
}
export async function createInstitutionBillingDraft(institutionId: string, input: BillingDraftInput): Promise<void> {
  await request(`${subscriptionPath(institutionId)}/billing/drafts`, { method: 'POST', body: JSON.stringify(input) });
}
export const institutionUsageMetrics = ['institutional-administration', 'institutional-api'] as const;
export type InstitutionUsageMetric = typeof institutionUsageMetrics[number];
export interface InstitutionUsageSummary { metric: InstitutionUsageMetric; total: string; eligible: string; ineligible: string; unavailable: string; limit: number | null; threshold: 'unset' | 'below' | 'reached' | 'exceeded' }
export interface InstitutionUsageOverview { month: string; mode: 'advisory'; meteringEnabled: boolean; metrics: InstitutionUsageSummary[] }
export function getInstitutionUsage(institutionId: string, month: string): Promise<InstitutionUsageOverview> {
  return request(`${subscriptionPath(institutionId)}/service-usage?month=${encodeURIComponent(month)}`);
}
export async function saveInstitutionUsageLimit(institutionId: string, month: string, metric: InstitutionUsageMetric, limit: number | null): Promise<void> {
  await request(`${subscriptionPath(institutionId)}/service-usage/limit`, { method: 'PUT', body: JSON.stringify({ month, metric, limit }) });
}
export interface InstitutionTrialInfo { available: boolean; startedAt: string | null; endsAt: string | null; durationDays: number }
export function getInstitutionSubscription(institutionId: string): Promise<{ subscription: SubscriptionInput | null; trial: InstitutionTrialInfo }> {
  return request(`${subscriptionPath(institutionId)}/subscription`);
}
export async function startInstitutionTrial(institutionId: string, planCode: SubscriptionPlan): Promise<void> {
  await request(`${subscriptionPath(institutionId)}/trial`, { method: 'POST', body: JSON.stringify({ planCode }) });
}
export async function saveInstitutionSubscription(institutionId: string, input: SubscriptionInput): Promise<SubscriptionInput> {
  const value = await request<{ subscription: SubscriptionInput }>(`${subscriptionPath(institutionId)}/subscription`, { method: 'PUT', body: JSON.stringify(input) });
  return value.subscription;
}
export function getInstitutionServiceMembers(institutionId: string, q: string, after?: string): Promise<{ members: ServiceMember[]; nextCursor: string | null }> {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (after) params.set('after', after);
  return request(`${subscriptionPath(institutionId)}/service-members?${params.toString()}`);
}
export async function setInstitutionServiceGrant(institutionId: string, membershipId: string, enabled: boolean): Promise<void> {
  await request(`${subscriptionPath(institutionId)}/service-grants/${encodeURIComponent(membershipId)}`, { method: 'PUT', body: JSON.stringify({ enabled }) });
}

export interface CentralServiceInvitation { id: string; expiresAt: string; email: string; fullName: string }
export interface OwnServiceInvitation { id: string; expiresAt: string; institutionName: string }
export function getCentralServiceInvitations(institutionId: string, after?: string): Promise<{ invitations: CentralServiceInvitation[]; nextCursor: string | null }> {
  return request(`${subscriptionPath(institutionId)}/service-invitations${after ? '?after=' + encodeURIComponent(after) : ''}`);
}
export async function createServiceInvitation(institutionId: string, email: string): Promise<void> {
  await request(`${subscriptionPath(institutionId)}/service-invitations`, { method: 'POST', body: JSON.stringify({ email }) });
}
export async function revokeServiceInvitation(institutionId: string, id: string): Promise<void> {
  await request(`${subscriptionPath(institutionId)}/service-invitations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
export function getOwnServiceInvitations(after?: string): Promise<{ invitations: OwnServiceInvitation[]; nextCursor: string | null }> {
  return request(`/api/subscriptions/invitations${after ? '?after=' + encodeURIComponent(after) : ''}`);
}
export async function respondToServiceInvitation(id: string, decision: 'accept' | 'decline'): Promise<void> {
  await request(`/api/subscriptions/invitations/${encodeURIComponent(id)}/respond`, { method: 'POST', body: JSON.stringify({ decision }) });
}

export async function getCentralAdminContext(): Promise<CentralAdminContext> {
  return request<CentralAdminContext>('/api/central-admin/context');
}

export async function getCentralInstitutions(): Promise<CentralInstitution[]> {
  const payload = await request<{ institutions: CentralInstitution[] }>('/api/central-admin/institutions');
  return payload.institutions;
}

export async function createCentralInstitution(input: {
  name: string;
  rorId?: string | null;
}): Promise<CentralInstitution> {
  const payload = await request<{ institution: CentralInstitution }>('/api/central-admin/institutions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return payload.institution;
}

export async function updateCentralInstitution(
  institutionId: string,
  input: { name?: string; rorId?: string | null; status?: InstitutionStatus },
): Promise<void> {
  await request(`/api/central-admin/institutions/${encodeURIComponent(institutionId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function getCentralInstitutionAdmins(institutionId: string): Promise<CentralInstitutionAdmin[]> {
  const payload = await request<{ admins: CentralInstitutionAdmin[] }>(
    `/api/central-admin/institutions/${encodeURIComponent(institutionId)}/admins`,
  );
  return payload.admins;
}

export async function addCentralInstitutionAdmin(
  institutionId: string,
  email: string,
  role: InstitutionAdminRole,
): Promise<void> {
  await request(`/api/central-admin/institutions/${encodeURIComponent(institutionId)}/admins`, {
    method: 'POST',
    body: JSON.stringify({ email, role }),
  });
}

export async function removeCentralInstitutionAdmin(
  institutionId: string,
  membershipId: string,
): Promise<void> {
  await request(
    `/api/central-admin/institutions/${encodeURIComponent(institutionId)}/admins/${encodeURIComponent(membershipId)}`,
    { method: 'DELETE' },
  );
}

export async function getInstitutionApiCredentials(institutionId: string): Promise<InstitutionApiCredential[]> {
  const payload = await request<{ credentials: InstitutionApiCredential[] }>(
    `/api/central-admin/institutions/${encodeURIComponent(institutionId)}/api-credentials`,
  );
  return payload.credentials;
}

export async function createInstitutionApiCredential(input: {
  institutionId: string;
  label: string;
  scopes: InstitutionApiScope[];
  expiresInDays?: number;
}): Promise<{ credential: InstitutionApiCredential; token: string; tokenVisibleOnce: true }> {
  return request<{ credential: InstitutionApiCredential; token: string; tokenVisibleOnce: true }>(
    `/api/central-admin/institutions/${encodeURIComponent(input.institutionId)}/api-credentials`,
    {
      method: 'POST',
      body: JSON.stringify({
        label: input.label,
        scopes: input.scopes,
        ...(input.expiresInDays !== undefined ? { expiresInDays: input.expiresInDays } : {}),
      }),
    },
  );
}

export async function revokeInstitutionApiCredential(
  institutionId: string,
  credentialId: string,
): Promise<void> {
  await request(
    `/api/central-admin/institutions/${encodeURIComponent(institutionId)}/api-credentials/${encodeURIComponent(credentialId)}`,
    { method: 'DELETE' },
  );
}

export async function getCentralAuditEvents(institutionId?: string): Promise<CentralAuditEvent[]> {
  const params = new URLSearchParams({ limit: '100' });
  if (institutionId) params.set('institutionId', institutionId);
  const payload = await request<{ events: CentralAuditEvent[] }>(`/api/central-admin/audit?${params.toString()}`);
  return payload.events;
}

async function request<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  if (isTauri()) {
    headers.set('X-OMI-Native-Client', '1');
    const token = globalThis.localStorage?.getItem(NATIVE_SESSION_KEY);
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${apiBaseUrl()}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });
  if (!response.ok) throw await apiError(response);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function apiBaseUrl(): string {
  return getStudioApiBaseUrl();
}

async function apiError(response: Response): Promise<Error> {
  try {
    const payload = await response.json() as { error?: { message?: string } };
    return new Error(payload.error?.message || `Central administration request failed with HTTP ${response.status}.`);
  } catch {
    return new Error(`Central administration request failed with HTTP ${response.status}.`);
  }
}
