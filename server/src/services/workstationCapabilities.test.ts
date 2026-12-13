import assert from 'node:assert/strict';
import test from 'node:test';
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { WorkstationAdmissionQueue, WORKSTATION_QUEUE_MAX } from '../workers/workstationAdmissionQueue.js';
import { workstationCancellationCheckpoint, verifyWorkstationCleanup } from '../security/workstationCancellation.js';
import { createPublicationStageDirectory } from '../security/workstationWorkspace.js';
import { dirname, join } from 'node:path';
import { stat, rm, writeFile, readFile } from 'node:fs/promises';
import { collectWorkstationCapabilities, type WorkstationProbes } from './workstationCapabilities.js';
import { createWorkstationProcessor, workstationMemoryReserve, workstationResourceProfile, workstationCpuBusy, workstationCpuThreshold } from '../workers/workstationPdf.js';

const yes = async () => true;
const no = async () => false;
const fixture: WorkstationProbes = {
  qpdf: yes, qpdfJson: yes, poppler: no, renderer: no, jats: yes,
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

test('an older qpdf still supports inspection and import while link-preserving extraction is unavailable', async () => {
  const { operations } = await collectWorkstationCapabilities({ ...fixture, qpdfJson: no, poppler: yes });
  assert.equal(operations.inspectPdf, 'detected');
  assert.equal(operations.importPdf, 'detected');
  assert.equal(operations.slicePdf, 'missing-or-incompatible');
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
  const report = await collectWorkstationCapabilities({ qpdf: probe('qpdf'), qpdfJson: probe('qpdfJson'), poppler: probe('poppler', true),
    renderer: probe('renderer'), jats: probe('jats'), epub: probe('epub') });
  assert.equal(peak, 1);
  assert.deepEqual(order, ['qpdf', 'qpdfJson', 'poppler', 'renderer', 'jats', 'epub']);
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


test('CPU pressure uses two valid consecutive samples and bounded profile thresholds', () => {
  assert.equal(workstationCpuThreshold('conservative', undefined), 75);
  assert.equal(workstationCpuThreshold('balanced', undefined), 90);
  assert.equal(workstationCpuThreshold('compact', undefined), 95);
  assert.equal(workstationCpuThreshold('custom', undefined), 90);
  assert.equal(workstationCpuThreshold('balanced', '100'), 100);
  for (const bad of ['', '49', '101', '90.5', ' 90', '9e1']) {
    assert.throws(() => workstationCpuThreshold('balanced', bad), /CPU_BUSY_PERCENT/);
  }
  assert.equal(workstationCpuBusy({total:100,idle:50,count:2},{total:200,idle:55,count:2}), 95);
  assert.equal(workstationCpuBusy({total:100,idle:50,count:2},{total:200,idle:55,count:3}), null);
  assert.equal(workstationCpuBusy({total:100,idle:50,count:2},{total:100,idle:50,count:2}), null);
  assert.equal(workstationCpuBusy({total:100,idle:50,count:2},{total:200,idle:160,count:2}), null);
});

test('sustained CPU pressure blocks new jobs and recovers without automatic retry', async t => {
  const origin = 'https://studio.example.test', code = 'a'.repeat(64);
  const reserve = 256 * 1024 * 1024;
  let samples: Array<number | null> = [];
  let memory: number[] = [];
  let sampleCount = 0, calls = 0;
  const server = createWorkstationProcessor(origin, code, async () => {
    calls++; return collectWorkstationCapabilities(fixture);
  }, {reserveBytes:reserve, availableBytes: () => memory.shift() ?? reserve * 2,
    cpuBusyPercent:90, sampleCpu: async () => {sampleCount++; return samples.shift() ?? null; }});
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.closeAllConnections(); return new Promise<void>(resolve => { server.close(() => resolve()); }); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const send = (path: string, data?: Buffer, authorized = true) => new Promise<{status: number; body: string; resource: string | undefined}>( (resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: address.port, path, method: data ? 'POST' : 'GET', headers: {
      host: '127.0.0.1:43871', origin, authorization: 'Bearer ' + (authorized ? code : 'wrong'),
      ...(data ? {'content-type':'application/json','content-length':data.length} : {}),
    } }, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({status:res.statusCode ?? 0,body,resource:res.headers['x-omi-workstation-status'] as string | undefined}));
    });
    req.on('error', reject); req.end(data);
  });
  assert.equal((await send('/capability')).status, 200);
  assert.equal((await send('/capabilities', undefined, false)).status, 401);
  assert.equal(sampleCount, 0);
  assert.equal(JSON.parse((await send('/resources')).body).cpuBusyPercent, 90);
  samples = [94,96];
  const denied = await send('/capabilities');
  assert.equal(denied.status, 503);
  assert.equal(denied.resource, 'cpu-pressure');
  assert.equal(JSON.parse(denied.body).error.code, 'WORKSTATION_CPU_PRESSURE');
  assert.equal(calls, 0);
  samples = [99,20];
  assert.equal((await send('/capabilities')).status, 200);
  assert.equal(calls, 1);
  samples = [100,100];
  const invalid = Buffer.from('not JSON');
  assert.equal((await send('/render/pdf', invalid)).resource, 'cpu-pressure');
  samples = [null];
  assert.equal(JSON.parse((await send('/render/pdf',invalid)).body).error.code, 'WORKSTATION_PDF_FAILED');
  samples = [5];
  memory = [reserve * 2, reserve * 2, 0];
  assert.equal((await send('/render/pdf',invalid)).resource, 'low-memory');
  samples = [10];
  assert.equal((await send('/capabilities')).status, 200);
  assert.equal(calls, 2);
});


test('workstation admission FIFO bounds, cancellation, single-use grant and expiry', async () => {
  let busy = true;
  const queue = new WorkstationAdmissionQueue(() => busy, 1000, 30);
  const grants: string[] = [];
  const tokens: string[] = [];
  const enqueue = (name: string) => queue.enqueue(token => { grants.push(name); tokens.push(token); }, () => {});
  try {
    const cancelFirst = enqueue('cancelled')!;
    for (let i = 1; i < WORKSTATION_QUEUE_MAX; i++) assert.ok(enqueue(String(i)));
    assert.equal(enqueue('overflow'), null);
    cancelFirst();
    assert.ok(enqueue('last'));
    assert.equal(queue.waitingCount, WORKSTATION_QUEUE_MAX);
    busy = false; queue.pump();
    assert.deepEqual(grants, ['1']);
    assert.match(tokens[0]!, /^[a-f0-9]{64}$/);
    assert.equal(queue.consume('wrong'), false);
    assert.equal(queue.blocksDirect, true);
    busy = true;
    assert.equal(queue.consume(tokens[0]!), true);
    assert.equal(queue.consume(tokens[0]!), false);
    busy = false; queue.pump();
    assert.deepEqual(grants, ['1','2']);
    assert.equal(queue.release(tokens[1]!), true);
    assert.deepEqual(grants, ['1','2','3']);
    await delay(45);
    assert.ok(grants.includes('4'));
    assert.equal(queue.matches(tokens[2]), false);
  } finally { queue.close(); }
  assert.equal(queue.waitingCount, 0);
  assert.equal(queue.reserved, false);

  const expired = new WorkstationAdmissionQueue(() => true, 10, 10);
  let timedOut = false;
  expired.enqueue(() => assert.fail('busy'), () => { timedOut = true; });
  await delay(30);
  assert.equal(timedOut, true);
  assert.equal(expired.waitingCount, 0);
  expired.close();
});

test('authenticated body-free permits serialize independent clients and cannot be replayed', async t => {
  const origin = 'https://studio.example.test', code = 'a'.repeat(64);
  const reserve = 256 * 1024 * 1024;
  let entered!: () => void;
  let release!: () => void;
  const running = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const server = createWorkstationProcessor(origin, code, async () => {
    entered(); await held; return collectWorkstationCapabilities(fixture);
  }, {reserveBytes:reserve, availableBytes: () => reserve * 2});
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { release(); server.closeAllConnections(); return new Promise<void>(resolve => { server.close(() => resolve()); }); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const testPort = address.port;
  function send(path: string, method = 'GET', token?: string, data?: Buffer, authorized = true) {
    return new Promise<{status: number; body: string; support: string | undefined}>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: testPort, path, method, headers: {
        host: '127.0.0.1:43871', origin, authorization: 'Bearer ' + (authorized ? code : 'wrong'),
        ...(token ? {'x-omi-workstation-permit':token} : {}),
        ...(data ? {'content-type':'application/json','content-length':data.length} : {}),
      } }, res => {
        let body = ''; res.setEncoding('utf8'); res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve({status:res.statusCode ?? 0,body,support:res.headers['x-omi-workstation-queue'] as string | undefined}));
      });
      req.on('error', reject); req.end(data);
    });
  }
  async function waitCount(count: number) {
    for (let i = 0; i < 100; i++) {
      const info = JSON.parse((await send('/resources')).body);
      if (info.queueWaiting === count) return;
      await delay(10);
    }
    assert.fail('queue count not observed');
  }
  assert.equal((await send('/capability')).support, '1');
  assert.equal((await send('/queue/reserve','POST',undefined,undefined,false)).status,401);
  assert.equal((await send('/queue/reserve','POST',undefined,Buffer.from('x'))).status,400);
  const active = send('/capabilities');
  await running;
  const first = send('/queue/reserve','POST');
  await waitCount(1);
  const second = send('/queue/reserve','POST');
  await waitCount(2);
  assert.equal((await send('/render/pdf','POST',undefined,Buffer.from('{}'))).status,429);
  release();
  assert.equal((await active).status,200);
  const firstResponse = await first;
  assert.equal(firstResponse.status,200);
  const permit = JSON.parse(firstResponse.body).permit as string;
  assert.match(permit,/^[a-f0-9]{64}$/);
  assert.equal((await send('/render/pdf','POST','b'.repeat(64),Buffer.from('{}'))).status,409);
  assert.equal((await send('/render/pdf','POST',undefined,Buffer.from('{}'))).status,429);
  // Invalid synthetic JSON reaches the processor only with the valid permit.
  const admitted = await send('/render/pdf','POST',permit,Buffer.from('not JSON'));
  assert.equal(admitted.status,503);
  assert.equal(JSON.parse(admitted.body).error.code,'WORKSTATION_PDF_FAILED');
  const secondResponse = await second;
  assert.equal(secondResponse.status,200);
  const next = JSON.parse(secondResponse.body).permit as string;
  assert.notEqual(next,permit);
  assert.equal((await send('/render/pdf','POST',permit,Buffer.from('{}'))).status,409);
  assert.equal((await send('/queue/release','POST',next)).status,204);
  assert.equal(JSON.parse((await send('/resources')).body).queueReserved,false);
});


test('disconnected local job holds admission through cooperative cancellation and cleanup', {timeout:15_000}, async t => {
  const origin = 'https://studio.example.test', code = 'a'.repeat(64);
  const reserve = 256 * 1024 * 1024;
  let entered!: () => void, releaseStage!: () => void, cleanupEntered!: () => void, releaseCleanup!: () => void;
  const running = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { releaseStage = resolve; });
  const cleaning = new Promise<void>(resolve => { cleanupEntered = resolve; });
  const cleanup = new Promise<void>(resolve => { releaseCleanup = resolve; });
  let calls = 0, laterStage = 0;
  const server = createWorkstationProcessor(origin, code, async () => collectWorkstationCapabilities(fixture),
    {reserveBytes:reserve, availableBytes: () => reserve * 2}, async () => {
      calls++;
      if (calls === 1) {
        try {
          entered(); await held;
          workstationCancellationCheckpoint();
          laterStage++;
        } finally { cleanupEntered(); await cleanup; }
      }
      return {type:'application/json',body:Buffer.from('{}')};
    });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => {
    releaseStage(); releaseCleanup(); server.closeAllConnections();
    return new Promise<void>(resolve => { server.close(() => resolve()); });
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const port = address.port;
  const headers = {host:'127.0.0.1:43871', origin, authorization:'Bearer ' + code};
  function send(path: string, method='GET', permit?: string, data?: Buffer) {
    return new Promise<{status:number;body:string}>((resolve,reject) => {
      const req = request({host:'127.0.0.1',port,path,method,headers:{
        ...headers, ...(permit ? {'x-omi-workstation-permit':permit} : {}),
        ...(data ? {'content-type':'application/json','content-length':data.length} : {}),
      }},res => {
        let body=''; res.setEncoding('utf8'); res.on('data',chunk => {body+=chunk;});
        res.on('end',() => resolve({status:res.statusCode ?? 0,body}));
        res.on('error',reject);
      });
      req.on('error',reject); req.end(data);
    });
  }
  async function waitReport(predicate: (value: {busy:boolean;cancellationPending:boolean;queueWaiting:number}) => boolean) {
    for(let i=0;i<200;i++) {
      const result = await send('/resources');
      assert.equal(result.status,200);
      const value = JSON.parse(result.body);
      if(predicate(value)) return value;
      await delay(10);
    }
    assert.fail('workstation state not observed');
  }
  const input = Buffer.from('{}');
  const disconnected = request({host:'127.0.0.1',port,path:'/render/pdf',method:'POST',
    headers:{...headers,'content-type':'application/json','content-length':input.length}});
  disconnected.on('error',() => {});
  disconnected.end(input);
  await running;
  disconnected.destroy();
  await waitReport(v => v.busy && v.cancellationPending);
  const next = send('/queue/reserve','POST');
  // Ensure the pending promise is observed if the test fails before it resolves.
  void next.catch(() => {});
  await waitReport(v => v.queueWaiting === 1);
  assert.equal((await send('/render/pdf','POST',undefined,input)).status,429);
  releaseStage(); await cleaning;
  await waitReport(v => v.busy && v.cancellationPending && v.queueWaiting === 1);
  assert.equal(laterStage,0);
  assert.equal(calls,1);
  releaseCleanup();
  const reserved = await next;
  assert.equal(reserved.status,200);
  const permit = JSON.parse(reserved.body).permit as string;
  assert.equal((await send('/render/pdf','POST',permit,input)).status,200);
  assert.equal(calls,2);
  await waitReport(v => !v.busy && !v.cancellationPending);
});


test('uncertain cleanup revokes waiting reservations and blocks all future local jobs', {timeout:15_000}, async t => {
  const origin = 'https://studio.example.test', code = 'a'.repeat(64);
  const reserve = 256 * 1024 * 1024;
  let entered!: () => void, release!: () => void;
  const running = new Promise<void>(resolve => { entered = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  let retainedRoot: string | undefined;
  let retainedFile: string | undefined;
  const server = createWorkstationProcessor(origin, code, async () => collectWorkstationCapabilities(fixture),
    {reserveBytes:reserve, availableBytes: () => reserve * 2}, async () => {
      calls++;
      const stage = await createPublicationStageDirectory('omi-test-uncertain-');
      retainedRoot = dirname(stage);
      retainedFile = join(stage,'retained');
      await writeFile(retainedFile,'synthetic fixture');
      entered(); await held;
      try { await verifyWorkstationCleanup(async () => { throw new Error('test cleanup failure'); }); }
      catch { /* Optional evidence must not hide an uncertain cleanup. */ }
      return {type:'application/json',body:Buffer.from('{}')};
    });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => {
    release(); server.closeAllConnections();
    await new Promise<void>(resolve => { server.close(() => resolve()); });
    if (retainedRoot) await rm(retainedRoot,{recursive:true,force:true});
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const port = address.port;
  const headers = {host:'127.0.0.1:43871', origin, authorization:'Bearer ' + code};
  function send(path:string, method='GET', permit?:string, data?:Buffer) {
    return new Promise<{status:number;body:string;diagnostic:string|undefined}>((resolve,reject) => {
      const req = request({host:'127.0.0.1',port,path,method,headers:{
        ...headers, ...(permit ? {'x-omi-workstation-permit':permit} : {}),
        ...(data ? {'content-type':'application/json','content-length':data.length} : {}),
      }},res => {
        let body=''; res.setEncoding('utf8'); res.on('data',chunk => {body+=chunk;});
        res.on('end',() => resolve({status:res.statusCode ?? 0,body,
          diagnostic:typeof res.headers['x-omi-workstation-status'] === 'string' ? res.headers['x-omi-workstation-status'] : undefined}));
        res.on('error',reject);
      });
      req.on('error',reject); req.end(data);
    });
  }
  async function waitReport(predicate: (value:{busy:boolean;recoveryRequired:boolean;queueWaiting:number;queueReserved:boolean}) => boolean) {
    for(let i=0;i<200;i++) {
      const response=await send('/resources');
      assert.equal(response.status,200);
      const value=JSON.parse(response.body);
      if(predicate(value)) return value;
      await delay(10);
    }
    assert.fail('workstation recovery state not observed');
  }
  const input=Buffer.from('{}');
  const active=send('/render/pdf','POST',undefined,input);
  void active.catch(() => {});
  await running;
  const queued=send('/queue/reserve','POST');
  void queued.catch(() => {});
  await waitReport(v => v.busy && !v.recoveryRequired && v.queueWaiting===1);
  release();
  for(const response of [await active,await queued]) {
    assert.equal(response.status,503);
    assert.equal(response.diagnostic,'cleanup-unverified');
    assert.equal(JSON.parse(response.body).error.code,'WORKSTATION_CLEANUP_UNVERIFIED');
  }
  await waitReport(v => !v.busy && v.recoveryRequired && !v.queueReserved && v.queueWaiting===0);
  for(const response of [
    await send('/queue/reserve','POST'),
    await send('/render/pdf','POST',undefined,input),
    await send('/render/pdf','POST','b'.repeat(64),input),
    await send('/capabilities'),
  ]) {
    assert.equal(response.status,503);
    assert.equal(response.diagnostic,'cleanup-unverified');
  }
  // Release and handshake cannot reset the safety latch.
  assert.equal((await send('/queue/release','POST','b'.repeat(64))).status,204);
  assert.equal((await send('/capability')).status,200);
  assert.equal((await send('/queue/reserve','POST')).status,503);
  assert.equal(calls,1);
  assert.equal(await readFile(retainedFile!,'utf8'),'synthetic fixture');
});


test('admitted HTTP attempts remove their workspaces before granting the next permit', {timeout:15_000}, async t => {
  const origin='https://studio.example.test', code='a'.repeat(64), reserve=256*1024*1024;
  let entered!:()=>void, release!:()=>void;
  const running=new Promise<void>(resolve=>{entered=resolve;});
  const held=new Promise<void>(resolve=>{release=resolve;});
  const roots:string[]=[];
  const server=createWorkstationProcessor(origin,code,async()=>collectWorkstationCapabilities(fixture),
    {reserveBytes:reserve,availableBytes:()=>reserve*2},async()=>{
      const stage=await createPublicationStageDirectory('omi-test-http-');
      roots.push(dirname(stage));
      await writeFile(join(stage,'fixture'),'synthetic');
      if(roots.length===1){entered();await held;}
      return {type:'application/json',body:Buffer.from('{}')};
    });
  await new Promise<void>(resolve=>{server.listen(0,'127.0.0.1',resolve);});
  t.after(async()=>{
    release();server.closeAllConnections();
    await new Promise<void>(resolve=>{server.close(()=>resolve());});
    for(const root of roots) await rm(root,{recursive:true,force:true});
  });
  const address=server.address();
  assert.ok(address&&typeof address==='object');
  const port=address.port;
  function send(path:string,method='GET',permit?:string,data?:Buffer){
    return new Promise<{status:number;body:string}>((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path,method,headers:{
        host:'127.0.0.1:43871',origin,authorization:'Bearer '+code,
        ...(permit?{'x-omi-workstation-permit':permit}:{}),
        ...(data?{'content-type':'application/json','content-length':data.length}:{}),
      }},res=>{
        let body='';res.setEncoding('utf8');res.on('data',chunk=>{body+=chunk;});
        res.on('end',()=>resolve({status:res.statusCode??0,body}));
        res.on('error',reject);
      });
      req.on('error',reject);req.end(data);
    });
  }
  const input=Buffer.from('{}');
  const active=send('/render/pdf','POST',undefined,input);
  void active.catch(()=>{});
  await running;
  const pending=send('/queue/reserve','POST');
  void pending.catch(()=>{});
  let waiting=false;
  for(let i=0;i<200;i++){
    const response=await send('/resources');
    if(JSON.parse(response.body).queueWaiting===1){waiting=true;break;}
    await delay(10);
  }
  assert.equal(waiting,true);
  assert.ok((await stat(roots[0]!)).isDirectory());
  release();
  assert.equal((await active).status,200);
  const grant=await pending;
  assert.equal(grant.status,200);
  await assert.rejects(stat(roots[0]!),{code:'ENOENT'});
  assert.equal((await send('/render/pdf','POST',JSON.parse(grant.body).permit,input)).status,200);
  assert.equal(roots.length,2);
  assert.notEqual(roots[0],roots[1]);
  await assert.rejects(stat(roots[1]!),{code:'ENOENT'});
});
