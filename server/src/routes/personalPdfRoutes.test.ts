import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import { mock, test, type TestContext } from 'node:test';
import express from 'express';

const route = '/api/v1/publication/personal-pdf';
const userId = randomUUID();
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
let reads = 0;

// Keep the real session middleware and expiry/account checks. Replace only
// the database clients and application settings needed by the auth module.
const userSession = {
  async findUnique({ where: { tokenHash } }: { where: { tokenHash: string } }) {
    reads++;
    if (tokenHash === hash('offline')) throw new Error('confidential diagnostic');
    const token = ['active', 'expired', 'suspended'].find(value => hash(value) === tokenHash);
    if (!token) return null;
    return {
      id: randomUUID(), userId, expiresAt: new Date(token === 'expired' ? 0 : Date.now() + 60_000),
      user: { status: token === 'suspended' ? 'SUSPENDED' : 'ACTIVE' },
    };
  },
  async delete() {},
};
mock.module(new URL('../config/env.js', import.meta.url), { namedExports: { env: {} } });
mock.module(new URL('../lib/prisma.js', import.meta.url), { namedExports: { prisma: {} } });
mock.module(new URL('../lib/identityPrisma.js', import.meta.url), {
  namedExports: { identityPrisma: { userSession } },
});
const { createPersonalPdfRouter } = await import('./personalPdfRoutes.js');

async function serve(t: TestContext, config: NodeJS.ProcessEnv = {}) {
  const app = express();
  app.use(createPersonalPdfRouter(config));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return 'http://127.0.0.1:' + address.port + route;
}

test('only an active personal account gets a content-free decision, independent of server compute', async t => {
  const expected = { protocol: 'omi-personal-pdf/1', mode: 'personal', userId };
  const url = await serve(t, { DEPLOYMENT_MODE: 'personal', STUDIO_PERSONAL_PDF_ENABLED: 'true' });
  const response = await fetch(url, { headers: { Cookie: 'omi_session=active' } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), expected);
  const personal = await serve(t, {
    DEPLOYMENT_MODE: 'personal', STUDIO_PERSONAL_PDF_ENABLED: 'true',
    STUDIO_COMPUTE_MODE: 'coordination-only', STUDIO_REMOTE_RENDER_ENABLED: 'false',
  });
  assert.deepEqual(await (await fetch(personal, { headers: { Authorization: 'Bearer active' } })).json(), expected);
  for (const token of ['', 'invalid', 'expired', 'suspended']) {
    const denied = await fetch(url, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get('cache-control'), 'no-store');
  }
  const unavailable = await fetch(url, { headers: { Authorization: 'Bearer offline' } });
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: { code: 'PERSONAL_PDF_DENIED' } });
});

test('institutional, disabled and malformed deployments deny authenticated requests', async t => {
  for (const config of [
    {}, { DEPLOYMENT_MODE: 'personal' }, { STUDIO_PERSONAL_PDF_ENABLED: 'true' },
    { DEPLOYMENT_MODE: 'institutional' },
    { DEPLOYMENT_MODE: 'institutional', STUDIO_PERSONAL_PDF_ENABLED: 'true' },
    { DEPLOYMENT_MODE: 'unknown' },
    ...['false', 'TRUE', '1', 'true ', ''].map(value => ({ STUDIO_PERSONAL_PDF_ENABLED: value })),
  ]) {
    const response = await fetch(await serve(t, config), { headers: { Authorization: 'Bearer active' } });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { error: { code: 'PERSONAL_PDF_DENIED' } });
  }
});

test('queries, other methods and GET bodies are rejected before session lookup or parsing', async t => {
  const url = await serve(t);
  const headers = { Authorization: 'Bearer active' };
  reads = 0;
  for (const method of ['HEAD', 'POST', 'PUT', 'DELETE', 'PATCH']) {
    assert.equal((await fetch(url, { method, headers })).status, 400);
  }
  assert.equal((await fetch(url + '?provider=private', { headers })).status, 400);
  assert.equal((await fetch(url.replace('/v1', ''), { headers })).status, 404);
  for (const framing of [{ 'Content-Length': '1' }, { 'Transfer-Encoding': 'chunked' }]) {
    const req = request(url, { method: 'GET', headers: { ...headers, ...framing, 'Content-Type': 'application/json' } });
    req.end('{');
    const [response] = await once(req, 'response');
    response.resume();
    assert.equal(response.statusCode, 400);
    assert.equal(response.headers['cache-control'], 'no-store');
  }
  assert.equal(reads, 0);
});
