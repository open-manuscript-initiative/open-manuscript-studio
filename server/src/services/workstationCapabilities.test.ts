import assert from 'node:assert/strict';
import test from 'node:test';
import { request } from 'node:http';
import { collectWorkstationCapabilities, type WorkstationProbes } from './workstationCapabilities.js';
import { createWorkstationProcessor } from '../workers/workstationPdf.js';

const yes = async () => true;
const no = async () => false;
const fixture: WorkstationProbes = {
  qpdf: yes, poppler: no, renderer: no, jats: yes,
  async epub() { throw new Error('/private/local/path and diagnostic must not leave the agent'); },
};

test('report distinguishes dependencies and never treats press or pairing as conformance', async () => {
  const report = await collectWorkstationCapabilities(fixture);
  assert.deepEqual(report.operations, {
    renderPdf: 'missing-or-incompatible',
    inspectPdf: 'missing-or-incompatible',
    slicePdf: 'detected',
    importPdf: 'missing-or-incompatible',
    validateJats: 'detected',
    validateEpub: 'missing-or-incompatible',
    pressPdf: 'not-checked',
    pressProof: 'not-checked',
  });
  assert.equal(report.protocol, 'omi-workstation-capabilities/1');
  assert.ok(!JSON.stringify(report).includes('/private/'));
});

test('real CI qpdf, Poppler and installed JATS version pins are detected', async () => {
  const report = await collectWorkstationCapabilities();
  assert.equal(report.runtime, 'node24');
  assert.equal(report.operations.inspectPdf, 'detected');
  assert.equal(report.operations.slicePdf, 'detected');
  assert.equal(report.operations.importPdf, 'detected');
  assert.equal(report.operations.validateJats, 'detected');
  assert.equal(report.operations.pressPdf, 'not-checked');
});

test('dependency discovery is authenticated, uses the single job slot and preserves v1 pairing', async t => {
  const origin = 'https://studio.example.test', code = 'a'.repeat(64);
  let release!: () => void;
  let entered!: () => void;
  const running = new Promise<void>(resolve => { entered = resolve; });
  const wait = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const server = createWorkstationProcessor(origin, code, async () => {
    calls++; entered(); await wait; return collectWorkstationCapabilities(fixture);
  });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { release(); server.closeAllConnections(); return new Promise<void>(resolve => { server.close(() => resolve()); }); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const port = address.port;
  function get(path: string, authorization: string, source = origin, host = '127.0.0.1:43871') {
    return new Promise<{status: number; body: string}>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, headers: {host, origin: source, authorization} }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }); });
      });
      req.on('error', reject);
      req.end();
    });
  }
  const bearer = 'Bearer ' + code;
  assert.equal((await get('/capabilities', 'Bearer wrong')).status, 401);
  assert.equal((await get('/capabilities', bearer, 'https://other.example.test')).status, 403);
  assert.equal((await get('/capabilities', bearer, origin, 'other.example.test')).status, 403);
  assert.equal((await get('/capability', bearer)).body, 'omi-workstation-pdf/1');
  assert.equal(calls, 0);
  const pending = get('/capabilities', bearer);
  await running;
  assert.equal((await get('/capabilities', bearer)).status, 429);
  release();
  const result = await pending;
  assert.equal(result.status, 200);
  assert.equal(JSON.parse(result.body).operations.slicePdf, 'detected');
  assert.equal(calls, 1);
});
