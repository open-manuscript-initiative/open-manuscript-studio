import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdtemp, writeFile, rm, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { withWorkstationCancellation } from '../security/workstationCancellation.js';
import { withWorkstationWorkspace } from '../security/workstationWorkspace.js';
import { executePressValidationConnection, parsePressValidationConnectionRequest, validatePressValidationConnectionReport } from './pressValidationConnection.js';

const digest = 'a'.repeat(64), sampleDigest = 'b'.repeat(64);
const profile = { standard: 'pdfx-4', sha256: digest, sampleConfigured: true };
const engine = { name: 'Synthetic validator', version: '1.0' };
const adapter = { protocol: 'omi-press-validator-adapter/1', action: 'inspect', status: 'available', engine, profiles: [profile] };
const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
const inspect = { action: 'inspect' as const };
const sampleRequest = { action: 'test' as const, standard: 'pdfx-4' as const };

function environment(t: TestContext, values: Record<string, string | undefined>) {
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  const apply = (input: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  };
  apply(values);
  t.after(() => apply(previous));
}

/** Real subprocess tests with a synthetic adapter, not vendor qualification. */
async function installAdapter(t: TestContext, body: string) {
  const directory = await mkdtemp(join(tmpdir(), 'omi-connection-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const executable = join(directory, 'adapter.mjs');
  const trace = join(directory, 'trace.json');
  await writeFile(executable, `#!${process.execPath}\nimport * as fs from 'node:fs';\n`
    + `const target=process.argv.at(-1); const trace=${JSON.stringify(trace)};\n`
    + `fs.writeFileSync(trace, JSON.stringify({cwd:process.cwd(),target,args:process.argv.slice(2)}));\n`
    + body, { mode: 0o700 });
  environment(t, { PRINT_PDFX_VALIDATOR_BIN: executable, PRINT_PDFX_VALIDATION_POLICY: 'required' });
  return { executable, trace, directory };
}

test('connection selectors exclude document data, URLs, paths and unknown fields', () => {
  assert.deepEqual(parsePressValidationConnectionRequest(encode(inspect)), inspect);
  assert.deepEqual(parsePressValidationConnectionRequest(encode(sampleRequest)), sampleRequest);
  for (const request of [{}, [], { action: 'inspect', standard: 'pdfx-4' }, { action: 'test' },
    { action: 'test', standard: 'pdfx-4p' }, { action: 'test', standard: 'pdfx-4', pdf: 'bytes' },
    { action: 'inspect', executable: '/bin/tool' }, { action: 'inspect', url: 'https://other.invalid' },
    { action: 'inspect', secret: 'private' }]) {
    assert.throws(() => parsePressValidationConnectionRequest(encode(request)));
  }
  assert.throws(() => parsePressValidationConnectionRequest(Buffer.alloc(1025, 32)));
  assert.throws(() => parsePressValidationConnectionRequest(Buffer.alloc(0)));
});

test('missing adapter and invalid policies give bounded truthful state', async t => {
  for (const policy of ['optional', 'required']) {
    await t.test(policy, async child => {
      environment(child, { PRINT_PDFX_VALIDATOR_BIN: undefined, PRINT_PDFX_VALIDATION_POLICY: policy });
      const report = JSON.parse((await executePressValidationConnection(encode(sampleRequest))).toString());
      assert.equal(report.status, 'not-configured'); assert.equal(report.policy, policy);
      assert.equal(report.action, 'test'); assert.equal(report.standard, 'pdfx-4');
      assert.deepEqual(report.profiles, []); assert.equal(report.engine, undefined); assert.equal(report.sample, undefined);
    });
  }
  for (const [policy, executable] of [['disable', '/bin/false'], ['required', 'relative'], ['optional', '']]) {
    await t.test(`${policy}/${executable}`, async child => {
      environment(child, { PRINT_PDFX_VALIDATOR_BIN: executable, PRINT_PDFX_VALIDATION_POLICY: policy });
      const report = JSON.parse((await executePressValidationConnection(encode(inspect))).toString());
      assert.equal(report.status, 'unavailable');
      assert.equal(report.policy, policy === 'disable' ? 'invalid' : policy);
      assert.deepEqual(report.profiles, []); assert.equal(report.engine, undefined);
    });
  }
});

test('probe invokes actual installed adapter without manuscript or inherited secrets and cleans its stage', async t => {
  const installed = await installAdapter(t,
    `if(process.env.STUDIO_TEST_PRIVATE_SECRET||process.env.PRINT_PDFX_VALIDATOR_BIN)process.exit(9);\n`
    + `fs.writeFileSync(target,${JSON.stringify(JSON.stringify(adapter))});`);
  environment(t, { STUDIO_TEST_PRIVATE_SECRET: 'private-test-value' });
  const report = JSON.parse((await executePressValidationConnection(encode(inspect))).toString());
  assert.equal(report.protocol, 'omi-press-validation-connection/1');
  assert.equal(report.status, 'available'); assert.equal(report.policy, 'required');
  assert.deepEqual(report.engine, engine); assert.deepEqual(report.profiles, [profile]);
  assert.equal(report.sample, undefined); assert.equal(report.standard, undefined);
  assert.match(report.checkedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  const trace = JSON.parse(await readFile(installed.trace, 'utf8'));
  assert.equal(trace.args[0], '--probe'); assert.equal(trace.args.length, 2);
  assert.equal(dirname(trace.target), trace.cwd);
  await assert.rejects(access(trace.cwd));
  assert.ok(!JSON.stringify(report).includes(installed.directory));
  assert.ok(!JSON.stringify(report).includes('private-test-value'));
});

test('sample test binds requested target and reports exact specimen success or execution failure', async t => {
  for (const status of ['passed', 'failed']) {
    await t.test(status, async child => {
      const evidence = { ...adapter, action: 'test', standard: 'pdfx-4', status: `sample-${status}`,
        sample: { standard: 'pdfx-4', sha256: sampleDigest, status } };
      const installed = await installAdapter(child, `fs.writeFileSync(target,${JSON.stringify(JSON.stringify(evidence))});`);
      const report = JSON.parse((await executePressValidationConnection(encode(sampleRequest))).toString());
      assert.equal(report.status, `sample-${status}`); assert.deepEqual(report.sample, evidence.sample);
      const trace = JSON.parse(await readFile(installed.trace, 'utf8'));
      assert.deepEqual(trace.args.slice(0, 2), ['--test', 'pdfx-4']);
      assert.equal(trace.args.length, 3);
      await assert.rejects(access(trace.cwd));
    });
  }
});

test('missing sample remains an available engine without a successful specimen claim', async t => {
  const evidence = { ...adapter, action: 'test', standard: 'pdfx-4', status: 'sample-not-configured',
    profiles: [{ ...profile, sampleConfigured: false }] };
  await installAdapter(t, `fs.writeFileSync(target,${JSON.stringify(JSON.stringify(evidence))});`);
  const report = JSON.parse((await executePressValidationConnection(encode(sampleRequest))).toString());
  assert.equal(report.status, 'sample-not-configured'); assert.deepEqual(report.engine, engine); assert.equal(report.sample, undefined);
});

test('legacy failures, malformed, excessive, symlink and contradictory reports cannot claim availability', async t => {
  const scenarios = [
    `console.error('/private/path license-secret');process.exit(2);`,
    `fs.writeFileSync(target,'not-json');`,
    `fs.writeFileSync(target,' '.repeat(16385));`,
    `fs.symlinkSync(trace,target);`,
    `fs.writeFileSync(target,${JSON.stringify(JSON.stringify({ ...adapter, valid: true }))});`,
    `fs.writeFileSync(target,${JSON.stringify(JSON.stringify({ ...adapter, action: 'test', standard: 'pdfx-4' }))});`,
    `fs.writeFileSync(target,${JSON.stringify(JSON.stringify({ ...adapter, profiles: [] }))});`,
    `fs.writeFileSync(target,${JSON.stringify(JSON.stringify({ ...adapter, profiles: [profile, profile] }))});`,
  ];
  for (let index = 0; index < scenarios.length; index++) {
    await t.test(String(index), async child => {
      const installed = await installAdapter(child, scenarios[index]!);
      const report = JSON.parse((await executePressValidationConnection(encode(inspect))).toString());
      assert.equal(report.status, 'unavailable'); assert.deepEqual(report.profiles, []); assert.equal(report.engine, undefined);
      assert.ok(!JSON.stringify(report).includes('license-secret'));
      const trace = JSON.parse(await readFile(installed.trace, 'utf8'));
      await assert.rejects(access(trace.cwd));
    });
  }
});

test('public response verification binds action, target, policy and actual sample outcome', () => {
  const clean = { ...adapter, protocol: 'omi-press-validation-connection/1', checkedAt: new Date().toISOString(), policy: 'required' };
  assert.equal(validatePressValidationConnectionReport(clean, inspect).status, 'available');
  const samplePassed = { ...clean, action: 'test', standard: 'pdfx-4', status: 'sample-passed',
    sample: { standard: 'pdfx-4', sha256: sampleDigest, status: 'passed' } };
  assert.equal(validatePressValidationConnectionReport(samplePassed, sampleRequest).status, 'sample-passed');
  for (const value of [
    { ...samplePassed, sample: undefined },
    { ...samplePassed, sample: { ...samplePassed.sample, standard: 'pdfx-1a' } },
    { ...samplePassed, sample: { ...samplePassed.sample, status: 'failed' } },
    { ...samplePassed, profiles: [{ ...profile, sampleConfigured: false }] },
    { ...samplePassed, status: 'available' },
    { ...samplePassed, status: 'unavailable' },
    { ...samplePassed, policy: 'invalid' },
    { ...samplePassed, localPath: '/private/sample.pdf' },
    { ...samplePassed, checkedAt: '2026-01-01' },
  ]) assert.throws(() => validatePressValidationConnectionReport(value, sampleRequest));
  assert.throws(() => validatePressValidationConnectionReport(samplePassed, inspect));
  assert.throws(() => validatePressValidationConnectionReport(clean, sampleRequest));
});

test('cancellation drains the actual subprocess, removes owned stages, and does not become an unavailable report', async t => {
  const installed = await installAdapter(t, `await new Promise(r=>setTimeout(r,150));fs.writeFileSync(target,${JSON.stringify(JSON.stringify(adapter))});`);
  const controller = new AbortController();
  const pending = withWorkstationCancellation(controller.signal,
    () => withWorkstationWorkspace(() => executePressValidationConnection(encode(inspect))));
  let started = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { await access(installed.trace); started = true; break; } catch { await delay(10); }
  }
  assert.ok(started, 'synthetic subprocess started');
  controller.abort();
  await assert.rejects(pending, error => error instanceof Error && error.name === 'AbortError');
  const trace = JSON.parse(await readFile(installed.trace, 'utf8'));
  await assert.rejects(access(trace.cwd));
  await assert.rejects(access(dirname(trace.cwd)));
});
