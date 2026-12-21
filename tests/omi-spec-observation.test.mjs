import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { summarizeTap } from '../scripts/run-omi-spec-observation.mjs';

const tap = (p, f, s = 0, c = 0) => [
  '# tests ' + (p + f + s + c), '# pass ' + p, '# fail ' + f,
  '# skipped ' + s, '# cancelled ' + c, '# todo 0', '# duration_ms 2',
].join('\n');
test('empty, skipped, failed or interrupted runs never become passed', () => {
  assert.equal(summarizeTap(tap(3, 0), 0).status, 'passed');
  assert.equal(summarizeTap(tap(3, 1), 1).status, 'failed');
  assert.equal(summarizeTap(tap(3, 0, 1), 0).status, 'incomplete');
  assert.equal(summarizeTap(tap(0, 0), 0).status, 'error');
  assert.equal(summarizeTap(tap(3, 0), 0, true).status, 'error');
  assert.equal(summarizeTap(tap(3, 0, 0, 1), 1).status, 'error');
});
test('reads actual Node TAP summary', () => {
  const env = {...process.env}; delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ['--input-type=module', '--test-reporter=tap', '-e',
    "import { test } from 'node:test'; test('one', () => {}); test.skip('two', () => {});"], {encoding: 'utf8', env});
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(summarizeTap(run.stdout, run.status), {status: 'incomplete',
    counts: {tests: 2, pass: 1, fail: 0, cancelled: 0, skipped: 1, todo: 0}});
});
