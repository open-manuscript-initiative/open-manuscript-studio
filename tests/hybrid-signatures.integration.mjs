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
// Chromium's CTAP2 implementation and the migrations are the real SQL.
test('WebAuthn + ML-DSA-65 signing, portability, rotation and revocation', async t => {
  assert.ok(process.env.OMI_TEST_SIGNATURE_DATABASE_URL, 'Set OMI_TEST_SIGNATURE_DATABASE_URL to a disposable database');
  const db = new URL(process.env.OMI_TEST_SIGNATURE_DATABASE_URL);
  const schema = 'signatures_' + randomBytes(10).toString('hex');
  const userId = randomUUID();
  let authenticatedUser = userId;
  let accountActive = true;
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
    '20261231210000_hybrid_publication_signatures', '20261231225000_signature_preservation',
    '20261231233500_archive_renewal_schedule', '20270101013000_publication_signature_lifecycle']) {
    await sql.query(await readFile(new URL('../server/prisma/migrations/' + migration + '/migration.sql', import.meta.url), 'utf8'));
  }
  // Exercise the Prisma adapter's handling of non-UTC PostgreSQL sessions even on UTC runners.
  db.searchParams.set('options', '-c search_path=' + schema + ' -c TimeZone=Europe/Budapest');
  process.env.DATABASE_URL = db.href;
  delete process.env.OMI_ARCHIVE_AUTO_RENEW;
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
    DEPLOYMENT_MODE: 'institutional', FRONTEND_ORIGIN: origin, INTEGRATION_MASTER_KEY: randomBytes(32).toString('hex'),
  } } });
  mock.module(dist('services/authService'), { namedExports: { getUserIdForSession: async () => authenticatedUser } });
  mock.module(dist('lib/identityPrisma'), { namedExports: { identityPrisma: {
    userIdentity: { findFirst: async ({ where }) => where.user?.status === 'ACTIVE' && !accountActive ? null : ({ issuer: 'https://orcid.org', subject: '0000-0002-1825-0097', displayName: 'Ada Test' }) },
    user: { findUnique: async () => null },
  } } });
  const { authorSignatureRouter } = await import(dist('routes/authorSignatureRoutes'));
  const { manageIssuer } = await import(dist('signatures/publicationSignatureCrypto'));
  const { prisma } = await import(dist('lib/prisma'));
  t.after(() => prisma.$disconnect());
  // Two independent test clients. Keep the production rate limits intact.
  let clientAddress = '192.0.2.1';
  const app = express().set('trust proxy', 'loopback').use((request, _response, next) => {
    request.headers['x-forwarded-for'] = clientAddress;
    next();
  }).use(express.json({ limit: '1mb' })).use(['/api/v1', '/api'], authorSignatureRouter);
  const api = app.listen(0, '127.0.0.1');
  await once(api, 'listening');
  t.after(() => api.close());
  const apiBase = 'http://127.0.0.1:' + api.address().port;
  for (const prefix of ['/api/v1', '/api']) {
    const response = await fetch(apiBase + prefix + '/signatures/evidence/options');
    assert.equal(response.status, 200);
  }
  // Simulate a classical key issued by the previous API during rollout.
  await sql.query(`INSERT INTO signature_issuer_keys
    (id, issuer, key_id, public_key_spki, encrypted_private_key) VALUES ($1, $2, 'previous-api', 'fixture', 'fixture')`,
  [randomUUID(), origin]);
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
  await page.route(origin + '/api/v1/signatures/**', async route => {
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
    const inspect = async (s = signature, m = manuscript) => inspectPublicationSignature(m, s, await service.requestJson('/api/v1/signatures/trust'));
    globalThis.fixture = { initial: signature, inspect, sign, service, id, password, manuscript };
    const { serializeOmiJson } = await import('/src/services/exportOmi.ts');
    const { parseOmiJson } = await import('/src/services/omiPortableFormat.ts');
    const { buildOmiContainer } = await import('/src/services/omiContainer.ts');
    const { inspectOmiContainer } = await import('/src/services/omiContainerImport.ts');
    if (localStorage.getItem('omi.publication-signatures.v1:' + manuscript.id) !== null) throw Error('New signature entered the legacy cache');
    const working = { ...manuscript, publicationSignatures: [signature] };
    const json = serializeOmiJson(working);
    const bytes = (await buildOmiContainer(working)).bytes;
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
  const tsa = localTsa(t, dssReport);
  process.env.OMI_QES_DSS_URL = 'https://validator.example.test/';
  assert.deepEqual((await sql.query(`SELECT active, retired_at IS NOT NULL AS retired FROM signature_issuer_keys
    WHERE key_id = 'previous-api'`)).rows, [{ active: false, retired: true }]);
  await manageIssuer({ action: 'rotate', keyId: first.issuer });
  await assert.rejects(manageIssuer({ action: 'rotate', keyId: first.issuer }));
  assert.deepEqual(await page.evaluate(async () => {
    const f = globalThis.fixture;
    f.second = await f.sign();
    const { timestampDigest } = await import('/src/services/publicationSignatureVerification.ts');
    const { valid } = await f.service.requestJson('/api/v1/signatures/timestamp/verify', {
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
  const { renewDueArchives, startArchiveRenewals } = await import(dist('signatures/renewalWorker'));
  const schedule = (action, current = 'renewed') => page.evaluate(async ({ action, current }) => {
    const f = globalThis.fixture;
    return f.preserve.renewalSchedule(f[current], action);
  }, { action, current });
  assert.equal(startArchiveRenewals(), undefined);
  assert.equal((await schedule('status')).enabled, false);
  await assert.rejects(schedule('enable'));
  process.env.OMI_ARCHIVE_AUTO_RENEW = 'true';
  await assert.rejects(schedule('enable', 'second')); // stale file
  authenticatedUser = randomUUID();
  await assert.rejects(schedule('status'));
  await assert.rejects(schedule('enable'));
  authenticatedUser = userId;
  const stop = startArchiveRenewals();
  await stop();
  await page.evaluate(async () => {
    const { showManuscript } = await import('/tests/signature-preservation-harness.tsx');
    const f = globalThis.fixture;
    f.current = showManuscript({ ...f.manuscript, publicationSignatures: [f.renewed] });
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
  const beforeRenewals = tsa.requests;
  const enable = page.getByRole('button', { name: 'Automatikus megújítás bekapcsolása' });
  page.once('dialog', dialog => dialog.accept());
  await enable.click();
  await page.getByText('Következő automatikus kérés', { exact: false }).waitFor();
  assert.equal(tsa.requests, beforeRenewals);
  assert.ok((await schedule('status')).expiresAt);
  // A transient failure must leave the saved chain intact and defer retries.
  tsa.once(() => new Response(null, { status: 503 }));
  assert.deepEqual(await renewDueArchives(), { renewed: 0, attention: 1 });
  const retry = await schedule('status');
  assert.equal(retry.issue, 'retry');
  assert.ok(Date.parse(retry.nextAt) > Date.now() + 55 * 60000);
  assert.equal((await renewDueArchives()).renewed, 0);
  assert.equal(tsa.requests, beforeRenewals + 1);
  // Advance only this isolated fixture's next attempt. Concurrent workers
  // must claim it once. The replacement certificate expires in two days.
  await sql.query('UPDATE publication_signature_evidence SET renew_next_at = now() WHERE auto_renew');
  const results = await Promise.all([renewDueArchives(), renewDueArchives()]);
  assert.equal(results[0].renewed + results[1].renewed, 1);
  assert.equal(tsa.requests, beforeRenewals + 2);
  assert.equal((await renewDueArchives()).renewed, 0);
  const updated = await schedule('status');
  assert.equal(updated.issue, 'short');
  assert.equal(updated.newer, true);
  assert.equal(updated.nextAt, null);
  assert.ok(updated.lastRenewedAt);
  await page.getByRole('button', { name: 'Megújítási állapot frissítése' }).click();
  await page.getByText('Az új tanúsítvány is hamar lejár.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Automatikus megújítás leállítása' }).click();
  await page.getByText('Automatikus megújítás bekapcsolva').waitFor({ state: 'hidden' });
  assert.equal((await schedule('status')).enabled, false);
  assert.deepEqual(await page.evaluate(async () => {
    const f = globalThis.fixture;
    f.renewed = await f.preserve.updateEvidence(f.renewed, 'load');
    const report = await f.preserve.verifyArchive(f.renewed);
    return [report.times.length, report.coversCades, await f.inspect(f.renewed)];
  }), [3, true, 'trusted']);
  await schedule('enable');
  // Opting out during external I/O invalidates the response.
  tsa.once(async () => { await schedule('disable'); });
  assert.deepEqual(await renewDueArchives(), { renewed: 0, attention: 0 });
  assert.equal((await schedule('status')).newer, false);
  assert.equal((await schedule('status')).enabled, false);
  await schedule('enable');
  // A new TSA signer with a longer lifetime restores normal yearly
  // scheduling. An overlapping manual renewal cannot dispatch a second request.
  tsa.rotateSigner(730);
  const beforeRotation = tsa.requests;
  tsa.once(async () => {
    await assert.rejects(page.evaluate(() => {
      const f = globalThis.fixture;
      return f.preserve.updateEvidence(f.renewed, 'renew');
    }));
  });
  assert.deepEqual(await renewDueArchives(), { renewed: 1, attention: 0 });
  assert.equal(tsa.requests, beforeRotation + 1);
  const annual = await schedule('status');
  assert.equal(annual.issue, null);
  const [instants] = (await sql.query(
    'SELECT renew_next_at, renew_expires_at, renewed_auto_at FROM publication_signature_evidence WHERE auto_renew',
  )).rows;
  assert.equal(annual.nextAt, instants.renew_next_at.toISOString());
  assert.equal(annual.expiresAt, instants.renew_expires_at.toISOString());
  assert.equal(annual.lastRenewedAt, instants.renewed_auto_at.toISOString());
  assert.ok(Math.abs(Date.parse(annual.nextAt) - Date.now() - 365 * 86400000) < 60000);
  assert.equal((await renewDueArchives()).renewed, 0);
  await checkArchiveTransfer({ page, browser, api, origin });
  assert.equal(tsa.requests, beforeRotation + 1);
  const { exercisePublicationLifecycle } = await import('./publication-lifecycle-fixture.mjs');
  clientAddress = '192.0.2.2';
  await exercisePublicationLifecycle({ dist, page, sql, tsa, schedule, renewDueArchives, userId });
  clientAddress = '192.0.2.1';
  const requestsBeforeRevocation = tsa.requests;
  await sql.query('UPDATE publication_signature_evidence SET renew_next_at = now() WHERE auto_renew');
  accountActive = false;
  assert.deepEqual(await renewDueArchives(), { renewed: 0, attention: 1 });
  accountActive = true;
  assert.equal((await schedule('status')).issue, 'authorization');
  assert.equal(tsa.requests, requestsBeforeRevocation);
  await schedule('disable');
  await schedule('enable');
  await sql.query('UPDATE publication_signature_evidence SET renew_next_at = now() WHERE auto_renew');
  process.env.OMI_ARCHIVE_AUTO_RENEW = 'false';
  assert.equal((await renewDueArchives()).renewed, 0);
  assert.equal((await schedule('status')).available, false);
  process.env.OMI_ARCHIVE_AUTO_RENEW = 'true';
  await manageIssuer({ action: 'revoke', keyId: first.issuer });
  assert.deepEqual(await page.evaluate(async () => {
    const f = globalThis.fixture;
    const before = [await f.inspect(), await f.inspect(f.second)];
    await f.service.revokeSigningCredential(f.id);
    const blocked = await f.preserve.updateEvidence(f.renewed, 'renew').then(() => false, () => true);
    return [...before, await f.inspect(f.second), blocked];
  }), ['revoked', 'trusted', 'revoked', true]);
  assert.deepEqual(await renewDueArchives(), { renewed: 0, attention: 1 });
  assert.equal(tsa.requests, requestsBeforeRevocation);
  assert.equal((await schedule('status')).issue, 'authorization');
  assert.equal((await schedule('disable')).enabled, false);
  assert.equal((await sql.query('SELECT count(*) FROM publication_signature_evidence')).rows[0].count, '2');
});

async function checkArchiveTransfer({ page, browser, api, origin }) {
  // The issuer's copy still has two timestamps. The worker has added two.
  const older = await page.evaluate(() => globalThis.fixture.current());
  assert.equal(older.publicationSignatures[0].archive.length, 2);
  await page.getByRole('button', { name: 'Újabb bizonyítékok lekérése' }).click();
  await page.getByText('Az aláírás fájlba írásához', { exact: false }).waitFor();
  const updated = await page.evaluate(() => {
    const f = globalThis.fixture;
    f.renewed = f.current().publicationSignatures[0];
    return f.renewed;
  });
  assert.equal(updated.archive.length, 4);
  const summary = page.locator('summary');
  await summary.waitFor();
  if (!await summary.evaluate(el => el.parentElement.open)) await summary.click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Időbélyeg-frissítés ellenőrzése és mentése' }).click(),
  ]);
  assert.match(download.suggestedFilename(), /^[0-9a-f]{16}\.omi-archive\.json$/);
  const buffer = await readFile(await download.path());
  const data = JSON.parse(buffer);
  assert.deepEqual(Object.keys(data).sort(), ['chain', 'model', 'target', 'version']);
  assert.deepEqual(data.chain, updated.archive);
  assert.ok(!buffer.toString().includes(updated.qualifiedCades));

  // A separate browser context gets no credentials or access to the owner's
  // database entry. Only the pre-existing copy and the update file cross over.
  const reader = await browser.newPage();
  reader.setDefaultTimeout(10000);
  const operations = [];
  await reader.route(origin + '/fixture', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await reader.route(origin + '/api/v1/signatures/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'POST') operations.push(path);
    const response = await route.fetch({ url: 'http://127.0.0.1:' + api.address().port + path });
    await route.fulfill({ response });
  });
  await reader.goto(origin + '/fixture');
  await reader.evaluate(async manuscript => {
    const { showManuscript } = await import('/tests/signature-preservation-harness.tsx');
    globalThis.current = showManuscript(manuscript);
  }, older);
  await reader.locator('summary').click();
  assert.equal(await reader.getByRole('button', { name: 'Újabb bizonyítékok lekérése' }).count(), 0);
  const upload = bytes => reader.getByLabel('Időbélyeg-frissítés ellenőrzése fájlból').setInputFiles({
    name: download.suggestedFilename(), mimeType: 'application/json', buffer: bytes,
  });
  const tampered = structuredClone(data);
  tampered.chain.at(-1).response = tampered.chain.at(-2).response;
  await upload(Buffer.from(JSON.stringify(tampered)));
  await reader.getByText('Az archív művelet nem sikerült', { exact: false }).waitFor();
  const apply = reader.getByRole('button', { name: 'Alkalmazás erre a példányra' });
  assert.equal(await apply.count(), 0);
  await upload(buffer);
  await reader.getByText('Archív időbélyegek 2 → 4', { exact: false }).waitFor();
  await reader.getByRole('button', { name: 'Mégse' }).click();
  assert.deepEqual(await reader.evaluate(() => globalThis.current()), older);
  await upload(buffer);
  await apply.click();
  await reader.getByText('Az aláírás fájlba írásához', { exact: false }).waitFor();
  assert.deepEqual(await reader.evaluate(() => globalThis.current()), { ...older, publicationSignatures: [updated] });
  assert.deepEqual(operations, Array(3).fill('/api/v1/signatures/evidence/archive/verify'));
  assert.deepEqual(await reader.evaluate(async () => {
    const { serializeOmiJson } = await import('/src/services/exportOmi.ts');
    const { parseOmiJson } = await import('/src/services/omiPortableFormat.ts');
    const { buildOmiContainer } = await import('/src/services/omiContainer.ts');
    const { inspectOmiContainer } = await import('/src/services/omiContainerImport.ts');
    const { verifyArchive } = await import('/src/services/signaturePreservation.ts');
    const { inspectPublicationSignature } = await import('/src/services/publicationSignatureVerification.ts');
    const { requestJson } = await import('/src/services/authorSignatureApi.ts');
    const doc = globalThis.current();
    const json = parseOmiJson(serializeOmiJson(doc));
    const native = await inspectOmiContainer((await buildOmiContainer(doc)).bytes);
    const saved = native.manuscript.publicationSignatures[0];
    return [json.publicationSignatures[0].archive.length, (await verifyArchive(saved)).times.length,
      await inspectPublicationSignature(native.manuscript, saved, await requestJson('/api/v1/signatures/trust'))];
  }), [4, 4, 'trusted']);
  await reader.close();
}
