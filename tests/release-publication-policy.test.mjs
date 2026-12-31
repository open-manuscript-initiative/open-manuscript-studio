import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { shouldAttemptPublication } from '../scripts/release-publication-policy.mjs';
import { androidReleasePlan } from '../scripts/android-release-plan.mjs';

const repository = 'synthetic/studio';
const sha = 'a'.repeat(40);
const approved = { internalReview: 'automatic:' + sha };
const artifacts = { build: true, track: '' };
function playPlan(run = {}, current = { version: '1.0.0', code: 7500 }, overrides = {}) {
  return androidReleasePlan({
    eventName: 'workflow_run', repository, sha, ...approved,
    event: { workflow_run: {
      id: 32, event: 'push', head_repository: { full_name: repository }, path: '.github/workflows/ci.yml',
      head_branch: 'main', head_sha: sha, conclusion: 'success', run_attempt: 1, ...run,
    } },
    readVersion: ref => ref === 'HEAD^1' ? { version: '1.0.0-rc.15', code: 7000 } : current,
    ...overrides,
  });
}

test('only a new, CI-tested Android version goes to internal Play testing', () => {
  assert.deepEqual(playPlan(), { build: true, track: 'internal', reviewMode: 'automatic' });
  const skipped = { build: false, track: '' };
  for (const change of [
    { event: 'pull_request' }, { event: 'workflow_dispatch' }, { head_branch: 'feature' },
    { head_repository: { full_name: 'fork/studio' } }, { head_sha: 'b'.repeat(40) },
    { path: '.github/workflows/other.yml' }, { conclusion: 'failure' }, { conclusion: 'cancelled' },
  ]) assert.deepEqual(playPlan(change), skipped);
  for (const version of ['1.0.0-rc.15', '1.0.0-rc.15+metadata', '1.0.0-rc.14', '1.0.0-rc.13', '1.0.0-rc.12', '1.0.0-rc.9']) {
    assert.deepEqual(playPlan({}, { version, code: 7500 }), skipped);
  }
  assert.throws(() => playPlan({}, { version: '1.0.0', code: 7000 }), /versionCode/);
});

test('stable Android builds cannot be republished by changing only the code or reverting to an RC', () => {
  for (const version of ['1.0.0', '1.0.0+metadata', '1.0.0-rc.15', '1.0.0-rc.16']) {
    const readVersion = ref => ref === 'HEAD^1' ? { version: '1.0.0', code: 7500 } : { version, code: 8000 };
    assert.deepEqual(playPlan({}, undefined, { readVersion }), { build: false, track: '' });
  }
});

test('the first stable patch needs a higher Android counter and its own approval', () => {
  const readVersion = ref => ref === 'HEAD^1'
    ? { version: '1.0.0', code: 7500 }
    : { version: '1.0.1', code: 8000 };
  for (const internalReview of ['', 'artifacts_only', 'automatic:' + 'b'.repeat(40)]) {
    assert.deepEqual(playPlan({}, undefined, { readVersion, internalReview }), artifacts);
  }
  assert.deepEqual(playPlan({}, undefined, { readVersion, ...approved }),
    { build: true, track: 'internal', reviewMode: 'automatic' });
  assert.throws(() => playPlan({}, undefined, {
    readVersion: ref => ({ ...readVersion(ref), code: 7500 }),
  }), /versionCode/);
});

test('CI recovery releases once and later successful CI replays do not publish again', () => {
  const priorConclusion = (id, attempt) => {
    assert.equal(id, 32);
    return attempt === 2 ? 'success' : 'failure';
  };
  assert.equal(playPlan({ run_attempt: 2 }, undefined, { priorConclusion }).track, 'internal');
  assert.equal(playPlan({ run_attempt: 4 }, undefined, { priorConclusion }).build, false);
});

test('CI review submission requires the exact tested SHA and never inherits dispatch inputs', () => {
  const plan = internalReview => playPlan({}, undefined, { internalReview });
  for (const setting of [undefined, '', 'artifacts_only', 'automatic:' + 'b'.repeat(40)]) {
    assert.deepEqual(plan(setting), artifacts);
  }
  assert.deepEqual(plan('play_console'), { build: true, track: 'internal', reviewMode: 'play_console' });
  assert.deepEqual(plan('automatic:' + sha), { build: true, track: 'internal', reviewMode: 'automatic' });
  for (const setting of ['automatic', 'automatic:' + sha.slice(0, 7), 'automatic:' + 'z'.repeat(40),
    'true', 'false', 'Automatic', 'play_console\ntrack=production']) {
    assert.throws(() => plan(setting), /ANDROID_INTERNAL_PLAY_REVIEW/);
  }
});

test('manual Play uploads require a testing track and independent, explicit review choice', () => {
  const dispatch = inputs => androidReleasePlan({ eventName: 'workflow_dispatch', event: { inputs }, sha, ...approved });
  const upload = { publish_to_play: 'true', play_track: 'internal', play_review: 'automatic' };
  assert.deepEqual(dispatch({}), artifacts);
  for (const value of [false, 'false', undefined, 'yes']) {
    assert.deepEqual(dispatch({ ...upload, publish_to_play: value }), artifacts);
  }
  for (const track of ['internal', 'alpha', 'beta']) {
    for (const reviewMode of ['automatic', 'play_console']) {
      assert.deepEqual(dispatch({ ...upload, play_track: track, play_review: reviewMode }),
        { build: true, track, reviewMode });
    }
  }
  for (const track of [undefined, '', 'production', 'internal,production']) {
    assert.throws(() => dispatch({ ...upload, play_track: track }), /testing track/);
  }
  for (const mode of [undefined, '', 'choose_if_uploading', 'Automatic', 'false', 'automatic\ntrack=production']) {
    assert.throws(() => dispatch({ ...upload, play_review: mode }), /review mode/);
  }
});

test('Android planner CLI exports only the effective manual review mode or no Play target', () => {
  const dir = mkdtempSync(join(tmpdir(), 'android-plan-'));
  try {
    const event = join(dir, 'event.json');
    const output = join(dir, 'output');
    const run = (publish_to_play, play_review) => {
      writeFileSync(event, JSON.stringify({ inputs: { publish_to_play, play_track: 'internal', play_review } }));
      writeFileSync(output, '');
      execFileSync(process.execPath, ['scripts/android-release-plan.mjs'], { env: {
        GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output,
        GITHUB_SHA: sha, ANDROID_INTERNAL_PLAY_REVIEW: approved.internalReview,
      }, stdio: 'pipe' });
      return readFileSync(output, 'utf8');
    };
    assert.equal(run(false, 'automatic'), 'build=true\ntrack=\nreview_mode=\n');
    for (const mode of ['automatic', 'play_console']) {
      assert.equal(run(true, mode), 'build=true\ntrack=internal\nreview_mode=' + mode + '\n');
    }
    assert.throws(() => run(true, 'choose_if_uploading'), /review mode/);
    assert.equal(readFileSync(output, 'utf8'), '');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Android Release uses the approved Play action ref and checks the reviewed commit before signing', () => {
  const workflow = readFileSync('.github/workflows/android-release.yml', 'utf8');
  // GitHub checks every uses: reference at startup, even on artifact-only dispatches.
  const uploads = workflow.match(/^ +uses: r0adkll\/upload-google-play@\S+/gm) ?? [];
  assert.deepEqual(uploads.map(line => line.trim()), ['uses: r0adkll/upload-google-play@v1.1.5']);
  const guard = workflow.match(/- name: Verify Play upload action tag\n +if: needs\.select\.outputs\.track != ''\n +shell: bash\n +run: \|\n((?: {10}.*\n)+)/);
  assert.ok(guard && guard.index < workflow.indexOf('secrets.ANDROID_KEYSTORE_BASE64'));
  const script = guard[1].replace(/^ {10}/gm, '');
  const gitStub = `git() {
    [[ "$*" == "ls-remote --exit-code https://github.com/r0adkll/upload-google-play.git refs/tags/v1.1.5" ]] || return 1
    printf '%s\\trefs/tags/v1.1.5\\n' "$TEST_TAG_SHA"
  }\n`;
  const verify = sha => execFileSync('bash', ['-c', gitStub + script], {
    env: { ...process.env, TEST_TAG_SHA: sha }, stdio: 'pipe',
  });
  verify('e738b9dd8f2476ea806d921b64aacd24f34515a5');
  assert.throws(() => verify('a'.repeat(40)), /Unexpected Play upload action tag/);
});

test('Android Release maps only approved automatic review to the successful RC15 setting', () => {
  const workflow = readFileSync('.github/workflows/android-release.yml', 'utf8');
  assert.match(workflow, /publish_to_play:\n.+\n +required: true\n +type: boolean\n +default: false/);
  const input = workflow.split('      play_review:\n')[1].split('\n\n')[0];
  assert.match(input, /type: choice\n +default: choose_if_uploading\n +options:\n +- choose_if_uploading\n +- automatic\n +- play_console$/);
  assert.ok(workflow.includes('ANDROID_INTERNAL_PLAY_REVIEW: ${{ vars.ANDROID_INTERNAL_PLAY_REVIEW }}'));
  assert.ok(workflow.includes('review_mode: ${{ steps.plan.outputs.review_mode }}'));
  assert.doesNotMatch(workflow, /inputs\.play_review/);
  const upload = workflow.split('      - name: Upload AAB to Google Play\n')[1].split('\n\n')[0];
  assert.ok(upload.includes("needs.select.outputs.track != '' &&"));
  assert.ok(upload.includes("(needs.select.outputs.review_mode == 'automatic' || needs.select.outputs.review_mode == 'play_console')"));
  assert.ok(upload.includes('tracks: ${{ needs.select.outputs.track }}'));
  assert.ok(upload.includes('status: completed'));
  assert.ok(upload.includes("changesNotSentForReview: ${{ needs.select.outputs.review_mode != 'automatic' }}"));
  assert.doesNotMatch(upload, /continue-on-error/);
});

test('Android Play summary distinguishes a pending review from a failed commit', () => {
  const workflow = readFileSync('.github/workflows/android-release.yml', 'utf8');
  const step = workflow.split('      - name: Report Google Play handoff\n')[1].split('\n      - name:')[0];
  assert.ok(step.includes("!cancelled() && (steps.play_upload.outcome == 'success' || steps.play_upload.outcome == 'failure')"));
  assert.ok(step.includes('REVIEW_MODE: ${{ needs.select.outputs.review_mode }}'));
  const script = step.split('        run: |\n')[1].replace(/^ {10}/gm, '');
  const dir = mkdtempSync(join(tmpdir(), 'android-play-handoff-'));
  try {
    const summary = join(dir, 'summary');
    const render = (outcome, mode) => {
      writeFileSync(summary, '');
      execFileSync('bash', ['-c', script], { env: {
        GITHUB_STEP_SUMMARY: summary, TRACK: 'internal', VERSION_CODE: '6280',
        ARTIFACT_URL: 'https://example.test/signed', UPLOAD_OUTCOME: outcome, REVIEW_MODE: mode,
      } });
      const report = readFileSync(summary, 'utf8');
      assert.match(report, /internal · versionCode 6280/);
      assert.ok(report.includes('[Signed AAB and APK](https://example.test/signed)'));
      assert.ok(report.includes('Review mode: `' + mode + '`'));
      return report;
    };
    for (const mode of ['play_console', 'automatic']) {
      const success = render('success', mode);
      assert.match(success, mode === 'automatic' ? /automatic review submission requested/ : /Publishing overview/);
      const failure = render('failure', mode);
      assert.match(failure, /did not confirm/);
      assert.doesNotMatch(failure, /accepted the edit|send the intended changes/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('RC and 1.0 main/tag builds remain evidence-only until explicit main dispatch', () => {
  for (const version of ['1.0.0-rc.1', '1.0.0-rc.12', '1.0.0-rc.14', '1.0.0-rc.15', '1.0.0', '1.0.1', '1.0.1-rc.2', '1.0.12']) {
    const context = { version, eventName: 'push', ref: 'refs/heads/main' };
    assert.equal(shouldAttemptPublication(context), false);
    assert.equal(shouldAttemptPublication({ ...context, ref: `refs/tags/v${version}` }), false);
    assert.equal(shouldAttemptPublication({ ...context, eventName: 'workflow_dispatch' }), false);
    const request = { ...context, eventName: 'workflow_dispatch', releaseTag: `v${version}` };
    assert.equal(shouldAttemptPublication(request), true);
    assert.equal(shouldAttemptPublication({ ...request, candidateOnly: true }), false);
    assert.equal(shouldAttemptPublication({ ...request, ref: 'refs/heads/unreviewed' }), false);
    assert.equal(shouldAttemptPublication({ ...request, releaseTag: 'v0.3.0-beta.13' }), false);
  }
});

test('beta publication and PR/candidate isolation retain their existing behavior', () => {
  const context = { version: '0.3.0-beta.13', eventName: 'push', ref: 'refs/heads/main' };
  assert.equal(shouldAttemptPublication(context), true);
  assert.equal(shouldAttemptPublication({ ...context, ref: 'refs/tags/v0.3.0-beta.13' }), true);
  assert.equal(shouldAttemptPublication({ ...context, eventName: 'pull_request' }), false);
  assert.equal(shouldAttemptPublication({ ...context, candidateOnly: true }), false);
  assert.equal(shouldAttemptPublication({ ...context, ref: 'refs/heads/unreviewed' }), false);
});

test('policy CLI and workflow gate retain the separate exact-source/manual release guard', () => {
  const directory = mkdtempSync(join(tmpdir(), 'rc-policy-'));
  try {
    const output = join(directory, 'output');
    execFileSync(process.execPath, ['scripts/release-publication-policy.mjs'], {
      env: { ...process.env, GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main',
        INPUT_TAG: '', INPUT_CANDIDATE_ONLY: '', GITHUB_OUTPUT: output },
    });
    assert.equal(readFileSync(output, 'utf8'), 'publish=false\n');
    const workflow = readFileSync('.github/workflows/tauri-desktop.yml', 'utf8');
    assert.match(workflow, /needs\.publication-policy\.outputs\.publish == 'true'/);
    for (const guard of ['APPROVE_1_0_RELEASE', 'INPUT_REVIEWED_SHA', 'scripts/rc-evidence.mjs', '--strict-local --strict-release']) {
      assert.ok(workflow.includes(guard), guard);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('the final tag step rejects patch pushes, stale approval and missing evidence before any tag operation', () => {
  const workflow = readFileSync('.github/workflows/tauri-desktop.yml', 'utf8');
  // Run only the local checks. Stop before writing evidence or contacting GitHub.
  const start = workflow.indexOf('sanitize_tag() {');
  const end = workflow.indexOf('evidence_file="$(mktemp)"', start);
  assert.ok(start >= 0 && end > start);
  const checks = workflow.slice(start, end).replace(/^ +version=.*package\.json.*$/m, '');
  assert.ok(checks.includes('INPUT_RC_EVIDENCE'));
  const script = 'set -eu\n' + checks + '\necho reached-evidence-check\nfi';
  for (const version of ['1.0.0', '1.0.1', '1.0.12-rc.2']) {
    const env = {
      version, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_SHA: sha, INPUT_TAG: 'v' + version, INPUT_RELEASE_APPROVAL: 'APPROVE_1_0_RELEASE',
      INPUT_REVIEWED_SHA: sha, INPUT_BUILD_RUN_ID: '123', INPUT_RC_EVIDENCE: '{}',
    };
    const run = overrides => execFileSync('bash', ['-c', script], { env: { ...env, ...overrides }, stdio: 'pipe' });
    assert.match(run({}).toString(), /reached-evidence-check/);
    for (const invalid of [{ GITHUB_EVENT_NAME: 'push' }, { INPUT_REVIEWED_SHA: 'b'.repeat(40) },
      { GITHUB_REF: 'refs/heads/another' }, { GITHUB_REF: 'refs/tags/v' + version }, { INPUT_TAG: '' },
      { INPUT_RELEASE_APPROVAL: '' }, { INPUT_BUILD_RUN_ID: '' }, { INPUT_RC_EVIDENCE: '' }]) {
      assert.throws(() => run(invalid), error => error.status === 1 && error.stderr.toString().includes('No tag was created.'));
    }
  }
});

test('each native build exposes its download independently and only reviewed releases skip rebuilding', () => {
  const workflow = readFileSync('.github/workflows/tauri-desktop.yml', 'utf8');
  const job = name => workflow.split(`\n  ${name}:\n`)[1].split(/\n {2}[\w-]+:\n/)[0];
  const save = job('safe-working-file-save');
  assert.match(save, /if: &build-current/);
  for (const condition of ["github.event_name == 'workflow_dispatch'", "github.ref == 'refs/heads/main'",
    "inputs.release_approval == 'APPROVE_1_0_RELEASE'", 'inputs.release_reviewed_sha == github.sha',
    "inputs.release_tag != ''", "inputs.release_build_run_id != ''", '!inputs.candidate_only']) {
    assert.ok(save.includes(condition), condition);
  }
  for (const name of ['build-desktop', 'build-android']) {
    const build = job(name);
    assert.match(build, /if: \*build-current/);
    assert.ok(!build.includes('\n    needs:'));
    assert.match(build, /id: installers\n +uses: actions\/upload-artifact/);
    assert.match(build, /steps\.installers\.outputs\.artifact-url/);
  }
  const publish = job('publish-release');
  assert.ok(publish.includes("needs.build-desktop.result == 'success' && needs.build-android.result == 'success'"));
  assert.ok(publish.includes("needs.build-desktop.result == 'skipped' && needs.build-android.result == 'skipped'"));
  assert.ok(publish.includes('!cancelled()'));
  assert.ok(publish.indexOf('node scripts/rc-evidence.mjs --build') < publish.indexOf('uses: actions/download-artifact'));
  assert.ok(publish.includes('run-id: ${{ inputs.release_build_run_id || github.run_id }}'));
});

test('actual promotion shell preserves RC prerelease while beta and stable remain promotable', () => {
  const workflow = readFileSync('.github/workflows/promote-current-release.yml', 'utf8');
  const block = workflow.match(/ {8}run: \|\n([\s\S]*?)\n {2}promote:/)?.[1];
  assert.ok(block, 'promotion verification shell exists');
  const script = block.split('\n').map(line => line.replace(/^ {10}/, '')).join('\n');
  const directory = mkdtempSync(join(tmpdir(), 'rc-promotion-'));
  try {
    // Exercise the committed shell with a local GitHub stub, no credentials
    // or requests. Dispatch mode covers the manual promotion entry point too.
    writeFileSync(join(directory, 'gh'), '#!/bin/sh\ncase "$*" in\n  *".object.sha"*) printf "%s\\n" aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ;;\n  *".object.type"*) printf "%s\\n" commit ;;\n  *"releases/tags/"*) exit 0 ;;\n  *) exit 90 ;;\nesac\n', { mode: 0o755 });
    for (const [tag, expected] of [['v1.0.0-rc.1', false], ['v1.0.0-rc.12', false], ['v1.0.0-rc.15', false], ['v0.3.0-beta.13', true], ['v1.0.0', true], ['v1.0.1-rc.1', false], ['v1.0.1', true]]) {
      const output = join(directory, 'output');
      writeFileSync(output, '');
      execFileSync('bash', ['-c', script], { env: { ...process.env,
        PATH: directory + ':' + process.env.PATH, GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REPOSITORY: 'synthetic/studio', INPUT_TAG: tag, GITHUB_OUTPUT: output },
      });
      assert.ok(readFileSync(output, 'utf8').includes(`promote=${expected}\n`), tag);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('native container builds and Plesk deployment are independent after the same quality gates', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  const build = workflow.split('  container-build:\n')[1].split('  container-publish:\n')[0];
  const publish = workflow.split('  container-publish:\n')[1].split('  deploy:\n')[0];
  const deploy = workflow.split('  deploy:\n')[1].split('  integration-state-postgres:\n')[0];
  assert.equal(build.match(/needs: \[[^\n]+\]/)?.[0], deploy.match(/needs: \[[^\n]+\]/)?.[0]);
  assert.match(build, /ubuntu-24\.04-arm/);
  assert.match(build, /arch: \[amd64, arm64\]/);
  assert.ok(build.includes('--cache-from "type=registry,ref=$image:buildcache-$ARCH"'));
  assert.ok(build.includes('--cache-to "type=registry,ref=$image:buildcache-$ARCH,mode=max,ignore-error=true"'));
  assert.equal(build.match(/ignore-error/g)?.length, 1);
  assert.match(build, /^ +--push \.$/m);
  assert.doesNotMatch(build, /continue-on-error: *true|\|\| *true/);
  assert.match(publish, /needs: \[container-build\]/);
  assert.match(publish, /imagetools inspect --raw/);
  assert.match(deploy, /Deploy over SSH/);
  assert.doesNotMatch(deploy, /docker buildx|container-build|container-publish/);
  assert.doesNotMatch(workflow, /tonistiigi\/binfmt/);
});

test('container promotion waits for registry visibility and fails closed on missing or invalid manifests', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  const publish = workflow.split('  container-publish:\n')[1].split('  deploy:\n')[0];
  const shell = publish.split('        run: |\n')[1].trimEnd().split('\n').map(line => line.replace(/^ {10}/, '')).join('\n');
  const directory = mkdtempSync(join(tmpdir(), 'studio-manifests-'));
  try {
    writeFileSync(join(directory, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    writeFileSync(join(directory, 'docker'), `#!/bin/bash
set -eu
printf '%s\\n' "$*" >> "$CALLS"
case "$1" in login|logout) exit 0;; esac
if [[ "$3" == create ]]; then exit 0; fi
if [[ "$3" != inspect || "$4" != --raw ]]; then exit 90; fi
[[ "$5" == *":sha-$GITHUB_SHA" ]] || exit 91
if [[ "$CASE" == missing && "$5" == *-web:* ]]; then exit 4; fi
if [[ "$CASE" == invalid && "$5" == *-web:* ]]; then
  echo '{"manifests":[{"platform":{"os":"linux","architecture":"amd64"}}]}'
  exit 0
fi
if [[ "$CASE" == delayed && "$5" == *-api:* ]]; then
  if [[ ! -e "$SEEN" ]]; then touch "$SEEN"; exit 4; fi
fi
echo '{"manifests":[{"platform":{"os":"linux","architecture":"amd64"}},{"platform":{"os":"linux","architecture":"arm64"}},{"platform":{"os":"unknown","architecture":"unknown"}}]}'
`, { mode: 0o755 });
    for (const scenario of ['delayed', 'missing', 'invalid']) {
      const calls = join(directory, scenario + '.calls');
      const env = { ...process.env, PATH: directory + ':' + process.env.PATH,
        CALLS: calls, SEEN: join(directory, scenario + '.seen'), CASE: scenario,
        GHCR_TOKEN: 'synthetic', GHCR_USERNAME: 'synthetic', GITHUB_SHA: sha };
      if (scenario === 'delayed') execFileSync('bash', ['-c', shell], { env });
      else assert.throws(() => execFileSync('bash', ['-c', shell], { env, stdio: 'pipe' }));
      const log = readFileSync(calls, 'utf8').trim().split('\n');
      const beta = log.filter(line => line.includes(':beta'));
      const apiReads = log.filter(line => /inspect --raw .*studio-api:/.test(line));
      const webReads = log.filter(line => /inspect --raw .*studio-web:/.test(line));
      if (scenario === 'delayed') {
        assert.equal(apiReads.length, 2);
        assert.equal(beta.length, 2);
        assert.ok(log.indexOf(beta[0]) > log.indexOf(webReads[0]));
        assert.ok(beta.every(line => line.endsWith(':sha-' + sha)));
      } else {
        assert.equal(beta.length, 0);
        assert.equal(webReads.length, scenario === 'missing' ? 6 : 1);
      }
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
