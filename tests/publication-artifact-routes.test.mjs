import { ojsMetadataSnapshot } from './fixtures/ojsMetadataSnapshot.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, mock, test } from 'node:test';
import express from '../server/node_modules/express/index.js';

const connectionId = '20000000-0000-4000-8000-000000000003';
const destination = 'https://publishing.example.test/index.php/demo';
let enabled = true;
let provider = 'ojs';
let remoteStatus = 200;
let trusted = true;
let calls = [];
let invalidMetadataReceipt = false;
let invalidMetadataTarget = false;
let editorialSupported = true;
let wrongCapabilityProfile = false;
let legacyChapterInspection = false;

let journalProof = false;
let nativeJatsAvailable = false;
let nativeJatsReceipt = false;
let nativeImageTemplate;
let nativeImageDigests;
let epubAvailable = true;
let epubValid = true;
const epubGate = new URL('../server/dist/services/epubCheckGate.js', import.meta.url).href;
const { decodeEpubCheckInput } = await import(epubGate);
mock.module(epubGate, { namedExports: { decodeEpubCheckInput,
  validateEpubForPublication: async () => ({ valid: epubValid, codes: epubValid ? [] : ['OPF-001'] }),
} });

mock.module(new URL('../server/dist/lib/prisma.js', import.meta.url).href, {
  namedExports: {
    prisma: {
      userIntegration: {
        findFirst: async ({ where }) => {
          const allowed = Array.isArray(where.providerId?.in)
            ? where.providerId.in.includes(provider)
            : where.providerId === provider;
          return where.id === connectionId &&
            where.userId === 'editor' &&
            where.enabled === enabled &&
            allowed
            ? {
                id: connectionId,
                providerId: provider,
                config: { baseUrl: destination },
              }
            : null;
        },
      },
    },
  },
});

mock.module(
  new URL('../server/dist/middleware/requireSession.js', import.meta.url).href,
  {
    namedExports: {
      requireSession: (req, res, next) => {
        if (!req.headers['x-test-user']) return res.sendStatus(401);
        req.authUserId = req.headers['x-test-user'];
        next();
      },
    },
  },
);

mock.module(
  new URL(
    '../server/dist/integrations/security/trustedRemoteUrl.js',
    import.meta.url,
  ).href,
  {
    namedExports: {
      assertTrustedIntegrationUrl: async (url) => {
        if (!trusted) throw new Error('Untrusted destination');
        return new URL(url);
      },
    },
  },
);

mock.module(new URL('../server/dist/routes/authRoutes.js', import.meta.url).href, {
  namedExports: {
    resolvePersonalOjsCredential: async () => ({
      apiKey: 'ojs-editorial-test-key',
      baseUrl: destination,
    }),
    resolvePersonalOmpCredential: async () => ({
      apiKey: 'omp-editorial-test-key',
      baseUrl: destination,
    }),
  },
});

mock.module(new URL('../server/dist/services/personalPublishingCredentialService.js', import.meta.url).href, {
  namedExports: {
    resolvePersonalOjsCredential: async () => ({
      apiKey: 'ojs-editorial-test-key',
      baseUrl: destination,
    }),
    resolvePersonalOmpCredential: async () => ({
      apiKey: 'omp-editorial-test-key',
      baseUrl: destination,
    }),
  },
});

// Keep the route/service fixture transport mock at the pinned HTTP boundary.
 // Actual DNS and socket pinning are exercised in ssrf-outbound-transport.test.ts.
 mock.module(new URL('../server/dist/cloud/security/connectionPinnedHttp.js', import.meta.url).href, {
   namedExports: { fetchPinnedPublicUrl: (...args) => globalThis.fetch(...args) },
 });
 const { directSubmissionRouter } = await import(
  '../server/dist/routes/directSubmissionRoutes.js'
);
const app = express();
app.use(express.json({ limit: '48mb' }));
app.use(directSubmissionRouter);
app.use(['/api/v1','/api'], directSubmissionRouter);
const server = await new Promise((resolve) => {
  const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
});
after(() => server.close());
const originalFetch = globalThis.fetch;

mock.method(globalThis, 'fetch', async (url, init) => {
  if (!String(url).startsWith(destination)) {
    return originalFetch(url, init);
  }

  calls.push({
    url: String(url),
    init,
    body: init.body ? JSON.parse(init.body) : null,
  });

  const body = init.body ? JSON.parse(init.body) : {};
  const omp = provider === 'omp';
  const metadataResult = { snapshot: { ...ojsMetadataSnapshot(), ...(invalidMetadataTarget ? { submissionId: 99 } : {}) }, ...(body.action === 'apply' ? { receipt: { protocol: 'omi-ojs-metadata/1', submissionId: 12, publicationId: 13, locale: body.locale, fields: Object.keys(body.fields), previousStateToken: invalidMetadataReceipt ? 'invalid' : body.expectedStateToken, published: false } } : {}) };
  const success = String(url).endsWith('/omi-integration') ? { protocol:'omi-integration/1', profile:wrongCapabilityProfile ? 'omi-integration/1/foreign' : `omi-integration/1/${provider}`, capabilities: editorialSupported && provider === 'ojs' ? ['editor.workflow.read','editor.metadata.reconcile'] : [] } : String(url).endsWith('/omi-integration/metadata') ? metadataResult : String(url).includes('/workflow-status?') ? { protocol: 'omi-ojs-workflow/1', authority: 'OJS', stateToken: 'd'.repeat(64), submissionId: 12, publicationId:13, stageId:4, stage: 'copyediting', submissionStatus:1, publicationStatus:1, lastModified:null, editorialDecisionsWritable:false, metadata: { title: { hu: 'Cikk' }, subtitle:{}, abstract:{}, pages:null, issueId:null, datePublished:null, licenseUrl:null, copyrightHolder:null, copyrightYear:null } } :
    body.action === 'inspect'
      ? {
          protocol: 'omi-publication-artifact/1',
          submissionId: 12,
          publicationId: 13,
          title: omp ? 'Demo Book' : 'Demo Article',
          locales: ['hu'],
          genres: [{ id: 2, label: omp ? 'Manuscript' : 'Article' }],
          formats: [
            {
              id: 'html',
              label: 'HTML',
              mediaType: 'text/html',
              extension: 'html',
              maxBytes: 8388608,
              available: true,
              requires: omp
                ? 'htmlMonographFilePlugin'
                : 'htmlArticleGalleyPlugin',
            },
            {
              id: 'jats',
              label: 'JATS XML',
              mediaType: 'application/xml',
              extension: 'xml',
              maxBytes: 8388608,
              available: true,
              requires: null,
            },
          ],
          provenance: {
            required: true,
            model: 'omi-publication-build',
            version: '0.1.0',
            digest: 'sha256',
          },
          ...(omp
            ? {
                authority: {
                  representation: 'publicationFormat',
                  formatApprovedByDefault: false,
                  formatAvailableByDefault: false,
                  proofViewableByDefault: false,
                },
              }
            : {}),
          published: false,
        }
      : {
          protocol: 'omi-publication-artifact/1',
          submissionId: 12,
          publicationId: 13,
          format: body.format,
          mediaType: body.mediaType,
          artifactFileName: body.fileName,
          ...(omp
            ? {
                publicationFormatId: 21,
                submissionFileId: 22,
                formatApproved: false,
                formatAvailable: false,
                proofViewable: false,
              }
            : { galleyId: 14, submissionFileId: 15 }),
          sha256: body.chapterId !== undefined ? body.build.output.digest.value : 'a'.repeat(64),
          buildId: body.build.id,
          provenanceVerified: true,
          unchanged: false,
          published: false,
        };

  if (omp && body.chapterId !== undefined && !legacyChapterInspection) {
    Object.assign(success, { installationId: 'press-a', contextId: 7,
      chapterId: body.chapterId, sourceChapterId: body.expectedSourceChapterId,
      chapterPublicationFormatId: body.chapterPublicationFormatId, workflowToken: 'f'.repeat(64) });
    if (body.action === 'validate') Object.assign(success, { protocol: 'omi-publication-artifact-validation/1', validated: true });
  }
  if (journalProof && body.action === 'inspect') {
    Object.assign(success, { contextId: 7, installationId: 'journal-a', issueId: 21, workflowToken: 'c'.repeat(64) });
    if (nativeJatsAvailable) success.nativeJats = { locale: 'hu', genreIds: [2], imageUrlTemplate: nativeImageTemplate };
    success.formats.push({ id: 'epub', available: epubAvailable, mediaType: 'application/epub+zip', maxBytes: 32 * 1024 * 1024 });
  }
  if (journalProof && body.action === 'transfer') {
    if (nativeJatsReceipt && body.nativeJats) success.nativeJatsFileId = 29;
    if (nativeImageDigests) success.jatsImageDigests = nativeImageDigests;
    Object.assign(success, { issueId: 21, mediaType: body.mediaType, artifactFileName: body.fileName,
      format: body.format, buildId: body.build.id, sha256: body.build.output.digest.value });
  }
  const rejectedKey =
    provider === 'omp'
      ? 'omp-editorial-test-key'
      : 'ojs-editorial-test-key';

  return new Response(
    JSON.stringify(
      remoteStatus === 200
        ? success
        : { error: { message: `Rejected ${rejectedKey}` } },
    ),
    {
      status: remoteStatus,
      headers: { 'Content-Type': 'application/json' },
    },
  );
});

const inspect = {
  action: 'inspect',
  manuscriptId: 'demo-study',
  submissionId: 12,
};

const build = {
  model: 'omi-publication-build',
  version: '0.1.0',
  id: 'urn:omi:publication-build:sha256:' + 'b'.repeat(64),
  createdAt: '2026-09-18T12:00:00.000Z',
  manuscript: {
    id: 'demo-study',
    revisionId: 'revision-1',
    stateDigest: {
      algorithm: 'sha256',
      value: '1'.repeat(64),
      canonicalization: 'omi-manuscript-state-json-v1',
    },
  },
  profile: {
    id: 'default',
    version: '1',
    digest: {
      algorithm: 'sha256',
      value: '2'.repeat(64),
      canonicalization: 'omi-publication-profile-json-v1',
    },
  },
  output: {
    format: 'jats',
    mediaType: 'application/xml',
    fileName: 'article.jats.xml',
    byteLength: 4,
    digest: { algorithm: 'sha256', value: '3'.repeat(64) },
  },
  generator: {
    application: 'open-manuscript-studio',
    applicationVersion: '0.2.0-beta.2',
    renderer: 'open-manuscript-studio-jats',
    rendererVersion: '0.1.0-alpha.1',
  },
};

const transfer = {
  ...inspect,
  action: 'transfer',
  publicationId: 13,
  locale: 'hu',
  genreId: 2,
  format: 'jats',
  mediaType: 'application/xml',
  fileName: 'article.jats.xml',
  artifactBase64: Buffer.from('<a/>').toString('base64'),
  build,
  confirmed: true,
};

async function request(body = inspect, user = 'editor') {
  const response = await originalFetch(
    'http://127.0.0.1:' +
      server.address().port +
      '/integrations/connections/' +
      connectionId +
      '/publication-artifact',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(user ? { 'x-test-user': user } : {}),
      },
      body: JSON.stringify(body),
    },
  );
  return {
    status: response.status,
    cache: response.headers.get('cache-control'),
    body: await response.json().catch(() => null),
  };
}

test('publication artifact proxy authorization and OJS/OMP protocol', async (t) => {


  await t.test('requires a session and an owned enabled publishing connection', async () => {
    assert.equal((await request(inspect, null)).status, 401);
    assert.equal((await request(inspect, 'another-user')).status, 404);
    enabled = false;
    assert.equal((await request()).status, 404);
    enabled = true;
    provider = 'other';
    assert.equal((await request()).status, 404);
    provider = 'ojs';
    assert.equal(calls.length, 0);
  });

  await t.test('rejects incomplete transfer and untrusted destinations', async () => {
    assert.equal(
      (await request({ ...transfer, confirmed: undefined })).status,
      400,
    );
    assert.equal(
      (await request({ ...transfer, build: undefined })).status,
      400,
    );
    trusted = false;
    assert.equal((await request()).status, 502);
    trusted = true;
    assert.equal(calls.length, 0);
  });

  await t.test('uses only the personal OJS editor key for OJS', async () => {
    provider = 'ojs';
    const inspected = await request();
    assert.equal(inspected.status, 200);
    assert.equal(inspected.cache, 'no-store');
    assert.equal(inspected.body.target.publicationId, 13);
    assert.equal(
      calls.at(-1).url,
      destination + '/api/v1/omi-integration/publication-artifact',
    );
    assert.equal(
      calls.at(-1).init.headers.get('Authorization'),
      'Bearer ojs-editorial-test-key',
    );
    assert.equal(calls.at(-1).body.apiKey, undefined);

    const transferred = await request(transfer);
    assert.equal(transferred.status, 200);
    assert.equal(transferred.body.receipt.galleyId, 14);
    assert.equal(transferred.body.receipt.provenanceVerified, true);
    assert.equal(transferred.body.receipt.published, false);
  });

  await t.test('uses only the personal OMP editor key and preserves OMP authority metadata', async () => {
    provider = 'omp';
    const inspected = await request();
    assert.equal(inspected.status, 200);
    assert.equal(
      inspected.body.target.authority.representation,
      'publicationFormat',
    );
    assert.equal(
      inspected.body.target.authority.proofViewableByDefault,
      false,
    );
    assert.equal(
      calls.at(-1).init.headers.get('Authorization'),
      'Bearer omp-editorial-test-key',
    );

    const transferred = await request(transfer);
    assert.equal(transferred.status, 200);
    assert.equal(transferred.body.receipt.publicationFormatId, 21);
    assert.equal(transferred.body.receipt.formatApproved, false);
    assert.equal(transferred.body.receipt.formatAvailable, false);
    assert.equal(transferred.body.receipt.proofViewable, false);
    assert.equal(transferred.body.receipt.published, false);
  });

  await t.test('preserves PKP permission/conflict/validation status without exposing either key', async () => {
    for (const currentProvider of ['ojs', 'omp']) {
      provider = currentProvider;
      for (const status of [403, 409, 422]) {
        remoteStatus = status;
        const result = await request(transfer);
        assert.equal(result.status, status);
        assert.doesNotMatch(
          JSON.stringify(result.body),
          /(?:ojs|omp)-editorial-test-key/,
        );
      }
    }
    remoteStatus = 200;
    provider = 'ojs';
  });
});

test('OJS workflow refresh is read-only, scoped to an owned OJS connection, and uses its own credential', async () => {
  enabled = true; provider = 'ojs'; remoteStatus = 200; trusted = true; calls = [];
  const url = `http://127.0.0.1:${server.address().port}/integrations/connections/${connectionId}/workflow-status`;
  const send = (body, user = 'editor') => originalFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { 'x-test-user': user } : {}) }, body: JSON.stringify(body) });
  assert.equal((await send({ submissionId: 12 }, null)).status, 401);
  assert.equal((await send({ submissionId: 12 }, 'other')).status, 404);
  assert.equal((await send({ submissionId: 12, baseUrl: 'https://untrusted.test' })).status, 400);
  const response = await send({ submissionId: 12 });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).snapshot.authority, 'OJS');
  assert.equal(calls.at(-1).init.method, 'GET');
  assert.equal(calls.at(-1).init.headers.get('Authorization'), 'Bearer ojs-editorial-test-key');
  assert.ok(calls.at(-1).url.endsWith('/api/v1/omi-integration/workflow-status?submissionId=12'));
  provider = 'omp';
  assert.equal((await send({ submissionId: 12 })).status, 409);
  provider = 'ojs'; remoteStatus = 403;
  const denied = await send({ submissionId: 12 });
  assert.equal(denied.status, 403);
  assert.ok(!(await denied.text()).includes('ojs-editorial-test-key'));
});

test('OJS metadata proposals are scoped, selective, validated and private', async () => {
  enabled = true; provider = 'ojs'; remoteStatus = 200; trusted = true; calls = [];
  const url = `http://127.0.0.1:${server.address().port}/integrations/connections/${connectionId}/metadata`;
  const send = (body, user = 'editor') => originalFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { 'x-test-user': user } : {}) }, body: JSON.stringify(body) });
  const inspectMetadata = { action: 'inspect', submissionId: 12 };
  assert.equal((await send(inspectMetadata, null)).status, 401);
  assert.equal((await send(inspectMetadata, 'other')).status, 404);
  const inspected = await send(inspectMetadata);
  assert.equal(inspected.status, 200);
  const result = await inspected.json();
  assert.equal(result.snapshot.metadata.title.hu, 'OJS cím');
  assert.equal(result.snapshot.contributors[0].email, undefined, 'proxy must not forward private contributor fields');
  assert.equal(calls.at(-1).init.method, 'POST');
  assert.equal(calls.at(-1).init.headers.get('Authorization'), 'Bearer ojs-editorial-test-key');
  const proposal = { action: 'apply', submissionId: 12, publicationId: 13, locale: 'hu', expectedStateToken: 'a'.repeat(64), confirmed: true, fields: { title: 'Selected title' } };
  assert.equal((await send(proposal)).status, 200);
  assert.deepEqual(calls.at(-1).body.fields, { title: 'Selected title' });
  const before = calls.length;
  assert.equal((await send({ ...proposal, confirmed: false })).status, 400);
  assert.equal((await send({ ...proposal, fields: { doi: 'forged' } })).status, 400);
  assert.equal((await send({ ...proposal, fields: {} })).status, 400);
  assert.equal((await send({ ...proposal, fields: { title: { en: 'wrong shape' } } })).status, 400);
  assert.equal(calls.length, before, 'invalid proposals must not reach OJS');
  invalidMetadataReceipt = true;
  assert.equal((await send(proposal)).status, 502);
  invalidMetadataReceipt = false; invalidMetadataTarget = true;
  assert.equal((await send(inspectMetadata)).status, 502);
  invalidMetadataTarget = false;
  for (const status of [403, 409, 422]) {
    remoteStatus = status;
    const rejected = await send(proposal);
    assert.equal(rejected.status, status);
    assert.ok(!(await rejected.text()).includes('ojs-editorial-test-key'));
  }
  remoteStatus = 200; provider = 'omp';
  assert.equal((await send(inspectMetadata)).status, 409);
  provider = 'ojs'; trusted = false;
  assert.equal((await send(inspectMetadata)).status, 502);
  trusted = true;
});


test('common editorial capabilities and metadata share v1/legacy handlers without claiming OMP support', async () => {
  enabled = true; provider = 'ojs'; remoteStatus = 200; trusted = true;
  const root = `http://127.0.0.1:${server.address().port}`;
  const suffix = `/integrations/connections/${connectionId}`;
  for (const current of ['ojs','omp']) {
    provider = current;
    const caps = await originalFetch(`${root}/api/v1${suffix}/editorial-capabilities`, { headers: {'x-test-user':'editor'} });
    assert.equal(caps.status,200);
    const payload = await caps.json();
    assert.equal(payload.protocol,'omi-publishing-editorial/1');
    assert.equal(payload.authority,current.toUpperCase());
    assert.equal(payload.features.metadataReconcile,current === 'ojs');
    assert.equal(payload.features.nativeCopyeditingWrite,false);
    assert.equal(payload.features.externalReviewAssurance,false);
  }
  provider = 'ojs';
  const init = { method:'POST', headers:{'x-test-user':'editor','Content-Type':'application/json'},body:JSON.stringify({action:'inspect',submissionId:12}) };
  const newer = await originalFetch(`${root}/api/v1${suffix}/metadata`,init);
  const older = await originalFetch(`${root}/api${suffix}/metadata`,init);
  assert.equal(newer.status,200);
  assert.equal(older.status,200);
  assert.equal(newer.headers.has('deprecation'),false);
  assert.equal(older.headers.has('deprecation'),true);
  assert.equal(newer.headers.get('cache-control'),'no-store');
  assert.deepEqual(await newer.json(),await older.json());
  const before = calls.length;
  assert.equal((await originalFetch(`${root}/api/v1${suffix}/metadata`,{...init, headers:{'Content-Type':'application/json'}})).status,401);
  assert.equal(calls.length,before);
});


test('missing or mismatched native capability blocks metadata mutation before dispatch', async () => {
  provider = 'ojs'; enabled = true; remoteStatus = 200; trusted = true;
  const url = `http://127.0.0.1:${server.address().port}/api/v1/integrations/connections/${connectionId}/metadata`;
  const init = {method:'POST',headers:{'x-test-user':'editor','Content-Type':'application/json'},body:JSON.stringify({action:'apply',submissionId:12,publicationId:13,locale:'hu',expectedStateToken:'a'.repeat(64),confirmed:true,fields:{title:'Proposed'}})};
  try {
    for (const mode of ['unsupported','wrong-profile']) {
      editorialSupported = mode !== 'unsupported'; wrongCapabilityProfile = mode === 'wrong-profile'; calls = [];
      const response = await originalFetch(url,init);
      assert.equal(response.status, mode === 'unsupported' ? 409 : 502);
      assert.equal(calls.length,1);
      assert.ok(calls[0].url.endsWith('/omi-integration'));
      assert.equal(calls[0].init.method,'GET');
    }
  } finally { editorialSupported = true; wrongCapabilityProfile = false; }
});


test('OMP chapter proof proxy requires exact native chapter response before sending bytes', async () => {
  provider = 'omp'; enabled = true; trusted = true; remoteStatus = 200; calls = [];
  const binding = { expectedInstallationId: 'press-a', expectedContextId: 7, chapterId: 31,
    expectedSourceChapterId: null, chapterPublicationFormatId: 21, publicationId: 13 };
  const input = { ...transfer, ...binding, expectedWorkflowToken: 'f'.repeat(64) };
  assert.equal((await request({ ...input, chapterPublicationFormatId: undefined })).status, 400);
  assert.equal(calls.length, 0);
  legacyChapterInspection = true;
  assert.equal((await request(input)).status, 409);
  assert.deepEqual(calls.map(c => c.body.action), ['inspect']);
  legacyChapterInspection = false; calls = [];
  const validation = await request({ ...input, action: 'validate', confirmed: undefined });
  assert.equal(validation.status, 200);
  assert.equal(validation.body.validation.chapterId, 31);
  assert.deepEqual(calls.map(c => c.body.action), ['inspect', 'validate']);
  calls = [];
  const result = await request(input);
  assert.equal(result.status, 200);
  assert.equal(result.body.receipt.chapterId, 31);
  assert.equal(result.body.receipt.publicationFormatId, 21);
  assert.deepEqual(calls.map(c => c.body.action), ['inspect', 'transfer']);
  provider = 'ojs'; calls = [];
  assert.equal((await request(input)).status, 400);
  assert.equal(calls.length, 0);
});

test('journal EPUB gate binds bytes, capability and the complete native target before sending a proof', async () => {
  provider = 'ojs'; enabled = true; trusted = true; remoteStatus = 200; journalProof = true;
  const bytes = Buffer.from([0x50, 0x4b, 3, 4, 1, 2]);
  const proof = { ...transfer, format: 'epub', mediaType: 'application/epub+zip', fileName: 'article.epub',
    expectedInstallationId: 'journal-a', expectedJournalId: 7, expectedIssueId: 21, expectedWorkflowToken: 'c'.repeat(64),
    artifactBase64: bytes.toString('base64'), build: { ...build, output: {
      format: 'epub', fileName: 'article.epub', mediaType: 'application/epub+zip', byteLength: bytes.length,
      digest: { algorithm: 'sha256', value: createHash('sha256').update(bytes).digest('hex') },
    } } };
  try {
    calls = [];
    assert.equal((await request({ ...proof, expectedJournalId: undefined })).status, 400);
    assert.equal((await request({ ...proof, artifactBase64: Buffer.from('other').toString('base64') })).status, 422);
    epubValid = false;
    assert.equal((await request(proof)).status, 422);
    assert.equal(calls.length, 0);
    epubValid = true;
    for (const change of [{ expectedJournalId: 8 }, { expectedIssueId: 22 }, { expectedInstallationId: 'journal-b' },
      { expectedWorkflowToken: 'b'.repeat(64) }, { publicationId: 14 }]) {
      assert.equal((await request({ ...proof, ...change })).status, 409);
    }
    epubAvailable = false;
    assert.equal((await request(proof)).status, 409);
    assert.ok(calls.every(call => call.body.action === 'inspect'));
    epubAvailable = true;
    calls = [];
    assert.equal((await request(proof)).status, 200);
    assert.deepEqual(calls.map(call => call.body.action), ['inspect', 'transfer']);
  } finally { journalProof = false; epubValid = true; epubAvailable = true; }
});

test('native JATS validates the XML and binds the primary article source before transfer', async () => {
  provider = 'ojs'; enabled = true; remoteStatus = 200; trusted = true; journalProof = true;
  const bytes = Buffer.from('<article dtd-version="1.4" xml:lang="hu"><front><article-meta><title-group><article-title>Cikk</article-title></title-group><contrib-group><contrib contrib-type="author"><name><surname>Minta</surname></name></contrib></contrib-group><abstract><p>Minta</p></abstract></article-meta></front><body><p>Szöveg.</p></body></article>');
  const proof = { ...transfer, format: 'jats', mediaType: 'application/xml', fileName: 'article.xml', nativeJats: true,
    expectedInstallationId: 'journal-a', expectedIssueId: 21, expectedWorkflowToken: 'c'.repeat(64),
    artifactBase64: bytes.toString('base64'), build: { ...build, output: {
      format: 'jats', fileName: 'article.xml', mediaType: 'application/xml', byteLength: bytes.length,
      digest: { algorithm: 'sha256', value: createHash('sha256').update(bytes).digest('hex') },
    } } };
  try {
    calls = [];
    assert.equal((await request({ ...proof, artifactBase64: Buffer.from('<article/>').toString('base64') })).status, 422);
    assert.equal(calls.length, 0);
    assert.equal((await request(proof)).status, 409);
    nativeJatsAvailable = true;
    assert.equal((await request({ ...proof, genreId: 8 })).status, 409);
    assert.ok(calls.every(call => call.body.action === 'inspect'));
    assert.equal((await request(proof)).status, 502);
    nativeJatsReceipt = true;
    calls = [];
    const result = await request(proof);
    assert.equal(result.status, 200);
    assert.equal(result.body.receipt.nativeJatsFileId, 29);
    assert.deepEqual(calls.map(call => call.body.action), ['inspect', 'transfer']);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');
    const sha256 = createHash('sha256').update(png).digest('hex');
    const template = 'https://journal.example/omiIntegration/jatsImage/12/13/OMI_IMAGE_SHA256';
    const jatsImages = [{ sha256, mediaType: 'image/png', fileName: 'abra.png', contentBase64: png.toString('base64') }];
    const xml = Buffer.from(bytes.toString().replace('</body>', '<fig><graphic xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="' + template.replace('OMI_IMAGE_SHA256', sha256) + '"/></fig></body>'));
    const illustrated = { ...proof, jatsImages, artifactBase64: xml.toString('base64'), build: { ...proof.build, output: {
      ...proof.build.output, byteLength: xml.length, digest: { algorithm: 'sha256', value: createHash('sha256').update(xml).digest('hex') },
    } } };
    calls = [];
    assert.equal((await request(illustrated)).status, 409);
    assert.deepEqual(calls.map(call => call.body.action), ['inspect']);
    nativeImageTemplate = template;
    assert.equal((await request(illustrated)).status, 502);
    nativeImageDigests = ['0'.repeat(64)];
    assert.equal((await request(illustrated)).status, 502);
    nativeImageDigests = [sha256];
    const accepted = await request(illustrated);
    assert.equal(accepted.status, 200);
    assert.deepEqual(accepted.body.receipt.jatsImageDigests, [sha256]);
    assert.deepEqual(calls.at(-1).body.jatsImages, jatsImages);
  } finally { journalProof = false; nativeJatsAvailable = false; nativeJatsReceipt = false; nativeImageTemplate = undefined; nativeImageDigests = undefined; }
});
