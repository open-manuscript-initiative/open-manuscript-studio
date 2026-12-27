import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PKP_RELEASE_TARGETS, PKP_MANUAL_GATES } from '../scripts/pkp-release-policy.mjs';
import {
  REQUIRED_WORKFLOWS, assessRcEvidence, renderRcEvidence,
} from '../scripts/aggregate-rc-evidence.mjs';

const SHA = 'a'.repeat(40);
const OLD_SHA = 'b'.repeat(40);
const NOW = Date.parse('2026-11-01T12:00:00Z');
const REPO = 'open-manuscript-initiative/open-manuscript-studio';

test('PKP workflow, readiness, E02 and manual acceptance cover the same declared support matrix', () => {
  const workflow = readFileSync('.github/workflows/pkp-integration-environment.yml', 'utf8');
  const readiness = JSON.parse(readFileSync('docs/release/readiness.config.json', 'utf8'));
  const spec = REQUIRED_WORKFLOWS.find(item => item.id === 'pkp-integration-environment.yml');
  assert.equal(PKP_RELEASE_TARGETS.length, 8);
  assert.deepEqual(PKP_MANUAL_GATES, ['ojs-3.5.0-4', 'ojs-3.5.0-5', 'ojs-3.5.0-6', 'ojs-3.5.0-7']);
  assert.deepEqual(spec.jobs.slice(1), PKP_RELEASE_TARGETS.map(target => target.job));
  assert.deepEqual(spec.artifacts, PKP_RELEASE_TARGETS.map(target => target.artifact));
  const both = workflow.slice(workflow.indexOf('            both)'), workflow.indexOf('            *)'));
  const declared = [...both.matchAll(/\{"platform":"(ojs|omp)","version":"([^"]+)","release_tier":"([^"]+)"\}/g)]
    .map(([, platform, version, releaseTier]) => ({ platform, version, releaseTier }));
  assert.deepEqual(declared, PKP_RELEASE_TARGETS.map(({ platform, version, releaseTier }) => ({ platform, version, releaseTier })));
  for (const version of new Set(PKP_RELEASE_TARGETS.map(target => target.version))) {
    assert.ok(readiness.workflowMarkers['.github/workflows/pkp-integration-environment.yml'].includes(version));
  }
});

function complete() {
  const workflows = {};
  let id = 1000;
  for (const spec of REQUIRED_WORKFLOWS) {
    id += 1;
    const run = {
      id, run_attempt: 1, run_number: 50, head_sha: SHA, head_branch: 'main',
      event: 'workflow_dispatch', created_at: '2026-11-01T08:00:00Z',
      run_started_at: '2026-11-01T08:01:00Z',
      status: 'completed', conclusion: 'success',
      html_url: 'https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/' + id,
    };
    const jobs = spec.jobs.map((wanted, index) => ({
      name: typeof wanted === 'string' ? wanted : 'Analyze (javascript-typescript)',
      status: 'completed', conclusion: 'success', id: index + 1,
      steps: wanted === 'Desktop (macos-aarch64)'
        ? [{ name: 'Interrupted working-file Save (macos-latest)', status: 'completed', conclusion: 'success' }] : [],
    }));
    const artifacts = spec.artifacts.map((template, index) => ({
      id: id * 10 + index, name: template.replace('{attempt}', '1'),
      digest: 'sha256:' + 'f'.repeat(64), expired: false,
      size_in_bytes: 1024, created_at: '2026-11-01T09:00:00Z',
    }));
    workflows[spec.id] = { runs: [run], jobs, artifacts };
  }
  return workflows;
}
function assess(workflows = complete(), extra = {}) {
  return assessRcEvidence({ sha: SHA, repository: REPO, now: NOW, workflows, ...extra });
}
function failureCodes(report) { return report.failures.map(item => item.code); }

test('complete same-SHA workflows yield only readiness for a later manual review', () => {
  const report = assess();
  assert.equal(report.status, 'ready-for-manual-review');
  assert.equal(report.counts.required, 7);
  assert.equal(report.counts.passed, 7);
  assert.equal(report.counts.jobsRequired, 43);
  assert.equal(report.counts.jobsPassed, 43);
  assert.equal(report.counts.stepsRequired, 1);
  assert.equal(report.counts.stepsPassed, 1);
  assert.match(renderRcEvidence(report), /Interrupted working-file Save \(macos-latest\): \*\*pass\*\*/);
  assert.equal(report.counts.archivesRequired, 15);
  assert.equal(report.counts.archivesValid, 15);
  assert.equal(report.supplemental.pdfVectorFidelity.required, false);
  assert.equal(report.supplemental.pdfVectorFidelity.status, 'unverified');
  assert.match(renderRcEvidence(report), /PDF vector fidelity: [*]{2}unverified[*]{2}.*PDF\/X/);
  assert.deepEqual(report.failures, []);
  assert.equal(report.ownerGoNoGoApproved, false);
  assert.equal(report.deviceAcceptanceVerified, false);
  assert.equal(report.publisherWorkflowPluginCommitPinned, false);
  assert.equal(report.independentSecurityReviewVerified, false);
  assert.ok(renderRcEvidence(report).includes(SHA));
  assert.ok(renderRcEvidence(report).includes('not a per-installer signature'));
});

test('a green desktop job cannot hide a missing, skipped, failed or ambiguous macOS save check', () => {
  for (const change of [
    job => { delete job.steps; },
    job => { job.steps = []; },
    job => { job.steps[0].conclusion = 'skipped'; },
    job => { job.steps[0].conclusion = 'cancelled'; },
    job => { job.steps[0].conclusion = 'failure'; },
    job => { job.steps[0].status = 'in_progress'; },
    job => { job.steps.push({ ...job.steps[0] }); },
    (job, jobs) => { jobs.push(structuredClone(job)); },
  ]) {
    const workflows = complete();
    const jobs = workflows['tauri-desktop.yml'].jobs;
    const arm = jobs.find(job => job.name === 'Desktop (macos-aarch64)');
    // Neither another matrix member nor the historical standalone job counts.
    jobs.find(job => job.name === 'Desktop (macos-x86_64)').steps = structuredClone(arm.steps);
    jobs.push({ ...arm.steps[0] });
    change(arm, jobs);
    const report = assess(workflows);
    assert.equal(report.status, 'blocked');
    assert.equal(report.counts.stepsPassed, 0);
    assert.deepEqual(failureCodes(report), ['MISSING_OR_SKIPPED_STEP']);
    assert.match(renderRcEvidence(report), /Required steps:\*\* 0\/1/);
  }
});

test('only the Apple Silicon build runs the native macOS save suite before packaging', () => {
  const yml = readFileSync('.github/workflows/tauri-desktop.yml', 'utf8');
  const standalone = yml.split('\n  safe-working-file-save:\n')[1].split('\n  build-desktop:\n')[0];
  assert.ok(standalone.includes('platform: [ubuntu-22.04, windows-latest]'));
  assert.ok(standalone.includes('cargo test --locked --manifest-path tests/native-safe-save/Cargo.toml'));
  const desktop = yml.split('\n  build-desktop:\n')[1].split('\n  build-android:\n')[0];
  const name = '      - name: Interrupted working-file Save (macos-latest)';
  assert.equal(desktop.split(name).length, 2);
  const step = desktop.split(name)[1].split('\n      - name:')[0];
  assert.ok(step.includes("if: matrix.artifact == 'macos-aarch64'"));
  assert.ok(step.includes('test "$(uname -s)" = Darwin'));
  assert.ok(step.includes('test "$(uname -m)" = arm64'));
  assert.ok(step.includes('cargo test --locked --manifest-path tests/native-safe-save/Cargo.toml'));
  assert.ok(!step.includes('continue-on-error'));
  assert.ok(desktop.indexOf(name) < desktop.indexOf('- name: Build Tauri bundles'));
});

test('strict vector diagnostics are independent of mandatory Press evidence', () => {
  const ordinary = readFileSync('.github/workflows/press-production.yml', 'utf8');
  const diagnostic = readFileSync('.github/workflows/press-vector-fidelity.yml', 'utf8');
  assert.match(ordinary, /\n {2}press-production:/);
  assert.match(ordinary, /\n {2}long-issue-preview:/);
  assert.doesNotMatch(ordinary, /\n {2}vector-fidelity:|vector_fidelity:/);
  assert.match(diagnostic, /on:\n {2}workflow_dispatch:\npermissions:/);
  assert.match(diagnostic, /npm run test:pdf-vector -- --include-pdfx1a/);
  assert.match(diagnostic, /svg-pdf-vector-fidelity-/);
  const workflows = complete();
  // A separately dispatched failed diagnostic is neither required nor a
  // substitute for the ordinary Press job; the latter still fails closed.
  workflows['press-vector-fidelity.yml'] = { runs: [{ ...workflows['press-production.yml'].runs[0], conclusion: 'failure' }] };
  const report = assess(workflows);
  assert.equal(report.status, 'ready-for-manual-review');
  assert.equal(report.supplemental.pdfVectorFidelity.workflow, 'press-vector-fidelity.yml');
  assert.equal(report.supplemental.pdfVectorFidelity.required, false);
  workflows['press-production.yml'].runs[0].conclusion = 'failure';
  assert.ok(failureCodes(assess(workflows)).includes('INCOMPLETE_OR_FAILED_RUN'));
  const missing = complete();
  delete missing['press-production.yml'];
  assert.ok(failureCodes(assess(missing)).includes('MISSING_WORKFLOW_EVIDENCE'));
});

test('missing a required workflow or valid main SHA fails closed', () => {
  const workflows = complete();
  delete workflows['codeql.yml'];
  assert.ok(failureCodes(assess(workflows)).includes('MISSING_WORKFLOW_EVIDENCE'));
  const wrong = complete();
  wrong['ci.yml'].runs[0].head_sha = OLD_SHA;
  assert.ok(failureCodes(assess(wrong)).includes('MISSING_EXACT_SHA_RUN'));
  const prRun = complete();
  prRun['ci.yml'].runs[0].event = 'pull_request';
  assert.ok(failureCodes(assess(prRun)).includes('MISSING_EXACT_SHA_RUN'));
  const branch = complete();
  branch['ci.yml'].runs[0].head_branch = 'feature/other';
  assert.ok(failureCodes(assess(branch)).includes('MISSING_EXACT_SHA_RUN'));
});

test('a missing PKP run and skipped strict check still produce a usable blocking report', () => {
  const workflows = complete();
  workflows['1.0-readiness.yml'].jobs[1].conclusion = 'skipped';
  const skipped = assess(workflows);
  assert.equal(skipped.counts.jobsPassed, 42);
  assert.match(renderRcEvidence(skipped), /42\/43/);
  workflows['pkp-integration-environment.yml'].runs = [];
  const blocked = assess(workflows);
  assert.equal(blocked.status, 'blocked');
  const markdown = renderRcEvidence(blocked);
  assert.ok(markdown.includes('`pkp-integration-environment.yml` | missing | missing | 0/9 | 0/8'));
  assert.match(markdown, /MISSING_EXACT_SHA_RUN/);
  assert.match(markdown, /Strict candidate readiness/);
  assert.match(markdown, /33\/43/);
  assert.match(markdown, /7\/15/);
  delete workflows['pkp-integration-environment.yml'];
  assert.match(renderRcEvidence(assess(workflows)), /MISSING_WORKFLOW_EVIDENCE/);
});

test('invalid IDs, missing expiry flags and foreign archive metadata cannot certify a candidate', () => {
  for (const change of [
    { id: 0 }, { expired: undefined },
    { workflow_run: { id: 1002, head_sha: OLD_SHA, head_branch: 'main' } },
    { workflow_run: { id: 1002, head_sha: SHA, head_branch: 'other' } },
    { workflow_run: { id: 999, head_sha: SHA, head_branch: 'main' } },
  ]) {
    const workflows = complete();
    Object.assign(workflows['1.0-readiness.yml'].artifacts[0], change);
    assert.ok(failureCodes(assess(workflows)).includes('INVALID_ARTIFACT'));
  }
  const workflows = complete();
  workflows['ci.yml'].runs[0].id = -1;
  assert.ok(failureCodes(assess(workflows)).includes('INVALID_RUN_ID'));
});

test('newer red or cancelled same-SHA run cannot be hidden by older green attempt', () => {
  const workflows = complete();
  const older = workflows['ci.yml'].runs[0];
  workflows['ci.yml'].runs.push({
    ...older, id: 9999, created_at: '2026-11-01T11:00:00Z',
    conclusion: 'failure',
  });
  assert.ok(failureCodes(assess(workflows)).includes('INCOMPLETE_OR_FAILED_RUN'));
  workflows['ci.yml'].runs[1].status = 'in_progress';
  workflows['ci.yml'].runs[1].conclusion = null;
  assert.ok(failureCodes(assess(workflows)).includes('INCOMPLETE_OR_FAILED_RUN'));
  workflows['ci.yml'].runs[1].status = 'completed';
  workflows['ci.yml'].runs[1].conclusion = 'cancelled';
  assert.ok(failureCodes(assess(workflows)).includes('INCOMPLETE_OR_FAILED_RUN'));
});

test('a skipped mandatory PKP version or Android native build is a release block', () => {
  const workflows = complete();
  const jobs = workflows['pkp-integration-environment.yml'].jobs;
  jobs.find(job => job.name.includes('ojs 3_5_0-5')).conclusion = 'skipped';
  assert.ok(failureCodes(assess(workflows)).includes('MISSING_OR_SKIPPED_JOB'));
  const other = complete();
  other['tauri-desktop.yml'].jobs.find(job => job.name === 'Android universal APK').conclusion = 'skipped';
  assert.ok(failureCodes(assess(other)).includes('MISSING_OR_SKIPPED_JOB'));
});

test('each strict browser suite runs independently and is required for release', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
  const section = name => ci.split(`\n  ${name}:\n`)[1].split(/\n {2}\S/)[0];
  const job = section('browser-regressions');
  const suites = ['provenance', 'print', 'editor', 'delivery'];
  assert.ok(job.includes('suite: [' + suites.join(', ') + ']'));
  assert.ok(job.includes('fail-fast: false'));
  assert.ok(job.includes('name: Browser regressions (${{ matrix.suite }}, no retries)'));
  assert.ok(job.includes('playwright-diagnostics-strict-${{ matrix.suite }}-${{ github.run_attempt }}'));
  assert.match(section('required'), /needs: \[[^\]\n]*\bbrowser-regressions\b/);
  const checks = job.split('\n      - name: ').filter(step => /run: (npx playwright test|npm run test:)/.test(step));
  const routes = checks.map(step => step.match(/if: matrix\.suite == '([^']+)'/u)?.[1]);
  assert.deepEqual(new Set(routes), new Set(suites));
  for (const suite of suites) {
    const workflows = complete();
    const name = `Browser regressions (${suite}, no retries)`;
    workflows['ci.yml'].jobs.find(job => job.name === name).conclusion = 'skipped';
    assert.ok(failureCodes(assess(workflows)).includes('MISSING_OR_SKIPPED_JOB'), name);
  }
});

test('a skipped browser shard, vendor release or strict candidate cannot certify 1.0', () => {
  for (const [file, name] of [
    ['ci.yml', 'Browser smoke (1/4)'],
    ['ci.yml', 'Release browser (edge-previous)'],
    ['1.0-readiness.yml', 'Strict candidate readiness'],
    ['press-production.yml', 'Long issue preview and delivery'],
    ['tauri-desktop.yml', 'Interrupted working-file Save (windows-latest)'],
  ]) {
    const workflows = complete();
    workflows[file].jobs.find(job => job.name === name).conclusion = 'skipped';
    assert.ok(failureCodes(assess(workflows)).includes('MISSING_OR_SKIPPED_JOB'), name);
  }
});

test('all PKP targets require successful jobs and attempt-bound evidence', () => {
  for (const { platform, version } of PKP_RELEASE_TARGETS) {
    const workflows = complete();
    const target = workflows['pkp-integration-environment.yml'];
    target.jobs.find(job => job.name.startsWith(platform + ' ' + version + ' ')).conclusion = 'skipped';
    assert.ok(failureCodes(assess(workflows)).includes('MISSING_OR_SKIPPED_JOB'));
    const missingArtifact = complete();
    const evidence = missingArtifact['pkp-integration-environment.yml'];
    evidence.artifacts = evidence.artifacts.filter(item => !item.name.startsWith('pkp-' + platform + '-' + version + '-'));
    assert.ok(failureCodes(assess(missingArtifact)).includes('MISSING_OR_DUPLICATE_ARTIFACT'));
  }
});

test('missing, duplicate, expired, empty or unhashed GitHub archives fail closed', () => {
  for (const mutate of [
    artifacts => artifacts.pop(),
    artifacts => artifacts.push({ ...artifacts[0] }),
    artifacts => { artifacts[0].expired = true; },
    artifacts => { artifacts[0].digest = ''; },
    artifacts => { artifacts[0].size_in_bytes = 0; },
  ]) {
    const workflows = complete();
    mutate(workflows['1.0-readiness.yml'].artifacts);
    const report = assess(workflows);
    assert.equal(report.status, 'blocked');
    assert.ok(failureCodes(report).some(code =>
      ['MISSING_OR_DUPLICATE_ARTIFACT', 'INVALID_ARTIFACT'].includes(code)));
  }
});

test('rerun attempts cannot borrow artifacts uploaded on an earlier attempt', () => {
  const workflows = complete();
  const target = workflows['tauri-desktop.yml'];
  target.runs[0].run_attempt = 2;
  target.runs[0].run_started_at = '2026-11-01T11:00:00Z';
  assert.ok(failureCodes(assess(workflows)).includes('INVALID_ARTIFACT'));
  target.artifacts.forEach(item => { item.created_at = '2026-11-01T11:10:00Z'; });
  assert.equal(assess(workflows).status, 'ready-for-manual-review');
});

test('attempt-bound PKP and readiness archive names must match the selected run attempt', () => {
  const workflows = complete();
  const r = workflows['1.0-readiness.yml'];
  r.runs[0].run_attempt = 2;
  r.runs[0].run_started_at = '2026-11-01T10:00:00Z';
  r.artifacts[0].created_at = '2026-11-01T10:15:00Z';
  assert.ok(failureCodes(assess(workflows)).includes('MISSING_OR_DUPLICATE_ARTIFACT'));
  r.artifacts[0].name = 'omi-1.0-readiness-2';
  assert.equal(assess(workflows).status, 'ready-for-manual-review');
});

test('stale, missing or future timestamps never create an RC-ready result', () => {
  const workflows = complete();
  workflows['ci.yml'].runs[0].created_at = '2026-10-01T08:00:00Z';
  assert.ok(failureCodes(assess(workflows)).includes('STALE_RUN'));
  workflows['ci.yml'].runs[0].created_at = 'garbled';
  assert.ok(failureCodes(assess(workflows)).includes('STALE_RUN'));
  workflows['ci.yml'].runs[0].created_at = '2026-11-03T08:00:00Z';
  assert.ok(failureCodes(assess(workflows)).includes('STALE_RUN'));
});

test('no incomplete job list, artifact list or invalid SHA can silently pass', () => {
  const workflows = complete();
  delete workflows['ci.yml'].jobs;
  assert.ok(failureCodes(assess(workflows)).includes('MISSING_JOB_EVIDENCE'));
  const missingArtifacts = complete();
  delete missingArtifacts['ci.yml'].artifacts;
  assert.ok(failureCodes(assess(missingArtifacts)).includes('MISSING_ARTIFACT_EVIDENCE'));
  assert.throws(() => assess(complete(), { sha: 'abc' }), /full 40-character/);
  assert.throws(() => assess(complete(), { repository: 'evil/../repository' }), /repository name/);
});

test('the report contains only content-neutral run identifiers and archive checksums', () => {
  const report = assess();
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes('GITHUB_TOKEN'), false);
  assert.equal(serialized.includes('manuscriptTitle'), false);
  assert.match(serialized, /sha256:[a-f0-9]{64}/);
  assert.equal(report.workflows.find(w => w.workflow === 'pkp-integration-environment.yml').artifacts.length, 8);
});

test('production collaboration proxy coverage gates both Build and candidate evidence', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
  assert.match(ci, /needs: \[[^\]\n]*\bcollaboration-proxy\b/);
  assert.match(ci, /\n {2}collaboration-proxy:\n {4}name: Collaboration proxy checks\n/);
  assert.ok(ci.includes('node --test tests/collaboration-websocket-smoke.test.mjs'));
  assert.ok(ci.includes('python3 tests/provision-collaboration.test.py'));
  assert.ok(ci.includes('npm run test:collaboration-invitations'));
  assert.ok(ci.includes('node --test tests/collaboration-workspace.postgres.browser.mjs'));
  assert.ok(ci.includes('check-collaboration-websocket.mjs http://127.0.0.1:3022/collaboration/ws'));
  assert.ok(ci.includes('check-collaboration-websocket.mjs https://studio.openmanuscript.org/collaboration/ws'));
  const workflows = complete();
  workflows['ci.yml'].jobs.find(job => job.name === 'Collaboration proxy checks').conclusion = 'skipped';
  assert.ok(failureCodes(assess(workflows)).includes('MISSING_OR_SKIPPED_JOB'));
});
