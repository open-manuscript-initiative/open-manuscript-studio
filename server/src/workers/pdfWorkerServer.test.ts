import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { parseEpubCheckReport } from '../services/epubCheckExecutor.js';
import { decodeEpubCheckInput, parseEpubCheckReceipt } from '../services/epubCheckGate.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { encodeIssuePdfSlice, decodeIssuePdfSlice, executeIssuePdfSliceRange, executeIssuePdfSliceBatch, parseIssueBatchRanges, parseIssuePageText, MAX_ISSUE_PDF_PAGES } from '../services/issuePdfSlice.js';
import { decodePressProofRequest, validateMonitorProofReport, validatePressComparisonReport, executePressProof } from '../services/pressPdf.js';
import { createPdfWorkerServer } from './pdfWorkerServer.js';
import { configuredPdfWorkerSocket, dispatchPdfWorkerTask, probePressWorkerCapability, PRESS_WORKER_CAPABILITY, PdfWorkerHttpError, PressStageError } from '../security/pdfWorkerTransport.js';

test('isolated worker socket configuration is opt-in and fails closed when required', () => {
  assert.equal(configuredPdfWorkerSocket({}), null);
  assert.throws(() => configuredPdfWorkerSocket({ NODE_ENV: 'production' }), /required.*missing/);
  assert.throws(() => configuredPdfWorkerSocket({ NODE_ENV: 'production', PDF_WORKER_REQUIRED: 'false' }), /required.*missing/);
  assert.throws(() => configuredPdfWorkerSocket({ PDF_WORKER_REQUIRED: 'true' }), /missing/);
  assert.throws(() => configuredPdfWorkerSocket({ PDF_WORKER_SOCKET: 'worker.sock' }), /absolute/);
  assert.equal(configuredPdfWorkerSocket({ PDF_WORKER_SOCKET: '/run/omi-pdf-worker.sock' }), '/run/omi-pdf-worker.sock');
});

test('isolated Unix socket bounds inputs and enforces owner quotas across concurrent clients', async (t) => {
  if (process.platform === 'win32') return t.skip('AF_UNIX worker test requires Unix');
  const directory = await mkdtemp(join(tmpdir(), 'omi-worker-test-'));
  const socket = join(directory, 'worker.sock');
  let complete!: () => void;
  let started!: () => void;
  const running = new Promise<void>((resolve) => { started = resolve; });
  const pending = new Promise<void>((resolve) => { complete = resolve; });
  const server = createPdfWorkerServer(async (kind, input) => {
    assert.equal(kind, 'import');
    assert.equal(input.toString(), '%PDF-fixture');
    started();
    await pending;
    return Buffer.from('<html>layout</html>');
  });
  await new Promise<void>((resolve) => { server.listen(socket, resolve); });
  t.after(async () => {
    complete();
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
    await rm(directory, { recursive: true, force: true });
  });
  const first = dispatchPdfWorkerTask('import', Buffer.from('%PDF-fixture'), 'owner-1', socket, 3_000);
  await running;
  await assert.rejects(
    dispatchPdfWorkerTask('import', Buffer.from('%PDF-fixture'), 'owner-1', socket, 3_000),
    /503.*capacity/i,
  );
  await assert.rejects(
    dispatchPdfWorkerTask('import', Buffer.from('%PDF-fixture'), 'owner 1', socket, 3_000),
    /Invalid PDF worker owner/,
  );
  complete();
  assert.equal((await first).toString('utf8'), '<html>layout</html>');
});

test('socket transport refuses malformed PDF requests and worker rejects wrong lengths', async (t) => {
  if (process.platform === 'win32') return t.skip('AF_UNIX worker test requires Unix');
  const directory = await mkdtemp(join(tmpdir(), 'omi-worker-safety-'));
  const socket = join(directory, 'worker.sock');
  const server = createPdfWorkerServer(async () => Buffer.from('%PDF-fixture'));
  await new Promise<void>((resolve) => { server.listen(socket, resolve); });
  t.after(async () => {
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
    await rm(directory, { recursive: true, force: true });
  });
  await assert.rejects(
    dispatchPdfWorkerTask('import', new Uint8Array(0), 'owner-1', socket, 1000),
    /input exceeds/,
  );
  const content = Buffer.from('<html>Example</html>');
  assert.equal((await dispatchPdfWorkerTask('render', content, 'owner-1', socket, 2000)).toString(), '%PDF-fixture');
});


test('an admitted print preview keeps its socket through the configured pagination window', async t => {
  let connection: import('node:net').Socket;
  let timeoutDuringJob: number | undefined;
  const server = createPdfWorkerServer(async () => {
    timeoutDuringJob = connection.timeout;
    return Buffer.from('%PDF-fixture');
  });
  const uploadTimeout = server.timeout;
  server.on('connection', socket => { connection = socket; });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()); }));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const response = await fetch(`http://127.0.0.1:${address.port}/v1/render`, {
    method: 'POST', headers: { 'x-omi-pdf-user': 'test-owner' }, body: '<p>Issue</p>',
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '%PDF-fixture');
  const rendererMs = Number(process.env.VIVLIOSTYLE_TIMEOUT_SECONDS ?? 180) * 1000;
  assert.ok(timeoutDuringJob && timeoutDuringJob > rendererMs);
  assert.equal(server.timeout, uploadTimeout);
});

test('physical PDF slicing range envelope rejects invalid pages and non-PDF content', () => {
  const pdf = Buffer.from('%PDF-fixture');
  assert.deepEqual(decodeIssuePdfSlice(encodeIssuePdfSlice(pdf, 3, 7)), { firstPage: 3, lastPage: 7, pdf });
  for (const [first, last] of [[0, 1], [4, 3], [1.5, 3], [1, MAX_ISSUE_PDF_PAGES + 1]]) {
    assert.throws(() => encodeIssuePdfSlice(pdf, first!, last!));
  }
  assert.throws(() => encodeIssuePdfSlice(Buffer.from('not a PDF'), 1, 2));
  assert.throws(() => decodeIssuePdfSlice(Buffer.alloc(8)));
});

test('direct local slicing refuses invalid ranges before creating a tool workspace', async () => {
  const pdf = Buffer.from('%PDF-fixture');
  for (const [first, last] of [[0, 1], [4, 3], [1.5, 3], [1, MAX_ISSUE_PDF_PAGES + 1], [NaN, 1]]) {
    await assert.rejects(executeIssuePdfSliceRange(pdf, first!, last!), /Invalid PDF page range or input/);
  }
  await assert.rejects(executeIssuePdfSliceRange(Buffer.from('not a PDF'), 1, 2), /Invalid PDF page range or input/);
});

test('local PDF batch metadata and exact source digest fail closed before tools run', async () => {
  const pdf = Buffer.from('%PDF-fixture');
  const digest = createHash('sha256').update(pdf).digest('hex');
  const query = (ranges: string, pageCount = '20', sha256 = digest) =>
    new URLSearchParams({ranges, pageCount, sha256});
  assert.deepEqual(parseIssueBatchRanges(query('1-3,5-9')), {
    ranges: [{firstPage:1,lastPage:3},{firstPage:5,lastPage:9}], parentSha256:digest,pageCount:20,
  });
  for (const invalid of [
    query('1-3'), query('1-3,3-4'), query('5-7,1-2'), query('0-1,2-3'),
    query('1-3,4-21'), query('1-3,04-5'), query('1-3,4-5','2001'),
    query('1-3,4-5','20','x'.repeat(64)), query('1-1,2-2,3-3,4-4,5-5,6-6,7-7,8-8,9-9'),
    new URLSearchParams('ranges=1-3,5-9&pageCount=20&sha256='+digest+'&ranges=1-2,3-4'),
  ]) assert.throws(() => parseIssueBatchRanges(invalid), /Invalid|exclusive/);
  let allocations = 0;
  await assert.rejects(executeIssuePdfSliceBatch(pdf, query('1-3,5-9','20','0'.repeat(64)), () => {
    allocations++; return true;
  }), /source digest mismatch/);
  assert.equal(allocations,0);
});

test('PDF slice requests travel through the same isolated Unix socket', async (t) => {
  if (process.platform === 'win32') return t.skip('AF_UNIX worker test requires Unix');
  const directory = await mkdtemp(join(tmpdir(), 'omi-slice-worker-'));
  const socket = join(directory, 'worker.sock');
  const server = createPdfWorkerServer(async (kind, input) => {
    assert.equal(kind, 'slice');
    const decoded = decodeIssuePdfSlice(input);
    assert.equal(decoded.firstPage, 2);
    assert.equal(decoded.lastPage, 3);
    assert.equal(decoded.pdf.toString(), '%PDF-issue');
    return Buffer.from('%PDF-article');
  });
  await new Promise<void>((resolve) => { server.listen(socket, resolve); });
  t.after(async () => {
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
    await rm(directory, { recursive: true, force: true });
  });
  const result = await dispatchPdfWorkerTask('slice', encodeIssuePdfSlice(Buffer.from('%PDF-issue'), 2, 3), 'owner-1', socket, 3000);
  assert.equal(result.toString(), '%PDF-article');
});


test('physical page text preserves blank sheets and refuses inconsistent counts', () => {
  assert.deepEqual(parseIssuePageText('cover\f\farticle\f', 3), ['cover', '', 'article']);
  assert.deepEqual(parseIssuePageText('\f', 1), ['']);
  assert.throws(() => parseIssuePageText('one\f', 2));
  assert.throws(() => parseIssuePageText('one\ftwo\f', 1));
});

test('page evidence travels over the isolated worker socket', async (t) => {
  if (process.platform === 'win32') return t.skip('AF_UNIX worker test requires Unix');
  const directory = await mkdtemp(join(tmpdir(), 'omi-page-text-'));
  const socket = join(directory, 'worker.sock');
  const server = createPdfWorkerServer(async (kind, input) => {
    assert.equal(kind, 'page-text');
    assert.equal(input.toString(), '%PDF-issue');
    return Buffer.from(JSON.stringify({ pageCount: 2, pages: ['', 'Article'] }));
  });
  await new Promise<void>((resolve) => { server.listen(socket, resolve); });
  t.after(async () => {
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
    await rm(directory, { recursive: true, force: true });
  });
  const output = await dispatchPdfWorkerTask('page-text', Buffer.from('%PDF-issue'), 'owner-1', socket, 3000);
  assert.deepEqual(JSON.parse(output.toString()), { pageCount: 2, pages: ['', 'Article'] });
});

test('EPUBCheck receipt binds exact bytes and refuses malformed or mismatched results', () => {
  const bytes = Buffer.from([0x50, 0x4b, 3, 4, 1, 2]);
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.deepEqual(decodeEpubCheckInput(bytes.toString('base64'), digest), bytes);
  assert.throws(() => decodeEpubCheckInput(bytes.toString('base64'), '0'.repeat(64)));
  const receipt = { protocol: 'omi-epubcheck/1', version: '5.3.0', sha256: digest, valid: true, codes: [] };
  assert.equal(parseEpubCheckReceipt(receipt, digest).valid, true);
  assert.throws(() => parseEpubCheckReceipt({ ...receipt, sha256: '0'.repeat(64) }, digest));
  assert.throws(() => parseEpubCheckReceipt({ ...receipt, version: '4.2.6' }, digest));
});
test('EPUBCheck dispatch uses the same isolated admission gate', async (t) => {
  if (process.platform === 'win32') return t.skip('Unix socket required');
  const directory = await mkdtemp(join(tmpdir(), 'omi-epub-worker-'));
  const socket = join(directory, 'worker.sock');
  const bytes = Buffer.from([0x50, 0x4b, 3, 4, 1]);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const server = createPdfWorkerServer(async (kind, input) => {
    assert.equal(kind, 'epub-check');
    assert.deepEqual(input, bytes);
    return Buffer.from(JSON.stringify({ protocol: 'omi-epubcheck/1', version: '5.3.0', sha256: digest, valid: true, codes: [] }));
  });
  await new Promise<void>(resolve => { server.listen(socket, resolve); });
  t.after(async () => { await new Promise<void>(resolve => { server.close(() => resolve()); }); await rm(directory, { recursive: true, force: true }); });
  const output = await dispatchPdfWorkerTask('epub-check', bytes, 'owner-1', socket, 2000);
  assert.equal(parseEpubCheckReceipt(JSON.parse(output.toString()), digest).valid, true);
});


test('EPUBCheck 5.4 JSON report uses checkerVersion and ID; invalid input cannot pass', () => {
  const bytes = Buffer.from('synthetic EPUB');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const report = { checker: { checkerVersion: '5.4.0', nFatal: 1, nError: 0, nWarning: 0 }, messages: [{ ID: 'PKG-002', severity: 'FATAL', message: 'private input' }] };
  const invalid = parseEpubCheckReceipt(JSON.parse(parseEpubCheckReport(report, bytes, 1).toString()), digest);
  assert.equal(invalid.valid, false);
  assert.equal(invalid.version, '5.4.0');
  assert.deepEqual(invalid.codes, ['PKG-002']);
  const valid = parseEpubCheckReceipt(JSON.parse(parseEpubCheckReport({ checker: { checkerVersion: '5.4.0' }, messages: [] }, bytes, 0).toString()), digest);
  assert.equal(valid.valid, true);
  assert.throws(() => parseEpubCheckReport({ checker: { version: '5.4.0' }, messages: [] }, bytes, 0), /Unsupported/);
  assert.throws(() => parseEpubCheckReport(report, bytes, 2), /runtime failed/);
});

test('press capability recognizes old workers and refuses unknown or oversized contracts before upload', async t => {
  if (process.platform === 'win32') return t.skip('Unix socket required');
  const directory = await mkdtemp(join(tmpdir(), 'omi-capability-'));
  const socket = join(directory, 'worker.sock');
  let status = 404, marker = '', posts = 0;
  let echoMarker = true;
  const server = createServer((request, response) => {
    if (request.method === 'GET') {
      assert.equal(request.url, '/v1/press-capability');
      assert.equal(request.headers['x-omi-pdf-user'], undefined);
      response.writeHead(status).end(marker);
      return;
    }
    posts++;
    request.resume();
    response.writeHead(200, echoMarker ? {'x-omi-press-capability': PRESS_WORKER_CAPABILITY} : {}).end('synthetic');
  });
  await new Promise<void>(resolve => { server.listen(socket, resolve); });
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => { server.close(() => resolve()); }); await rm(directory, { recursive: true, force: true }); });
  const incompatible = (error: unknown) => error instanceof PdfWorkerHttpError && error.status === 409;
  assert.equal(await probePressWorkerCapability(socket, false), false);
  await assert.rejects(probePressWorkerCapability(socket, true), incompatible);
  status = 200; marker = 'future-contract';
  await assert.rejects(probePressWorkerCapability(socket, false), incompatible);
  await assert.rejects(dispatchPdfWorkerTask('press', Buffer.from('synthetic'), 'owner-1', socket, 2000), incompatible);
  assert.equal(posts, 0);
  marker = 'x'.repeat(129);
  await assert.rejects(probePressWorkerCapability(socket, false), incompatible);
  marker = PRESS_WORKER_CAPABILITY;
  assert.equal(await probePressWorkerCapability(socket, true), true);
  assert.equal((await dispatchPdfWorkerTask('press', Buffer.from('synthetic'), 'owner-1', socket, 2000)).toString(), 'synthetic');
  echoMarker = false;
  await assert.rejects(dispatchPdfWorkerTask('press', Buffer.from('synthetic'), 'owner-1', socket, 2000), incompatible);
  assert.equal(posts, 2);
});

test('deployed worker exposes only its loaded press contract and accepts matching transport', async t => {
  if (process.platform === 'win32') return t.skip('Unix socket required');
  const directory = await mkdtemp(join(tmpdir(), 'omi-capability-live-'));
  const socket = join(directory, 'worker.sock');
  let executions = 0;
  const server = createPdfWorkerServer(async (kind, input) => {
    assert.equal(kind, 'press');
    assert.equal(input.toString(), 'synthetic');
    executions++;
    return Buffer.from('synthetic');
  });
  await new Promise<void>(resolve => { server.listen(socket, resolve); });
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => { server.close(() => resolve()); }); await rm(directory, { recursive: true, force: true }); });
  assert.equal(await probePressWorkerCapability(socket, true), true);
  assert.equal(executions, 0);
  assert.equal((await dispatchPdfWorkerTask('press', Buffer.from('synthetic'), 'owner-1', socket, 2000)).toString(), 'synthetic');
  assert.equal(executions, 1);
});

test('press stage errors traverse the socket without leaking internal causes', async t => {
  if (process.platform === 'win32') return t.skip('Unix socket required');
  const directory = await mkdtemp(join(tmpdir(), 'omi-stage-error-'));
  const socket = join(directory, 'worker.sock');
  let error: Error = new PressStageError('PRESS_ICC_FAILED', new Error('/private/path secret'));
  const server = createPdfWorkerServer(async () => { throw error; });
  await new Promise<void>(resolve => { server.listen(socket, resolve); });
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => { server.close(() => resolve()); }); await rm(directory, { recursive: true, force: true }); });
  const call = () => dispatchPdfWorkerTask('press', Buffer.from('synthetic'), 'owner-1', socket, 2000);
  await assert.rejects(call(), e => e instanceof PdfWorkerHttpError && e.status === 422 &&
    e.pressFailureCode === 'PRESS_ICC_FAILED' && !e.message.includes('secret'));
  error = new Error('PRESS_ICC_FAILED /private/path');
  await assert.rejects(call(), e => e instanceof PdfWorkerHttpError && e.status === 422 &&
    e.pressFailureCode === undefined && !e.message.includes('private'));
});


test('press proof uses distinct isolated operation and validates exact PDF request framing', async t => {
  const pdf = Buffer.from('%PDF-synthetic');
  const metadata = { protocol: 'omi-press-proof-request/1', pdfSha256: createHash('sha256').update(pdf).digest('hex'),
    iccSha256: 'a'.repeat(64), page: 1, pageCount: 2, spotCount: 0, threshold: 300 };
  const make = (overrides = {}) => {
    const json = Buffer.from(JSON.stringify({ ...metadata, ...overrides }));
    const prefix = Buffer.alloc(4); prefix.writeUInt32BE(json.length);
    return Buffer.concat([prefix, json, pdf]);
  };
  assert.deepEqual(decodePressProofRequest(make()), { metadata, pdf });
  for (const invalid of [null, undefined, '0123456789', [1, 2, 3], new Uint8Array(make()), { length: 10, readUInt32BE: () => 1 }]) {
    assert.throws(() => decodePressProofRequest(invalid), /Invalid proof input type/);
  }
  assert.throws(() => decodePressProofRequest(make({ pdfSha256: 'b'.repeat(64) })));
  assert.throws(() => decodePressProofRequest(make({ page: 3 })));
  assert.throws(() => decodePressProofRequest(make({ path: '/private' })));
  assert.equal(decodePressProofRequest(make({mode:'overprint-comparison'})).metadata.mode,'overprint-comparison');
  assert.throws(()=>decodePressProofRequest(make({mode:'overprint-comparison',spotCount:1})));
  assert.throws(()=>decodePressProofRequest(make({mode:'arbitrary'})));
  const saved = [process.env.PRINT_PROOF_ENABLED,process.env.PRINT_OVERPRINT_COMPARISON_ENABLED,process.env.PRINT_ICC_FOGRA51_SHA256];
  try {
    process.env.PRINT_PROOF_ENABLED='true';
    delete process.env.PRINT_OVERPRINT_COMPARISON_ENABLED;
    process.env.PRINT_ICC_FOGRA51_SHA256=metadata.iccSha256;
    await assert.rejects(executePressProof(make({mode:'overprint-comparison'})),/Comparison unavailable/);
  } finally {
    for (const [index,key] of ['PRINT_PROOF_ENABLED','PRINT_OVERPRINT_COMPARISON_ENABLED','PRINT_ICC_FOGRA51_SHA256'].entries()) {
      const value=saved[index];
      if(value===undefined) delete process.env[key]; else process.env[key]=value;
    }
  }
  if (process.platform === 'win32') return t.skip('Unix socket required');
  const directory = await mkdtemp(join(tmpdir(), 'omi-proof-worker-test-'));
  const socket = join(directory, 'worker.sock');
  const worker = createPdfWorkerServer(async (kind, input) => {
    assert.equal(kind, 'press-proof');
    assert.deepEqual(decodePressProofRequest(input), { metadata, pdf });
    return Buffer.from('synthetic proof response');
  });
  await new Promise<void>(resolve => { worker.listen(socket, resolve); });
  t.after(async () => { await new Promise<void>(resolve => { worker.close(() => resolve()); }); await rm(directory, { recursive: true, force: true }); });
  const result = await dispatchPdfWorkerTask('press-proof', make(), 'owner-1', socket, 3000);
  assert.equal(result.toString(), 'synthetic proof response');
});


test('comparison report requires exact process artifacts and bounded consistent counts',()=>{
  const binding={pdfSha256:'a'.repeat(64),iccSha256:'b'.repeat(64),page:1};
  const empty={changedPixels:0,maxAbsoluteSampleDelta:0};
  const artifacts=Object.fromEntries([
    ...['original','disabled'].flatMap(prefix=>['cyan','magenta','yellow','black','icc'].map(channel=>prefix+'-'+channel+'.png')),
    'overprint-difference.png','overprint-changed-mask.png',
  ].map(name=>[name,'d'.repeat(64)]));
  const report={...binding,protocol:'omi-overprint-comparison/1',scope:'explicit-extgstate-override-process-only',
    alternatePdfSha256:'c'.repeat(64),dpi:96,width:2,height:1,pixelCount:2,
    modifiedGraphicsStates:1,changedPixels:1,channels:{cyan:{changedPixels:1,maxAbsoluteSampleDelta:255},magenta:empty,yellow:empty,black:empty},artifacts};
  assert.equal(validatePressComparisonReport(report,binding).changedPixels,1);
  const entry={path:[3,2],kind:'path',fill:true,stroke:false,fillOverprint:true,strokeOverprint:false,mode:1};
  const paintTrace={status:'scanned',instructions:10,applications:1,activePaints:1,inactivePaints:1,untrackedPaints:0,records:[entry]};
  assert.deepEqual(validatePressComparisonReport({...report,paintTrace},binding).paintTrace,paintTrace);
  const located={...entry,fillHull:[0,0.1,0.5,0.8]};
  const locatedTrace={...paintTrace,records:[located]};
  assert.deepEqual(validatePressComparisonReport({...report,paintTrace:locatedTrace},binding).paintTrace,locatedTrace);
  for(const bad of [{...located,fillHull:[0,0,0,1]},{...located,fillHull:[0,-1,1,1]},
    {...located,kind:'text'},{...located,stroke:true}]){
    assert.throws(()=>validatePressComparisonReport({...report,paintTrace:{...paintTrace,records:[bad]}},binding));
  }
  for(const changes of [{activePaints:2},{instructions:1},{records:[{...entry,fillOverprint:false}]},
    {records:[{...entry,path:[0]}]},{records:[entry,entry],activePaints:2}]){
    assert.throws(()=>validatePressComparisonReport({...report,paintTrace:{...paintTrace,...changes}},binding));
  }
  for(const changes of [{page:2},{changedPixels:2},{pixelCount:3},{artifacts:{...artifacts,'../extra.png':'e'.repeat(64)}},
    {channels:{...report.channels,cyan:{changedPixels:1,maxAbsoluteSampleDelta:0}}}]){
    assert.throws(()=>validatePressComparisonReport({...report,...changes},binding));
  }
});


test('monitor proof binds appended ICC bytes and keeps the existing total budget and opt-in',async()=>{
  const pdf=Buffer.from('%PDF-synthetic'),profile=Buffer.alloc(152,42);
  const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
  const metadata={protocol:'omi-press-proof-request/1',pdfSha256:hash(pdf),iccSha256:'a'.repeat(64),
    page:1,pageCount:2,spotCount:0,threshold:0,mode:'monitor-proof',monitorIccBytes:profile.length,monitorIccSha256:hash(profile)};
  const make=(overrides={},attachment=profile)=>{
    const json=Buffer.from(JSON.stringify({...metadata,...overrides})),prefix=Buffer.alloc(4);
    prefix.writeUInt32BE(json.length);return Buffer.concat([prefix,json,pdf,attachment]);
  };
  const decoded=decodePressProofRequest(make());
  assert.deepEqual(decoded.pdf,pdf);assert.deepEqual(decoded.monitor,profile);assert.deepEqual(decoded.metadata,metadata);
  for(const overrides of [{monitorIccBytes:undefined},{monitorIccSha256:undefined},{monitorIccBytes:131},
    {monitorIccBytes:153},{monitorIccSha256:'b'.repeat(64)},{mode:undefined},{mode:'overprint-comparison'},
    {spotCount:1},{threshold:1},{page:3}]){
    assert.throws(()=>decodePressProofRequest(make(overrides)));
  }
  assert.throws(()=>decodePressProofRequest(make({},Buffer.concat([profile,Buffer.from([1])]))));
  assert.throws(()=>decodePressProofRequest(make({},profile.subarray(1))));
  const keys=['PRINT_PROOF_ENABLED','PRINT_MONITOR_PROOF_ENABLED','PRINT_ICC_FOGRA51_SHA256'] as const;
  const saved=keys.map(key=>process.env[key]);
  try{
    process.env.PRINT_PROOF_ENABLED='true';delete process.env.PRINT_MONITOR_PROOF_ENABLED;
    process.env.PRINT_ICC_FOGRA51_SHA256=metadata.iccSha256;
    await assert.rejects(executePressProof(make()),/Monitor proof unavailable/);
  }finally{keys.forEach((key,i)=>{const value=saved[i];if(value===undefined)delete process.env[key];else process.env[key]=value;});}
  const report={protocol:'omi-monitor-proof/1',scope:'icc-tagged-monitor-rgb-advisory',
    pdfSha256:metadata.pdfSha256,iccSha256:metadata.iccSha256,monitorIccSha256:metadata.monitorIccSha256,
    page:1,dpi:96,width:2,height:1,ghostscript:'10.05.1',pillowLittleCms:'2.16',
    artifacts:{'monitor-absolute.png':'c'.repeat(64),'monitor-relative.png':'d'.repeat(64)}};
  assert.deepEqual(validateMonitorProofReport(report,metadata),report);
  for(const overrides of [{page:2},{monitorIccSha256:'b'.repeat(64)},{width:4_000_000,height:2},{artifacts:{'../other.png':'a'.repeat(64)}}]){
    assert.throws(()=>validateMonitorProofReport({...report,...overrides},metadata));
  }
});


test('source gamut navigation uses source identity, a bounded page ceiling and separate worker opt-in',async()=>{
  const source=Buffer.from('%PDF-source-only');
  const metadata={protocol:'omi-press-proof-request/1',mode:'source-gamut-map',
    pdfSha256:createHash('sha256').update(source).digest('hex'),iccSha256:'a'.repeat(64),
    page:2,pageCount:2000,spotCount:0,threshold:0};
  const make=(overrides={})=>{
    const json=Buffer.from(JSON.stringify({...metadata,...overrides})),prefix=Buffer.alloc(4);
    prefix.writeUInt32BE(json.length);return Buffer.concat([prefix,json,source]);
  };
  assert.deepEqual(decodePressProofRequest(make()).metadata,metadata);
  for(const overrides of [{pageCount:2},{page:2001},{threshold:1},{spotCount:1},{pdfSha256:'b'.repeat(64)},
    {monitorIccBytes:132,monitorIccSha256:'b'.repeat(64)}])assert.throws(()=>decodePressProofRequest(make(overrides)));
  const keys=['PRINT_PROOF_ENABLED','PRINT_SOURCE_GAMUT_MAP_ENABLED','PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED','PRINT_ICC_FOGRA51_SHA256'] as const;
  const saved=keys.map(key=>process.env[key]);
  try{
    process.env.PRINT_PROOF_ENABLED='true';process.env.PRINT_SOURCE_GAMUT_MAP_ENABLED='true';
    process.env.PRINT_ICC_FOGRA51_SHA256=metadata.iccSha256;delete process.env.PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED;
    await assert.rejects(executePressProof(make()),/Source map unavailable/);
  }finally{keys.forEach((key,i)=>{const value=saved[i];if(value===undefined)delete process.env[key];else process.env[key]=value;});}
});
