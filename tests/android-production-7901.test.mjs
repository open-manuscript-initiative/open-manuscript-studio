import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dispatch, verifySource, verifyBytes, playClient, promote, SHA } from '../scripts/android-production-7901.mjs';

const repo = 'open-manuscript-initiative/open-manuscript-studio';
const ref = 'refs/heads/release/android-production-7901';
const source = '43a6f6363984c995edee4d226112ac8c0cc394f7';
const env = { GITHUB_REPOSITORY: repo, GITHUB_REF: ref, GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_WORKFLOW_REF: repo + '/.github/workflows/android-release.yml@' + ref, GITHUB_RUN_ATTEMPT: '1',
  PUBLISH: 'true', TRACK: 'production', REVIEW: 'automatic' };
const options = { PUBLISH: 'false', TRACK: 'verify_only', REVIEW: 'choose_if_uploading' };

test('only the exact defaults or an explicitly approved manual production dispatch pass', () => {
  assert.equal(dispatch({ ...env, ...options }), false);
  assert.equal(dispatch(env), true);
  assert.equal(dispatch({ ...env, REVIEW: 'play_console' }), true);
  for (const bad of [{ GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_REPOSITORY: 'fork/repo' },
    { GITHUB_REF: 'refs/heads/main' }, { GITHUB_REF: 'refs/tags/v1.0.0' }, { GITHUB_WORKFLOW_REF: 'other' },
    { GITHUB_EVENT_NAME: 'push' }, { GITHUB_EVENT_NAME: 'workflow_run' }, { PUBLISH: 'false' },
    { TRACK: 'internal' }, { TRACK: 'beta' }, { TRACK: 'verify_only' }, { REVIEW: 'choose_if_uploading' }]) {
    assert.throws(() => dispatch({ ...env, ...bad }));
  }
});

test('reject tag movement, unpublished releases, stale builds and substituted artifacts', () => {
  const valid = {
    tag: { object: { type: 'commit', sha: source } },
    release: { id: 500939079, tag_name: 'v1.0.0', target_commitish: source, published_at: '2026-12-28T13:47:39Z',
      draft: false, prerelease: false },
    run: { id: 52314633314, run_number: 401, run_attempt: 1, repository: { full_name: repo },
      head_repository: { full_name: repo }, workflow_id: 339121881, path: '.github/workflows/android-release.yml',
      event: 'workflow_dispatch', head_sha: source, head_branch: 'main', status: 'completed', conclusion: 'success' },
    archive: { id: 18060231295, name: 'open-manuscript-studio-android-signed',
      workflow_run: { id: 52314633314, head_sha: source }, size_in_bytes: 266163243, expired: false,
      digest: 'sha256:acc3823c0a531398e8198e63d5dc77347a349a4072db56a86256fbfce74141e7' },
  };
  verifySource(valid);
  for (const [key, change] of [['tag', { object: { type: 'commit', sha: 'other' } }],
    ['release', { draft: true }], ['release', { prerelease: true }], ['run', { run_attempt: 2 }],
    ['run', { head_sha: 'other' }], ['run', { conclusion: 'failure' }], ['run', { head_repository: null }],
    ['archive', { expired: true }], ['archive', { id: 1 }], ['archive', { digest: 'invalid' }]]) {
    assert.throws(() => verifySource({ ...valid, [key]: { ...valid[key], ...change } }));
  }
  assert.throws(() => verifyBytes(Buffer.from('not an AAB')), /SHA-256/);
});

test('credentials for a different project cannot reach OAuth', async () => {
  for (const raw of [undefined, 'not json', '{"type":"service_account","project_id":"other"}']) {
    await assert.rejects(playClient(raw, assert.fail), /account|credentials|JSON/);
  }
});

const app = '/androidpublisher/v3/applications/org.openmanuscript.studio';
const api = 'https://androidpublisher.googleapis.com';
test('only the fixed Google endpoints receive credentials, with no redirects or response echo', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const project = 'open-manuscript-studio-508703';
  const client = await playClient(JSON.stringify({ type: 'service_account', project_id: project,
    client_email: 'test@' + project + '.iam.gserviceaccount.com', token_uri: 'https://example.invalid/',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }), async (url, init) => {
    assert.equal(init.redirect, 'error');
    if (url === 'https://oauth2.googleapis.com/token') {
      const [header, payload, signature] = init.body.get('assertion').split('.');
      const claims = JSON.parse(Buffer.from(payload, 'base64url'));
      assert.equal(claims.aud, url);
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/androidpublisher');
      assert.ok(verify('RSA-SHA256', Buffer.from(header + '.' + payload), publicKey, Buffer.from(signature, 'base64url')));
      return Response.json({ access_token: 'test-only' });
    }
    assert.equal(url, api + app + '/edits');
    assert.equal(init.headers.Authorization, 'Bearer test-only');
    return new Response('sensitive response', { status: 403 });
  });
  await assert.rejects(client('GET', '//attacker.invalid/'), /Unexpected Play endpoint/);
  await assert.rejects(client('POST', app + '/edits', {}), e => /403/.test(e.message) && !/sensitive|test-only/.test(e.message));
});

// Use the exact already-verified bytes, never a production credential or network transport.
const file = process.env.STUDIO_TEST_AAB;
const bytes = file && readFileSync(file);
const bundleTest = (title, fn) => test(title, { skip: file ? false : 'requires the offline #401 AAB' }, fn);
const edit = app + '/edits/abc';
const track = { track: 'production', releases: [{ status: 'completed', versionCodes: ['7382'] }] };
const bundle = { versionCode: 7901, sha256: SHA };
const release = { status: 'completed', name: 'Open Manuscript Studio 1.0.0 (7901)', versionCodes: ['7901'] };
const staged = { track: 'production', releases: [release] };

function simulate(options = {}) {
  const requests = [], messages = [];
  let committed = false;
  async function fake(method, url, data) {
    const key = method + ' ' + url;
    requests.push(key);
    if (key === 'GET ' + app + '/tracks/production/releases') {
      if (committed && options.readFailure) throw new Error('timeout');
      return { releases: [{ releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_' + (options.state ?? 'PUBLISHED'),
        activeArtifacts: [{ versionCode: committed ? 7901 : (options.current ?? 7382) }] }] };
    }
    if (key === 'POST ' + app + '/edits') return { id: 'abc' };
    if (key === 'GET ' + edit + '/tracks') return { tracks: options.tracks ?? [track] };
    if (key === 'GET ' + edit + '/bundles') return { bundles: options.bundles ?? [] };
    if (key === 'POST /upload' + edit + '/bundles?uploadType=media') {
      assert.equal(data, bytes);
      return options.upload ?? bundle;
    }
    if (key === 'PUT ' + edit + '/tracks/production') {
      assert.deepEqual(data, staged);
      return options.put ?? staged;
    }
    if (key === 'POST ' + edit + ':validate') return { id: options.invalid ? 'other' : 'abc' };
    if (key === 'GET ' + edit + '/tracks/production') return options.readback ?? staged;
    if (key.startsWith('POST ' + edit + ':commit?')) {
      assert.equal(url, edit + ':commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW&changesNotSentForReview=' +
        String(options.mode === 'play_console'));
      if (options.uncertain) throw new Error('connection lost');
      committed = true;
      return { id: 'abc' };
    }
    if (key === 'DELETE ' + edit) return null;
    assert.fail('Unexpected request: ' + key);
  }
  return { requests, messages, run: () => promote(fake, bytes, options.mode ?? 'automatic', msg => messages.push(msg)) };
}

bundleTest('tampered payload rejected before any Play request', async () => {
  const damaged = Buffer.from(bytes);
  damaged[0] ^= 1;
  await assert.rejects(promote(assert.fail, damaged, 'automatic', assert.fail), /SHA-256/);
});
for (const mode of ['automatic', 'play_console']) {
  bundleTest('one validated full production commit, review mode ' + mode, async () => {
    const mock = simulate({ mode });
    await mock.run();
    assert.equal(mock.requests.length, 10);
    assert.equal(mock.requests.filter(q => q.includes(':commit?')).length, 1);
    assert.match(mock.messages.at(-1), /PUBLISHED/);
  });
}
bundleTest('already published or pending production release blocks even edit creation', async () => {
  for (const opts of [{ state: 'IN_REVIEW' }, { state: 'NOT_SENT_FOR_REVIEW' }, { current: 7901 }, { current: 7902 }]) {
    const mock = simulate(opts);
    await assert.rejects(mock.run(), /pending/);
    assert.equal(mock.requests.length, 1);
  }
});
bundleTest('identical stored AAB can be assigned without uploading it twice', async () => {
  const mock = simulate({ bundles: [bundle] });
  await mock.run();
  assert.ok(mock.requests.every(q => !q.includes('/upload/')));
});
bundleTest('unsafe state, wrong bundle or wrong receipt abandons only the new edit', async () => {
  for (const opts of [{ tracks: [] }, { tracks: [{ ...track, releases: [{ status: 'inProgress', versionCodes: ['7382'] }] }] },
    { tracks: [track, { track: 'internal', releases: [{ versionCodes: ['7902'] }] }] },
    { bundles: [{ versionCode: 8000 }] }, { bundles: [{ ...bundle, sha256: 'wrong' }] },
    { upload: { ...bundle, sha256: 'wrong' } }, { upload: { ...bundle, versionCode: 7900 } },
    { put: track }, { invalid: true }, { readback: track }]) {
    const mock = simulate(opts);
    await assert.rejects(mock.run(), /production|newer|different|validate/);
    assert.equal(mock.requests.at(-1), 'DELETE ' + edit);
    assert.ok(mock.requests.every(q => !q.includes(':commit')));
  }
});
bundleTest('ambiguous commit never triggers a retry, delete, or change of review mode', async () => {
  const mock = simulate({ uncertain: true });
  await assert.rejects(mock.run(), /connection lost/);
  assert.match(mock.requests.at(-1), /:commit/);
  assert.equal(mock.requests.filter(q => q.includes(':commit')).length, 1);
  assert.match(mock.messages.at(-1), /unconfirmed/);
});
bundleTest('delayed Play visibility does not repeat the upload', async () => {
  const mock = simulate({ readFailure: true });
  await mock.run();
  assert.match(mock.messages.at(-1), /do not re-upload/);
});
