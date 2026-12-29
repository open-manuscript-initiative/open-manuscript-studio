import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from '../server/node_modules/express/index.js';

const root = new URL('../server/dist/', import.meta.url);
const stub = (path, namedExports) => mock.module(new URL(path, root).href, { namedExports });
const pg = process.env.OMI_GITHUB_TEST_DB === '1';
const env = {
  FRONTEND_ORIGIN: 'https://studio.example.test', NODE_ENV: 'production',
  ORCID_BASE_URL: 'https://orcid.org',
  GITHUB_OAUTH_CLIENT_ID: 'test-client', GITHUB_OAUTH_CLIENT_SECRET: 'fake-client-secret',
  GITHUB_OAUTH_REDIRECT_URI: 'https://studio.example.test/api/auth/github/callback',
};
stub('config/env.js', { env });

// Run the same HTTP flows against a disposable migrated pair of PostgreSQL
// databases when requested. Default CI fixtures need no service or credentials.
const records = new Map(), users = [], identities = [], sessions = new Map();
const db = {
  oAuthLoginState: {
    create: async ({ data }) => records.set(data.stateHash, { ...data, id: randomUUID() }),
    findUnique: async ({ where }) => records.get(where.stateHash),
    deleteMany: async ({ where }) => {
      const row = [...records.values()].find(r => r.id === where.id && r.provider === where.provider && r.expiresAt > where.expiresAt.gt);
      return { count: row && records.delete(row.stateHash) ? 1 : 0 };
    },
  },
  user: {
    findUnique: async ({ where }) => users.find(u => where.id ? u.id === where.id : u.email === where.email),
    create: async ({ data }) => {
      const user = { ...data, id: randomUUID() };
      users.push(user);
      identities.push({ ...data.identities.create, userId: user.id, id: randomUUID() });
      return user;
    },
  },
  userIdentity: {
    findUnique: async ({ where }) => identities.find(i => i.subject === where.provider_issuer_subject.subject),
    findFirst: async ({ where }) => identities.find(i => i.userId === where.userId && i.provider === where.provider),
    update: async ({ where, data }) => Object.assign(identities.find(i => i.id === where.id), data),
    create: async ({ data }) => identities.push({ ...data, id: randomUUID() }),
  },
  $transaction: async callback => callback(db),
};
if (!pg) {
  stub('lib/identityPrisma.js', { identityPrisma: db });
  stub('identity/studioPrincipalBridge.js', { getStudioPrincipalByEmail: async email => email === 'legacy@example.test' });
  stub('services/authService.js', {
    getUserIdForSession: async token => sessions.get(token),
    getUserForSession: async token => users.find(u => u.id === sessions.get(token)),
    loginVerifiedUser: async id => {
      const token = randomUUID();
      sessions.set(token, id);
      return { user: { id }, token, expiresAt: new Date(Date.now() + 100000) };
    },
  });
} else {
  for (const key of ['DATABASE_URL', 'IDENTITY_DATABASE_URL']) {
    const url = new URL(process.env[key]);
    assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname.endsWith('_test'));
  }
}

const fixture = Math.floor(Math.random() * 1_000_000_000) + 1;
let id = fixture, login = 'Example', scope = 'user:email', exchanges = 0;
const address = 'author-' + fixture + '@example.test';
let email = address, verified = true, verifier;
stub('cloud/security/connectionPinnedHttp.js', {
  fetchPinnedPublicUrl: async (url, init) => {
    assert.equal(init.redirect, 'error');
    if (url === 'https://github.com/login/oauth/access_token') {
      assert.equal(init.method, 'POST');
      assert.equal(init.body.get('client_secret'), env.GITHUB_OAUTH_CLIENT_SECRET);
      assert.equal(init.body.get('redirect_uri'), env.GITHUB_OAUTH_REDIRECT_URI);
      verifier = init.body.get('code_verifier');
      exchanges++;
      return Response.json({ token_type: 'bearer', access_token: 'fixture-access-token', scope });
    }
    assert.equal(init.headers.Authorization, 'Bearer fixture-access-token');
    if (url === 'https://api.github.com/user') return Response.json({ type: 'User', id, login, email: 'ignored@example.test' });
    assert.equal(url, 'https://api.github.com/user/emails?per_page=100');
    return Response.json([{ email: 'secondary@example.test', verified: true, primary: false },
      { email: email.toUpperCase(), verified, primary: true }]);
  },
});

const { githubAuthRouter } = await import('../server/dist/routes/githubAuthRoutes.js');
const { githubConfig } = await import('../server/dist/integrations/githubOAuth.js');
const app = express();
app.use(express.json());
const v1 = '/api/v1/auth/github', legacy = '/api/auth/github';
app.use([v1, legacy], githubAuthRouter);
if (pg) {
  const { linkedIdentityRouter } = await import('../server/dist/routes/linkedIdentityRoutes.js');
  const { federatedAuthRouter } = await import('../server/dist/routes/federatedAuthRoutes.js');
  app.use(linkedIdentityRouter, federatedAuthRouter);
}
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
after(async () => {
  server.close();
  if (pg) {
    const { identityPrisma } = await import('../server/dist/lib/identityPrisma.js');
    const { prisma } = await import('../server/dist/lib/prisma.js');
    await Promise.all([identityPrisma.$disconnect(), prisma.$disconnect()]);
  }
});
const base = 'http://127.0.0.1:' + server.address().port;
const post = (path, body, headers = {}, prefix = v1) => fetch(base + prefix + path, { method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const cookie = (response, name) => response.headers.getSetCookie().find(s => s.startsWith(name + '='))?.split(';')[0];
async function start(params = {}, headers = {}, prefix = v1) {
  const response = await post('/start', { mode: 'login', locale: 'hu', ...params }, headers, prefix);
  assert.equal(response.status, 200);
  const { authorizeUrl } = await response.json();
  assert.ok(!authorizeUrl.includes(env.GITHUB_OAUTH_CLIENT_SECRET));
  const url = new URL(authorizeUrl);
  assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(url.searchParams.get('scope'), 'user:email');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  const state = url.searchParams.get('state');
  const binding = cookie(response, '__Host-omi_github');
  if (params.returnOrigin) {
    assert.equal(binding, undefined);
  } else {
    assert.match(binding, /^__Host-omi_github=[\w-]{43}$/);
    const tag = binding.split('=')[1];
    assert.ok(!authorizeUrl.includes(tag));
    const setCookie = response.headers.getSetCookie().find(s => s.startsWith(binding + ';'));
    for (const attr of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=600'])
      assert.ok(setCookie.split('; ').includes(attr));
    if (!pg) {
      const row = records.get(createHash('sha256').update(state).digest('hex'));
      assert.equal(JSON.parse(row.returnPath).proofHash, createHash('sha256').update(tag).digest('hex'));
      assert.ok(!JSON.stringify(row).includes(tag));
    }
  }
  return {
    binding,
    challenge: url.searchParams.get('code_challenge'),
    callback: (cookies = [binding, headers.cookie].filter(Boolean).join('; '), query = 'code=fixture-code') =>
      fetch(base + new URL(env.GITHUB_OAUTH_REDIRECT_URI).pathname + '?state=' + state + '&' + query, { redirect: 'manual', headers: { cookie: cookies } }),
  };
}
const errorCode = response => new URL(response.headers.get('location')).searchParams.get('authError');

test('only configured HTTPS callbacks and registered app returns are accepted', async () => {
  const saved = env.GITHUB_OAUTH_REDIRECT_URI;
  for (env.GITHUB_OAUTH_REDIRECT_URI of ['', 'http://localhost/api/auth/github/callback', saved + '?x=y', saved + '/wrong']) {
    assert.equal(githubConfig(), undefined);
    assert.equal((await post('/start', { mode: 'login' })).status, 404);
  }
  env.GITHUB_OAUTH_REDIRECT_URI = saved.replace('/api/auth/', '/api/v1/auth/');
  assert.ok(githubConfig());
  const denied = await start({}, {}, legacy);
  assert.equal(errorCode(await denied.callback(undefined, 'error=access_denied')), 'oidc_callback_invalid');
  env.GITHUB_OAUTH_REDIRECT_URI = saved;
  assert.equal((await post('/start', { mode: 'link' })).status, 401);
  assert.equal((await post('/start', { mode: 'link' }, {}, legacy)).status, 401);
  assert.equal((await post('/start', { mode: 'login', returnOrigin: 'https://other.example' },
    { 'X-OMI-Native-Client': '1' })).status, 400);
});

test('wrong browser, denied consent and duplicate callbacks never start two sessions', async () => {
  const first = await start();
  const other = await start();
  assert.notEqual(first.binding, other.binding);
  assert.equal(errorCode(await first.callback(other.binding)), 'oidc_state_expired');
  assert.equal(errorCode(await first.callback('')), 'oidc_state_expired');
  assert.equal(errorCode(await first.callback(undefined, 'error=access_denied')), 'oidc_callback_invalid');
  assert.equal(errorCode(await first.callback()), 'oidc_state_expired');
  assert.equal(exchanges, 0);
  const fresh = await start();
  const replies = await Promise.all([fresh.callback(), fresh.callback()]);
  assert.equal(replies.filter(r => cookie(r, 'omi_session')).length, 1);
  assert.equal(exchanges, 1);
  assert.equal(createHash('sha256').update(verifier).digest('base64url'), fresh.challenge);
  assert.doesNotMatch(JSON.stringify([...records.values(), identities, users]), /fixture-access-token|fake-client-secret/);
});

test('stable ID survives a rename, new accounts require verified primary email and never auto-merge', async () => {
  login = 'Renamed';
  verified = false;
  assert.ok(cookie(await (await start()).callback(), 'omi_session'));
  id++;
  assert.equal(errorCode(await (await start()).callback()), 'github_email_required');
  verified = true;
  assert.equal(errorCode(await (await start()).callback()), 'oidc_account_exists');
  if (!pg) {
    email = 'legacy@example.test';
    assert.equal(errorCode(await (await start()).callback()), 'oidc_account_exists');
    email = address;
  }
  scope = 'repo,user:email';
  assert.equal(errorCode(await (await start()).callback()), 'oidc_signin_failed');
  scope = 'user:email';
});

test('profile connection requires the same session and rejects an identity owned by someone else', async () => {
  email = 'second-' + fixture + '@example.test';
  const signedIn = cookie(await (await start()).callback(), 'omi_session');
  assert.ok(signedIn);
  const headers = { cookie: signedIn };
  id = fixture;
  const link = await start({ mode: 'link' }, headers);
  assert.equal(errorCode(await link.callback()), 'github_already_linked');
  const changed = await start({ mode: 'link' }, headers);
  assert.equal(errorCode(await changed.callback(changed.binding + '; omi_session=invalid')), 'oidc_signin_failed');
  if (pg) {
    const profile = await (await fetch(base + '/identities', { headers })).json();
    assert.equal(profile.identities[0].providerKey, 'github');
    assert.equal(profile.identities[0].canUnlink, false);
    assert.equal((await fetch(base + '/identities/' + profile.identities[0].id, { method: 'DELETE', headers })).status, 409);
    assert.equal((await (await fetch(base + '/providers', { headers })).json()).providers.github.linked, true);
  }
});

test('native handoff requires proof from the initiating app and is consumed once', async () => {
  const proof = 'c'.repeat(64), headers = { 'X-OMI-Native-Client': '1' };
  const flow = await start({ returnOrigin: 'openmanuscript://auth', proof }, headers, legacy);
  const location = new URL((await flow.callback()).headers.get('location'));
  assert.equal(location.protocol, 'openmanuscript:');
  assert.equal(location.search, '');
  const code = new URLSearchParams(location.hash.slice(1)).get('nativeAuthCode');
  assert.match(code, /^gh\./);
  assert.equal((await post('/native/exchange', { code, proof: 'a'.repeat(64) }, headers)).status, 401);
  const result = await post('/native/exchange', { code, proof }, headers);
  assert.ok((await result.json()).token);
  assert.equal((await post('/native/exchange', { code, proof }, headers, legacy)).status, 401);
});

async function localAccount(suffix) {
  const localEmail = suffix + '-' + fixture + '@example.test';
  if (pg) {
    const { registerUser } = await import('../server/dist/services/authService.js');
    const result = await registerUser({ email: localEmail, fullName: 'Local author', password: randomUUID() });
    return { token: result.token, userId: result.user.id };
  }
  const userId = randomUUID(), token = randomUUID();
  users.push({ id: userId, email: localEmail, status: 'ACTIVE' });
  sessions.set(token, userId);
  return { token, userId };
}

async function checkLogin(userId) {
  const response = await (await start()).callback();
  const token = cookie(response, 'omi_session')?.slice('omi_session='.length);
  assert.ok(token);
  const { getUserIdForSession } = await import('../server/dist/services/authService.js');
  assert.equal(await getUserIdForSession(token), userId);
}

test('linking from an existing profile preserves the account and opens no replacement session', async () => {
  const { token, userId } = await localAccount('existing');
  id = fixture + 2;
  const headers = { cookie: 'omi_session=' + token };
  const flow = await start({ mode: 'link' }, headers);
  const response = await flow.callback();
  assert.equal(response.headers.get('location'), env.FRONTEND_ORIGIN);
  assert.equal(cookie(response, 'omi_session'), undefined);
  await checkLogin(userId);
  if (pg) {
    const profile = await (await fetch(base + '/identities', { headers })).json();
    assert.equal(profile.identities[0].displayName, '@Renamed');
    assert.equal(profile.identities[0].canUnlink, true);
    assert.equal((await fetch(base + '/identities/' + profile.identities[0].id, { method: 'DELETE', headers })).status, 204);
    assert.equal(errorCode(await (await start()).callback()), 'oidc_account_exists');
  }
});

test('native profile changes wait for the originating bearer session and app proof', async () => {
  const { token, userId } = await localAccount('mobile');
  id = fixture + 3;
  const headers = { 'X-OMI-Native-Client': '1', Authorization: 'Bearer ' + token };
  const proof = 'e'.repeat(64);
  const flow = await start({ mode: 'link', proof, returnOrigin: 'https://app.openmanuscript.org/auth/orcid' }, headers);
  const location = new URL((await flow.callback()).headers.get('location'));
  const code = new URLSearchParams(location.hash.slice(1)).get('nativeAuthCode');
  assert.equal((await post('/native/exchange', { code, proof }, { ...headers, Authorization: 'Bearer unknown' })).status, 401);
  assert.equal(errorCode(await (await start()).callback()), 'oidc_account_exists');
  const response = await (await post('/native/exchange', { code, proof }, headers)).json();
  assert.equal(response.linked, true);
  assert.equal(response.user.id, userId);
  assert.equal(response.token, undefined);
  await checkLogin(userId);
});
