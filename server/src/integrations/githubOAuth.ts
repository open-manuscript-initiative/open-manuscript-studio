import { createHash } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { fetchPinnedPublicUrl } from '../cloud/security/connectionPinnedHttp.js';
import { readOidcJson } from './security/oidcMetadataHttp.js';

export const githubIssuer = 'https://github.com';
type Config = { clientId: string; clientSecret: string; redirectUri: string };

export function githubConfig(): Config | undefined {
  const { GITHUB_OAUTH_CLIENT_ID: clientId, GITHUB_OAUTH_CLIENT_SECRET: clientSecret,
    GITHUB_OAUTH_REDIRECT_URI: redirectUri } = env;
  if (!clientId || !clientSecret || !redirectUri || !URL.canParse(redirectUri)) return;
  const url = new URL(redirectUri);
  const local = env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return;
  if (url.username || url.password || url.search || url.hash || !['/api/auth/github/callback', '/api/v1/auth/github/callback'].includes(url.pathname)) return;
  return { clientId, clientSecret, redirectUri };
}

export function githubAuthorize(config: Config, state: string, verifier: string) {
  const url = new URL('/login/oauth/authorize', githubIssuer);
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirectUri, state, scope: 'user:email',
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }).toString();
  return url.href;
}

export const githubProfile = z.object({
  subject: z.string().regex(/^[1-9]\d{0,15}$/),
  login: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/),
  email: z.string().email().max(320).nullable(),
}).strict();
export type GithubProfile = z.infer<typeof githubProfile>;

// OAuth access is transient. Only the authenticated user's immutable ID,
// handle and verified primary email can leave this module.
export async function exchangeGithub(config: Config, code: string, verifier: string, send = fetchPinnedPublicUrl) {
  const signal = AbortSignal.timeout(20000);
  const headers = { Accept: 'application/json', 'User-Agent': 'Open-Manuscript-Studio' };
  const response = await send('https://github.com/login/oauth/access_token', {
    method: 'POST', redirect: 'error', signal, headers,
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret,
      redirect_uri: config.redirectUri, code, code_verifier: verifier }),
  });
  if (!response.ok) throw Error('GitHub exchange failed');
  const token = z.object({ access_token: z.string().min(1).max(2048), token_type: z.string().regex(/^bearer$/i),
    scope: z.literal('user:email') }).parse(await readOidcJson(response, 16384));
  async function get(path: '/user' | '/user/emails?per_page=100') {
    const reply = await send('https://api.github.com' + path, { signal, redirect: 'error',
      headers: { ...headers, Authorization: 'Bearer ' + token.access_token } });
    if (!reply.ok) throw Error('GitHub profile unavailable');
    return readOidcJson<unknown>(reply, 131072);
  }
  const user = z.object({ id: z.number().int().positive().safe(), login: z.string(), type: z.literal('User') })
    .parse(await get('/user'));
  const emails = z.array(z.object({ email: z.string(), verified: z.boolean(), primary: z.boolean() }))
    .parse(await get('/user/emails?per_page=100'));
  const email = emails.find(row => row.verified && row.primary)?.email.trim().toLowerCase() ?? null;
  return githubProfile.parse({ subject: String(user.id), login: user.login, email });
}
