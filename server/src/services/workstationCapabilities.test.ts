import assert from 'node:assert/strict';
import test from 'node:test';
import { request } from 'node:http';
import { collectWorkstationCapabilities, type WorkstationProbes } from './workstationCapabilities.js';
import { createWorkstationProcessor, workstationMemoryReserve, workstationResourceProfile } from '../workers/workstationPdf.js';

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
  }, { reserveBytes: 256 * 1024 * 1024, availableBytes: () => 1024 * 1024 * 1024 });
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
  assert.equal((await get('/resources', 'Bearer wrong')).status, 401);
  assert.equal((await get('/resources', bearer, 'https://other.example.test')).status, 403);
  const initial = JSON.parse((await get('/resources', bearer)).body);
  assert.equal(initial.protocol, 'omi-workstation-resources/1');
  assert.equal(initial.lastAttempt, null);
  assert.equal(initial.busy, false);
  assert.equal(initial.reserveMiB, 256);
  assert.equal(initial.availableMiB, 1024);
  assert.equal(calls, 0);
  const pending = get('/capabilities', bearer);
  await running;
  assert.equal((await get('/capabilities', bearer)).status, 429);
  assert.equal(JSON.parse((await get('/resources', bearer)).body).busy, true);
  release();
  const result = await pending;
  assert.equal(result.status, 200);
  assert.equal(JSON.parse(result.body).operations.slicePdf, 'detected');
  const final = JSON.parse((await get('/resources', bearer)).body);
  assert.equal(final.busy, false);
  assert.equal(final.lastAttempt.kind, 'dependency-check');
  for (const n of [final.lastAttempt.elapsedMs, final.lastAttempt.nodeCpuMs, final.lastAttempt.nodeRssMiB]) {
    assert.ok(Number.isSafeInteger(n) && n >= 0);
  }
  assert.deepEqual(Object.keys(final.lastAttempt).sort(), ['elapsedMs','kind','nodeCpuMs','nodeRssMiB']);
  assert.equal(calls, 1);
});


test('local memory reserve accepts only bounded integer MiB operator settings', () => {
  const mib = 1024 * 1024;
  assert.equal(workstationMemoryReserve(undefined), 256 * mib);
  assert.equal(workstationMemoryReserve('128'), 128 * mib);
  assert.equal(workstationMemoryReserve('16384'), 16384 * mib);
  for (const value of ['', '0', '127', '16385', '1e3', '256.0', ' 256', 'NaN']) {
    assert.throws(() => workstationMemoryReserve(value), /OMI_WORKSTATION_MIN_AVAILABLE_MIB/);
  }
});

test('workstation dependency probes run sequentially even when a probe fails', async () => {
  let active = 0;
  let peak = 0;
  const order: string[] = [];
  const probe = (name: string, fail = false) => async () => {
    active++;
    peak = Math.max(peak, active);
    order.push(name);
    try {
      await new Promise<void>(resolve => { setImmediate(resolve); });
      if (fail) throw new Error('test');
      return true;
    } finally { active--; }
  };
  const report = await collectWorkstationCapabilities({ qpdf: probe('qpdf'), poppler: probe('poppler', true),
    renderer: probe('renderer'), jats: probe('jats'), epub: probe('epub') });
  assert.equal(peak, 1);
  assert.deepEqual(order, ['qpdf', 'poppler', 'renderer', 'jats', 'epub']);
  assert.equal(report.operations.inspectPdf, 'missing-or-incompatible');
});

test('authenticated local memory admission rejects before probes and before processing buffered input', async t => {
  const origin = 'https://studio.example.test', code = 'a'.repeat(64);
  const reserve = 256 * 1024 * 1024;
  let samples: number[] = [];
  let reads = 0;
  let probes = 0;
  const server = createWorkstationProcessor(origin, code, async () => {
    probes++;
    return collectWorkstationCapabilities(fixture);
  }, { reserveBytes: reserve, availableBytes: () => { reads++; return samples.shift() ?? reserve * 2; } });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.closeAllConnections(); return new Promise<void>(resolve => { server.close(() => resolve()); }); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const send = (path: string, data?: Buffer, authorized = true) => new Promise<{status: number; body: string}>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: address.port, path, method: data ? 'POST' : 'GET', headers: {
      host: '127.0.0.1:43871', origin, authorization: 'Bearer ' + (authorized ? code : 'wrong'),
      ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}),
    } }, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({status: res.statusCode ?? 0, body}));
    });
    req.on('error', reject); req.end(data);
  });
  samples = [0];
  assert.equal((await send('/capability')).body, 'omi-workstation-pdf/1');
  assert.equal((await send('/capabilities', undefined, false)).status, 401);
  assert.equal(reads, 0);
  const denied = await send('/capabilities');
  assert.equal(denied.status, 503);
  assert.equal(JSON.parse(denied.body).error.code, 'WORKSTATION_LOW_MEMORY');
  assert.equal(probes, 0);
  const invalid = Buffer.from('not JSON');
  samples = [reserve + invalid.length];
  const before = await send('/render/pdf', invalid);
  assert.equal(JSON.parse(before.body).error.code, 'WORKSTATION_LOW_MEMORY');
  samples = [reserve + invalid.length * 2, reserve + invalid.length - 1];
  const after = await send('/render/pdf', invalid);
  assert.equal(JSON.parse(after.body).error.code, 'WORKSTATION_LOW_MEMORY');
  // With adequate memory, invalid JSON actually reaches the processor and
  // produces its existing error rather than a resource rejection.
  samples = [reserve * 2, reserve * 2];
  const admitted = await send('/render/pdf', invalid);
  assert.equal(JSON.parse(admitted.body).error.code, 'WORKSTATION_PDF_FAILED');
  assert.equal((await send('/capabilities')).status, 200);
  assert.equal(probes, 1);
});


test('resource profiles preserve defaults and apply an explicit bounded override', () => {
  const mib = 1024 * 1024;
  assert.deepEqual(workstationResourceProfile(undefined, undefined), { profile: 'balanced', reserveBytes: 256 * mib });
  assert.deepEqual(workstationResourceProfile('conservative', undefined), { profile: 'conservative', reserveBytes: 512 * mib });
  assert.deepEqual(workstationResourceProfile('compact', undefined), { profile: 'compact', reserveBytes: 128 * mib });
  assert.deepEqual(workstationResourceProfile('balanced', '768'), { profile: 'custom', reserveBytes: 768 * mib });
  assert.throws(() => workstationResourceProfile('unknown', '768'), /PROFILE/);
  assert.throws(() => workstationResourceProfile('compact', '127'), /MIN_AVAILABLE/);
});
