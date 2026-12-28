import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, beforeEach, mock, test } from 'node:test';
import express from '../server/node_modules/express/index.js';

// Exercise the real session middleware, HTTP handlers, ticket service and
// policy. Only session lookup and Prisma storage are replaced. No live data.
const alice = 'account-a';
const bob = 'account-b';
const doc = 'doc-a';
const other = 'doc-b';
const sessions = new Map<string, string>();
type Member = { documentId: string; userId: string; role: string; revokedAt: Date | null; user: { status: string } };
type Message = { documentId: string; senderUserId: string; body: string; senderName: string };
type Ticket = { documentId: string; userId: string; expiresAt: Date; tokenHash: string };
let member: Member;
const rows: Message[] = [];
const tickets = new Map<string, Ticket>();
const lookups: unknown[] = [];
const reads: unknown[] = [];
const principal = (userId: string, documentId: string) =>
  member.userId === userId && member.documentId === documentId ? member : null;

beforeEach(() => {
  sessions.clear();
  sessions.set('session-a', alice);
  sessions.set('session-b', bob);
  member = { documentId: doc, userId: alice, role: 'AUTHOR', revokedAt: null, user: { status: 'ACTIVE' } };
  rows.length = lookups.length = reads.length = 0;
  tickets.clear();
});

mock.module(new URL('../server/src/services/authService.ts', import.meta.url).href, {
  namedExports: { getUserIdForSession: async (id: string) => sessions.get(id) },
});
mock.module(new URL('../server/src/lib/prisma.ts', import.meta.url).href, {
  namedExports: { prisma: {
    collaborationMember: {
      findFirst: async ({ where }: { where: Pick<Member, 'userId' | 'documentId' | 'revokedAt'> }) => {
        lookups.push(structuredClone(where));
        const match = principal(where.userId, where.documentId);
        return match && match.revokedAt === where.revokedAt ? { id: 'membership' } : null;
      },
      findUnique: async ({ where }: { where: { documentId_userId: Pick<Member, 'documentId' | 'userId'> } }) => {
        const { documentId, userId } = where.documentId_userId;
        return structuredClone(principal(userId, documentId));
      },
    },
    collaborationMessage: {
      findMany: async ({ where }: { where: { documentId: string } }) => {
        reads.push(structuredClone(where));
        return rows.filter(r => r.documentId === where.documentId).map((r, i) => ({ ...r, id: String(i), createdAt: new Date(0) }));
      },
      create: async ({ data }: { data: Message }) => {
        rows.push(structuredClone(data));
        return { ...data, id: String(rows.length), createdAt: new Date(0) };
      },
    },
    user: { findUnique: async ({ where }: { where: { id: string } }) =>
      where.id === member.userId ? { fullName: 'Synthetic author', status: member.user.status } : null },
    collaborationConnectionTicket: {
      deleteMany: async () => ({ count: 0 }),
      create: async ({ data }: { data: Ticket }) => { tickets.set(data.tokenHash, structuredClone(data)); },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => structuredClone(tickets.get(where.tokenHash) ?? null),
    },
  } },
});

const { collaborationMessageRouter } = await import('../server/src/routes/collaborationMessageRoutes.ts');
const service = await import('../server/src/services/collaborationTicketService.ts');
const app = express();
app.use(express.json());
app.use('/api/collaboration/documents', collaborationMessageRouter);
const server = app.listen(0, '127.0.0.1');
after(async () => { await new Promise<void>(resolve => { server.close(() => resolve()); }); });
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
const base = 'http://127.0.0.1:' + address.port + '/api/collaboration/documents/';
async function request(session: string | null, documentId: string, data?: object) {
  const response = await fetch(base + documentId + '/messages', {
    method: data ? 'POST' : 'GET',
    headers: { ...(session ? { authorization: 'Bearer ' + session } : {}), 'content-type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, cache: response.headers.get('cache-control'), json: await response.json() };
}

test('REQ-API-003, REQ-API-015: anonymous and expired sessions stop before membership, validation or execution', async () => {
  for (const token of [null, 'expired']) {
    for (const payload of [undefined, { body: '' }]) {
      const result = await request(token, doc, payload);
      assert.equal(result.status, 401);
      assert.equal(result.json.error.code, 'NOT_AUTHENTICATED');
    }
  }
  assert.deepEqual([lookups, reads, rows], [[], [], []]);
});

test('REQ-API-002, REQ-API-004, REQ-API-015: an account and a document are checked together without revealing existence', async () => {
  rows.push({ documentId: doc, senderUserId: alice, body: 'Private text', senderName: 'Private name' });
  const denied = await request('session-b', doc);
  assert.equal(denied.status, 403);
  assert.equal(denied.json.error.code, 'FORBIDDEN');
  assert.deepEqual(await request('session-b', other), denied);
  assert.deepEqual(await request('session-a', other), denied);
  assert.doesNotMatch(JSON.stringify(denied), /Private|account-[ab]|doc-[ab]|session-[ab]/);
  assert.deepEqual(lookups, [[bob, doc], [bob, other], [alice, other]].map(([userId, documentId]) =>
    ({ userId, documentId, revokedAt: null })));
  assert.deepEqual(reads, []);
});

test('REQ-API-003, REQ-API-005: authorized reads are scoped and the response omits internal document fields', async () => {
  for (const documentId of [doc, other]) rows.push({ documentId, senderUserId: alice, senderName: 'A', body: 'text-' + documentId });
  const result = await request('session-a', doc);
  assert.equal(result.status, 200);
  assert.equal(result.cache, 'no-store');
  assert.deepEqual(reads, [{ documentId: doc }]);
  assert.deepEqual(result.json, { messages: [{ id: '0', senderName: 'A', senderUserId: alice,
    body: 'text-doc-a', createdAt: new Date(0).toISOString() }] });
});

test('REQ-API-002, REQ-API-003, REQ-API-008: the server supplies sender and document and rejects unexpected identity fields', async () => {
  const forged = { body: 'Message', senderUserId: alice, documentId: doc };
  assert.equal((await request('session-b', doc, forged)).status, 403);
  const invalid = await request('session-a', doc, { ...forged, senderUserId: bob, documentId: other });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error.code, 'INVALID_REQUEST');
  assert.deepEqual(rows, []);
  const accepted = await request('session-a', doc, { body: 'Message' });
  assert.equal(accepted.status, 201);
  assert.equal(accepted.cache, 'no-store');
  assert.deepEqual(rows, [{ documentId: doc, senderUserId: alice, senderName: 'Synthetic author', body: 'Message' }]);
});

test('REQ-API-004, REQ-API-005, REQ-API-019: revocation blocks subsequent reads and repeated writes in the same session', async () => {
  const message = { body: 'Once' };
  assert.equal((await request('session-a', doc, message)).status, 201);
  member.revokedAt = new Date();
  for (const data of [undefined, message]) {
    const result = await request('session-a', doc, data);
    assert.equal(result.status, 403);
    assert.equal(result.json.error.code, 'FORBIDDEN');
  }
  assert.equal(rows.length, 1);
  assert.deepEqual(reads, []);
  assert.equal(lookups.length, 3);
});

test('REQ-API-003, REQ-API-004: an inactive sender cannot write even with a retained membership', async () => {
  member.user.status = 'SUSPENDED';
  const result = await request('session-a', doc, { body: 'Blocked' });
  assert.equal(result.status, 403);
  assert.equal(result.json.error.code, 'FORBIDDEN');
  assert.deepEqual(rows, []);
});

test('REQ-API-002, REQ-API-004: tickets bind the principal and document and recheck a role downgrade', async () => {
  await assert.rejects(service.issueCollaborationConnectionTicket(bob, doc), { code: 'FORBIDDEN' });
  await assert.rejects(service.issueCollaborationConnectionTicket(alice, other), { code: 'FORBIDDEN' });
  assert.equal(tickets.size, 0);
  const { token } = await service.issueCollaborationConnectionTicket(alice, doc);
  assert.equal(await service.authorizeCollaborationConnectionTicket(token, other), null);
  const session = await service.authorizeCollaborationConnectionTicket(token, doc);
  assert.ok(session && session.userId === alice && !session.readOnly);
  member.role = 'VIEWER';
  assert.equal((await service.authorizeCollaborationConnectionTicket(token, doc))?.readOnly, true);
  assert.deepEqual(await service.reauthorizeCollaborationSession(session, doc), { readOnly: true });
  assert.equal(await service.reauthorizeCollaborationSession(session, other), null);
});

test('REQ-API-004, REQ-API-019: an active connection and a previously issued ticket both lose revoked access', async () => {
  const { token } = await service.issueCollaborationConnectionTicket(alice, doc);
  const session = await service.authorizeCollaborationConnectionTicket(token, doc);
  assert.ok(session);
  assert.deepEqual(await service.reauthorizeCollaborationSession(session, doc), { readOnly: false });
  member.revokedAt = new Date();
  assert.equal(await service.authorizeCollaborationConnectionTicket(token, doc), null);
  assert.equal(await service.reauthorizeCollaborationSession(session, doc), null);
  await assert.rejects(service.issueCollaborationConnectionTicket(alice, doc), { code: 'FORBIDDEN' });
  assert.equal(tickets.size, 1);
});
