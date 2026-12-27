import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isNewerStudioVersion } from '../src/services/studioVersion.ts';

const androidPath = 'src-tauri/tauri.android.conf.json';
const skip = { build: false, track: '' };
const artifacts = { build: true, track: '' };

function playUpload(track, reviewMode) {
  if (!['internal', 'alpha', 'beta'].includes(track)) throw new Error('Choose a Play testing track.');
  if (!['automatic', 'play_console'].includes(reviewMode)) {
    throw new Error('Choose a Play review mode explicitly: automatic or play_console.');
  }
  return { build: true, track, reviewMode };
}

export function androidReleasePlan({ eventName, event, repository, sha, readVersion, priorConclusion,
  internalReview = '' }) {
  if (eventName === 'workflow_dispatch') {
    const { publish_to_play, play_track, play_review } = event.inputs ?? {};
    if (publish_to_play !== 'true' && publish_to_play !== true) return artifacts;
    return playUpload(play_track, play_review);
  }

  const run = event.workflow_run;
  if (eventName !== 'workflow_run' || run?.event !== 'push' || run.conclusion !== 'success' ||
      run.path !== '.github/workflows/ci.yml' || run.head_repository?.full_name !== repository ||
      run.head_branch !== 'main' || run.head_sha !== sha) return skip;

  // Compare a merge with main before the merge, never with the topic branch.
  const previous = readVersion('HEAD^1');
  const current = readVersion('HEAD');
  if (!isNewerStudioVersion(current.version, previous.version)) return skip;
  if (!Number.isSafeInteger(current.code) || !Number.isSafeInteger(previous.code) ||
      current.code <= previous.code) throw new Error('Raise the Android versionCode before publishing.');

  // A retry that fixes a failed CI run may release; replaying green CI may not.
  if (!Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) throw new Error('Missing CI attempt.');
  for (let attempt = 1; attempt < run.run_attempt; attempt++) {
    if (priorConclusion(run.id, attempt) === 'success') return skip;
  }
  // An unconfigured build must neither submit pending changes nor force deferral.
  if (!internalReview || internalReview === 'artifacts_only') return artifacts;
  if (internalReview === 'play_console') return playUpload('internal', 'play_console');
  const approval = /^automatic:([0-9a-f]{40})$/.exec(internalReview);
  if (!approval) {
    throw new Error('ANDROID_INTERNAL_PLAY_REVIEW must be artifacts_only, play_console or automatic:<full commit SHA>.');
  }
  // Approval for a previous build cannot authorize another source revision.
  return approval[1] === sha ? playUpload('internal', 'automatic') : artifacts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH, GITHUB_REPOSITORY: repository,
    GITHUB_SHA: sha, GITHUB_OUTPUT } = process.env;
  const plan = androidReleasePlan({
    eventName, event: JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')), repository, sha,
    internalReview: process.env.ANDROID_INTERNAL_PLAY_REVIEW,
    readVersion(ref) {
      const read = path => JSON.parse(execFileSync('git', ['show', ref + ':' + path], { encoding: 'utf8' }));
      const { version, bundle } = read(androidPath);
      if (version !== read('package.json').version) throw new Error('Studio and Android versions differ.');
      return { version, code: bundle.android.versionCode };
    },
    priorConclusion(id, attempt) {
      const endpoint = 'repos/' + repository + '/actions/runs/' + id + '/attempts/' + attempt;
      return execFileSync('gh', ['api', endpoint, '--jq', '.conclusion'], { encoding: 'utf8' }).trim();
    },
  });
  const target = plan.track ? `${plan.track} (review: ${plan.reviewMode})` : 'artifacts only, no Play upload';
  const message = plan.build ? 'Android target: ' + target : 'No new Android release.';
  console.log(message);
  if (plan.build && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n');
  appendFileSync(GITHUB_OUTPUT, `build=${plan.build}\ntrack=${plan.track}\nreview_mode=${plan.reviewMode ?? ''}\n`);
}
