import './rc-evidence.test.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { requiresStrictReadiness, shouldAttemptPublication } from '../scripts/release-publication-policy.mjs';

import {
  evaluateLocalReadiness,
  summarizeGitHubIssues,
  evaluateStrictRcGate,
} from '../scripts/release-readiness.mjs';

test('main 1.0 RC and stable use strict readiness automatically without publishing', () => {
  for (const version of ['1.0.0-rc.15', '1.0.0-rc.16', '1.0.0', '1.0.1', '1.0.1-rc.2', '1.0.12']) {
    for (const eventName of ['push', 'workflow_dispatch']) {
      const event = { version, eventName, ref: 'refs/heads/main' };
      assert.equal(requiresStrictReadiness(event), true);
      assert.equal(shouldAttemptPublication(event), false);
      for (const ref of ['refs/heads/another', 'refs/tags/v1.0.0', 'refs/pull/42/merge']) {
        assert.equal(requiresStrictReadiness({ ...event, ref, requested: true }), false);
      }
      assert.equal(requiresStrictReadiness({ ...event, eventName: 'pull_request', requested: true }), false);
    }
  }
  const beta = { version: '0.3.0-beta.13', eventName: 'workflow_dispatch', ref: 'refs/heads/main' };
  assert.equal(requiresStrictReadiness(beta), false);
  assert.equal(requiresStrictReadiness({ ...beta, requested: true }), true);
  assert.equal(requiresStrictReadiness({ ...beta, eventName: 'push' }), false);
});

test('one readiness decision drives both strict invocation and the matching attempt verification', () => {
  const source = readFileSync('.github/workflows/1.0-readiness.yml', 'utf8');
  assert.match(source, /strict: \$\{\{ steps\.mode\.outputs\.strict \}\}/);
  assert.match(source, /steps\.mode\.outputs\.strict == 'true' && '--strict-release'/);
  assert.match(source, /if: github\.ref == 'refs\/heads\/main' && needs\.evidence\.outputs\.strict == 'true'/);
  assert.ok(source.indexOf('const strict = requiresStrictReadiness(') < source.indexOf('run: npm ci'));
  for (const step of ['sha256sum --strict --check SHA256SUMS.txt', '.source.commit == $sha',
    '.runId == $run', '.attempt == $attempt', '.strictRelease.manualSignoffRequired == true']) {
    assert.ok(source.includes(step), step);
  }
});

test('the committed Route A release-readiness files pass local structural gates', async () => {
  const result = await evaluateLocalReadiness();

  assert.equal(result.route, 'A');
  assert.equal(result.local.passed, true, JSON.stringify(result.local.gates, null, 2));
  assert.equal(
    result.local.gates.every((gate) => gate.status === 'pass'),
    true,
  );
});

test('the readiness target must match the package being checked', async () => {
  const config = JSON.parse(readFileSync('docs/release/readiness.config.json', 'utf8'));
  const result = await evaluateLocalReadiness(undefined, { ...config, targetVersion: '0.0.0' });
  assert.equal(result.local.passed, false);
  assert.equal(result.local.gates.find(gate => gate.id === 'version-parity')?.status, 'fail');
});

test('a missing required file is a failed local gate', async () => {
  const result = await evaluateLocalReadiness(undefined, {
    schemaVersion: 1,
    targetVersion: '1.0.0',
    route: 'A',
    minimumScore: 90,
    requiredFiles: ['does-not-exist'],
    workflowMarkers: {},
  });

  assert.equal(
    result.local.gates.find((gate) => gate.id === 'required-files')?.status,
    'fail',
  );
});

test('GitHub evidence counts red blockers but ignores pull requests', () => {
  const result = summarizeGitHubIssues([
    {
      number: 10,
      title: 'Data loss',
      html_url: 'https://example.invalid/issues/10',
      labels: [{ name: 'release-blocker' }],
    },
    {
      number: 11,
      title: 'Ordinary issue',
      html_url: 'https://example.invalid/issues/11',
      labels: ['bug'],
    },
    {
      number: 12,
      title: 'A pull request',
      html_url: 'https://example.invalid/pull/12',
      labels: [{ name: 'release-blocker' }],
      pull_request: {},
    },
  ], ['release-blocker']);

  assert.equal(result.openIssues, 2);
  assert.equal(result.openPullRequests, 1);
  assert.deepEqual(result.blockers.map((issue) => issue.number), [10]);
});

test('strict RC gate denies open release-blockers even if all automated local tests pass', () => {
  const decision = evaluateStrictRcGate({
    local: { passed: true },
    github: {
      available: true, passed: false, missingLabels: [],
      blockers: [
        { number: 765, title: 'Production egress not verified' },
        { number: 774, title: 'PDF worker deployment not verified' },
      ],
    },
  });
  assert.equal(decision.passed, false);
  assert.match(decision.reasons.join('; '), /#765, #774/);
  assert.equal(decision.manualSignoffRequired, true);
});

test('strict RC gate refuses unavailable GitHub evidence rather than passing open-blocker check', () => {
  const result = evaluateStrictRcGate({ local: { passed: true }, github: { available: false } });
  assert.equal(result.passed, false);
  assert.match(result.reasons.join(' '), /GitHub release issue evidence is unavailable/);
});

test('strict RC gate refuses missing labels or local failures', () => {
  const result = evaluateStrictRcGate({
    local: { passed: false },
    github: { available: true, passed: false, blockers: [], missingLabels: ['release-blocker'] },
  });
  assert.equal(result.passed, false);
  assert.equal(result.reasons.length, 2);
});

test('strict RC can pass documented automated criteria but still needs owner and real devices', () => {
  const result = evaluateStrictRcGate({
    local: { passed: true },
    github: { available: true, passed: true, blockers: [], missingLabels: [] },
  });
  assert.equal(result.passed, true);
  assert.equal(result.manualSignoffRequired, true);
});

test('1.0 RC/stable tag creation requires exact SHA owner approval and the strict release gate', () => {
  const workflow = readFileSync(
    new URL('../.github/workflows/tauri-desktop.yml', import.meta.url), 'utf8',
  );
  assert.ok(workflow.includes(String.raw`if [[ "$version" == 1.0.* ]]`),
    '1.0 stable and RC versions require a dedicated publish guard');
  assert.match(workflow, /INPUT_REVIEWED_SHA/);
  assert.match(workflow, /INPUT_RELEASE_APPROVAL/);
  assert.match(workflow, /APPROVE_1_0_RELEASE/);
  assert.match(workflow, /GITHUB_EVENT_NAME.*workflow_dispatch/);
  assert.ok(workflow.includes('node scripts/release-readiness.mjs'));
  assert.ok(workflow.includes('--strict-local --strict-release'));
  assert.match(workflow, /No tag was created/);
});
