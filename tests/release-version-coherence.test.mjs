import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateAndroidVersionCode } from '../scripts/prepare-android-version-code.mjs';

const read = (path) => readFileSync(path, 'utf8');
const json = (path) => JSON.parse(read(path));
const app = json('package.json');
const lock = json('package-lock.json');
const tauri = json('src-tauri/tauri.conf.json');
const android = json('src-tauri/tauri.android.conf.json');
const ios = json('src-tauri/tauri.ios.conf.json');

test('stable release uses one shared version across JS, native and lockfiles', () => {
  assert.equal(app.version, '1.0.0');
  assert.equal(lock.version, app.version);
  assert.equal(lock.packages[''].version, app.version);
  assert.equal(tauri.version, app.version);
  assert.equal(android.version, app.version);
  assert.match(read('src-tauri/Cargo.toml'), /^version = "1\.0\.0"$/m);
  assert.match(read('src-tauri/Cargo.lock'), /\[\[package\]\]\nname = "open-manuscript-studio"\nversion = "1\.0\.0"/);
});

test('mobile and Windows package counters are incremented coherently', () => {
  assert.equal(android.bundle.android.versionCode, 7500);
  assert.equal(ios.version, app.version);
  assert.equal(ios.bundle.iOS.bundleVersion, '41');
  assert.equal(tauri.bundle.windows.wix.version, '1.0.15.0');
  const offset = Number(read('.github/workflows/android-release.yml').match(/ANDROID_VERSION_CODE_RUN_OFFSET: '(\d+)'/)[1]);
  // Bound RC15 codes through Android Release run 394, including skipped builds.
  // The actual Play catalog maximum still needs a separate check.
  const current = android.bundle.android.versionCode;
  const previousCeiling = calculateAndroidVersionCode({ current: 7000, runNumber: 394, runOffset: 7000 });
  assert.ok(current > previousCeiling);
  assert.equal(offset, current);
  assert.equal(calculateAndroidVersionCode({ current, runNumber: 1, runOffset: offset }), current + 1);
});

test('release notes retain explicit security blockers, format stability and Go/No-Go', () => {
  const release = read(`docs/release/${app.version}.md`);
  const stage = read('docs/stabilization/nine-stage-release-gate.md');
  for (const identity of [app.version, tauri.bundle.windows.wix.version,
    'versionCode ' + android.bundle.android.versionCode, 'build ' + ios.bundle.iOS.bundleVersion]) {
    assert.ok(release.includes(identity), identity);
  }
  for (const marker of ['#765','#770','#774','#271','OMI-SPEC-320@0.3.0','Go/No-Go']) {
    assert.ok(release.includes(marker), marker);
  }
  assert.match(release, /NOT an independently certified/);
  assert.match(stage, /All nine development-stage PRs were merged/);
});
