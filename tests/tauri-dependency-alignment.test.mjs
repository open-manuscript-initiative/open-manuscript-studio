import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { lockedPackages } from '../scripts/check-tauri-glib-risk.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const cargo = lockedPackages(read('../src-tauri/Cargo.lock'));
const npm = JSON.parse(read('../package-lock.json')).packages;

// Tauri's native build rejects mismatched Rust/JS major-minor versions.
// Check the resolved versions, so a one-sided Dependabot lock update is caught
// before the expensive desktop and mobile bundle jobs.
for (const [rust, js] of [
  ['tauri', '@tauri-apps/api'],
  ['tauri-plugin-dialog', '@tauri-apps/plugin-dialog'],
  ['tauri-plugin-fs', '@tauri-apps/plugin-fs'],
  ['tauri-plugin-deep-link', '@tauri-apps/plugin-deep-link'],
  ['tauri-plugin-opener', '@tauri-apps/plugin-opener'],
]) {
  test(`${rust} and ${js} resolve to the same major-minor release`, () => {
    const native = cargo.filter(pkg => pkg.name === rust);
    assert.equal(native.length, 1, `expected exactly one locked ${rust}`);
    const frontend = npm[`node_modules/${js}`];
    assert.ok(frontend, `missing locked ${js}`);
    const majorMinor = version => version.split('.').slice(0, 2).join('.');
    assert.equal(majorMinor(native[0].version), majorMinor(frontend.version),
      `${rust} ${native[0].version} / ${js} ${frontend.version}: update both sides together`);
  });
}
