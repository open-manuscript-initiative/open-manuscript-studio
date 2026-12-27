import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { REQUIRED_WORKFLOWS } from '../scripts/aggregate-rc-evidence.mjs';
import { PKP_PLUGIN_COMMITS, PKP_RELEASE_TARGETS } from '../scripts/pkp-release-policy.mjs';
import { selectedPkpArchives, verifyTarget } from '../scripts/verify-pkp-acceptance.mjs';

const sha = 'a'.repeat(40);
const repository = 'synthetic/studio';
const pkp = 'pkp-integration-environment.yml';
const runtime = 'tests/pkp-integration/runtime';
const script = resolve('scripts/verify-pkp-acceptance.mjs');
const inventory = () => ({
  schemaVersion: 1, kind: 'studio-1.0-rc-evidence-inventory', repository, reviewedSha: sha,
  status: 'ready-for-manual-review', failures: [],
  workflows: REQUIRED_WORKFLOWS.map((spec, i) => ({
    workflow: spec.id, status: 'pass', sha, runId: i + 10, runAttempt: 2,
    artifacts: spec.artifacts.map((name, j) => ({ id: i * 100 + j + 1, name: name.replace('{attempt}', '2') })),
  })),
});

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-pkp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function fixture(dir, { platform, version, releaseTier }, change = () => {}) {
  const identity = { platform, studioCommit: sha, pluginCommit: PKP_PLUGIN_COMMITS[platform] };
  const source = { ...identity, version };
  const acceptance = {
    ...identity, schemaVersion: 1, pkpVersion: version, releaseTier, protocol: 'omi-integration/1/' + platform,
    checks: {
      installationAndHealth: true, capabilityDiscovery: true, signedEditorAndAuthorLaunches: true,
      reviewerDoubleAnonymousIsolation: true, assignmentScopedFileAccess: true, replayProtection: true,
      requiredReviewFormGate: true, authorAndEditorFeedbackSeparation: true, reviewFormPersistenceInPkp: true,
      reviewerRecommendationPersistenceInPkp: platform === 'ojs',
    },
  };
  const input = { platform, reviewAssignmentId: '37', privateData: 'must-not-appear' };
  const writeback = {
    platform, reviewAssignmentId: '37', authorVisibleCommentWritten: true, editorOnlyCommentWritten: true,
    editorOnlyHiddenFromAuthor: true, reviewFormResponseWritten: true, recommendationWritten: platform === 'ojs',
  };
  change({ source, acceptance, input, writeback });
  const key = platform + '-' + version;
  await mkdir(join(dir, 'logs'), { recursive: true });
  for (const [file, value] of [
    ['acceptance-source', source], ['acceptance-' + key, acceptance],
    ['fixture-' + key, input], ['logs/review-writeback-' + key, writeback],
  ]) await writeFile(join(dir, file + '.json'), JSON.stringify(value));
}

test('PKP jobs and E02 verify the same pinned plugins and keep raw records out of the report', async () => {
  const workflow = await readFile('.github/workflows/' + pkp, 'utf8');
  const e02 = await readFile('.github/workflows/rc-e02-evidence.yml', 'utf8');
  assert.ok(workflow.includes("platform == 'omp' && '" + PKP_PLUGIN_COMMITS.omp + "' || '" + PKP_PLUGIN_COMMITS.ojs + "'"));
  const verification = workflow.indexOf('scripts/verify-pkp-acceptance.mjs --target');
  assert.ok(verification > workflow.indexOf('npm run pkp:test') && verification < workflow.indexOf('actions/upload-artifact'));
  assert.ok(e02.includes('artifact-ids: ${{ steps.pkp.outputs.artifact_ids }}'));
  assert.ok(e02.includes('digest-mismatch: error'));
  assert.ok(e02.includes('path: ${{ runner.temp }}/rc-pkp'));
  assert.ok(e02.indexOf('scripts/verify-pkp-acceptance.mjs --matrix') > 0);
  assert.ok(e02.indexOf('scripts/verify-pkp-acceptance.mjs --matrix') < e02.indexOf('scripts/prepare-rc-acceptance.mjs --select-build'));
});

test('PKP selection refuses a blocked, foreign, incomplete, duplicate or wrong-attempt inventory', () => {
  for (const change of [
    r => { r.status = 'blocked'; }, r => { r.repository = 'other/studio'; },
    r => { r.reviewedSha = 'b'.repeat(40); }, (_, run) => { run.artifacts.pop(); },
    (_, run) => { run.runAttempt = 3; }, (_, run) => { run.artifacts[1].id = run.artifacts[0].id; },
    (_, run) => { run.artifacts[1].id = 'bad\nid'; },
  ]) {
    const r = inventory();
    change(r, r.workflows.find(w => w.workflow === pkp));
    assert.throws(() => selectedPkpArchives(r, sha, repository));
  }
});

test('all eight targets bind source, acceptance and private writeback to one actual assignment', async t => {
  const root = await temporary(t);
  for (const target of PKP_RELEASE_TARGETS) {
    const { platform, version } = target;
    for (const change of [
      x => { x.source.studioCommit = 'b'.repeat(40); }, x => { x.source.pluginCommit = sha; },
      x => { x.acceptance.pluginCommit = sha; }, x => { x.acceptance.studioCommit = 'b'.repeat(40); },
      x => { x.acceptance.pkpVersion = '3_5_0-8'; }, x => { x.acceptance.releaseTier = 'wrong'; },
      x => { x.acceptance.protocol = 'other'; }, x => { x.source.version = 'other'; },
      x => { x.acceptance.checks.reviewerDoubleAnonymousIsolation = false; },
      x => { delete x.acceptance.checks.replayProtection; },
      x => { x.writeback.editorOnlyHiddenFromAuthor = 'true'; }, x => { x.input.reviewAssignmentId = '93'; },
      x => { x.writeback.platform = 'other'; }, x => { x.writeback.recommendationWritten = platform !== 'ojs'; },
      x => { x.acceptance.checks.reviewerRecommendationPersistenceInPkp = platform !== 'ojs'; },
    ]) {
      await fixture(root, target, change);
      await assert.rejects(verifyTarget(root, platform, version, sha), /PKP evidence mismatch/);
    }
  }
});

test('CLI validates one producer and the selected archive set, with no draft, raw IDs or owner approvals', async t => {
  const root = await temporary(t);
  const env = { ...process.env, GITHUB_REPOSITORY: repository, GITHUB_SHA: sha,
    GITHUB_OUTPUT: join(root, 'outputs'), GITHUB_STEP_SUMMARY: join(root, 'summary') };
  const call = (cwd, ...args) => execFileSync(process.execPath, [script, ...args],
    { env, cwd, encoding: 'utf8', stdio: 'pipe' });
  const report = inventory();
  await writeFile(join(root, 'report.json'), JSON.stringify(report));
  const { runId, archives } = selectedPkpArchives(report, sha, repository);
  call(root, '--select', 'report.json');
  assert.equal(await readFile(env.GITHUB_OUTPUT, 'utf8'),
    'run_id=' + runId + '\nartifact_ids=' + archives.map(a => a.id).join(',') + '\n');
  for (const { name, target } of archives) {
    const checkout = join(root, 'downloads', name);
    await fixture(join(checkout, runtime), target);
    const result = JSON.parse(call(checkout, '--target', target.platform, target.version));
    assert.equal(result.checksPassed, target.platform === 'ojs' ? 10 : 9);
    assert.equal(result.writebackChecksPassed, target.platform === 'ojs' ? 5 : 4);
  }
  call(root, '--matrix', 'report.json', 'downloads', 'summary.json');
  const raw = await readFile(join(root, 'summary.json'), 'utf8');
  const result = JSON.parse(raw);
  assert.equal(result.targets.length, 8);
  assert.equal(result.targets.filter(t => t.recommendation === 'outside-scope').length, 4);
  assert.equal(result.manualAcceptanceGranted, false);
  assert.doesNotMatch(raw + await readFile(env.GITHUB_STEP_SUMMARY, 'utf8'), /reviewAssignmentId|must-not-appear|evidenceRef/);
  await writeFile(join(root, 'downloads', archives[0].name, runtime, 'acceptance-source.json'), '{must-not-appear');
  assert.throws(() => call(root, '--matrix', 'report.json', 'downloads', 'bad.json'), error =>
    /Missing or invalid PKP record/.test(error.stderr) && !error.stderr.includes('must-not-appear'));
  await assert.rejects(readFile(join(root, 'bad.json')), { code: 'ENOENT' });
});
