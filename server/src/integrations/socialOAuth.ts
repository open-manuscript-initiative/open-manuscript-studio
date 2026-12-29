import { createHash, createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import { env } from '../config/env.js';
import { fetchPinnedPublicUrl } from '../cloud/security/connectionPinnedHttp.js';
import { createPinnedRemoteJWKSet, readOidcJson } from './security/oidcMetadataHttp.js';

export const socialKeys = ['apple', 'facebook', 'linkedin', 'discord', 'gitlab', 'x'] as const;
export type SocialKey = typeof socialKeys[number];

export function isSocialKey(value: unknown): value is SocialKey {
  return socialKeys.some(key => value === key);
}

interface Service {
  label: string;
  issuer: string;
  authorize: string;
  token: string;
  scope: string;
  jwks?: string;
  profile?: string;
  pkce?: boolean;
  basic?: boolean;
}

// Endpoints and scopes are fixed by the adapter. A submitted URL, token or
// provider name cannot select a destination for an application credential.
export const services: Record<SocialKey, Service> = {
  apple: {
    label: 'Apple', issuer: 'https://appleid.apple.com', scope: 'email',
    authorize: 'https://appleid.apple.com/auth/authorize', token: 'https://appleid.apple.com/auth/token',
    jwks: 'https://appleid.apple.com/auth/keys',
  },
  facebook: {
    label: 'Facebook', issuer: 'https://www.facebook.com', scope: 'public_profile',
    authorize: 'https://www.facebook.com/v27.0/dialog/oauth', token: 'https://graph.facebook.com/v27.0/oauth/access_token',
    profile: 'https://graph.facebook.com/v27.0/me?fields=id,name',
  },
  linkedin: {
    label: 'LinkedIn', issuer: 'https://www.linkedin.com/oauth', scope: 'openid profile email',
    authorize: 'https://www.linkedin.com/oauth/v2/authorization', token: 'https://www.linkedin.com/oauth/v2/accessToken',
    jwks: 'https://www.linkedin.com/oauth/openid/jwks', profile: 'https://api.linkedin.com/v2/userinfo',
  },
  discord: {
    label: 'Discord', issuer: 'https://discord.com', scope: 'identify email', basic: true,
    authorize: 'https://discord.com/oauth2/authorize', token: 'https://discord.com/api/v10/oauth2/token',
    profile: 'https://discord.com/api/v10/users/@me',
  },
  gitlab: {
    label: 'GitLab', issuer: 'https://gitlab.com', scope: 'openid profile email', pkce: true,
    authorize: 'https://gitlab.com/oauth/authorize', token: 'https://gitlab.com/oauth/token',
    jwks: 'https://gitlab.com/oauth/discovery/keys', profile: 'https://gitlab.com/oauth/userinfo',
  },
  x: {
    label: 'X', issuer: 'https://x.com', scope: 'tweet.read users.read', pkce: true, basic: true,
    authorize: 'https://x.com/i/oauth2/authorize', token: 'https://api.x.com/2/oauth2/token',
    profile: 'https://api.x.com/2/users/me',
  },
};

export function socialConfig(key: SocialKey) {
  const prefix = key.toUpperCase() as Uppercase<SocialKey>;
  const clientId = env[`${prefix}_OAUTH_CLIENT_ID`];
  const clientSecret = env[`${prefix}_OAUTH_CLIENT_SECRET`];
  const redirectUri = env[`${prefix}_OAUTH_REDIRECT_URI`];
  if (!clientId || !clientSecret || !redirectUri || !URL.canParse(redirectUri)) return;
  const url = new URL(redirectUri);
  if (key === 'apple' && (url.hostname === 'localhost' || isIP(url.hostname.replace(/^\[|\]$/g, '')))) return;
  const local = env.NODE_ENV !== 'production' && key !== 'apple' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return;
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/api/v1/auth/social/' + key + '/callback') return;
  return { key, clientId, clientSecret, redirectUri };
}

type Config = NonNullable<ReturnType<typeof socialConfig>>;
const challenge = (value: string) => createHash('sha256').update(value).digest('base64url');

export function socialAuthorize(config: Config, state: string, verifier: string) {
  const service = services[config.key];
  const url = new URL(service.authorize);
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirectUri, response_type: 'code', scope: service.scope, state,
  }).toString();
  if (service.pkce) {
    url.searchParams.set('code_challenge', challenge(verifier));
    url.searchParams.set('code_challenge_method', 'S256');
  }
  if (service.jwks) url.searchParams.set('nonce', challenge('nonce:' + verifier));
  if (config.key === 'apple') url.searchParams.set('response_mode', 'form_post');
  return url.href;
}

export const personalProfile = z.object({
  subject: z.string().min(1).max(320).regex(/^\S+$/),
  name: z.string().trim().min(1).max(160),
  email: z.string().email().max(320).nullable(),
}).strict();
type Claims = Record<string, unknown>;
const stringClaim = (value: unknown) => typeof value === 'string' ? value.trim() : '';

export async function exchangeSocial(config: Config, code: string, verifier: string) {
  const { key, clientId, clientSecret, redirectUri } = config;
  const service = services[key];
  const signal = AbortSignal.timeout(20000);
  const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' };
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  if (service.pkce) body.set('code_verifier', verifier);
  if (service.basic) {
    headers.Authorization = 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64');
  } else {
    body.set('client_id', clientId);
    body.set('client_secret', clientSecret);
  }
  const response = await fetchPinnedPublicUrl(service.token, { method: 'POST', redirect: 'error', signal, headers, body });
  if (!response.ok) throw Error('Personal sign-in exchange failed');
  const token = z.object({
    access_token: z.string().min(1).max(8192), id_token: z.string().optional(),
    token_type: z.string().regex(/^bearer$/i).optional(), scope: z.string().optional(),
  }).parse(await readOidcJson(response, 32768));
  if (token.scope && token.scope.split(/[ ,]+/).some(scope => !service.scope.split(' ').includes(scope))) {
    throw Error('Unexpected sign-in grant');
  }

  async function getProfile(path: string) {
    const url = new URL(path);
    if (key === 'facebook') url.searchParams.set('appsecret_proof', createHmac('sha256', clientSecret).update(token.access_token).digest('hex'));
    const reply = await fetchPinnedPublicUrl(url, { signal, redirect: 'error',
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token.access_token } });
    if (!reply.ok) throw Error('Profile unavailable');
    return readOidcJson<Claims>(reply, 131072);
  }

  let profile: Claims;
  if (service.jwks) {
    if (!token.id_token) throw Error('Missing identity token');
    const { payload } = await jwtVerify(token.id_token, createPinnedRemoteJWKSet(service.jwks), {
      algorithms: ['RS256'], issuer: service.issuer, audience: clientId, requiredClaims: ['sub', 'iat', 'exp'],
    });
    if (payload.nonce !== challenge('nonce:' + verifier) ||
        ((payload.azp !== undefined || (Array.isArray(payload.aud) && payload.aud.length > 1)) && payload.azp !== clientId)) {
      throw Error('Invalid sign-in binding');
    }
    profile = payload;
    if (service.profile && (!payload.email || !payload.name)) {
      const info = await getProfile(service.profile);
      if (info.sub !== payload.sub) throw Error('Inconsistent identity');
      // Keep the address and verification flag from the same assertion.
      profile = { sub: payload.sub, name: info.name ?? payload.name,
        email: info.email ?? payload.email, email_verified: info.email ? info.email_verified : payload.email_verified };
    }
  } else {
    if (!service.profile) throw Error('Missing profile endpoint');
    const data = await getProfile(service.profile);
    profile = key === 'x' ? z.object({ data: z.record(z.string(), z.unknown()) }).parse(data).data : data;
    if (typeof profile.id !== 'string' || !/^[1-9]\d{0,31}$/.test(profile.id) || profile.bot === true) {
      throw Error('Missing personal account');
    }
  }
  const verified = service.jwks ? profile.email_verified === true || (key === 'apple' && profile.email_verified === 'true')
    : key === 'discord' && profile.verified === true;
  const email = verified ? stringClaim(profile.email).toLowerCase() || null : null;
  const name = stringClaim(profile.name) || stringClaim(profile.global_name) || stringClaim(profile.username) ||
    email?.split('@')[0] || service.label;
  return personalProfile.parse({ subject: service.jwks ? profile.sub : profile.id, name: name.slice(0, 160), email });
}
