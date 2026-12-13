import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isNewerStudioVersion } from '../src/services/studioVersion.ts';

const androidPath = 'src-tauri/tauri.android.conf.json';
const skip = { build: false, track: '' };

export function androidReleasePlan({ eventName, event, repository, sha, readVersion, priorConclusion }) {
  if (eventName === 'workflow_dispatch') {
    const { publish_to_play, play_track } = event.inputs ?? {};
    if (publish_to_play !== 'true' && publish_to_play !== true) return { build: true, track: '' };
    if (!['internal', 'alpha', 'beta'].includes(play_track)) throw new Error('Choose a Play testing track.');
    return { build: true, track: play_track };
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
  return { build: true, track: 'internal' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH, GITHUB_REPOSITORY: repository,
    GITHUB_SHA: sha, GITHUB_OUTPUT } = process.env;
  const plan = androidReleasePlan({
    eventName, event: JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')), repository, sha,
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
  console.log(!plan.build ? 'No new Android release.' : 'Android target: ' + (plan.track || 'artifacts only'));
  appendFileSync(GITHUB_OUTPUT, 'build=' + plan.build + '\ntrack=' + plan.track + '\n');
}
