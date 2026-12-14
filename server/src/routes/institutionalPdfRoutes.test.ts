import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, verify } from 'node:crypto';
import { once } from 'node:events';
import { mock, test, type TestContext } from 'node:test';
import express from 'express';

import { readInstitutionalPdfPolicy } from '../config/institutionalPdf.js';
import { cookieOriginGuard } from '../middleware/cookieOriginGuard.js';

const route = '/api/v1/publication/institutional-pdf';
const protocol = 'omi-institutional-pdf/1';
const frontend = 'https://studio.example.org';
const origin = 'https://worker.example.org:8443';
const region = 'HU';
const userId = randomUUID();
const institutionId = randomUUID();
const membershipId = randomUUID();
const job = randomBytes(16).toString('hex');
const input = createHash('sha256').update('reviewed document').digest('hex');
const proof = createHash('sha256').update(randomBytes(32)).digest('hex');
const request = { userId, origin, region, job, input, proof, approved: true };
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const settings = {
  DEPLOYMENT_MODE: 'institutional', FRONTEND_ORIGIN: frontend,
  STUDIO_INSTITUTIONAL_PDF_MEMBERSHIPS: membershipId,
  STUDIO_INSTITUTIONAL_PDF_INSTITUTION_ID: institutionId, STUDIO_INSTITUTIONAL_PDF_ORIGIN: origin,
  STUDIO_INSTITUTIONAL_PDF_REGION: region, STUDIO_INSTITUTIONAL_PDF_APPROVED_INPUTS: 'b'.repeat(64) + ',' + input,
  STUDIO_INSTITUTIONAL_PDF_SIGNING_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
};

const verified = { id: membershipId, serviceGrant: null as null | { enabled: boolean }, role: 'MEMBER', user: { status: 'ACTIVE' }, institution: { status: 'ACTIVE' } };
let member: typeof verified | null | Error = verified;
const reads: unknown[] = [];
mock.module(new URL('../services/authService.js', import.meta.url), {
  namedExports: { getUserIdForSession: async (token: string) => token === 'user-session' ? userId : null },
});
mock.module(new URL('../lib/identityPrisma.js', import.meta.url), {
  namedExports: {
    identityPrisma: {
      institutionMembership: {
        findUnique: async ({ where }: { where: unknown }) => {
          reads.push(where);
          if (member instanceof Error) throw member;
          return member;
        },
      },
    },
  },
});
const { createInstitutionalPdfRouter } = await import('./institutionalPdfRoutes.js');

async function serve(t: TestContext, config: NodeJS.ProcessEnv = settings) {
  reads.length = 0;
  member = verified;
  const app = express();
  app.use(cookieOriginGuard(new Set([frontend])));
  app.use(createInstitutionalPdfRouter(readInstitutionalPdfPolicy(config)));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = 'http://127.0.0.1:' + address.port;
  return async (data?: unknown, headers: Record<string, string> = {}, path = route) => {
    const response = await fetch(base + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer user-session', 'Content-Type': 'application/json', ...headers },
      ...(data === undefined ? {} : { body: typeof data === 'string' ? data : JSON.stringify(data) }),
    });
    if (path === route) assert.equal(response.headers.get('cache-control'), 'no-store');
    return response;
  };
}

test('invalid deployment settings disable authorization and discovery', async t => {
  const x25519 = generateKeyPairSync('x25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
  for (const invalid of [
    { STUDIO_INSTITUTIONAL_PDF_MEMBERSHIPS: '' }, { STUDIO_INSTITUTIONAL_PDF_MEMBERSHIPS: membershipId + ',*' },
    { DEPLOYMENT_MODE: 'personal' }, { STUDIO_INSTITUTIONAL_PDF_INSTITUTION_ID: 'not-an-id' },
    { STUDIO_INSTITUTIONAL_PDF_REGION: 'GB' }, { STUDIO_INSTITUTIONAL_PDF_SIGNING_KEY: x25519 },
    { STUDIO_INSTITUTIONAL_PDF_SIGNING_KEY: 'a'.repeat(64) },
    { STUDIO_INSTITUTIONAL_PDF_APPROVED_INPUTS: input + ',*' },
    { STUDIO_INSTITUTIONAL_PDF_APPROVED_INPUTS: new Array(257).fill(input).join(',') },
    ...['', 'not-an-origin', 'http://worker.example.org', 'https://127.0.0.1', 'https://worker.local',
      'https://studio.example.org:9443', 'https://studio.openmanuscript.org', 'https://user@worker.example.org',
      'https://worker.example.org/', 'https://worker.example.org?token=abc', 'https://worker.example.org:0']
      .map(value => ({ STUDIO_INSTITUTIONAL_PDF_ORIGIN: value })),
  ]) {
    assert.equal(readInstitutionalPdfPolicy({ ...settings, ...invalid }), null);
  }
  const send = await serve(t, {});
  assert.equal((await send()).status, 403);
  assert.equal((await send(request)).status, 403);
  assert.equal(reads.length, 0);
});

test('missing input approvals allow only content-free policy discovery', async t => {
  const send = await serve(t, { ...settings, STUDIO_INSTITUTIONAL_PDF_APPROVED_INPUTS: '' });
  assert.deepEqual(await (await send()).json(), { protocol, userId, origin, region });
  assert.equal((await send(request)).status, 403);
});

test('both methods authenticate, cookie writes require a trusted Origin, no compatibility endpoint', async t => {
  const send = await serve(t);
  const auth = { Authorization: '', Cookie: 'omi_session=user-session' };
  assert.equal((await send(undefined, { Authorization: '' })).status, 401);
  assert.equal((await send(request, { Authorization: 'Bearer invalid' })).status, 401);
  assert.equal((await send(request, auth)).status, 403);
  assert.equal((await send(request, { ...auth, Origin: origin })).status, 403);
  assert.equal((await send(undefined, {}, route.replace('/v1', ''))).status, 404);
  assert.equal((await send(undefined, {}, route + '?tenant=other')).status, 400);
  assert.equal(reads.length, 0);
  assert.equal((await send(request, { ...auth, Origin: frontend })).status, 200);
});

test('operator-selected membership is checked on every read and grant, including revocation', async t => {
  const send = await serve(t);
  for (const role of ['OWNER', 'ADMIN', 'MEMBER']) {
    member = { ...verified, role };
    assert.deepEqual(await (await send()).json(), { protocol, userId, origin, region });
    assert.equal((await send(request)).status, 200);
  }
  for (const denied of [
    null, { ...verified, id: randomUUID(), serviceGrant: { enabled: true } },
    { ...verified, serviceGrant: { enabled: false } }, { ...verified, role: 'REVIEWER' },
    { ...verified, user: { status: 'INACTIVE' } }, { ...verified, institution: { status: 'SUSPENDED' } },
  ]) {
    member = denied;
    assert.equal((await send(request)).status, 403);
    assert.equal((await send()).status, 403);
  }
  assert.equal(reads.length, 18);
  for (const where of reads) assert.deepEqual(where, { userId_institutionId: { userId, institutionId } });
  member = new Error('confidential diagnostic');
  const failure = await send(request);
  assert.equal(failure.status, 503);
  assert.deepEqual(await failure.json(), { error: { code: 'INSTITUTIONAL_PDF_DENIED' } });
});

test('unknown, oversized, malformed or unsupported approvals are rejected without reflection', async t => {
  const send = await serve(t);
  for (const data of [
    { ...request, html: 'sensitive' }, { ...request, approved: false }, { ...request, job: 'bad' },
    { ...request, proof: 'a'.repeat(63) }, { ...request, input: input.toUpperCase() },
    'null', '[]', 'invalid', '{"approved":false,' + JSON.stringify(request).slice(1),
  ]) {
    const response = await send(data);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: { code: 'INSTITUTIONAL_PDF_DENIED' } });
  }
  assert.equal((await send(request, { 'Content-Type': 'text/plain' })).status, 400);
  assert.equal((await send('a'.repeat(1025))).status, 413);
  assert.equal((await send(request, { 'Content-Encoding': 'gzip' })).status, 415);
  assert.equal(reads.length, 0);
  for (const change of [{ userId: randomUUID() }, { origin: frontend }, { region: 'DE' }, { input: 'a'.repeat(64) }]) {
    assert.equal((await send({ ...request, ...change })).status, 403);
  }
});

test('signature binds the approved digest, destination, job, proof and current time without user information', async t => {
  const send = await serve(t);
  const start = Math.floor(Date.now() / 1000);
  const response = await send(request);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
  const result = await response.json() as { permit: string };
  assert.deepEqual(Object.keys(result), ['permit']);
  assert.match(result.permit, /^\d{10}\.[A-Za-z0-9_-]{86}$/);
  const [stamp, encoded] = result.permit.split('.');
  const iat = Number(stamp);
  assert.ok(encoded && start <= iat && iat <= Math.floor(Date.now() / 1000));
  const signature = Buffer.from(encoded, 'base64url');
  const payload = [protocol, origin, region, job, input, proof, iat];
  const check = (data: unknown[]) => verify(null, Buffer.from(JSON.stringify(data)), publicKey, signature);
  assert.ok(check(payload));
  for (const index of payload.keys()) {
    const changed = [...payload];
    changed[index] = 'changed';
    assert.equal(check(changed), false);
  }
});

test('an approved digest belongs only to its listed membership, including after a change', async t => {
  const other = randomUUID();
  const config = { ...settings, STUDIO_INSTITUTIONAL_PDF_MEMBERSHIPS: membershipId + ',' + other };
  assert.equal(readInstitutionalPdfPolicy(config), null, 'bare hashes are ambiguous with multiple members');
  assert.equal(readInstitutionalPdfPolicy({ ...config, STUDIO_INSTITUTIONAL_PDF_APPROVED_INPUTS: randomUUID() + ':' + input }), null);
  const send = await serve(t, { ...config, STUDIO_INSTITUTIONAL_PDF_APPROVED_INPUTS:
    membershipId + ':' + input + ',' + other + ':' + 'c'.repeat(64) });
  assert.equal((await send(request)).status, 200);
  assert.equal((await send()).status, 200);
  member = { ...verified, id: other };
  assert.equal((await send(request)).status, 403);
  assert.equal((await send({ ...request, input: 'c'.repeat(64) })).status, 200);
});
