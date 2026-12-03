import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const script = fileURLToPath(new URL('../scripts/pdf-worker-deployment.sh', import.meta.url));
const files = [
  'workers/pdfWorkerServer.js', 'services/epubCheckExecutor.js',
  'services/vivliostylePdfRenderer.js', 'services/issuePdfSlice.js',
  'services/pressPdf.js', 'services/pressPdfPython.js',
  'security/pdfWorkerEnvironment.js', 'security/pdfWorkerTransport.js', 'security/pdfSubprocess.js',
];

test('worker deployment shell syntax', {skip: process.platform !== 'linux'}, () => {
  const result = spawnSync('bash', ['-n', script], {encoding:'utf8'});
  assert.equal(result.status, 0, result.stderr);
});

test('read-only comparison distinguishes identical, stale, invalid and missing modules', {skip: process.platform !== 'linux'}, t => {
  const root = mkdtempSync(join(tmpdir(), 'omi-worker-compare-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const source = join(root, 'build'), target = join(root, 'installed');
  for (const dir of [source, target]) {
    for (const file of files) {
      mkdirSync(dirname(join(dir,file)), {recursive:true});
      writeFileSync(join(dir,file), 'fixture '+file);
    }
  }
  const run = () => spawnSync('bash', [script, '--compare', source, target], {encoding:'utf8'});
  let result = run();
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.trim().split('\n').length,files.length);
  for (const file of files) assert.ok(result.stdout.includes('MATCH '+file));
  const installed = join(target,files[0]);
  writeFileSync(installed, 'stale');
  result=run();
  assert.equal(result.status,1);
  assert.ok(result.stdout.includes('DIFFERENT'));
  rmSync(installed);
  assert.equal(run().status,1);
  symlinkSync(join(source,files[0]),installed);
  assert.equal(run().status,1);
  rmSync(join(source,files[1]));
  assert.equal(run().status,2);
  symlinkSync(join(target,files[1]),join(source,files[1]));
  assert.equal(run().status,2);
});
