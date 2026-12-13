import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createHash } from 'node:crypto';
import express from '../server/node_modules/express/index.js';

let calls = 0;
let failureCode = null;
let pressWorkerFailure = null;
let pressConnectionReport = null;
let pressConnectionFailure = null;

class TestWorkerHttpError extends Error {
  constructor(status, detail, pressFailureCode) {
    super(detail);
    this.status = status;
    this.pressFailureCode = pressFailureCode;
  }
}
const pageInspectionCalls = [];

class TestPdfError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

mock.module(
  new URL('../server/dist/middleware/requireSession.js', import.meta.url).href,
  {
    namedExports: {
      requireSession: (request, response, next) => {
        if (!request.headers['x-test-user']) return response.sendStatus(401);
        request.authUserId = request.headers['x-test-user'];
        next();
      },
    },
  },
);

mock.module(
  new URL('../server/dist/services/vivliostylePdfRenderer.js', import.meta.url).href,
  {
    namedExports: {
      MAX_VIVLIOSTYLE_HTML_BYTES: 48 * 1024 * 1024,
      VivliostylePdfError: TestPdfError,
      validateVivliostyleHtmlInput: html => /<script/i.test(html) ? 'Unsafe' : undefined,
      renderVivliostylePdfLocally: async () => { throw new Error('Local render must not run in API tests'); },
      renderVivliostylePdf: async () => {
        calls += 1;
        if (failureCode) {
          throw new TestPdfError(failureCode, `renderer failure: ${failureCode}`);
        }
        return {
          bytes: new TextEncoder().encode('%PDF-1.7\n%%EOF\n'),
          renderer: 'vivliostyle-cli',
          rendererVersion: '11.0.4',
        };
      },
    },
  },
);

mock.module(
  new URL('../server/dist/security/pdfWorkerTransport.js', import.meta.url).href,
  {
    namedExports: {
      PRESS_WORKER_TIMEOUT_MS: 600_000,
      MAX_PRESS_PROOF_INPUT_BYTES: 32 * 1024 * 1024 + 4096,
      MAX_PRESS_PROOF_OUTPUT_BYTES: 24 * 1024 * 1024,
      PRESS_PROOF_TIMEOUT_MS: 110_000,
      PRESS_VALIDATION_CONNECTION_TIMEOUT_MS: 130_000,
      MAX_PRESS_VALIDATION_CONNECTION_INPUT_BYTES: 1024,
      MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES: 16 * 1024,
      PdfWorkerHttpError: TestWorkerHttpError,
      PressStageError: class extends Error {},
      isPressFailureCode: value => ['PRESS_ICC_FAILED', 'PRESS_PARTIAL_PREFLIGHT_FAILED', 'PRESS_PDFX_VALIDATION_FAILED'].includes(value),
      configuredPdfWorkerSocket: () => '/test/pdf-worker.sock',
      dispatchPdfWorkerTask: async (task, input, owner) => {
        pageInspectionCalls.push({ task, input, owner });
        if (task === 'press' && pressWorkerFailure) throw pressWorkerFailure;
        if (task === 'press-validation') {
          if (pressConnectionFailure) throw pressConnectionFailure;
          return Buffer.from(JSON.stringify(pressConnectionReport));
        }
        return Buffer.from(JSON.stringify({ pageCount: 1, pages: ['Article'] }));
      },
    },
  },
);

const { pressValidationConnectionRouter, publicationPdfRouter } = await import(
  '../server/dist/routes/publicationPdfRoutes.js'
);

const app = express();
app.use(express.json({ limit: '50mb' }));
// Exercise an upstream parser consuming the proof body before its dedicated raw parser.
app.use('/publication/render/press-proof', (request, response, next) => {
  if (request.headers['x-test-preparsed'] !== '1') { next(); return; }
  express.raw({ type: 'application/octet-stream', limit: '1mb' })(request, response, next);
});
app.use('/api/v1/publication', pressValidationConnectionRouter);
app.use(['/publication', '/api/publication'], publicationPdfRouter);
const server = await new Promise((resolve) => {
  const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
});
const originalFetch = globalThis.fetch;

async function request(body, user = 'editor') {
  const response = await originalFetch(
    `http://127.0.0.1:${server.address().port}/publication/render/pdf`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(user ? { 'x-test-user': user } : {}),
      },
      body: JSON.stringify(body),
    },
  );
  const contentType = response.headers.get('content-type') ?? '';
  const responseBody = contentType.includes('application/pdf')
    ? new Uint8Array(await response.arrayBuffer())
    : await response.json().catch(() => null);
  return {
    status: response.status,
    cache: response.headers.get('cache-control'),
    contentType,
    disposition: response.headers.get('content-disposition'),
    renderer: response.headers.get('x-omi-pdf-renderer'),
    rendererVersion: response.headers.get('x-omi-pdf-renderer-version'),
    body: responseBody,
  };
}

test('PDF artifact API enforces authentication, input and renderer semantics', async (t) => {
  t.after(() => server.close());

  await t.test('requires an authenticated Studio session', async () => {
    assert.equal((await request({ html: '<html/>' }, null)).status, 401);
    assert.equal(calls, 0);
  });

  await t.test('rejects missing HTML before invoking the renderer', async () => {
    assert.equal((await request({})).status, 400);
    assert.equal(calls, 0);
  });

  await t.test('returns PDF bytes with renderer provenance headers and no-store', async () => {
    const result = await request({
      html: '<!doctype html><html><body>PDF</body></html>',
      fileName: 'article.pdf',
    });
    assert.equal(result.status, 200);
    assert.equal(result.cache, 'no-store');
    assert.match(result.contentType, /^application\/pdf/);
    assert.equal(result.disposition, 'attachment; filename="article.pdf"');
    assert.equal(result.renderer, 'vivliostyle-cli');
    assert.equal(result.rendererVersion, '11.0.4');
    assert.equal(new TextDecoder().decode(result.body).startsWith('%PDF-'), true);
    assert.equal(calls, 1);
  });

  await t.test('maps unavailable renderer to HTTP 503', async () => {
    failureCode = 'PDF_RENDERER_UNAVAILABLE';
    const result = await request({ html: '<html><body>PDF</body></html>' });
    assert.equal(result.status, 503);
    assert.equal(result.body.error.code, 'PDF_RENDERER_UNAVAILABLE');
    failureCode = null;
  });

  await t.test('maps unsafe input to HTTP 400', async () => {
    failureCode = 'PDF_INPUT_UNSAFE';
    const result = await request({ html: '<html><body>PDF</body></html>' });
    assert.equal(result.status, 400);
    assert.equal(result.body.error.code, 'PDF_INPUT_UNSAFE');
    failureCode = null;
  });

  await t.test('issue PDF inspection rejects non-binary bodies and invalid signatures before dispatch', async () => {
    const inspect = (body, mediaType, user = 'editor') => originalFetch(
      `http://127.0.0.1:${server.address().port}/publication/inspect/pdf-pages`,
      {
        method: 'POST',
        headers: { 'Content-Type': mediaType, ...(user ? { 'x-test-user': user } : {}) },
        body,
      },
    );
    const valid = Buffer.from('%PDF-1.7\n%%EOF\n');
    assert.equal((await inspect(valid, 'application/pdf', null)).status, 401);
    for (const [body, type] of [
      [JSON.stringify(['%PDF-1.7']), 'application/json'],
      [JSON.stringify({ type: 'Buffer', data: [37, 80, 68, 70, 45] }), 'application/json'],
      ['%PDF-1.7', 'text/plain'],
      ['%PDF', 'application/pdf'],
      [Buffer.from([0xa5, 0x50, 0x44, 0x46, 0x2d]), 'application/pdf'],
      ['', 'application/pdf'],
    ]) {
      const result = await inspect(body, type);
      assert.equal(result.status, 400);
      assert.equal((await result.json()).error.code, 'INVALID_ISSUE_PDF');
    }
    assert.equal(pageInspectionCalls.length, 0);
    const result = await inspect(valid, 'application/pdf');
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { pageCount: 1, pages: ['Article'] });
    assert.equal(pageInspectionCalls.length, 1);
    assert.equal(pageInspectionCalls[0].task, 'page-text');
    assert.equal(pageInspectionCalls[0].owner, 'editor');
    assert.deepEqual(pageInspectionCalls[0].input, valid);
  });

  await t.test('maps render failure to HTTP 422', async () => {
    failureCode = 'PDF_RENDER_FAILED';
    const result = await request({ html: '<html><body>PDF</body></html>' });
    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, 'PDF_RENDER_FAILED');
    failureCode = null;
  });
// The press route uses the same authentication and shared worker admission gate.
await t.test('press route rejects invalid/unsafe requests and derives owner from session', async () => {
  const settings = { version: 1, standard: 'pdfx-4', condition: 'fogra51', intent: 'relative',
    blackPointCompensation: true, preserveBlack: true, overprint: 'preserve', bleedMm: 3, cropMarks: true, maxInkPercent: 300, inks: [] };
  const press = (body,user='editor') => originalFetch(`http://127.0.0.1:${server.address().port}/publication/render/press`, {
    method:'POST', headers:{'Content-Type':'application/json', ...(user ? {'x-test-user':user} : {})}, body:JSON.stringify(body),
  });
  const request = {html:'<html><body>Print</body></html>',settings};
  assert.equal((await press(request,null)).status,401);
  assert.equal((await press({...request, settings:{...settings,profilePath:'/etc/passwd'}})).status,400);
  assert.equal((await press({...request,html:'<script>evil</script>'})).status,400);
  const response=await press(request);
  assert.equal(response.status,200); assert.equal(response.headers.get('cache-control'),'no-store');
  const call=pageInspectionCalls.at(-1); assert.equal(call.task,'press'); assert.equal(call.owner,'editor');
  assert.deepEqual(JSON.parse(call.input.toString()),request);
  const selected={...request,sourceGamutPage:2};
  assert.equal((await press(selected)).status,200);
  assert.deepEqual(JSON.parse(pageInspectionCalls.at(-1).input.toString()),selected);
  const beforeInvalidPage=pageInspectionCalls.length;
  for(const sourceGamutPage of [0,-1,1.5,2001,'2',null]){
    assert.equal((await press({...request,sourceGamutPage})).status,400);
  }
  assert.equal(pageInspectionCalls.length,beforeInvalidPage);
  for (const [failure, code] of [
    [new TestWorkerHttpError(409, 'private worker detail'), 'PRESS_WORKER_INCOMPATIBLE'],
    [new TestWorkerHttpError(503, 'private worker detail'), 'PRESS_WORKER_BUSY'],
    [new TestWorkerHttpError(422, 'private worker detail'), 'PRESS_PROCESSING_FAILED'],
    [new TestWorkerHttpError(422, 'private worker detail', 'PRESS_ICC_FAILED'), 'PRESS_ICC_FAILED'],
    [new TestWorkerHttpError(422, 'private worker detail', 'PRESS_PARTIAL_PREFLIGHT_FAILED'), 'PRESS_PARTIAL_PREFLIGHT_FAILED'],
    [new TestWorkerHttpError(422, 'private worker detail', 'PRESS_PDFX_VALIDATION_FAILED'), 'PRESS_PDFX_VALIDATION_FAILED'],
    [new TestWorkerHttpError(422, 'private worker detail', '/etc/private'), 'PRESS_PROCESSING_FAILED'],
    [new Error('Isolated PDF worker timed out.'), 'PRESS_WORKER_TIMEOUT'],
    [new Error('private worker detail'), 'PRESS_OUTPUT_UNAVAILABLE'],
  ]) {
    pressWorkerFailure = failure;
    try {
      const failed = await press(request);
      assert.equal(failed.status, 503);
      const body = await failed.json();
      assert.equal(body.error.code, code);
      assert.doesNotMatch(JSON.stringify(body), /private worker detail/);
    } finally {
      pressWorkerFailure = null;
    }
  }
});

  async function checkPressConnection(prefix) {
    const report = { protocol: 'omi-press-validation-connection/1', action: 'inspect', checkedAt: new Date().toISOString(),
      policy: 'required', status: 'not-configured', profiles: [] };
    const post = (body, user = 'editor', query = '') => originalFetch(`http://127.0.0.1:${server.address().port}${prefix}/validate/press-connection${query}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { 'x-test-user': user } : {}) }, body: JSON.stringify(body),
    });
    pressConnectionReport = report;
    const before = pageInspectionCalls.length;
    assert.equal((await post({ action: 'inspect' }, null)).status, 401);
    for (const body of [null, [], {}, { action: 'test' }, { action: 'test', standard: 'pdfx-4p' },
      { action: 'inspect', html: '<p>Private manuscript</p>' }, { action: 'inspect', executable: '/private/bin' },
      { action: 'inspect', owner: 'forged' }, { action: 'inspect', standard: 'pdfx-4' }, { action: 'inspect', data: 'x'.repeat(2048) }]) {
      assert.equal((await post(body)).status, 400);
    }
    assert.equal((await post({ action: 'inspect' }, 'editor', '?path=/private')).status, 400);
    assert.equal(pageInspectionCalls.length, before);
    const response = await post({ action: 'inspect' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), report);
    const call = pageInspectionCalls.at(-1);
    assert.equal(call.task, 'press-validation');
    assert.equal(call.owner, 'editor');
    assert.deepEqual(JSON.parse(call.input.toString()), { action: 'inspect' });
    for (const invalid of [{ ...report, path: '/private' }, { ...report, status: 'sample-passed' },
      { ...report, action: 'test', standard: 'pdfx-1a' }]) {
      pressConnectionReport = invalid;
      const failed = await post({ action: 'inspect' });
      assert.equal(failed.status, 503);
      assert.doesNotMatch(JSON.stringify(await failed.json()), /private/);
    }
    pressConnectionReport = { ...report, action: 'test', standard: 'pdfx-4' };
    const sample = await post({ action: 'test', standard: 'pdfx-4' });
    assert.equal(sample.status, 200);
    assert.equal((await sample.json()).status, 'not-configured');
    pressConnectionFailure = new TestWorkerHttpError(503, '/private/diagnostic');
    try {
      const busy = await post({ action: 'inspect' });
      assert.equal(busy.status, 503);
      assert.equal(busy.headers.get('retry-after'), '3');
      assert.equal((await busy.json()).error.code, 'PRESS_VALIDATION_CONNECTION_BUSY');
    } finally { pressConnectionFailure = null; pressConnectionReport = null; }
  }
  for (const prefix of ['/api/v1/publication', '/api/publication']) {
    await t.test(`${prefix} press connection accepts only content-free commands and validates exact worker evidence`,
      () => checkPressConnection(prefix));
  }

  await t.test('proof route is opt-in, authenticated, validates PDF binding and dispatches only to isolated worker', async () => {
    const previous = process.env.PRINT_PROOF_ENABLED;
    const previousComparison = process.env.PRINT_OVERPRINT_COMPARISON_ENABLED;
    const previousMonitor=process.env.PRINT_MONITOR_PROOF_ENABLED;
    const previousMap=process.env.PRINT_SOURCE_GAMUT_MAP_ENABLED;
    const previousNav=process.env.PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED;
    const pdf = Buffer.from('%PDF-1.7\n%%EOF\n');
    const metadata = { protocol: 'omi-press-proof-request/1', pdfSha256: createHash('sha256').update(pdf).digest('hex'),
      iccSha256: 'a'.repeat(64), page: 1, pageCount: 2, spotCount: 0, threshold: 300 };
    const envelope = (overrides = {}, attachment=Buffer.alloc(0)) => {
      const json = Buffer.from(JSON.stringify({ ...metadata, ...overrides }));
      const prefix = Buffer.alloc(4); prefix.writeUInt32BE(json.length);
      return Buffer.concat([prefix, json, pdf, attachment]);
    };
    const post = (body, user = 'editor', headers = {}) => originalFetch(`http://127.0.0.1:${server.address().port}/publication/render/press-proof`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...(user ? { 'x-test-user': user } : {}), ...headers }, body,
    });
    try {
      delete process.env.PRINT_PROOF_ENABLED;
      const before = pageInspectionCalls.length;
      assert.equal((await post(envelope(), null)).status, 401);
      assert.equal((await post(envelope())).status, 503);
      assert.equal(pageInspectionCalls.length, before);
      process.env.PRINT_PROOF_ENABLED = 'true';
      for (const body of [envelope({ pdfSha256: '0'.repeat(64) }), envelope({ page: 3 }), envelope({ owner: 'forged' }), envelope({ threshold: 401 })]) {
        assert.equal((await post(body)).status, 400);
      }
      assert.equal((await post(envelope(), 'editor', {'x-test-preparsed':'1'})).status, 400);
      for (const value of ['[]', JSON.stringify({ type: 'Buffer', data: [1,2,3] }), JSON.stringify('not binary')]) {
        assert.equal((await post(value,'editor',{'Content-Type':'application/json'})).status,400);
      }
      assert.equal(pageInspectionCalls.length, before);
      const body = envelope();
      const response = await post(body);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.match(response.headers.get('content-type'), /application\/octet-stream/);
      const call = pageInspectionCalls.at(-1);
      assert.equal(call.task, 'press-proof');
      assert.equal(call.owner, 'editor');
      assert.deepEqual(call.input, body);
      await response.arrayBuffer();
      delete process.env.PRINT_OVERPRINT_COMPARISON_ENABLED;
      const beforeComparison=pageInspectionCalls.length;
      assert.equal((await post(envelope({mode:'overprint-comparison'}))).status,503);
      assert.equal(pageInspectionCalls.length,beforeComparison);
      process.env.PRINT_OVERPRINT_COMPARISON_ENABLED='true';
      assert.equal((await post(envelope({mode:'overprint-comparison',spotCount:1}))).status,400);
      assert.equal(pageInspectionCalls.length,beforeComparison);
      const comparisonBody=envelope({mode:'overprint-comparison'});
      const comparisonResponse=await post(comparisonBody);
      assert.equal(comparisonResponse.status,200);
      assert.deepEqual(pageInspectionCalls.at(-1).input,comparisonBody);
      assert.equal(pageInspectionCalls.at(-1).task,'press-proof');
      await comparisonResponse.arrayBuffer();
      const profile=Buffer.alloc(152,42);
      const monitorMetadata={mode:'monitor-proof',threshold:0,monitorIccBytes:profile.length,monitorIccSha256:createHash('sha256').update(profile).digest('hex')};
      const monitorBody=envelope(monitorMetadata,profile);
      delete process.env.PRINT_MONITOR_PROOF_ENABLED;
      const beforeMonitor=pageInspectionCalls.length;
      assert.equal((await post(monitorBody)).status,503);
      assert.equal(pageInspectionCalls.length,beforeMonitor);
      process.env.PRINT_MONITOR_PROOF_ENABLED='true';
      assert.equal((await post(envelope({...monitorMetadata,monitorIccBytes:153},profile))).status,400);
      assert.equal((await post(envelope({...monitorMetadata,spotCount:1},profile))).status,400);
      assert.equal(pageInspectionCalls.length,beforeMonitor);
      const monitorResponse=await post(monitorBody);
      assert.equal(monitorResponse.status,200);
      assert.deepEqual(pageInspectionCalls.at(-1).input,monitorBody);
      await monitorResponse.arrayBuffer();
      const sourceBody=envelope({mode:'source-gamut-map',page:2,pageCount:2000,threshold:0});
      delete process.env.PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED;
      process.env.PRINT_SOURCE_GAMUT_MAP_ENABLED='true';
      const beforeNav=pageInspectionCalls.length;
      assert.equal((await post(sourceBody)).status,503);
      assert.equal(pageInspectionCalls.length,beforeNav);
      process.env.PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED='true';
      assert.equal((await post(envelope({mode:'source-gamut-map',pageCount:2,threshold:0}))).status,400);
      assert.equal(pageInspectionCalls.length,beforeNav);
      const sourceResponse=await post(sourceBody);
      assert.equal(sourceResponse.status,200);
      assert.deepEqual(pageInspectionCalls.at(-1).input,sourceBody);
      await sourceResponse.arrayBuffer();
    } finally {
      if(previousMap===undefined)delete process.env.PRINT_SOURCE_GAMUT_MAP_ENABLED;else process.env.PRINT_SOURCE_GAMUT_MAP_ENABLED=previousMap;
      if(previousNav===undefined)delete process.env.PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED;else process.env.PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED=previousNav;
      if(previousMonitor===undefined)delete process.env.PRINT_MONITOR_PROOF_ENABLED;
      else process.env.PRINT_MONITOR_PROOF_ENABLED=previousMonitor;
      if(previousComparison===undefined) delete process.env.PRINT_OVERPRINT_COMPARISON_ENABLED;
      else process.env.PRINT_OVERPRINT_COMPARISON_ENABLED=previousComparison;
      if (previous === undefined) delete process.env.PRINT_PROOF_ENABLED;
      else process.env.PRINT_PROOF_ENABLED = previous;
    }
  });

});
