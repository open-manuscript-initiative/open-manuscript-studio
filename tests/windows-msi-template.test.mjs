import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const config = JSON.parse(read('../src-tauri/tauri.conf.json'));
const template = read('../src-tauri/installer/wix-main.wxs');

test('machine-wide MSI defaults to Program Files without a user registry install path', () => {
  assert.equal(config.bundle.windows.wix.template, 'installer/wix-main.wxs');
  assert.match(template, /InstallScope="perMachine"/);
  assert.match(template, /<Directory Id="\$\(var\.PlatformProgramFilesFolder\)" Name="PFiles">\s*<Directory Id="INSTALLDIR" Name="\{\{product_name\}\}"\s*\/>/);
  assert.doesNotMatch(template, /<Property\b[^>]*\bId="INSTALLDIR"|PrevInstallDirNoName|PrevInstallDirWithName/);
  assert.match(template, /<MajorUpgrade\b/);
});

test('the vendored WiX template is tied to the reviewed CLI release and license', () => {
  assert.equal(JSON.parse(read('../package.json')).scripts.tauri, 'npx @tauri-apps/cli@2.13.0');
  assert.match(template, /tauri-cli-v2\.13\.0/);
  assert.match(template, /3d80a64c0b2d804eb0d0a81ff4f938c40f868738/);
  assert.match(read('../src-tauri/installer/TAURI-WIX-LICENSE-MIT.txt'), /Copyright \(c\) 2017 - Present Tauri Apps Contributors/);
});
