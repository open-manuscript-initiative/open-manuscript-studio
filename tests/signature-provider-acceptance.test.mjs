import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { signatureAcceptance } from '../server/src/signatures/providerAcceptance.ts';
import { signingDocument } from '../server/src/signatures/qualified.ts';
import { dssReport, testSigner } from './cades-fixture.mjs';
import { localTsa } from './rfc3161-fixture.mjs';

function isolate(t) {
  const env = process.env;
  process.env = { PATH: env.PATH };
  const dir = mkdtempSync(join(tmpdir(), 'omi-acceptance-'));
  t.after(() => {
    process.env = env;
    rmSync(dir, { force: true, recursive: true });
  });
  return dir;
}

async function run(code, ...args) {
  const result = await signatureAcceptance(args);
  assert.equal(result.code, code, result.output);
  return JSON.parse(result.output);
}

test('operator checks are offline and distinguish disabled, incomplete and malformed settings', async t => {
  const dir = isolate(t);
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected request'); });
  const initial = await run(0);
  assert.equal(initial.status, 'configuration-only');
  assert.equal(initial.timestamp.required, false);
  assert.equal(initial.qualified.validator, false);
  assert.deepEqual((await run(1, 'check', 'tsa')).issues, ['OMI_TSA_URL', 'OMI_TSA_CA_FILE']);
  assert.deepEqual((await run(1, 'check', 'qes')).issues, ['OMI_QES_DSS_URL']);
  process.env.OMI_TSA_REQUIRED = 'true';
  process.env.OMI_ARCHIVE_AUTO_RENEW = 'yes';
  process.env.OMI_TSA_URL = 'http://tsa.example.test';
  process.env.OMI_TSA_CA_FILE = join(dir, 'private-path');
  writeFileSync(process.env.OMI_TSA_CA_FILE, '-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----\n');
  process.env.OMI_QES_PORTAL_URL = 'https://user:secret@sign.example.test';
  process.env.OMI_QES_DSS_URL = 'https://dss.example.test?secret';
  const blocked = await run(1, 'check');
  assert.deepEqual(blocked.issues, ['OMI_ARCHIVE_AUTO_RENEW', 'OMI_TSA_URL', 'OMI_TSA_CA_FILE',
    'OMI_QES_PORTAL_URL', 'OMI_QES_DSS_URL']);
  assert.doesNotMatch(JSON.stringify(blocked), /private-path|\.example|secret|fixture/);
  assert.equal((await run(1, 'tsa', '--allow-two-requests')).status, 'blocked');
  assert.equal((await run(1, 'qes', '--allow-validation', 'a', 'b')).status, 'blocked');
  assert.equal(fetch.mock.callCount(), 0);
});

test('the TSA probe requires consent, verifies a renewal and reports a short certificate separately', async t => {
  isolate(t);
  const tsa = localTsa(t);
  const check = await run(0, 'check', 'tsa');
  assert.equal(check.timestamp.activeCas, 1);
  assert.equal(check.status, 'configuration-only');
  for (const args of [['tsa'], ['tsa', '--allow-validation'], ['tsa', '--allow-two-requests', 'extra']])
    await run(2, ...args);
  assert.equal(tsa.requests, 0);
  const short = await run(1, 'tsa', '--allow-two-requests');
  assert.equal(short.issue, 'short');
  assert.equal(short.nextAt, null);
  assert.equal(tsa.requests, 2);
  tsa.rotateSigner(730);
  const pass = await run(0, 'tsa', '--allow-two-requests');
  assert.equal(pass.status, 'passed');
  assert.ok(Date.parse(pass.originalTime) <= Date.parse(pass.renewalTime));
  assert.ok(Date.parse(pass.nextAt) < Date.parse(pass.signerExpiresAt));
  assert.equal(tsa.requests, 4);
  tsa.changeAuthority();
  assert.equal((await run(1, 'tsa', '--allow-two-requests')).stage, 'original');
  assert.equal(tsa.requests, 5);
});

test('only a synthetic receipt and its exact detached signature can reach the explicitly selected validator', async t => {
  const dir = isolate(t);
  const sign = testSigner(t);
  const receiptPath = join(dir, 'private-test.txt');
  const signaturePath = join(dir, 'private-test.p7s');
  process.env.OMI_QES_DSS_URL = 'https://validator.example.test/private-path';
  const args = ['qes', '--allow-validation', receiptPath, signaturePath];
  let level = 'QESIG';
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent.push({ url: url.href, ...JSON.parse(init.body) });
    return dssReport(level);
  });
  const receipt = (await signatureAcceptance(['receipt'])).output;
  assert.notEqual(receipt, (await signatureAcceptance(['receipt'])).output);
  const signature = Buffer.from(sign(receipt), 'base64url');
  writeFileSync(signaturePath, signature);
  await run(2, 'qes', receiptPath, signaturePath);
  await run(2, ...args, 'extra');
  await run(2, 'receipt', 'extra');
  const ordinary = signingDocument({ digest: '23'.repeat(32), revisionDigest: 'a1'.repeat(32) });
  for (const input of [ordinary, receipt + ' ', receipt.replaceAll('\n', '\r\n'), Buffer.alloc(513)]) {
    writeFileSync(receiptPath, input);
    assert.equal((await run(1, ...args)).stage, 'receipt');
  }
  writeFileSync(receiptPath, (await signatureAcceptance(['receipt'])).output);
  assert.equal((await run(1, ...args)).stage, 'binding');
  writeFileSync(receiptPath, receipt);
  writeFileSync(signaturePath, Buffer.alloc(98305));
  assert.equal((await run(1, ...args)).stage, 'signature-file');
  writeFileSync(signaturePath, signature);
  assert.equal(sent.length, 0);
  const accepted = await run(0, ...args);
  assert.equal(accepted.qualification, 'QESig');
  assert.equal(accepted.receiptSha256, createHash('sha256').update(receipt).digest('hex'));
  assert.doesNotMatch(JSON.stringify(accepted), /private|Fixture signer|certificate|example\.test/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, process.env.OMI_QES_DSS_URL);
  assert.equal(Buffer.from(sent[0].originalDocuments[0].bytes, 'base64').toString(), receipt);
  assert.deepEqual(Buffer.from(sent[0].signedDocument.bytes, 'base64'), signature);
  level = 'INDETERMINATE';
  assert.equal((await run(1, ...args)).stage, 'validation');
  assert.equal(sent.length, 2);
});

test('archive-only TSA leaves initial signatures free and rejects ambiguous or unapproved settings', async t => {
  isolate(t);
  const tsa = localTsa(t);
  const { issueTimestamp } = await import('../server/src/signatures/timestamp.ts');
  process.env.OMI_ARCHIVE_TSA_URL = process.env.OMI_TSA_URL;
  assert.deepEqual((await run(1, 'check')).issues, ['OMI_ARCHIVE_TSA_URL']);
  delete process.env.OMI_TSA_URL;
  const offline = await run(0, 'check', 'tsa');
  assert.equal(offline.timestamp.required, false);
  assert.equal(offline.timestamp.archiveOnly, true);
  assert.equal(await issueTimestamp('ab'.repeat(32)), undefined);
  assert.equal(tsa.requests, 0);
  process.env.OMI_INSTITUTIONAL_RENEWAL = 'true';
  assert.deepEqual((await run(1, 'check')).issues, ['OMI_INSTITUTIONAL_RENEWAL']);
  assert.equal(tsa.requests, 0);
  process.env.DEPLOYMENT_MODE = 'institutional';
  process.env.OMI_ARCHIVE_AUTO_RENEW = 'true';
  tsa.rotateSigner(730);
  assert.equal((await run(0, 'tsa', '--allow-two-requests')).status, 'passed');
  assert.equal(tsa.requests, 2);
});
