import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import ts from 'typescript';

const script = fileURLToPath(new URL('../scripts/pdf-worker-deployment.sh', import.meta.url));
const linux = { skip: process.platform !== 'linux' };
const baseline = [
  'workers/pdfWorkerServer.js', 'services/epubCheckExecutor.js',
  'services/vivliostylePdfRenderer.js', 'services/issuePdfSlice.js',
  'services/pressPdf.js', 'services/pressPdfPython.js',
  'security/pdfWorkerEnvironment.js', 'security/pdfWorkerTransport.js', 'security/pdfSubprocess.js',
];
const additions = [
  'security/workstationWorkspace.js', 'security/workstationCancellation.js',
  'services/pressValidationConnection.js',
];
const files = [...baseline, ...additions];

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'omi-worker-compare-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'build'), target = join(root, 'installed'), backup = join(root, 'backup');
  for (const dir of [source, target]) {
    for (const name of files) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), 'fixture ' + name);
    }
  }
  mkdirSync(backup);
  const run = () => spawnSync('bash', [script, '--compare', source, target], { encoding: 'utf8' });
  // Source the read-only list mode to exercise the actual file operations
  // with synthetic directories. Never call activate, sudo or systemctl.
  const snapshot = action => spawnSync('bash', ['-c', `
    source "$1" --list-modules > /dev/null
    ${action}_modules "$2" "$3"
  `, 'test', script, target, backup], { encoding: 'utf8' });
  return { source, target, backup, run, snapshot };
}

test('worker deployment shell syntax', linux, () => {
  execFileSync('bash', ['-n', script]);
});

test('the fixed worker list covers static and lazy imports transitively', linux, () => {
  const listed = execFileSync('bash', [script, '--list-modules'], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(listed, files);
  // This CI step runs before server dependencies are installed. Erase type-only
  // imports, keeping import() expressions and re-exports in the emitted JS.
  const modules = new Set(['workers/pdfWorkerServer.js']);
  for (const name of modules) {
    const source = new URL('../server/src/' + name.replace(/\.js$/, '.ts'), import.meta.url);
    const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    });
    for (const { fileName } of ts.preProcessFile(outputText, true, true).importedFiles) {
      if (fileName.startsWith('node:') || fileName === 'zod') continue;
      assert.match(fileName, /^\.{1,2}\/.*\.js$/, 'Review new worker dependency ' + fileName);
      const dependency = posix.join(posix.dirname(name), fileName);
      assert.ok(listed.includes(dependency), name + ' needs ' + dependency);
      modules.add(dependency);
    }
  }
  assert.deepEqual([...modules].sort(), [...listed].sort());
});

test('read-only comparison distinguishes stale, missing and unsafe modules', linux, t => {
  const { source, target, run } = fixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), files.map(name => 'MATCH ' + name));
  const installed = join(target, files[0]);
  writeFileSync(installed, 'stale');
  const stale = run();
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /^DIFFERENT workers\/pdfWorkerServer.js$/m);
  rmSync(installed);
  const missing = run();
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /^MISSING installed module: workers\/pdfWorkerServer.js$/m);
  symlinkSync(join(source, files[0]), installed);
  assert.equal(run().status, 2);
  rmSync(installed);
  rmSync(join(source, files[1]));
  assert.equal(run().status, 2);
  symlinkSync(join(target, files[1]), join(source, files[1]));
  assert.equal(run().status, 2);
});

for (const count of [0, 1, 3]) {
  test('rollback restores original bytes and presence with ' + count + ' additions already installed', linux, t => {
    const { target, run, snapshot } = fixture(t);
    const absent = additions.slice(count);
    for (const file of absent) rmSync(join(target, file));
    assert.equal(run().status, absent.length ? 1 : 0);
    const before = snapshot('backup');
    assert.equal(before.status, 0, before.stderr);
    for (const file of files) writeFileSync(join(target, file), 'replacement');
    const restored = snapshot('restore');
    assert.equal(restored.status, 0, restored.stderr);
    for (const file of files) {
      const path = join(target, file);
      if (absent.includes(file)) assert.equal(existsSync(path), false);
      else assert.equal(readFileSync(path, 'utf8'), 'fixture ' + file);
    }
  });
}

test('incomplete baseline and symlink substitutions cannot be backed up as new files', linux, t => {
  const { source, target, snapshot } = fixture(t);
  rmSync(join(target, baseline[0]));
  assert.equal(snapshot('backup').status, 1);
  writeFileSync(join(target, baseline[0]), 'restored');
  rmSync(join(target, additions[0]));
  symlinkSync(join(source, 'absent'), join(target, additions[0]));
  assert.equal(snapshot('backup').status, 1);
});

test('losing a backup never authorizes deleting a previously installed addition', linux, t => {
  const { target, backup, snapshot } = fixture(t);
  assert.equal(snapshot('backup').status, 0);
  rmSync(join(backup, additions[0]));
  assert.equal(snapshot('restore').status, 1);
  assert.equal(readFileSync(join(target, additions[0]), 'utf8'), 'fixture ' + additions[0]);
});
