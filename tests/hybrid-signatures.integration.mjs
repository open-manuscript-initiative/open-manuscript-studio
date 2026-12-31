import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { dssReport, testSigner } from './cades-fixture.mjs';
import { localTsa } from './rfc3161-fixture.mjs';
import { chromium } from 'playwright';
import pg from '../server/node_modules/pg/lib/index.js';
import express from '../server/node_modules/express/index.js';

// Run in a separate process against an explicitly supplied test database.
// Only the session and ORCID identity are fixtures. The authenticator is
// Chromium's CTAP2 implementation and the three migrations are the real SQL.
test('WebAuthn + ML-DSA-65 signing, portability, rotation and revocation', async t => {
  assert.ok(process.env.OMI_TEST_SIGNATURE_DATABASE_URL, 'Set OMI_TEST_SIGNATURE_DATABASE_URL to a disposable database');
  const db = new URL(process.env.OMI_TEST_SIGNATURE_DATABASE_URL);
  const schema = 'signatures_' + randomBytes(10).toString('hex');
  const userId = randomUUID();
  const sql = new pg.Client({ connectionString: db.href });
  await sql.connect();
  await sql.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    await sql.query('DROP SCHEMA ' + schema + ' CASCADE');
    await sql.end();
  });
  await sql.query('SET search_path TO ' + schema);
  await sql.query('CREATE TABLE users(id UUID PRIMARY KEY)');
  await sql.query('INSERT INTO users VALUES ($1)', [userId]);
  for (const migration of ['20260816230500_add_author_signatures', '20260822174500_complete_portable_author_signatures',
    '20261231210000_hybrid_publication_signatures', '20261231225000_signature_preservation']) {
    await sql.query(await readFile(new URL('../server/prisma/migrations/' + migration + '/migration.sql', import.meta.url), 'utf8'));
  }
  db.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = db.href;
  delete process.env.OMI_TSA_CA_FILE;
  delete process.env.OMI_TSA_URL;
  delete process.env.OMI_TSA_REQUIRED;
  const vite = await createServer({ configFile: false, root: fileURLToPath(new URL('../', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
  await vite.listen();
  t.after(() => vite.close());
  const origin = 'http://localhost:' + vite.httpServer.address().port;
  const dist = name => new URL('../server/dist/' + name + '.js', import.meta.url).href;
  mock.module(dist('config/env'), { namedExports: { env: {
    FRONTEND_ORIGIN: origin, INTEGRATION_MASTER_KEY: randomBytes(32).toString('hex'),
  } } });
  mock.module(dist('services/authService'), { namedExports: { getUserIdForSession: async () => userId } });
  mock.module(dist('lib/identityPrisma'), { namedExports: { identityPrisma: {
    userIdentity: { findFirst: async () => ({ issuer: 'https://orcid.org', subject: '0000-0002-1825-0097', displayName: 'Ada Test' }) },
    user: { findUnique: async () => null },
  } } });
  const { authorSignatureRouter } = await import(dist('routes/authorSignatureRoutes'));
  const { manageIssuer } = await import(dist('signatures/publicationSignatureCrypto'));
  const { prisma } = await import(dist('lib/prisma'));
  t.after(() => prisma.$disconnect());
  const app = express().use(express.json({ limit: '1mb' })).use('/api', authorSignatureRouter);
  const api = app.listen(0, '127.0.0.1');
  await once(api, 'listening');
  t.after(() => api.close());
  const browser = await chromium.launch({ executablePath: process.env.OMI_TEST_CHROMIUM });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
    isUserVerified: true, automaticPresenceSimulation: true,
  } });
  await page.route(origin + '/fixture', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.route(origin + '/api/signatures/**', async route => {
    const response = await route.fetch({
      url: 'http://127.0.0.1:' + api.address().port + new URL(route.request().url()).pathname,
      headers: { ...route.request().headers(), authorization: 'Bearer fixture' },
    });
    await route.fulfill({ response });
  });
  await page.goto(origin + '/fixture');
  const first = await page.evaluate(async () => {
    const service = await import('/src/services/authorSignatureApi.ts');
    const { inspectPublicationSignature } = await import('/src/services/publicationSignatureVerification.ts');
    const { createInitialVersioningEnvelope, extractManuscriptState } = await import('/src/model/versioning.ts');
    const doc = (await import('/tests/testManuscriptFixture.ts')).createTestManuscript();
    doc.agents[0].identifiers = [{ id: 'id-1', scheme: 'orcid', value: '0000-0002-1825-0097',
      normalizedValue: '0000-0002-1825-0097', verificationStatus: 'self-asserted', visibility: 'public' }];
    const state = extractManuscriptState(doc);
    const manuscript = { ...state, ...createInitialVersioningEnvelope(state, {
      summary: 'Test manuscript', timestamp: doc.createdAt, completeness: 'complete',
    }) };
    const password = crypto.randomUUID();
    const id = await service.registerAuthorSigningCredential(password);
    const sign = async () => service.signCurrentManuscriptRevision(manuscript, await service.getAuthorSignatureStatus(), id, password);
    const signature = await sign();
    const inspect = async (s = signature, m = manuscript) => inspectPublicationSignature(m, s, await service.requestJson('/api/signatures/trust'));
    globalThis.fixture = { inspect, sign, service, id, password, manuscript };
    const { serializeOmiJson } = await import('/src/services/exportOmi.ts');
    const { parseOmiJson } = await import('/src/services/omiPortableFormat.ts');
    const { buildOmiContainer } = await import('/src/services/omiContainer.ts');
    const { inspectOmiContainer } = await import('/src/services/omiContainerImport.ts');
    const json = serializeOmiJson(manuscript);
    const bytes = (await buildOmiContainer(manuscript)).bytes;
    localStorage.removeItem('omi.publication-signatures.v1:' + manuscript.id);
    const imported = await inspectOmiContainer(bytes);
    if (!imported.validForImport) throw Error(JSON.stringify(imported.diagnostics));
    const copy = parseOmiJson(json);
    const badAuthor = structuredClone(signature), badIssuer = structuredClone(signature);
    delete badAuthor.evidence.pqSignature;
    delete badIssuer.credential.issuerAttestation.pqSignature;
    return {
      issuer: signature.credential.issuerAttestation.issuerKey.keyId,
      verified: [await inspect(), await inspect(copy.publicationSignatures[0], copy),
        await inspect(imported.manuscript.publicationSignatures[0], imported.manuscript)],
      unknown: await inspectPublicationSignature(manuscript, signature),
      invalid: [await inspect(badAuthor), await inspect(badIssuer)],
      leaked: json.includes(password) || json.includes('"box"'),
    };
  });
  assert.deepEqual(first.verified, ['trusted', 'trusted', 'trusted']);
  assert.deepEqual(first.invalid, ['invalid', 'invalid']);
  assert.equal(first.unknown, 'unknown');
  assert.equal(first.leaked, false);
  process.env.OMI_TSA_REQUIRED = 'true';
  await assert.rejects(page.evaluate(() => globalThis.fixture.sign()), /trusted RFC 3161 timestamp/);
  localTsa(t, dssReport);
  process.env.OMI_QES_DSS_URL = 'https://validator.example.test/';
  await manageIssuer({ action: 'rotate', keyId: first.issuer });
  await assert.rejects(manageIssuer({ action: 'rotate', keyId: first.issuer }));
  assert.deepEqual(await page.evaluate(async () => {
    const f = globalThis.fixture;
    f.second = await f.sign();
    const { timestampDigest } = await import('/src/services/publicationSignatureVerification.ts');
    const { valid } = await f.service.requestJson('/api/signatures/timestamp/verify', {
      method: 'POST', body: JSON.stringify({ response: f.second.timestamp.response, digest: await timestampDigest(f.second) }),
    });
    const removed = structuredClone(f.second);
    delete removed.timestamp;
    await f.service.registerAuthorSigningCredential(f.password, f.id);
    return [await f.inspect(), await f.inspect(f.second), valid, await f.inspect(removed), await f.sign().then(() => true, () => false)];
  }), ['trusted', 'trusted', true, 'invalid', false]);
  const receipt = await page.evaluate(async () => {
    const f = globalThis.fixture;
    f.preserve = await import('/src/services/signaturePreservation.ts');
    return f.preserve.signingReceipt(f.second);
  });
  const sign = testSigner(t);
  const cades = sign(receipt);
  assert.deepEqual(await page.evaluate(async encoded => {
    const f = globalThis.fixture;
    const { updateEvidence, verifyArchive, verifyQualified } = f.preserve;
    const { decodeBase64Url } = await import('/src/services/publicationSignatureVerification.ts');
    const blob = new Blob([decodeBase64Url(encoded)]);
    const attached = await updateEvidence(f.second, 'attach', blob);
    const archived = await updateEvidence(attached, 'renew');
    const renewed = await updateEvidence(archived, 'renew');
    const stale = await updateEvidence(archived, 'renew').then(() => true, () => false);
    const recovered = await updateEvidence(f.second, 'load');
    const changed = structuredClone(f.second);
    changed.payload.manuscriptId = 'different';
    const mismatch = await updateEvidence(changed, 'load').then(() => true, () => false);
    const { serializeOmiJson } = await import('/src/services/exportOmi.ts');
    const { parseOmiJson } = await import('/src/services/omiPortableFormat.ts');
    const { buildOmiContainer } = await import('/src/services/omiContainer.ts');
    const { inspectOmiContainer } = await import('/src/services/omiContainerImport.ts');
    const signed = { ...f.manuscript, publicationSignatures: [renewed] };
    const copy = parseOmiJson(serializeOmiJson(signed));
    const native = await inspectOmiContainer((await buildOmiContainer(signed)).bytes);
    const imported = native.manuscript.publicationSignatures[0];
    const report = await verifyArchive(imported);
    f.renewed = renewed;
    return [
      (await verifyQualified(copy.publicationSignatures[0])).qualification,
      report.times.length, report.coversCades, await f.inspect(imported, native.manuscript),
      (await verifyArchive(recovered)).times.length, stale, mismatch,
    ];
  }, cades), ['QESig', 2, true, 'trusted', 2, false, false]);
  await page.evaluate(async () => {
    const { showEvidence } = await import('/tests/signature-preservation-harness.tsx');
    await showEvidence(globalThis.fixture.renewed);
  });
  page.setDefaultTimeout(10000);
  await page.locator('summary').click();
  await page.getByText('Különálló aláírás csatolva', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Archív lánc ellenőrzése' }).click();
  await page.getByText('Az archív időbélyeg a külső aláírást is lefedi.').waitFor();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Minősítés ellenőrzése a DSS-sel' }).click();
  await page.getByText('A DSS minősített aláírást igazolt', { exact: false }).waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: 'Aláírandó igazolás letöltése' }).click(),
  ]);
  assert.equal(await readFile(await download.path(), 'utf8'), receipt);
  await manageIssuer({ action: 'revoke', keyId: first.issuer });
  assert.deepEqual(await page.evaluate(async () => {
    const f = globalThis.fixture;
    const before = [await f.inspect(), await f.inspect(f.second)];
    await f.service.revokeSigningCredential(f.id);
    const blocked = await f.preserve.updateEvidence(f.renewed, 'renew').then(() => false, () => true);
    return [...before, await f.inspect(f.second), blocked];
  }), ['revoked', 'trusted', 'revoked', true]);
  assert.equal((await sql.query('SELECT count(*) FROM publication_signature_evidence')).rows[0].count, '2');
});
