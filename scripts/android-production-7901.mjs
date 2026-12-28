// One-off promotion of the reviewed bytes. No build, arbitrary inputs, or Git writes.
import { execFileSync } from 'node:child_process';
import { createHash, sign } from 'node:crypto';
import { appendFileSync, closeSync, openSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = 'open-manuscript-initiative/open-manuscript-studio';
const REF = 'refs/heads/release/android-production-7901';
const SOURCE = '43a6f6363984c995edee4d226112ac8c0cc394f7';
const RUN = 52314633314;
const ARTIFACT = 18060231295;
const ARCHIVE_SHA = 'acc3823c0a531398e8198e63d5dc77347a349a4072db56a86256fbfce74141e7';
export const SHA = '577c8a03f4afe9bedc5d4d6bc90bf153a76e448e2899d4a2b8947cb9a5993c82';
const CERT = '14b1c7d70a3d476f0a1471d1a9fd9076af1ec6da099f4548600f5207e1d07245';
const PACKAGE = 'org.openmanuscript.studio';
const CODE = 7901;
const PROJECT = 'open-manuscript-studio-508703';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const HOST = 'https://androidpublisher.googleapis.com';
const APP = '/androidpublisher/v3/applications/' + PACKAGE;
const digest = data => createHash('sha256').update(data).digest('hex');

class ReleaseError extends Error {}
function requireThat(ok, message) {
  if (!ok) throw new ReleaseError(message);
}
function report(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, message + '\n\n');
}

export function dispatch(env) {
  requireThat(env.GITHUB_REPOSITORY === REPO && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REF === REF && env.GITHUB_RUN_ATTEMPT === '1' &&
    env.GITHUB_WORKFLOW_REF === REPO + '/.github/workflows/android-release.yml@' + REF,
  'Wrong repository, workflow, branch or attempt. Use a new manual dispatch.');
  if (env.PUBLISH === 'false' && env.TRACK === 'verify_only' && env.REVIEW === 'choose_if_uploading') return false;
  requireThat(env.PUBLISH === 'true' && env.TRACK === 'production' &&
    ['automatic', 'play_console'].includes(env.REVIEW),
  'Use the three defaults for verification or approve production and choose a review mode.');
  return true;
}

export function verifySource({ tag, release, run, archive }) {
  requireThat(tag.object?.type === 'commit' && tag.object.sha === SOURCE &&
    release.id === 500939079 && release.tag_name === 'v1.0.0' && release.target_commitish === SOURCE &&
    release.published_at && release.draft === false && release.prerelease === false,
  'The stable tag or public release does not match the approval.');
  requireThat(run.id === RUN && run.run_number === 401 && run.run_attempt === 1 &&
    run.repository?.full_name === REPO && run.head_repository?.full_name === REPO &&
    run.workflow_id === 339121881 && run.path === '.github/workflows/android-release.yml' &&
    run.head_branch === 'main' && run.head_sha === SOURCE && run.event === 'workflow_dispatch' &&
    run.status === 'completed' && run.conclusion === 'success', 'Unexpected Android build provenance.');
  requireThat(archive?.id === ARTIFACT && archive.workflow_run?.id === RUN &&
    archive.workflow_run.head_sha === SOURCE && archive.name === 'open-manuscript-studio-android-signed' &&
    archive.expired === false && archive.size_in_bytes === 266163243 &&
    archive.digest === 'sha256:' + ARCHIVE_SHA, 'Signed artifact is missing, expired or changed. Do not rebuild automatically.');
}

export function verifyBytes(bytes) {
  requireThat(bytes.length === 134494938 && digest(bytes) === SHA, 'AAB size or SHA-256 mismatch.');
}

function verifyArtifact(env, file) {
  const api = (path, options = {}) => execFileSync('gh', ['api', 'repos/' + REPO + '/' + path], options);
  const get = path => JSON.parse(api(path).toString());
  const runs = 'actions/runs/' + RUN;
  requireThat(get('git/ref/heads/release/android-production-7901').object?.sha === env.GITHUB_SHA,
    'The dispatch branch moved. Check the current workflow before starting a new run.');
  verifySource({
    tag: get('git/ref/tags/v1.0.0'), release: get('releases/tags/v1.0.0'),
    run: get(runs), archive: get(runs + '/artifacts').artifacts.find(item => item.id === ARTIFACT),
  });
  const zip = join(env.RUNNER_TEMP, 'studio-401.zip');
  const fd = openSync(zip, 'wx', 0o600);
  try {
    api('actions/artifacts/' + ARTIFACT + '/zip', { stdio: ['ignore', fd, 'inherit'] });
  } finally { closeSync(fd); }
  requireThat(statSync(zip).size === 266163243 && digest(readFileSync(zip)) === ARCHIVE_SHA,
    'Downloaded archive does not match the original build.');
  const out = openSync(file, 'wx', 0o600);
  try {
    execFileSync('unzip', ['-p', zip, 'artifacts/play/app-universal-release.aab'],
      { stdio: ['ignore', out, 'inherit'] });
  } finally { closeSync(out); }
  verifyBytes(readFileSync(file));
  // These exact bytes passed bundletool, signature, manifest and 16 KB checks.
  // Check signing again without requiring a public CA for the Android upload key.
  execFileSync('jarsigner', ['-verify', file], { stdio: 'ignore' });
  const cert = execFileSync('keytool', ['-J-Duser.language=en', '-printcert', '-jarfile', file],
    { encoding: 'utf8' }).match(/SHA256:\s*([0-9A-Fa-f:]+)/g) ?? [];
  requireThat(cert.length === 1 && cert[0].slice(7).replace(/[:\s]/g, '').toLowerCase() === CERT,
    'Unexpected upload certificate.');
  report('Verified Studio 1.0.0 (7901), run 401, artifact 18060231295. AAB SHA-256: ' + SHA);
}

// Keep the service-account key in memory. Never trust a credential-supplied URL,
// follow a redirect with credentials, or print an assertion, token or response body.
export async function playClient(raw, send = fetch) {
  let key;
  try { key = JSON.parse(raw); } catch { throw new ReleaseError('Missing or invalid GOOGLE_PLAY_SERVICE_ACCOUNT_JSON.'); }
  requireThat(key?.type === 'service_account' && key.project_id === PROJECT &&
    key.client_email?.endsWith('@' + PROJECT + '.iam.gserviceaccount.com') && key.private_key,
  'The configured service account does not belong to the approved Google Cloud project.');
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: key.client_email, aud: TOKEN_URL, scope: 'https://www.googleapis.com/auth/androidpublisher',
    iat: now, exp: now + 600 };
  const jwt = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode(claims);
  const assertion = jwt + '.' + sign('RSA-SHA256', Buffer.from(jwt), key.private_key).toString('base64url');
  const auth = await send(TOKEN_URL, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  requireThat(auth.ok, 'Service account authentication failed (HTTP ' + auth.status + ').');
  const token = (await auth.json()).access_token;
  requireThat(typeof token === 'string' && token.length > 0, 'No Google access token.');
  return async (method, path, data) => {
    requireThat(path.startsWith(APP + '/') || path.startsWith('/upload' + APP + '/'), 'Unexpected Play endpoint.');
    const media = Buffer.isBuffer(data);
    const headers = { Authorization: 'Bearer ' + token };
    if (data !== undefined) headers['Content-Type'] = media ? 'application/octet-stream' : 'application/json';
    const res = await send(HOST + path, { method, headers, redirect: 'error',
      signal: AbortSignal.timeout(media ? 300000 : 90000), body: media ? data : JSON.stringify(data) });
    if (!res.ok) {
      const hint = res.status === 403 ? ' Check production release permission for this app.' : '';
      throw new ReleaseError('Google Play ' + method + ' ' + path.replace(/\/edits\/[^/:?]+/, '/edits/…') +
        ' returned HTTP ' + res.status + '.' + hint);
    }
    return method === 'DELETE' ? null : res.json();
  };
}

function checkBundle(bundle) {
  requireThat(bundle?.versionCode === CODE && bundle.sha256 === SHA,
    'Play returned a different version code or SHA-256. Do not retry the upload.');
}
function checkTrack(track) {
  const releases = track?.releases;
  const r = releases?.[0];
  requireThat(track?.track === 'production' && releases?.length === 1 && r.status === 'completed' &&
    r.versionCodes?.length === 1 && r.versionCodes[0] === String(CODE),
  'Play did not stage exactly 7901 for full production.');
}
function version(code) {
  requireThat(/^[1-9][0-9]*$/.test(String(code)) && Number.isSafeInteger(Number(code)),
    'Unexpected version code in Google Play.');
  return Number(code);
}
function inspectTracks(tracks) {
  const prod = tracks.filter(t => t.track === 'production');
  const current = prod[0]?.releases;
  requireThat(prod.length === 1 && current?.length === 1 && current[0].status === 'completed' &&
    current[0].versionCodes?.length === 1 && version(current[0].versionCodes[0]) < CODE,
  'Check production in Play Console. Refusing to replace a draft, rollout, multiple APKs or an equal/newer version.');
  for (const track of tracks) {
    for (const release of track.releases ?? []) {
      requireThat((release.versionCodes ?? []).every(c => version(c) <= CODE),
        'A newer version already exists on a Play track.');
    }
  }
}

const SUMMARIES = APP + '/tracks/production/releases';
const LIVE = 'RELEASE_LIFECYCLE_STATE_PUBLISHED';
async function lifecycle(call) {
  const result = await call('GET', SUMMARIES);
  requireThat(Array.isArray(result?.releases) && result.releases.length > 0,
    'No production history returned by Play. Check the existing release.');
  return result.releases;
}

// All writes go into one new edit. Stop on any uncertainty instead of retrying a
// mutation or changing review mode. Publishing overview also covers non-release changes.
export async function promote(call, bytes, review, log = report) {
  requireThat(['automatic', 'play_console'].includes(review), 'Select a review mode.');
  verifyBytes(bytes);
  const history = await lifecycle(call);
  requireThat(history.every(r => r.releaseLifecycleState === LIVE &&
    (r.activeArtifacts ?? []).every(a => version(a.versionCode) < CODE)),
  'Check Play Console. A production release is pending, already at 7901, or newer.');
  const edits = APP + '/edits';
  const { id } = await call('POST', edits, {});
  requireThat(typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id), 'Missing or invalid Play edit ID.');
  const edit = edits + '/' + id;
  let committing = false;
  try {
    inspectTracks((await call('GET', edit + '/tracks')).tracks);
    const bundles = (await call('GET', edit + '/bundles')).bundles ?? [];
    requireThat(bundles.every(b => version(b.versionCode) <= CODE), 'Play already has a newer bundle.');
    const existing = bundles.find(b => b.versionCode === CODE);
    if (existing) {
      checkBundle(existing);
      log('Reusing the identical 7901 bundle in Play. No second upload.');
    } else {
      checkBundle(await call('POST', '/upload' + edit + '/bundles?uploadType=media', bytes));
      log('Play received the exact 7901 AAB. The production edit is not yet committed.');
    }
    const target = edit + '/tracks/production';
    const release = { name: 'Open Manuscript Studio 1.0.0 (7901)', status: 'completed', versionCodes: [String(CODE)] };
    checkTrack(await call('PUT', target, { track: 'production', releases: [release] }));
    requireThat((await call('POST', edit + ':validate'))?.id === id, 'Play did not validate the edit.');
    checkTrack(await call('GET', target));
    const query = new URLSearchParams({ changesInReviewBehavior: 'ERROR_IF_IN_REVIEW',
      changesNotSentForReview: String(review === 'play_console') });
    committing = true;
    const committed = await call('POST', edit + ':commit?' + query);
    requireThat(committed?.id === id, 'Unexpected Play commit receipt.');
  } catch (error) {
    if (!committing) {
      try { await call('DELETE', edit); }
      catch { log('Could not confirm removal of the uncommitted edit. Check Play Console.'); }
    } else {
      log('Commit unconfirmed. Check Publishing overview and 7901 in Play before any new run. Do not switch review modes automatically.');
    }
    throw error;
  }
  log('Google Play accepted the production edit for 7901 (100%). ' + (review === 'automatic'
    ? 'Automatic review requested. This is not proof of availability.'
    : 'Review deferred. Submit the approved changes from Publishing overview.'));
  // A read failure after a confirmed commit must not encourage another upload.
  try {
    const rows = await lifecycle(call);
    const state = rows.find(r => r.activeArtifacts?.some(a => a.versionCode === CODE))?.releaseLifecycleState;
    if (/^RELEASE_LIFECYCLE_STATE_[A-Z_]+$/.test(state)) {
      log('Production 7901 reported by Play: ' + state);
      return;
    }
  } catch { /* The edit was already committed. */ }
  log('The post-commit status is not available yet. Check Play Console, do not re-upload.');
}

async function main(env, command) {
  // Read the original dispatch payload in both steps. Never trust a review mode
  // passed by another step, or reuse the test-track plan on this branch.
  const inputs = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).inputs;
  const publish = dispatch({ ...env, PUBLISH: inputs?.publish_to_play, TRACK: inputs?.play_track, REVIEW: inputs?.play_review });
  const file = join(env.RUNNER_TEMP, 'studio-7901.aab');
  if (command === 'verify') {
    verifyArtifact(env, file);
    appendFileSync(env.GITHUB_OUTPUT, 'production=' + publish + '\n');
    return;
  }
  requireThat(command === 'publish' && publish, 'Production was not requested.');
  const bytes = readFileSync(file);
  verifyBytes(bytes);
  const client = await playClient(env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON);
  await promote(client, bytes, inputs.play_review);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env, process.argv[2]).catch(error => {
    console.error(error instanceof ReleaseError ? error.message :
      'Unexpected verification or network error. Inspect the failed step and Play Console before retrying.');
    process.exitCode = 1;
  });
}
