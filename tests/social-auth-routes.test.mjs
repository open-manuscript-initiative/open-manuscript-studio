import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from '../server/node_modules/express/index.js';
import { exportJWK, generateKeyPair, SignJWT } from '../server/node_modules/jose/dist/webapi/index.js';

const root = new URL('../server/dist/', import.meta.url);
const stub = (path, namedExports) => mock.module(new URL(path, root).href, { namedExports });
const env = { FRONTEND_ORIGIN: 'https://studio.example.test', NODE_ENV: 'production', ORCID_BASE_URL: 'https://orcid.org' };
const keys = ['apple', 'facebook', 'linkedin', 'discord', 'gitlab', 'x'];
const route = key => '/api/v1/auth/social/' + key;
for (const key of keys) {
  const prefix = key.toUpperCase() + '_OAUTH_';
  env[prefix + 'CLIENT_ID'] = 'client-' + key;
  env[prefix + 'CLIENT_SECRET'] = 'fixture-secret-' + key;
  env[prefix + 'REDIRECT_URI'] = env.FRONTEND_ORIGIN + route(key) + '/callback';
}
stub('config/env.js', { env });

const states = new Map(), identities = [], sessions = new Map();
const users = ['a', 'b'].map(id => ({ id, email: id + '@example.test', passwordHash: 'scrypt:fixture', status: 'ACTIVE' }));
const matching = where => row => Object.entries(where).every(([key, value]) => row[key] === value);
const db = {
  oAuthLoginState: {
    create: async ({ data }) => states.set(data.stateHash, { ...data, id: randomUUID() }),
    findUnique: async ({ where }) => states.get(where.stateHash),
    deleteMany: async ({ where }) => {
      const row = [...states.values()].find(item => item.id === where.id && item.provider === where.provider && item.expiresAt > where.expiresAt.gt);
      return { count: row && states.delete(row.stateHash) ? 1 : 0 };
    },
  },
  user: {
    findUnique: async ({ where, include }) => {
      const user = users.find(matching(where));
      return include && user ? { ...user, identities: identities.filter(row => row.userId === user.id) } : user;
    },
    create: async ({ data: { identities: nested, ...data } }) => {
      const user = { ...data, id: randomUUID() };
      users.push(user);
      await db.userIdentity.create({ data: { ...nested.create, userId: user.id } });
      return user;
    },
  },
  userIdentity: {
    findFirst: async ({ where }) => identities.find(matching(where)),
    findMany: async ({ where }) => identities.filter(matching(where)),
    findUnique: async ({ where }) => identities.find(matching(where.provider_issuer_subject)),
    create: async ({ data }) => identities.push({ ...data, id: randomUUID(), createdAt: new Date() }),
    update: async ({ where, data }) => Object.assign(identities.find(matching(where)), data),
    count: async ({ where }) => identities.filter(matching(where)).length,
    delete: async ({ where }) => identities.splice(identities.findIndex(matching(where)), 1),
  },
  $transaction: async callback => callback(db),
};
stub('lib/identityPrisma.js', { identityPrisma: db });
stub('identity/studioPrincipalBridge.js', { ensureStudioPrincipal: async () => {}, getStudioPrincipalByEmail: async () => null });
sessions.set('first', 'a');
sessions.set('second', 'b');
stub('services/authService.js', {
  getUserIdForSession: async token => sessions.get(token),
  getUserForSession: async token => users.find(u => u.id === sessions.get(token)),
  loginVerifiedUser: async id => {
    const token = randomUUID();
    sessions.set(token, id);
    return { user: { id }, token, expiresAt: new Date(Date.now() + 600000) };
  },
});

const { privateKey, publicKey } = await generateKeyPair('RS256');
const jwk = { ...await exportJWK(publicKey), kid: 'fixture', alg: 'RS256' };
const responses = new Map();
let grants = 0;
stub('cloud/security/connectionPinnedHttp.js', {
  fetchPinnedPublicUrl: async (target, options) => {
    const url = new URL(target);
    assert.equal(options.redirect, 'error');
    if (Object.values(services).some(s => s.jwks === url.href)) return Response.json({ keys: [jwk] });
    if (options.method === 'POST') {
      const code = options.body.get('code');
      const { key, authorize, override } = responses.get(code);
      const service = services[key];
      assert.equal(url.href, service.token);
      assert.equal(options.body.get('redirect_uri'), authorize.searchParams.get('redirect_uri'));
      if (service.pkce) assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'),
        authorize.searchParams.get('code_challenge'));
      if (service.basic) assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from('client-' + key + ':fixture-secret-' + key).toString('base64'));
      else assert.equal(options.body.get('client_secret'), 'fixture-secret-' + key);
      grants++;
      const token = { access_token: code, token_type: 'Bearer' };
      if (service.jwks) {
        const payload = {
          iss: service.issuer, aud: 'client-' + key, sub: '12345', nonce: authorize.searchParams.get('nonce'),
          email: key + '@example.test', email_verified: key === 'apple' ? 'true' : true, ...override,
        };
        token.id_token = await new SignJWT(payload).setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
          .setIssuedAt().setExpirationTime('5m').sign(privateKey);
      }
      return Response.json(token);
    }
    const { key, override } = responses.get(options.headers.Authorization.slice(7));
    const expected = new URL(services[key].profile);
    assert.equal(url.origin + url.pathname, expected.origin + expected.pathname);
    if (key === 'facebook') {
      assert.equal(url.searchParams.get('fields'), 'id,name');
      assert.ok(url.searchParams.get('appsecret_proof'));
    }
    if (services[key].jwks) return Response.json({ sub: override.infoSub ?? '12345', name: 'Author' });
    const data = { id: '12345', name: 'Writer', verified: true, email: key + '@example.test', ...override };
    return Response.json(key === 'x' ? { data } : data);
  },
});
const { services } = await import('../server/dist/integrations/socialOAuth.js');
const { personalAuthRouter } = await import('../server/dist/routes/personalAuthRoutes.js');
const { federatedAuthRouter } = await import('../server/dist/routes/federatedAuthRoutes.js');
const { linkedIdentityRouter } = await import('../server/dist/routes/linkedIdentityRoutes.js');
const { apiCors } = await import('../server/dist/middleware/apiCors.js');
const { cookieOriginGuard } = await import('../server/dist/middleware/cookieOriginGuard.js');
const { findVerifiedFederatedIdentity } = await import('../server/dist/services/verifiedFederatedIdentity.js');
const app = express();
const origins = new Set([env.FRONTEND_ORIGIN]);
app.use(apiCors(origins), cookieOriginGuard(origins), express.json());
for (const key of keys) app.use(route(key), personalAuthRouter(key));
app.use('/api/auth', federatedAuthRouter, linkedIdentityRouter);
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
after(() => server.close());
const base = 'http://127.0.0.1:' + server.address().port;
const post = (path, data, headers = {}) => fetch(base + path, { method: 'POST', redirect: 'manual',
  headers: { origin: env.FRONTEND_ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });
const cookie = (res, key) => res.headers.getSetCookie().find(s => s.startsWith(key + '='))?.split(';')[0];
const error = res => new URL(res.headers.get('location')).searchParams.get('authError');
const providers = async () => (await (await fetch(base + '/api/auth/providers', { headers: { cookie: 'omi_session=first' } })).json()).providers;

async function start(key, session, override = {}, proof) {
  const headers = proof ? { 'x-omi-native-client': '1', ...(session && { authorization: 'Bearer ' + session }) }
    : session ? { cookie: 'omi_session=' + session } : {};
  const res = await post(route(key) + '/start', { mode: session ? 'link' : 'login', locale: 'hu',
    ...(proof && { proof, returnOrigin: 'openmanuscript://auth' }) }, headers);
  assert.equal(res.status, 200);
  const authorize = new URL((await res.json()).authorizeUrl);
  const service = services[key];
  assert.equal(authorize.origin + authorize.pathname, service.authorize);
  assert.equal(authorize.searchParams.get('scope'), service.scope);
  assert.equal(authorize.searchParams.has('client_secret'), false);
  assert.equal(authorize.searchParams.has('nonce'), !!service.jwks);
  assert.equal(authorize.searchParams.has('code_challenge'), !!service.pkce);
  const state = authorize.searchParams.get('state');
  const code = randomUUID();
  responses.set(code, { key, authorize, override });
  let binding = cookie(res, '__Host-omi_' + key) || '';
  if (key === 'apple') {
    assert.equal(authorize.searchParams.get('response_mode'), 'form_post');
    const relay = await fetch(base + route(key) + '/callback', { method: 'POST', redirect: 'manual',
      headers: { origin: 'https://appleid.apple.com' }, body: new URLSearchParams({ state, code }) });
    assert.equal(relay.status, 303);
    assert.equal(relay.headers.get('access-control-allow-origin'), null);
    assert.equal(relay.headers.get('location').includes(code), false);
    binding += '; ' + cookie(relay, '__Host-omi_apple_return');
  }
  return (provider = key, browser = binding, token = session) => fetch(base + route(provider) + '/callback?state=' + state +
    (key === 'apple' ? '' : '&code=' + code), { redirect: 'manual', headers: { cookie: browser + (token && !proof ? '; omi_session=' + token : '') } });
}

test('discovery advertises configured providers without secrets and disables invalid callbacks', async () => {
  const found = await providers();
  for (const key of keys) assert.equal(found[key].enabled, true);
  assert.doesNotMatch(JSON.stringify(found), /fixture-secret|client-apple/);
  const saved = env.DISCORD_OAUTH_REDIRECT_URI;
  env.DISCORD_OAUTH_REDIRECT_URI = env.X_OAUTH_REDIRECT_URI;
  assert.equal((await providers()).discord.enabled, false);
  assert.equal((await post(route('discord') + '/start', { mode: 'login' })).status, 404);
  env.DISCORD_OAUTH_REDIRECT_URI = saved;
  assert.equal((await post(route('x') + '/start', { mode: 'link' })).status, 401);
  assert.equal((await post(route('apple') + '/callback', {})).status, 403);
});

test('missing verified mail, invalid token claims and different UserInfo subjects fail closed', async () => {
  for (const key of ['facebook', 'x', 'discord', 'linkedin', 'gitlab', 'apple']) {
    assert.equal(error(await (await start(key, null, { email_verified: false, verified: false }))()), 'social_email_required');
  }
  for (const override of [{ infoSub: 'other' }, { nonce: 'wrong' }, { aud: 'other' }, { iss: services.apple.issuer }]) {
    assert.equal(error(await (await start('gitlab', null, override))()), 'oidc_signin_failed');
  }
  assert.equal(error(await (await start('discord', null, { email: 'a@example.test' }))()), 'oidc_account_exists');
  assert.equal(identities.length, 0);
});

test('provider, browser, original session and single-use state are required', async () => {
  const before = grants;
  const callback = await start('x', 'first');
  assert.equal(error(await callback('facebook')), 'oidc_state_expired');
  assert.equal(error(await callback('x', '')), 'oidc_state_expired');
  assert.equal(grants, before);
  assert.equal(error(await callback('x', undefined, 'second')), 'oidc_signin_failed');
  assert.equal(error(await callback()), 'oidc_state_expired');
  assert.equal(identities.length, 0);
});

for (const key of keys) {
  test(key + ' links to the current account and signs it back in with the same stable ID', async () => {
    const link = await (await start(key, 'first'))();
    assert.equal(link.headers.get('location'), env.FRONTEND_ORIGIN);
    assert.equal(cookie(link, 'omi_session'), undefined);
    assert.equal((await providers())[key].linked, true);
    const login = await (await start(key, null, { name: 'Renamed' }))();
    assert.equal(sessions.get(cookie(login, 'omi_session').split('=')[1]), 'a');
    assert.equal(error(await (await start(key, 'second'))()), 'social_already_linked');
    const rows = identities.filter(row => row.issuer === services[key].issuer);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].profile.providerKey, key);
    assert.equal(findVerifiedFederatedIdentity(key + '@example.test', rows), undefined);
    assert.doesNotMatch(JSON.stringify(rows), /access_token|refresh_token|fixture-secret/);
  });
}

test('verified sign-up, settings and protection against disconnecting the last credential', async () => {
  const res = await (await start('apple', null, { sub: 'new', email: 'new@example.test' }))();
  const headers = { origin: env.FRONTEND_ORIGIN, cookie: cookie(res, 'omi_session') };
  const path = base + '/api/auth/identities';
  const account = await (await fetch(path, { headers })).json();
  assert.equal(account.localCredential.enabled, false);
  assert.equal(account.identities[0].providerKey, 'apple');
  assert.equal(account.identities[0].canUnlink, false);
  const apple = path + '/' + account.identities[0].id;
  assert.equal((await fetch(apple, { headers, method: 'DELETE' })).status, 409);
  const localSession = headers.cookie.split('=')[1];
  await (await start('facebook', localSession, { id: '777' }))();
  const saved = env.FACEBOOK_OAUTH_CLIENT_SECRET;
  try {
    env.FACEBOOK_OAUTH_CLIENT_SECRET = '';
    assert.equal((await fetch(apple, { headers, method: 'DELETE' })).status, 409);
  } finally { env.FACEBOOK_OAUTH_CLIENT_SECRET = saved; }
  assert.equal((await fetch(apple, { headers, method: 'DELETE' })).status, 204);
  assert.equal((await (await fetch(path, { headers })).json()).identities[0].providerKey, 'facebook');
});

test('native ticket is provider-specific and requires the original app proof and session before linking', async () => {
  const proof = 'c'.repeat(64);
  const res = await (await start('discord', 'second', { id: '333' }, proof))();
  const code = new URLSearchParams(new URL(res.headers.get('location')).hash.slice(1)).get('nativeAuthCode');
  const endpoint = route('discord') + '/native/exchange';
  const headers = { 'x-omi-native-client': '1', authorization: 'Bearer second' };
  const count = identities.length;
  assert.equal((await post(endpoint, { code, proof: 'a'.repeat(64) }, headers)).status, 401);
  assert.equal((await post(endpoint, { code, proof }, { ...headers, authorization: 'Bearer first' })).status, 401);
  assert.equal((await post(route('x') + '/native/exchange', { code, proof }, headers)).status, 400);
  assert.equal(identities.length, count);
  assert.equal((await (await post(endpoint, { code, proof }, headers)).json()).linked, true);
  assert.equal(identities.length, count + 1);
  assert.equal((await post(endpoint, { code, proof }, headers)).status, 401);
});
