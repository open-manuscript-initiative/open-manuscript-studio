import assert from 'node:assert/strict';
import test from 'node:test';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPdfWorkerServer } from '../workers/pdfWorkerServer.js';
import { createWorkstationProcessor } from '../workers/workstationPdf.js';
import { dispatchPdfWorkerTask, MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES } from '../security/pdfWorkerTransport.js';

const command = Buffer.from('{"action":"inspect"}');
// Transport-only fixture. It asserts no installed engine or PDF conformance.
const report = JSON.stringify({ protocol: 'omi-press-validation-connection/1', action: 'inspect',
  checkedAt: '2026-12-13T00:00:00.000Z', policy: 'optional', status: 'not-configured', profiles: [] });

test('isolated validation connection uses its own bounded operation and rejects document/path input before execution', { timeout: 15_000 }, async t => {
  if (process.platform === 'win32') return t.skip('Unix worker transport');
  const directory = await mkdtemp(join(tmpdir(), 'omi-validator-transport-'));
  const socket = join(directory, 'worker.sock');
  const calls: string[] = [];
  let output = Buffer.from(report);
  const server = createPdfWorkerServer(async (kind, bytes) => {
    calls.push(kind); assert.deepEqual(bytes, command); return output;
  });
  await new Promise<void>(resolve => { server.listen(socket, resolve); });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => { server.close(() => resolve()); });
    await rm(directory, { recursive: true, force: true });
  });
  const send = (bytes = command) => dispatchPdfWorkerTask('press-validation', bytes, 'operator-1', socket, 3000);
  assert.equal((await send()).toString(), report);
  assert.deepEqual(calls, ['press-validation']);
  for (const input of ['{"action":"inspect","path":"/private"}', '{"action":"test","standard":"pdfx-4p"}',
    '{"action":"inspect","html":"private manuscript"}', '{"action":"inspect","standard":"pdfx-4"}']) {
    await assert.rejects(send(Buffer.from(input)), /422/);
  }
  await assert.rejects(send(Buffer.alloc(1025, 32)), /size limit/);
  assert.equal(calls.length, 1);
  output = Buffer.alloc(MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES + 1);
  await assert.rejects(send(), /422/);
});

test('validation samples share the isolated worker owner quota with publication jobs', { timeout: 15_000 }, async t => {
  if (process.platform === 'win32') return t.skip('Unix worker transport');
  const directory = await mkdtemp(join(tmpdir(), 'omi-validator-quota-'));
  const socket = join(directory, 'worker.sock');
  let release!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const server = createPdfWorkerServer(async () => { entered(); await waiting; return Buffer.from(report); });
  await new Promise<void>(resolve => { server.listen(socket, resolve); });
  t.after(async () => {
    release(); server.closeAllConnections();
    await new Promise<void>(resolve => { server.close(() => resolve()); });
    await rm(directory, { recursive: true, force: true });
  });
  const pending = dispatchPdfWorkerTask('press-validation', Buffer.from('{"action":"test","standard":"pdfx-4"}'), 'same-owner', socket, 3000);
  await started;
  await assert.rejects(dispatchPdfWorkerTask('render', Buffer.from('<p>Publication</p>'), 'same-owner', socket, 3000), /503.*capacity/);
  release();
  assert.equal((await pending).toString(), report);
});

test('local connection commands require the paired origin and use the same serial admission slot', { timeout: 15_000 }, async t => {
  const origin = 'https://studio.example.test', code = 'a'.repeat(64);
  const calls: string[] = [];
  let release!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const server = createWorkstationProcessor(origin, code, undefined,
    { reserveBytes: 128 * 1024 * 1024, availableBytes: () => 1024 * 1024 * 1024 },
    async (path, _query, input) => {
      calls.push(path); assert.deepEqual(input, command); entered(); await waiting;
      return { type: 'application/json', body: report };
    });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => {
    release(); server.closeAllConnections();
    await new Promise<void>(resolve => { server.close(() => resolve()); });
  });
  const address = server.address(); assert.ok(address && typeof address === 'object');
  const send = (body: Buffer, overrides: Record<string, string> = {}, path = '/validate/press-connection') =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: address.port, path, method: 'POST', headers: {
        host: '127.0.0.1:43871', origin, authorization: 'Bearer ' + code,
        'content-type': 'application/json', 'content-length': body.length, ...overrides,
      } }, res => {
        let text = ''; res.setEncoding('utf8'); res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
      });
      req.on('error', reject); req.end(body);
    });
  assert.equal((await send(command, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await send(command, { origin: 'https://unrelated.example.test' })).status, 403);
  assert.equal((await send(command, { 'content-type': 'application/pdf' })).status, 415);
  assert.equal((await send(Buffer.alloc(1025, 32))).status, 413);
  assert.equal((await send(command, {}, '/validate/press-connection?path=/private')).status, 400);
  assert.equal((await send(Buffer.from('{"action":"inspect","owner":"forged"}'))).status, 503);
  assert.deepEqual(calls, []);
  const pending = send(command);
  await started;
  assert.equal((await send(command)).status, 429);
  assert.equal((await send(Buffer.from('{"html":"private"}'), {}, '/render/pdf')).status, 429);
  release();
  assert.deepEqual(await pending, { status: 200, body: report });
  assert.deepEqual(calls, ['/validate/press-connection']);
});
