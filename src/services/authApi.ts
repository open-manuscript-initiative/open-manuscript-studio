import { getStudioApiBaseUrl as resolveStudioApiBaseUrl } from './studioServer';
import { isTauri } from '@tauri-apps/api/core';

import type {
  UpdateUserProfileInput,
  User,
} from '../model/user';

export interface RegisterRequest {
  email: string;
  password: string;
  fullName: string;
  affiliation?: string;
  affiliationRorId?: string;
  orcid?: string;
  interfaceLanguage?: string;
  invitationToken?: string;
}

export interface RegistrationInvitation {
  email: string;
  fullName: string;
  expiresAt: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export type OidcProviderKey = 'omi' | 'google' | 'microsoft' | 'oidc';

export interface ExternalAuthProvider {
  enabled: boolean;
  label: string;
  issuer?: string;
  linked?: boolean;
}

// Never launch a provider URL on the strength of the server label alone.
const personalDestinations = {
  github: ['https://github.com/login/oauth/authorize', 'user:email'],
  apple: ['https://appleid.apple.com/auth/authorize', 'email'],
  facebook: ['https://www.facebook.com/v27.0/dialog/oauth', 'public_profile'],
  linkedin: ['https://www.linkedin.com/oauth/v2/authorization', 'openid profile email'],
  discord: ['https://discord.com/oauth2/authorize', 'identify email'],
  gitlab: ['https://gitlab.com/oauth/authorize', 'openid profile email'],
  x: ['https://x.com/i/oauth2/authorize', 'tweet.read users.read'],
} as const;
export type PersonalProviderKey = keyof typeof personalDestinations;
export const personalProviderKeys = Object.keys(personalDestinations) as PersonalProviderKey[];

export function isPersonalProvider(key: string): key is PersonalProviderKey {
  return Object.hasOwn(personalDestinations, key);
}

export interface AuthProviders extends Partial<Record<PersonalProviderKey, ExternalAuthProvider>> {
  orcid: {
    enabled: boolean;
    label: string;
    environment?: 'sandbox' | 'production';
    issuer?: string;
    credentialSource?: 'personal' | 'institutional';
    apiType?: 'public' | 'member';
    linked?: boolean;
    identity?: {
      id: string;
      providerUserId: string;
      displayName?: string | null;
      connectedAt: string;
    } | null;
  };
  omi: ExternalAuthProvider;
  google: ExternalAuthProvider;
  microsoft: ExternalAuthProvider;
  oidc: ExternalAuthProvider;
  saml?: ExternalAuthProvider;
}

interface UserResponse {
  user: User;
}

interface NativeSessionResponse extends UserResponse {
  token?: string;
  expiresAt?: string;
}

interface ErrorResponse {
  error?: {
    code?: string;
    message?: string;
  };
}

const NATIVE_SESSION_KEY = 'omi_native_session_token';
const NATIVE_AUTH_CODE_PARAM = 'nativeAuthCode';
const NATIVE_MOBILE_RETURN_URL = 'https://app.openmanuscript.org/auth/orcid';
const NATIVE_MOBILE_FALLBACK_URL = 'openmanuscript://auth';
const IS_TAURI = detectTauriRuntime();
const IS_MOBILE_TAURI = detectMobileTauriRuntime();

const API_BASE_URL = resolveStudioApiBaseUrl();

export async function getAuthProviders(): Promise<AuthProviders> {
  const response = await fetch(`${API_BASE_URL}/api/auth/providers`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders({ Accept: 'application/json' }),
  });
  if (!response.ok) throw await createApiError(response);
  const payload = await parseJsonResponse<{ providers: AuthProviders }>(response);
  return payload.providers;
}

export function getOrcidAuthUrl(input?: {
  invitationToken?: string;
}): string {
  const params = new URLSearchParams();
  if (input?.invitationToken) {
    params.set('mode', 'invite');
    params.set('invite', input.invitationToken);
  } else {
    params.set('mode', 'login');
  }
  appendNativeAuthParams(params);
  return `${API_BASE_URL}/api/auth/orcid/start?${params.toString()}`;
}

export function getOrcidLinkUrl(): string {
  const params = new URLSearchParams({ mode: 'link' });
  appendNativeAuthParams(params);
  return `${API_BASE_URL}/api/auth/orcid/start?${params.toString()}`;
}

export async function startOrcidAuthentication(input?: {
  invitationToken?: string;
}): Promise<void> {
  await openAuthenticationUrl(getOrcidAuthUrl(input));
}

// Keep each short-lived native proof specific to both the server and the provider.
const pendingKey = (key: PersonalProviderKey) => 'omi_' + key + '_pending:' + API_BASE_URL;
const personalRoute = (key: PersonalProviderKey) => key === 'github' ? '/api/v1/auth/github' : '/api/v1/auth/social/' + key;

export async function startPersonalAuthentication(key: PersonalProviderKey, mode: 'login' | 'link', locale: string) {
  const returnOrigin = getNativeReturnOrigin();
  if (IS_TAURI && !returnOrigin) throw Error('Unsupported native return');
  const proof = returnOrigin ? Array.from(crypto.getRandomValues(new Uint8Array(32)),
    byte => byte.toString(16).padStart(2, '0')).join('') : undefined;
  const { authorizeUrl } = await request<{ authorizeUrl: string }>(personalRoute(key) + '/start', {
    method: 'POST', body: JSON.stringify({ mode, locale, returnOrigin, proof }),
  });
  const url = new URL(authorizeUrl);
  const [endpoint, scope] = personalDestinations[key];
  if (url.origin + url.pathname !== endpoint || url.username || url.password || url.hash
      || url.searchParams.getAll('scope').length !== 1 || url.searchParams.get('scope') !== scope) {
    throw Error('Invalid personal authorization URL');
  }
  if (proof) localStorage.setItem(pendingKey(key), JSON.stringify({ proof, mode, expires: Date.now() + 720000 }));
  await openAuthenticationUrl(url.href);
}

function providerForCode(code: string): PersonalProviderKey | undefined {
  return personalProviderKeys.find(key => code.startsWith((key === 'github' ? 'gh' : key) + '.'));
}

// Keep the existing AuthGate hook name for clients using the GitHub handoff.
// All personal providers now use the same proof-bound return flow.
export function pendingGithubHandoff(url: string) {
  const key = providerForCode(readUrlParam(url, NATIVE_AUTH_CODE_PARAM) ?? '');
  return IS_TAURI && isNativeOrcidDeepLink(url) && !!key && !!localStorage.getItem(pendingKey(key));
}

async function exchangePersonalHandoff(key: PersonalProviderKey, code: string): Promise<User | null> {
  const raw = localStorage.getItem(pendingKey(key));
  if (!raw) return null;
  localStorage.removeItem(pendingKey(key));
  const { proof, mode, expires } = JSON.parse(raw);
  if (!Number.isFinite(expires) || expires <= Date.now() || !/^[a-f0-9]{64}$/.test(proof)) return null;
  try {
    const result = await request<NativeSessionResponse & { linked?: boolean }>(personalRoute(key) + '/native/exchange', {
      method: 'POST', body: JSON.stringify({ code, proof }),
    });
    if (mode === 'link' && result.linked) {
      window.dispatchEvent(new Event('omi-personal-linked'));
      return result.user;
    }
    if (mode !== 'login' || !result.token) throw Error('Invalid personal handoff');
    persistNativeSession(result);
    return result.user;
  } catch (error) {
    if (mode !== 'link') throw error;
    window.dispatchEvent(new Event('omi-personal-link-failed'));
    return null;
  }
}

export function getOidcAuthUrl(
  provider: OidcProviderKey,
  locale?: string,
): string {
  const params = new URLSearchParams();
  if (locale) params.set('locale', locale);
  appendNativeAuthParams(params);
  return `${API_BASE_URL}/api/auth/oidc/${encodeURIComponent(provider)}/start?${params.toString()}`;
}

export async function startOidcAuthentication(
  provider: OidcProviderKey,
  locale?: string,
): Promise<void> {
  await openAuthenticationUrl(getOidcAuthUrl(provider, locale));
}

export async function startOidcLink(
  provider: OidcProviderKey,
  locale?: string,
): Promise<void> {
  const payload = await request<{ authorizeUrl: string }>(
    `/api/auth/oidc/${encodeURIComponent(provider)}/link/start`,
    {
      method: 'POST',
      body: JSON.stringify({
        locale,
        returnOrigin: getNativeReturnOrigin(),
      }),
    },
  );
  await openAuthenticationUrl(payload.authorizeUrl);
}

export async function consumeNativeOrcidHandoffFromLocation(): Promise<User | null> {
  if (!IS_TAURI) return null;

  const locationCode = readLocationFragmentParam(NATIVE_AUTH_CODE_PARAM)?.trim();
  if (locationCode) {
    try {
      return await exchangeNativeAuthHandoff(locationCode);
    } finally {
      removeLocationFragmentParam(NATIVE_AUTH_CODE_PARAM);
    }
  }

  if (!IS_MOBILE_TAURI) return null;

  const { getCurrent } = await import('@tauri-apps/plugin-deep-link');
  const urls = await getCurrent();
  const deepLink = urls?.find(isNativeOrcidDeepLink);
  return deepLink ? consumeNativeOrcidHandoffFromUrl(deepLink) : null;
}

export async function consumeNativeOrcidHandoffFromUrl(url: string): Promise<User | null> {
  if (!IS_TAURI || !isNativeOrcidDeepLink(url)) return null;

  const code = readUrlParam(url, NATIVE_AUTH_CODE_PARAM)?.trim();
  if (!code) return null;

  return exchangeNativeAuthHandoff(code);
}

export async function listenForNativeOrcidHandoff(
  handler: (url: string) => void,
): Promise<() => void> {
  if (!IS_MOBILE_TAURI) return () => undefined;

  const { onOpenUrl } = await import('@tauri-apps/plugin-deep-link');
  return onOpenUrl((urls) => {
    for (const url of urls) {
      if (isNativeOrcidDeepLink(url)) handler(url);
    }
  });
}

export function getAuthErrorCodeFromLocation(): string | null {
  const queryValue = new URLSearchParams(globalThis.location?.search ?? '').get('authError');
  return queryValue ?? readLocationFragmentParam('authError');
}

export async function unlinkOrcid(): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/auth/orcid/link`, {
    method: 'DELETE',
    credentials: 'include',
    headers: authHeaders({ Accept: 'application/json' }),
  });
  if (!response.ok && response.status !== 204) {
    throw await createApiError(response);
  }
}

export async function getRegistrationInvitation(
  token: string,
): Promise<RegistrationInvitation> {
  const response = await fetch(
    `${API_BASE_URL}/api/auth/invitations/${encodeURIComponent(token)}`,
    {
      method: 'GET',
      credentials: 'include',
      headers: authHeaders({ Accept: 'application/json' }),
    },
  );
  if (!response.ok) throw await createApiError(response);
  const payload = await parseJsonResponse<{ invitation: RegistrationInvitation }>(response);
  return payload.invitation;
}

export async function registerAccount(
  input: RegisterRequest,
): Promise<User> {
  const response = await request<NativeSessionResponse>(
    '/api/auth/register',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );

  persistNativeSession(response);
  return response.user;
}

export async function loginAccount(
  input: LoginRequest,
): Promise<User> {
  const response = await request<NativeSessionResponse>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );

  persistNativeSession(response);
  return response.user;
}

export async function getPasskeyLoginOptions(): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>('/api/v1/auth/passkeys/login/options', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function loginWithPasskeyAccount(challenge: string, assertion: unknown): Promise<User> {
  const response = await request<NativeSessionResponse>('/api/v1/auth/passkeys/login/verify', {
    method: 'POST',
    body: JSON.stringify({ challenge, response: assertion }),
  });
  persistNativeSession(response);
  return response.user;
}

export interface PasskeySummary {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
  deviceType: string;
  backedUp: boolean;
}

export async function getPasskeys(): Promise<PasskeySummary[]> {
  const payload = await request<{ passkeys: PasskeySummary[] }>('/api/v1/auth/passkeys', { method: 'GET' });
  return payload.passkeys;
}

export async function getPasskeyRegistrationOptions(): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>('/api/v1/auth/passkeys/registration/options', {
    method: 'POST', body: JSON.stringify({}),
  });
}

export async function finishPasskeyRegistration(input: { challenge: string; response: unknown; label?: string }): Promise<void> {
  await request<{ ok: true }>('/api/v1/auth/passkeys/registration/verify', {
    method: 'POST', body: JSON.stringify(input),
  });
}

export async function deletePasskey(passkeyId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/v1/auth/passkeys/${encodeURIComponent(passkeyId)}`, {
    method: 'DELETE', credentials: 'include', headers: authHeaders({ Accept: 'application/json' }),
  });
  if (!response.ok && response.status !== 204) throw await createApiError(response);
}

export async function requestPasswordReset(email: string): Promise<void> {
  await request<{ ok: true }>('/api/auth/password/forgot', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function resetPassword(input: {
  token: string;
  password: string;
}): Promise<void> {
  await request<{ ok: true }>('/api/auth/password/reset', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getCurrentAccount(): Promise<User | null> {
  if (IS_TAURI && !getNativeSessionToken()) {
    return null;
  }

  const response = await fetch(`${API_BASE_URL}/api/auth/me`, {
    method: 'GET',
    credentials: 'include',
    headers: authHeaders({ Accept: 'application/json' }),
  });

  if (response.status === 401) {
    if (IS_TAURI) clearNativeSession();
    return null;
  }

  if (!response.ok) {
    throw await createApiError(response);
  }

  const payload = await parseJsonResponse<UserResponse>(response);
  return payload.user;
}

export async function updateCurrentAccount(
  input: UpdateUserProfileInput,
): Promise<User> {
  const payload = {
    workflowRole: input.workflowRole,
    translationLanguagePairs: input.translationLanguagePairs,
    fullName: input.fullName,
    affiliation:
      input.affiliation !== undefined
        ? input.affiliation.trim() || null
        : undefined,
    affiliationRorId:
      input.affiliationRorId !== undefined
        ? input.affiliationRorId.trim() || null
        : undefined,
    country:
      input.country !== undefined
        ? input.country.trim().toUpperCase() || null
        : undefined,
    website:
      input.website !== undefined
        ? input.website.trim() || null
        : undefined,
    orcid:
      input.orcid !== undefined
        ? input.orcid.trim() || null
        : undefined,
    bio:
      input.bio !== undefined
        ? input.bio.trim() || null
        : undefined,
    timeZone:
      input.timeZone !== undefined
        ? input.timeZone.trim() || null
        : undefined,
    interfaceLanguage: input.interfaceLanguage,
  };

  const response = await request<UserResponse>(
    '/api/auth/me',
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );

  return response.user;
}

export interface PersonalProfileEmailState {
  id: string;
  email: string;
  isPrimary: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function getPersonalProfileEmails(): Promise<PersonalProfileEmailState[]> {
  const response = await fetch(`${API_BASE_URL}/api/auth/me/profile-emails`, {
    credentials: 'include',
    headers: authHeaders({ Accept: 'application/json' }),
  });
  if (!response.ok) throw await createApiError(response);
  const payload = await parseJsonResponse<{ emails: PersonalProfileEmailState[] }>(response);
  return payload.emails;
}

export async function addPersonalProfileEmail(email: string): Promise<PersonalProfileEmailState> {
  const payload = await request<{ email: PersonalProfileEmailState }>(
    '/api/auth/me/profile-emails',
    {
      method: 'POST',
      body: JSON.stringify({ email }),
    },
  );
  return payload.email;
}

export async function deletePersonalProfileEmail(profileEmailId: string): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/api/auth/me/profile-emails/${encodeURIComponent(profileEmailId)}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: authHeaders({ Accept: 'application/json' }),
    },
  );
  if (!response.ok && response.status !== 204) throw await createApiError(response);
}

export type PersonalPublishingCredentialProvider = 'ojs' | 'omp';

export interface PersonalPublishingCredentialState {
  id: string;
  profileEmailId: string;
  email: string;
  provider: PersonalPublishingCredentialProvider;
  label: string | null;
  baseUrl: string;
  configured: true;
  createdAt: string;
  updatedAt: string;
}

export async function getPersonalPublishingCredentials(): Promise<PersonalPublishingCredentialState[]> {
  const response = await fetch(`${API_BASE_URL}/api/auth/me/publishing-credentials`, {
    credentials: 'include',
    headers: authHeaders({ Accept: 'application/json' }),
  });
  if (!response.ok) throw await createApiError(response);
  const payload = await parseJsonResponse<{ credentials: PersonalPublishingCredentialState[] }>(response);
  return payload.credentials;
}

export async function savePersonalPublishingCredential(input: {
  provider: PersonalPublishingCredentialProvider;
  profileEmailId: string;
  apiKey: string;
  baseUrl: string;
  label?: string;
}): Promise<PersonalPublishingCredentialState> {
  const payload = await request<{ credential: PersonalPublishingCredentialState }>(
    '/api/auth/me/publishing-credentials',
    {
      method: 'PUT',
      body: JSON.stringify(input),
    },
  );
  return payload.credential;
}

export async function deletePersonalPublishingCredential(credentialId: string): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/api/auth/me/publishing-credentials/${encodeURIComponent(credentialId)}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: authHeaders({ Accept: 'application/json' }),
    },
  );
  if (!response.ok && response.status !== 204) throw await createApiError(response);
}

export async function logoutAccount(options?: { retryWhileLocked?: boolean }): Promise<void> {
  const credential = getNativeSessionToken();
  if (IS_TAURI && resolveStudioApiBaseUrl() !== API_BASE_URL) throw new Error('LOGOUT_SERVER_CHANGED');
  let confirmed = false;
  try {
    const response = await fetch(`${API_BASE_URL}/api/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: authHeaders({ Accept: 'application/json' }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    // The endpoint returns 204 even for expired sessions. A proxy sign-in
    // page is not a revocation acknowledgement.
    if (response.status !== 204) throw await createApiError(response);
    if (IS_TAURI && (credential !== getNativeSessionToken() || resolveStudioApiBaseUrl() !== API_BASE_URL)) {
      throw new Error('LOGOUT_SESSION_CHANGED');
    }
    confirmed = true;
  } finally {
    // Only the locked retry screen needs the original bearer on failure.
    // Rejected institutional logins must still drop their local credentials.
    if (IS_TAURI && (confirmed || !options?.retryWhileLocked)
      && credential === getNativeSessionToken() && resolveStudioApiBaseUrl() === API_BASE_URL) {
      clearNativeSession();
      for (const key of personalProviderKeys) localStorage.removeItem(pendingKey(key));
    }
  }
}

async function exchangeNativeAuthHandoff(code: string): Promise<User | null> {
  const provider = providerForCode(code);
  if (provider) return exchangePersonalHandoff(provider, code);
  const response = await request<NativeSessionResponse>(
    '/api/auth/native/exchange',
    {
      method: 'POST',
      body: JSON.stringify({ code }),
    },
  );

  if (!response.token) {
    throw new Error('The native authentication session token was not returned by the Studio API.');
  }

  persistNativeSession(response);
  return response.user;
}

async function openAuthenticationUrl(url: string): Promise<void> {
  if (IS_MOBILE_TAURI) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    try {
      await openUrl(url, 'inAppBrowser');
    } catch {
      await openUrl(url);
    }
    return;
  }

  globalThis.location?.assign(url);
}

async function request<T>(
  path: string,
  init: RequestInit,
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: authHeaders({
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...init.headers,
    }),
  });

  if (!response.ok) {
    throw await createApiError(response);
  }

  return parseJsonResponse<T>(response);
}

/** Authenticated same-origin API access for feature APIs that share Studio sessions. */
export function requestStudioApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  return request<T>(path, init);
}

export function getStudioApiBaseUrl(): string {
  return API_BASE_URL || globalThis.location?.origin || 'http://localhost';
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    const preview = (await response.text()).trim().slice(0, 80);
    throw new Error(
      `Authentication API returned ${contentType || 'an unknown content type'} from ${response.url || 'the requested endpoint'} instead of JSON${preview ? `: ${preview}` : '.'}`,
    );
  }

  return (await response.json()) as T;
}

async function createApiError(response: Response): Promise<Error> {
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    try {
      const payload = (await response.json()) as ErrorResponse;
      // Keep the existing Error message contract; expose machine-readable
      // status for consumers that must distinguish explicit non-membership
      // from transport/server failures.
      return Object.assign(new Error(
        payload.error?.message ||
          `Authentication request failed with HTTP ${response.status}.`,
      ), { status: response.status, code: payload.error?.code });
    } catch {
      // Fall through to the generic HTTP error below.
    }
  }

  return Object.assign(new Error(
    `Authentication request failed with HTTP ${response.status}.`,
  ), { status: response.status });
}

function authHeaders(input: HeadersInit = {}): Headers {
  const headers = new Headers(input);
  if (!IS_TAURI) return headers;

  headers.set('X-OMI-Native-Client', '1');
  const token = getNativeSessionToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

function persistNativeSession(response: NativeSessionResponse): void {
  if (!IS_TAURI || !response.token) return;
  globalThis.localStorage?.setItem(NATIVE_SESSION_KEY, response.token);
}

function getNativeSessionToken(): string | null {
  if (!IS_TAURI) return null;
  return globalThis.localStorage?.getItem(NATIVE_SESSION_KEY) ?? null;
}

function clearNativeSession(): void {
  globalThis.localStorage?.removeItem(NATIVE_SESSION_KEY);
}

function appendNativeAuthParams(params: URLSearchParams): void {
  const returnOrigin = getNativeReturnOrigin();
  if (!returnOrigin) return;

  params.set('native', '1');
  params.set('return_origin', returnOrigin);
}

function getNativeReturnOrigin(): string | undefined {
  if (!IS_TAURI) return undefined;
  if (IS_MOBILE_TAURI) return NATIVE_MOBILE_RETURN_URL;

  const location = globalThis.location;
  if (!location) return undefined;

  if (location.hostname === 'tauri.localhost') {
    return `${location.protocol}//${location.host}`;
  }
  if (location.protocol === 'tauri:') {
    return 'tauri://localhost';
  }

  return undefined;
}

function isNativeOrcidDeepLink(value: string): boolean {
  try {
    const url = new URL(value);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const verifiedAppLink =
      url.protocol === 'https:' &&
      url.host === 'app.openmanuscript.org' &&
      path === '/auth/orcid';
    const customSchemeFallback =
      `${url.protocol}//${url.host}` === NATIVE_MOBILE_FALLBACK_URL;

    return verifiedAppLink || customSchemeFallback;
  } catch {
    return false;
  }
}

function readUrlParam(url: string, name: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.searchParams.get(name)
      ?? new URLSearchParams(parsed.hash.replace(/^#/, '')).get(name);
  } catch {
    return null;
  }
}

function readLocationFragmentParam(name: string): string | null {
  const hash = globalThis.location?.hash ?? '';
  if (!hash) return null;
  return new URLSearchParams(hash.replace(/^#/, '')).get(name);
}

function removeLocationFragmentParam(name: string): void {
  const location = globalThis.location;
  const history = globalThis.history;
  if (!location || !history) return;

  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (!params.has(name)) return;
  params.delete(name);

  const hash = params.toString();
  const nextUrl = `${location.pathname}${location.search}${hash ? `#${hash}` : ''}`;
  history.replaceState(history.state, '', nextUrl);
}

function detectTauriRuntime(): boolean {
  if (isTauri()) return true;

  const location = globalThis.location;
  if (!location) return false;

  return (
    location.protocol === 'tauri:' ||
    location.hostname === 'tauri.localhost'
  );
}

function detectMobileTauriRuntime(): boolean {
  if (!IS_TAURI) return false;
  const userAgent = globalThis.navigator?.userAgent ?? '';
  return /Android|iPhone|iPad|iPod/i.test(userAgent);
}
