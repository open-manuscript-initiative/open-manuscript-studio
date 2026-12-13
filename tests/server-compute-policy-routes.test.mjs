import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import express from '../server/node_modules/express/index.js';

// Test the production singleton and route guards in coordination-only mode.
// Each node:test file runs in its own process; other suites retain defaults.
process.env.STUDIO_COMPUTE_MODE = 'coordination-only';
for (const category of ['RENDER', 'IMPORT', 'CONVERSION', 'VALIDATION']) {
  process.env[`STUDIO_REMOTE_${category}_ENABLED`] = 'true';
}
process.env.PRINT_PROOF_ENABLED = 'true';

const executions = [];
let importAdmissions = 0;
mock.module(new URL('../server/dist/services/authService.js', import.meta.url).href, {
  namedExports: { getUserIdForSession: async (token) => token === 'valid-session' ? 'author' : null },
});
mock.module(new URL('../server/dist/services/vivliostylePdfRenderer.js', import.meta.url).href, {
  namedExports: {
    MAX_VIVLIOSTYLE_HTML_BYTES: 48 * 1024 * 1024,
    VivliostylePdfError: class extends Error {},
    validateVivliostyleHtmlInput: () => undefined,
    renderVivliostylePdf: async () => {
      executions.push('renderPdf');
      return { bytes: Buffer.from('%PDF-1.7\n'), renderer: 'test', rendererVersion: '1' };
    },
  },
});
mock.module(new URL('../server/dist/services/pressPdf.js', import.meta.url).href, {
  namedExports: {
    pressRequestSchema: { safeParse: (data) => ({ success: true, data }) },
    renderPressPdf: async () => { executions.push('pressPdf'); return Buffer.from('{}'); },
    decodePressProofRequest: () => { executions.push('decodeProof'); throw new Error('Unexpected proof processing'); },
  },
});
mock.module(new URL('../server/dist/security/pdfWorkerTransport.js', import.meta.url).href, {
  namedExports: {
    configuredPdfWorkerSocket: () => '/test/worker.sock',
    dispatchPdfWorkerTask: async (operation) => { executions.push(operation); return Buffer.from('%PDF-1.7\n'); },
    PdfWorkerHttpError: class extends Error {},
    isPressFailureCode: () => false,
    MAX_PRESS_PROOF_INPUT_BYTES: 32 * 1024 * 1024 + 4096,
    PRESS_PROOF_TIMEOUT_MS: 110_000,
    PRESS_VALIDATION_CONNECTION_TIMEOUT_MS: 130_000,
    MAX_PRESS_VALIDATION_CONNECTION_INPUT_BYTES: 1024,
    MAX_PRESS_VALIDATION_CONNECTION_OUTPUT_BYTES: 16 * 1024,
  },
});
mock.module(new URL('../server/dist/import/pdf/pdfImportService.js', import.meta.url).href, {
  namedExports: {
    getPdfImportAdmissionRejection: () => { importAdmissions += 1; return null; },
    createPdfImportJob: () => { executions.push('importPdf'); return { id: 'new-job' }; },
    getPdfImportJob: (owner, jobId) => owner === 'author' && jobId === 'previous-job'
      ? { id: jobId, status: 'completed' } : undefined,
    getPdfImportResult: (owner, jobId) => owner === 'author' && jobId === 'previous-job'
      ? { text: 'Previous import result' } : undefined,
  },
});
mock.module(new URL('../server/dist/services/jatsValidator.js', import.meta.url).href, {
  namedExports: {
    MAX_JATS_VALIDATION_BYTES: 6 * 1024 * 1024,
    validateJats14ArticleAuthoring: async () => { executions.push('validateJats'); return { valid: true }; },
  },
});

const { readServerComputePolicy, serverComputePolicy } = await import('../server/dist/config/serverComputePolicy.js');
const { createServerComputePolicyRouter } = await import('../server/dist/routes/serverComputePolicyRoutes.js');
const { requireServerCompute } = await import('../server/dist/middleware/serverComputePolicy.js');
const { requireSession } = await import('../server/dist/middleware/requireSession.js');
const { cookieOriginGuard } = await import('../server/dist/middleware/cookieOriginGuard.js');
const { publicationPdfRouter, pressValidationConnectionRouter } = await import('../server/dist/routes/publicationPdfRoutes.js');
const { pdfImportRouter } = await import('../server/dist/routes/pdfImportRoutes.js');
const { publicationValidationRouter } = await import('../server/dist/routes/publicationValidationRoutes.js');

// Independent transport fixtures deliberately include both JSON and raw routes.
const operations = [
  ['renderPdf', '/api/publication/render/pdf', 'application/json', '{"html":"<html/>"}'],
  ['pressPdf', '/api/publication/render/press', 'application/json', '{"html":"<html/>","settings":{}}'],
  ['pressPdf', '/api/v1/publication/validate/press-connection', 'application/json', '{"action":"inspect"}'],
  ['pressPdf', '/api/publication/validate/press-connection', 'application/json', '{"action":"inspect"}'],
  ['pressProof', '/api/publication/render/press-proof', 'application/octet-stream', 'proof-bytes-0000'],
  ['inspectPdf', '/api/publication/inspect/pdf-pages', 'application/pdf', '%PDF-1.7\n%%EOF\n'],
  ['slicePdf', '/api/publication/slice/pdf?firstPage=1&lastPage=1', 'application/pdf', '%PDF-1.7\n%%EOF\n'],
  ['importPdf', '/api/import/pdf', 'application/pdf', '%PDF-1.7\n%%EOF\n'],
  ['validateJats', '/api/publication/validate/jats', 'application/json', '{"xml":"<article/>"}'],
];
const authorization = { Authorization: 'Bearer valid-session' };

async function listen(t, app) {
  app.use((error, _request, response, _next) => {
    response.status(error.status ?? 500).json({ error: { code: 'BODY_PARSER_ERROR' } });
  });
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return (path, body, contentType = 'application/json', headers = authorization) => fetch(origin + path, {
    ...(body === undefined ? {} : { method: 'POST', body }),
    headers: { 'Content-Type': contentType, ...headers },
  });
}

async function assertDisabled(response, operation) {
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    error: {
      code: 'SERVER_COMPUTE_DISABLED',
      message: 'This server does not allow the requested document processing operation.',
      operation,
    },
  });
}

test('public policy is content-free, uncached and consistent with immutable startup configuration', async (t) => {
  const app = express();
  app.use(createServerComputePolicyRouter());
  const send = await listen(t, app);
  for (const path of ['/api/v1/publication/compute-policy', '/api/publication/compute-policy']) {
    const response = await send(path, undefined, 'application/json', {});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      protocol: 'omi-server-compute-policy/1',
      mode: 'coordination-only',
      operations: Object.fromEntries(operations.map(([operation]) => [operation, false])),
    });
  }
  assert.ok(Object.isFrozen(serverComputePolicy));
  assert.ok(Object.isFrozen(serverComputePolicy.operations));
});

test('only the two compatibility routes advertise a successor and emit a fixed label', async (t) => {
  const seen = [];
  const app = express();
  app.use(createServerComputePolicyRouter(serverComputePolicy, (...args) => seen.push(args)));
  const send = await listen(t, app);
  const ids = new Set();
  for (const [suffix, body] of [['compute-policy', undefined], ['validate/press-connection', '{"action":"inspect"}']]) {
    const successor = '/api/v1/publication/' + suffix;
    for (const prefix of ['/api/v1', '/API']) {
      const response = await send(prefix + '/publication/' + suffix + '/?ignored=private', body);
      assert.equal(response.status, body ? 503 : 200);
      assert.equal(response.headers.get('deprecation'), prefix === '/API' ? '@1797120000' : null);
      assert.equal(response.headers.get('link'), prefix === '/API' ? `<${successor}>; rel="successor-version"` : null);
      const id = response.headers.get('x-request-id');
      assert.match(id, /^[0-9a-f-]{36}$/);
      ids.add(id);
      await response.arrayBuffer();
    }
  }
  assert.equal(ids.size, 4);
  const other = await send('/api/publication/render/pdf', '{}');
  await assertDisabled(other, 'renderPdf');
  assert.equal(other.headers.get('deprecation'), null);
  assert.deepEqual(seen, [['/api/v1/publication/compute-policy'], ['/api/v1/publication/validate/press-connection']]);
});

test('disabled HTTP requests reject before any JSON/raw parser or executor, for every compute endpoint', async (t) => {
  let parserEntries = 0;
  const app = express();
  app.use(cookieOriginGuard(new Set(['https://studio.example.org'])));
  app.use(createServerComputePolicyRouter());
  // Count entry, not only verify: body-parser rejects oversized bodies before
  // calling verify. The small limit makes that alternate failure observable.
  app.use((request, response, next) => {
    parserEntries += 1;
    express.json({ limit: '1kb' })(request, response, next);
  });
  app.use('/api/v1/publication', pressValidationConnectionRouter);
  app.use('/api/publication', publicationPdfRouter, publicationValidationRouter);
  app.use('/api/import', pdfImportRouter);
  const send = await listen(t, app);

  for (const [operation, path, mediaType, body] of operations) {
    await assertDisabled(await send(path, body, mediaType), operation);
    await assertDisabled(await send(path, '{malformed-json'), operation);
    await assertDisabled(await send(path, JSON.stringify({ data: 'x'.repeat(2048) })), operation);
    await assertDisabled(await send(path, 'x'.repeat(2048), 'application/octet-stream'), operation);
    const [pathname, query] = path.split('?');
    await assertDisabled(await send(pathname.toUpperCase() + '/' + (query ? '?' + query : ''), body, mediaType), operation);

    for (const headers of [{}, { Authorization: 'Bearer invalid-session' }]) {
      const anonymous = await send(path, '{malformed-json', 'application/json', headers);
      assert.equal(anonymous.status, 401);
      assert.equal((await anonymous.json()).error.code, 'NOT_AUTHENTICATED');
    }
  }

  const wrongOrigin = await send('/api/import/pdf', '{malformed-json', 'application/json', {
    Cookie: 'omi_session=valid-session', Origin: 'https://other.example.org',
  });
  assert.equal(wrongOrigin.status, 403);
  assert.equal((await wrongOrigin.json()).error.code, 'COOKIE_ORIGIN_FORBIDDEN');
  const allowedCookie = await send('/api/import/pdf', '{malformed-json', 'application/json', {
    Cookie: 'omi_session=valid-session', Origin: 'https://studio.example.org',
  });
  await assertDisabled(allowedCookie, 'importPdf');
  assert.equal(parserEntries, 0, 'policy/auth/origin refusal must precede all body parsers');
  assert.equal(importAdmissions, 0, 'disabled imports must not claim admission capacity');
  assert.deepEqual(executions, [], 'no rendering, validation, conversion or import worker is invoked');
});

test('independently mounted production routers also guard processing before raw upload admission', async (t) => {
  const app = express();
  // Do not install the global policy router: this exercises the guards on the
  // actual publication, import and validation route definitions themselves.
  app.use('/api/v1/publication', pressValidationConnectionRouter);
  app.use('/api/publication', publicationPdfRouter, publicationValidationRouter);
  app.use('/api/import', pdfImportRouter);
  const send = await listen(t, app);
  for (const [operation, path, mediaType, body] of operations) {
    await assertDisabled(await send(path, body, mediaType), operation);
  }
  assert.equal(importAdmissions, 0);
  assert.deepEqual(executions, []);
});

test('mixed policies admit only permitted processing without blocking coordination or existing import readbacks', async (t) => {
  for (const overrides of [
    {},
    { STUDIO_REMOTE_RENDER_ENABLED: 'false' },
    { STUDIO_REMOTE_CONVERSION_ENABLED: 'false' },
    { STUDIO_REMOTE_IMPORT_ENABLED: 'false', STUDIO_REMOTE_VALIDATION_ENABLED: 'false' },
    { STUDIO_COMPUTE_MODE: 'coordination-only' },
  ]) {
    const policy = readServerComputePolicy(overrides);
    const admitted = [];
    const parsed = [];
    const app = express();
    app.use(createServerComputePolicyRouter(policy));
    // Stub only downstream work to observe HTTP admission for each policy;
    // real authenticated production routes are exercised in the tests above.
    for (const [operation, path] of operations) {
      app.post(path.split('?')[0], requireSession, requireServerCompute(operation, policy),
        express.raw({ type: '*/*', limit: '1kb', verify() { parsed.push(operation); } }),
        (_request, response) => { admitted.push(operation); response.status(202).json({ operation }); });
    }
    app.post('/api/collaboration/documents', requireSession, express.json(), (_request, response) => response.json({ saved: true }));
    app.use('/api/import', pdfImportRouter);
    const send = await listen(t, app);

    for (const [operation, path, mediaType, body] of operations) {
      const response = await send(path, body, mediaType);
      if (policy.operations[operation]) {
        assert.equal(response.status, 202, operation);
        assert.deepEqual(await response.json(), { operation });
      } else {
        await assertDisabled(response, operation);
      }
    }
    const permitted = operations.map(([operation]) => operation).filter((operation) => policy.operations[operation]);
    assert.deepEqual(admitted, permitted);
    assert.deepEqual(parsed, permitted);

    const coordination = await send('/api/collaboration/documents', '{}');
    assert.equal(coordination.status, 200);
    assert.deepEqual(await coordination.json(), { saved: true });
    const status = await send('/api/import/pdf/previous-job');
    assert.equal(status.status, 200);
    assert.deepEqual(await status.json(), { job: { id: 'previous-job', status: 'completed' } });
    const result = await send('/api/import/pdf/previous-job/result');
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { result: { text: 'Previous import result' } });
    const unauthorizedResult = await send('/api/import/pdf/previous-job/result', undefined, 'application/json', {});
    assert.equal(unauthorizedResult.status, 401);
    await unauthorizedResult.arrayBuffer();
  }
  assert.equal(importAdmissions, 0);
  assert.deepEqual(executions, []);
});
