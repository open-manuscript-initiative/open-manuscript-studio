import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { randomUUID } from 'node:crypto';

// Called from the real PostgreSQL, Chromium and WebAuthn integration test.
// Only the two external PKP workflow observations and TSA are local fixtures.
export async function exercisePublicationLifecycle({ dist, page, sql, tsa, schedule, renewDueArchives, userId }) {
  let provider = 'ojs';
  const baseUrl = 'https://journal.example.test/ojs';
  const previous = { ...process.env };
  process.env.NODE_ENV = 'test';
  process.env.INTEGRATION_TEST_ALLOWED_HOSTS = 'journal.example.test';
  mock.module(dist('repositories/editorialConnectorRepository'), { namedExports: {
    findEditorialConnection: async () => ({ provider, baseUrl }),
  } });
  const credential = async () => ({ apiKey: 'fixture' });
  mock.module(dist('services/personalPublishingCredentialService'), { namedExports: {
    resolvePersonalOjsCredential: credential, resolvePersonalOmpCredential: credential,
  } });
  mock.module(dist('cloud/security/connectionPinnedHttp'), { namedExports: {
    fetchPinnedPublicUrl: async (url, init) => {
      assert.equal(init.method, 'GET');
      assert.equal(init.headers.get('authorization'), 'Bearer fixture');
      if (url.href === baseUrl + '/api/v1/omi-integration')
        return Response.json({ protocol: 'omi-integration/1', profile: 'omi-integration/1/' + provider,
          capabilities: ['editor.workflow.read'] });
      assert.equal(url.href, baseUrl + '/api/v1/omi-integration/workflow-status?submissionId=31');
      return Response.json({ ...snapshot, protocol: 'omi-' + provider + '-workflow/1', authority: provider.toUpperCase(),
        stage: 'production', stageId: 5, lastModified: null, editorialDecisionsWritable: false,
        metadata: { ...snapshot.metadata, subtitle: [], abstract: [], copyrightHolder: null, copyrightYear: null,
          licenseUrl: null, pages: null, issueId: 1, seriesId: null, seriesPosition: null, workType: null } });
    },
  } });
  const { registerTarget, unbindTarget, inspectTarget, publicationFacts, checkPublications, acknowledgeDeposit, startPublicationChecks } =
    await import(dist('signatures/publicationLifecycle'));
  delete process.env.OMI_PUBLICATION_CHECKS;
  delete process.env.OMI_INSTITUTIONAL_RENEWAL;
  assert.equal(startPublicationChecks(), undefined);
  const initialStatus = () => schedule('status', 'initial');
  assert.equal((await initialStatus()).phase, 'signed');
  await assert.rejects(schedule('institutional', 'initial'));
  const requests = tsa.requests;
  const query = () => page.evaluate(async () => {
    const f = globalThis.fixture;
    return [...new Uint8Array(await (await f.preserve.personalQuery(f.initial)).arrayBuffer())];
  });
  const reply = bytes => page.evaluate(async response => {
    const f = globalThis.fixture;
    f.initial = await f.preserve.updateEvidence(f.initial, 'external', new Blob([new Uint8Array(response)]));
  }, bytes);
  const url = process.env.OMI_TSA_URL;
  delete process.env.OMI_TSA_REQUIRED;
  delete process.env.OMI_TSA_URL;
  const stale = tsa.respond(await query());
  const current = tsa.respond(await query());
  await assert.rejects(reply(stale)); // same imprint, superseded nonce
  await reply(current);
  await assert.rejects(reply(current));
  assert.equal(tsa.requests, requests);
  process.env.OMI_ARCHIVE_TSA_URL = url;
  assert.equal((await import(dist('signatures/timestamp'))).timestampRequired(), false);
  const reference = await page.evaluate(async () => {
    const { publicationReference } = await import('/src/services/publicationReceipt.ts');
    return publicationReference(globalThis.fixture.initial);
  });
  const target = { reference, provider: 'ojs', operatorId: userId, connectionId: randomUUID(),
    baseUrl: 'https://journal.example.test/ojs', submissionId: 31, publicationId: 51,
    publicUrl: 'https://journal.example.test/ojs/article/31', authors: [{ name: 'Ada Test', orcid: '0000-0002-1825-0097' }],
    locale: 'hu', doi: '10.1234/fixture', ark: 'ark:/12345/fixture', artifacts: { pdf: 'ac'.repeat(32) } };
  const snapshot = { authority: 'OJS', submissionId: 31, publicationId: 51, submissionStatus: 3, publicationStatus: 3,
    metadata: { datePublished: '2026-12-01', title: { hu: 'Próba' } }, stateToken: 'bc'.repeat(32) };
  await assert.rejects(registerTarget({ ...target, authors: [{ name: 'Other' }] }));
  await assert.rejects(registerTarget({ ...target, reference: { ...reference, signingReceiptDigest: 'ca'.repeat(32) } }));
  await registerTarget(target);
  await unbindTarget(target);
  assert.equal((await initialStatus()).phase, 'signed');
  await registerTarget(target);
  await registerTarget(target);
  await assert.rejects(inspectTarget({ ...target, baseUrl: 'https://journal.example.test/other' }));
  provider = 'omp';
  const book = { ...target, provider: 'omp' };
  assert.equal(publicationFacts(book, await inspectTarget(book)).authority, 'OMP');
  provider = 'ojs';
  await assert.rejects(registerTarget({ ...target, publicationId: 92 }));
  assert.equal((await initialStatus()).phase, 'pending');
  assert.throws(() => publicationFacts(target, { ...snapshot, authority: 'OMP' }));
  assert.throws(() => publicationFacts(target, { ...snapshot, publicationId: 52 }));
  assert.equal(publicationFacts(target, { ...snapshot, metadata: { ...snapshot.metadata, datePublished: '2999-01-01' } }), undefined);
  assert.equal(publicationFacts({ ...target, provider: 'omp' }, { ...snapshot, authority: 'OMP' }).authority, 'OMP');
  await schedule('enable', 'initial');
  assert.deepEqual(await checkPublications(async () => ({ ...snapshot, publicationStatus: 5 })), { published: 0, failed: 0 });
  assert.equal((await initialStatus()).enabled, true);
  await sql.query('UPDATE publication_signature_evidence SET publication_check_at = now(), renew_next_at = now() WHERE id = $1', [reference.signatureId]);
  let observed;
  tsa.once(async () => { observed = await checkPublications(); });
  assert.deepEqual(await renewDueArchives(), { renewed: 0, attention: 0 });
  assert.deepEqual(observed, { published: 1, failed: 0 });
  await assert.rejects(unbindTarget(target));
  assert.equal((await initialStatus()).phase, 'published');
  assert.equal((await initialStatus()).enabled, false);
  assert.equal((await initialStatus()).newer, false);
  await assert.rejects(schedule('enable', 'initial'));
  await assert.rejects(page.evaluate(() => {
    const f = globalThis.fixture;
    return f.preserve.updateEvidence(f.initial, 'renew');
  }));
  assert.equal(tsa.requests, requests + 1);
  const ack = { service: 'Test archive', accession: 'demo-17', acceptedAt: new Date().toISOString(), artifactDigest: target.artifacts.pdf };
  await assert.rejects(acknowledgeDeposit(reference.signatureId, { ...ack, artifactDigest: '00'.repeat(32) }));
  await acknowledgeDeposit(reference.signatureId, ack);
  await acknowledgeDeposit(reference.signatureId, ack);
  await assert.rejects(acknowledgeDeposit(reference.signatureId, { ...ack, accession: 'replacement' }));
  assert.equal((await initialStatus()).phase, 'archived');
  const results = await page.evaluate(async () => {
    const f = globalThis.fixture;
    const { verifiedReceipt, exportPublicationReceipt } = await import('/src/services/publicationReceipt.ts');
    const { buildOmiContainer } = await import('/src/services/omiContainer.ts');
    const { inspectOmiContainer } = await import('/src/services/omiContainerImport.ts');
    const updated = await f.preserve.updateEvidence(f.initial, 'load');
    const doc = { ...f.manuscript, publicationSignatures: [updated] };
    const copy = (await inspectOmiContainer((await buildOmiContainer(doc)).bytes)).manuscript;
    const author = copy.publicationSignatures[0];
    const receipt = await verifiedReceipt(author, author.publicationReceipt);
    const proof = JSON.parse(await (await exportPublicationReceipt(author)).text());
    const changed = structuredClone(receipt);
    changed.payload.publisher.doi = '10.1234/other';
    const blocked = async (item, value) => verifiedReceipt(item, value).then(() => false, () => true);
    return [await f.inspect(author, copy), receipt.payload.archive.accession, proof.author.archive.length,
      await blocked(author, changed), await blocked(f.second, receipt),
      await blocked(author, { ...receipt, pqSignature: '' }), !JSON.stringify(proof).includes('connectionId')];
  });
  assert.deepEqual(results, ['trusted', 'demo-17', 1, true, true, true, true]);
  process.env.OMI_INSTITUTIONAL_RENEWAL = 'true';
  assert.equal((await schedule('institutional', 'initial')).institutional, true);
  await sql.query('UPDATE publication_signature_evidence SET renew_next_at = now() WHERE id = $1', [reference.signatureId]);
  delete process.env.OMI_INSTITUTIONAL_RENEWAL;
  assert.equal((await renewDueArchives()).renewed, 0);
  assert.equal(tsa.requests, requests + 1);
  process.env.OMI_INSTITUTIONAL_RENEWAL = 'true';
  assert.equal((await renewDueArchives()).renewed, 1);
  assert.equal(tsa.requests, requests + 2);
  assert.equal((await schedule('disable', 'initial')).institutional, false);
  delete process.env.OMI_INSTITUTIONAL_RENEWAL;
  delete process.env.OMI_ARCHIVE_TSA_URL;
  process.env = previous;
}
