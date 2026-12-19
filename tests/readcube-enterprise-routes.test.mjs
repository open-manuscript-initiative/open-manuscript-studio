import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import express from '../server/node_modules/express/index.js';

const profile = {
  url: 'https://library.example.org/records', auth: 'bearer', items: 'data.entries',
  fields: { id: 'key', title: 'work.title', author: 'writers', DOI: 'doi' },
  types: { journal: 'article-journal' }, pagination: { next: 'next', param: 'cursor' },
};
const rows = new Map();
const calls = [];
const audits = [];
let reply;
function replaceModule(path, namedExports) {
  mock.module(new URL('../server/dist/' + path + '.js', import.meta.url).href, { namedExports });
}
replaceModule('config/env', { env: { READCUBE_ENTERPRISE_PROFILE: JSON.stringify(profile), INTEGRATION_MASTER_KEY: 'aa'.repeat(32) } });
replaceModule('lib/prisma', { prisma: { $executeRaw: async (_sql, ...args) => { audits.push(args); return 1; }, userIntegration: {
  findUnique: async ({ where }) => rows.get(where.userId_providerId_connectionKey.userId) ?? null,
  upsert: async ({ create }) => {
    const row = { ...create, id: 'connection-' + create.userId };
    rows.set(row.userId, row);
    return row;
  },
  updateMany: async ({ where }) => ({ count: rows.get(where.userId)?.encryptedSecret === where.encryptedSecret ? 1 : 0 }),
} } });
replaceModule('middleware/requireSession', { requireSession: (req, res, next) => {
  req.authUserId = req.headers['x-test-user'];
  if (req.authUserId) next();
  else res.sendStatus(401);
} });
replaceModule('cloud/security/connectionPinnedHttp', { fetchPinnedPublicUrl: async (url, init) => {
  calls.push({ url, init });
  return reply(url, init);
} });
const { readCubeRouter } = await import('../server/dist/routes/readCubeRoutes.js');
const { readCubeProfile, fetchReadCubeLibrary } = await import('../server/dist/integrations/referenceManagers/readCubeEnterprise.js');
const app = express();
app.use(express.json());
app.use(['/api/v1', '/api'], readCubeRouter);
const server = await new Promise(resolve => {
  const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
});
after(() => server.close());
async function request(user, body, operation = body ? '/sync' : '', prefix = '/api/v1') {
  const endpoint = 'http://127.0.0.1:' + server.address().port + prefix + '/integrations/readcube/enterprise';
  return fetch(endpoint + operation, {
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'x-test-user': user },
    body: JSON.stringify(body),
  });
}
async function authorized(user, body) {
  const response = await request(user, { binding: body.binding, mode: body.key ? 'connect' : 'refresh' }, '/grant');
  if (!response.ok) return response;
  const { grant } = await response.json();
  return request(user, { ...body, grant });
}
const key = 'example-user-secret';
const entry = { key: 'secret-id', type: 'journal', work: { title: 'Első' }, doi: '10.1234/abc',
  writers: [{ firstName: 'Ada', lastName: 'Example', email: 'private' }], notes: 'private', URL: 'https://app.readcube.com/private' };

test('only signed-in users can sync with a fixed server profile, no client URL or stale destination', async () => {
  assert.equal((await request('', { key })).status, 401);
  assert.equal((await request('one', { binding: 'a'.repeat(64), mode: 'connect' }, '/grant')).status, 409);
  assert.equal((await request('one', { key, url: 'https://wrong.example.org' })).status, 400);
  assert.equal(calls.length, 0);
  for (const url of ['http://example.org', 'https://user:pw@example.org', 'https://127.0.0.1/', 'https://example.org/?token=test']) {
    assert.equal(readCubeProfile(JSON.stringify({ ...profile, url })), null);
  }
  assert.equal(readCubeProfile('invalid'), null);
  assert.equal(readCubeProfile(''), null);
});

test('validated multi-page pull scopes secrets to one user and only returns mapped fields', async () => {
  const { binding, host } = await (await request('one')).json();
  assert.equal(host, 'library.example.org');
  reply = url => url.searchParams.has('cursor')
    ? Response.json({ data: { entries: [{ ...entry, key: 'two' }] } })
    : Response.json({ data: { entries: [entry] }, next: 'https://other.invalid/?private=1' });
  const result = await authorized('one', { binding, key });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('Cache-Control'), 'no-store');
  const body = await result.json();
  assert.equal(body.items.length, 2);
  assert.match(body.items[0].id, /^[a-f0-9]{64}$/);
  assert.equal(body.items[0].author[0].family, 'Example');
  assert.equal(body.items[0].type, 'article-journal');
  assert.equal(body.items[0].DOI, entry.doi);
  assert.doesNotMatch(JSON.stringify(body), /secret|private/);
  assert.doesNotMatch(JSON.stringify(rows.get('one')), /example-user-secret/);
  assert.equal(calls.length, 2);
  for (const { url, init } of calls) {
    assert.equal(url.origin + url.pathname, profile.url);
    assert.equal(init.redirect, 'error');
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.Authorization, 'Bearer ' + key);
    assert.ok(!url.href.includes(key));
  }
  assert.equal((await authorized('two', { binding })).status, 409);
  assert.equal((await (await authorized('one', { binding })).json()).items[0].id, body.items[0].id);
  rows.get('one').config.binding = 'changed';
  assert.equal((await authorized('one', { binding })).status, 409);
  const state = await (await request('one')).json();
  assert.equal(state.connected, false);
  assert.doesNotMatch(JSON.stringify(state), /encryptedSecret|example-user-secret/);
});

test('provider failures cannot save keys, leak upstream errors or return partial results', async () => {
  const { binding } = await (await request('three')).json();
  for (const [status, response] of [
    [403, () => new Response(key, { status: 401 })],
    [502, () => new Response(key, { status: 302 })],
    [502, () => Response.json({ data: { entries: [entry, entry] } })],
    [502, () => Response.json({ data: { entries: [{ work: { title: 'Missing ID' } }] } })],
    [502, () => Response.json({ data: { entries: [] }, next: 'loop' })],
    [502, () => Response.json({}, { headers: { 'content-length': '99999999' } })],
  ]) {
    reply = response;
    const result = await authorized('three', { key, binding });
    assert.equal(result.status, status);
    assert.doesNotMatch(await result.text(), /example-user-secret|items/);
    assert.equal(rows.has('three'), false);
  }
});

test('X-API-Key and flat CSL arrays work with separate identities per user', async () => {
  const flat = readCubeProfile(JSON.stringify({ url: profile.url, auth: 'x-api-key' }));
  reply = (_url, init) => {
    assert.equal(init.headers['X-API-Key'], key);
    assert.equal(init.headers.Authorization, undefined);
    return Response.json([{ id: 1, title: 'Example' }]);
  };
  const [a] = await fetchReadCubeLibrary(flat, 'one', key);
  const [b] = await fetchReadCubeLibrary(flat, 'two', key);
  assert.notEqual(a.id, b.id);
});

test('both API mounts require a fresh actor-bound single-use grant before external transport', async () => {
  const { binding } = await (await request('four')).json();
  const before = calls.length;
  assert.equal((await request('four', { binding, key })).status, 400);
  assert.equal((await request('four', { binding, key }, '/sync', '/api')).status, 400);
  const legacy = await request('four', undefined, '', '/api');
  assert.equal(legacy.headers.get('Deprecation'), 'true');
  const issue = await request('four', { binding, mode: 'connect' }, '/grant', '/api');
  assert.equal(issue.status, 200);
  const { grant } = await issue.json();
  assert.equal((await request('five', { binding, key, grant })).status, 403);
  assert.equal(calls.length, before);
  reply = () => Response.json({ data: { entries: [entry] } });
  assert.equal((await request('four', { binding, key, grant })).status, 200);
  assert.equal((await request('four', { binding, key, grant }, '/sync', '/api')).status, 403);
  assert.equal(calls.length, before + 1);
  assert.doesNotMatch(JSON.stringify(audits), /example-user-secret|secret-id|private|Első/);
  const next = await request('four', { binding, mode: 'refresh' }, '/grant');
  const refresh = (await next.json()).grant;
  rows.get('four').encryptedSecret = 'changed';
  assert.equal((await request('four', { binding, grant: refresh })).status, 403);
  assert.equal(calls.length, before + 1);
});

test('grants expire and cannot change operation or endpoint scope', async () => {
  const { issueReadCubeGrant, consumeReadCubeGrant } = await import('../server/dist/integrations/referenceManagers/readCubeGrants.js');
  const scope = { userId: 'clock', binding: 'a'.repeat(64), connectionVersion: 'version', mode: 'connect' };
  const first = issueReadCubeGrant(scope, 1000);
  assert.equal(consumeReadCubeGrant(first.grant, scope, 61000), false);
  const second = issueReadCubeGrant(scope, 2000);
  assert.equal(consumeReadCubeGrant(second.grant, { ...scope, mode: 'refresh' }, 2001), false);
  assert.equal(consumeReadCubeGrant(second.grant, scope, 2002), false);
  const third = issueReadCubeGrant(scope, 3000);
  assert.equal(consumeReadCubeGrant(third.grant, { ...scope, binding: 'b'.repeat(64) }, 3001), false);
});

test('checked OpenAPI matches the shared Zod contract', async () => {
  const { readCubeOpenApi } = await import('../server/dist/contracts/readCubeOpenApi.js');
  const { readFile } = await import('node:fs/promises');
  assert.deepEqual(JSON.parse(await readFile(new URL('../docs/api/readcube-v1.openapi.json', import.meta.url), 'utf8')), readCubeOpenApi());
});
