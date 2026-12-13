import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';

import { createExecutionObserver } from '../scripts/lcc-combined/worker.mjs';

test('execution start notification follows actual synchronous delegate entry and confirms only that active invocation', async () => {
  const events = [], order = [];
  let release, called = 0;
  const observer = createExecutionObserver(event => {
    events.push(event);
    if (event.type === 'execution-started') {
      assert.equal(called, 1, 'The real delegate must already have been entered.');
      order.push('entry-notified');
    }
    // IPC completion must not gate entry into the real production delegate.
    return new Promise(() => {});
  });
  const context = {}, input = Buffer.from('exact input'), query = new URLSearchParams('synthetic=true');
  const allocate = () => true;
  const output = Buffer.from('exact completed result');
  const executor = observer.wrap(function (...args) {
    assert.equal(this, context);
    assert.deepEqual(args, ['/render/pdf', query, input, allocate]);
    called++;
    order.push('delegate-entered');
    return new Promise(resolveResult => { release = resolveResult; });
  });
  observer.start('measured');
  assert.equal(observer.confirm('measured'), false);
  const result = executor.call(context, '/render/pdf', query, input, allocate);
  assert.equal(called, 1);
  assert.deepEqual(order, ['delegate-entered', 'entry-notified']);
  assert.deepEqual(events, [{ type: 'execution-started', requestId: 'measured', invocation: 1 }]);
  assert.equal(observer.confirm('different'), false);
  assert.equal(observer.confirm('measured'), true);
  assert.equal(observer.confirm('measured'), false);
  assert.throws(() => observer.finish(), /execution boundary/);
  assert.equal(observer.shutdownConfirmed(), false);
  release(output);
  assert.equal(await result, output);
  assert.equal(observer.confirm('measured'), false);
  assert.deepEqual(events.at(-1), { type: 'execution-settled', requestId: 'measured', invocation: 1, success: true });
  const proof = observer.finish();
  assert.deepEqual({ ...proof, durationMs: 0 }, { started: 1, settled: 1, succeeded: 1, activeConfirmations: 1, durationMs: 0 });
  assert.ok(Number.isFinite(proof.durationMs) && proof.durationMs > 0);
  assert.equal(observer.shutdownConfirmed(), true);
  assert.doesNotMatch(JSON.stringify(proof), /exact input|synthetic|measured/);
});

test('warmup windows reset counters and cannot reuse a settled execution as overlap evidence', async () => {
  const observer = createExecutionObserver(() => {});
  const execute = observer.wrap(async value => value);
  observer.start('warmup');
  await execute('warmup-result');
  assert.equal(observer.confirm('warmup'), false);
  assert.equal(observer.finish().activeConfirmations, 0);
  observer.start('measured');
  assert.equal(observer.confirm('warmup'), false);
  const empty = observer.finish();
  assert.deepEqual(empty, { started: 0, settled: 0, succeeded: 0, activeConfirmations: 0, durationMs: null });
  observer.start('next');
  await execute('next-result');
  const proof = observer.finish();
  assert.equal(proof.started, 1);
  assert.equal(proof.succeeded, 1);
});

test('failed or unobserved executions preserve errors and cannot confirm descendant cleanup', async () => {
  const events = [];
  const observer = createExecutionObserver(event => events.push(event));
  const original = new Error('private production diagnostic');
  const execute = observer.wrap(() => { throw original; });
  observer.start('failed');
  await assert.rejects(execute(), error => error === original);
  const proof = observer.finish();
  assert.equal(proof.started, 1);
  assert.equal(proof.settled, 1);
  assert.equal(proof.succeeded, 0);
  assert.equal(proof.activeConfirmations, 0);
  assert.ok(proof.durationMs >= 0);
  assert.equal(observer.shutdownConfirmed(), false);
  assert.deepEqual(events, [{ type: 'execution-settled', requestId: 'failed', invocation: 1, success: false }]);
  assert.doesNotMatch(JSON.stringify(events), /private production diagnostic/);
  let called = false;
  const outside = createExecutionObserver(() => {});
  await assert.rejects(outside.wrap(() => { called = true; })(), /Unexpected production execution/);
  assert.equal(called, false);
  assert.equal(outside.shutdownConfirmed(), false);
});

test('worker invalid configuration is sanitized before production modules or listeners', async t => {
  const child = fork(new URL('../scripts/lcc-combined/worker.mjs', import.meta.url), [], {
    execArgv: [], env: { NODE_ENV: 'production', DATABASE_URL: 'private-database-url' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const output = [];
  child.stdout.on('data', chunk => output.push(chunk.toString()));
  child.stderr.on('data', chunk => output.push(chunk.toString()));
  const exit = once(child, 'exit');
  const [message] = await once(child, 'message');
  assert.deepEqual(message, { type: 'failed', code: 'LCC_COMBINED_WORKER_CONFIGURATION' });
  const [code] = await exit;
  assert.equal(code, 1);
  assert.equal(output.join(''), '');
});
