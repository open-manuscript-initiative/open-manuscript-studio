import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const countKeys = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'];

export function summarizeTap(output, exitCode, interrupted = false) {
  const end = output.trimEnd().split(/\r?\n/).slice(-12);
  const counts = Object.fromEntries(countKeys.map(key => {
    const matches = end.filter(line => new RegExp('^# ' + key + ' \\d+$').test(line));
    return [key, matches.length === 1 ? Number(matches[0].split(' ').pop()) : NaN];
  }));
  if (interrupted || !Object.values(counts).every(n => Number.isSafeInteger(n) && n >= 0) ||
      !counts.tests || counts.tests !== counts.pass + counts.fail + counts.cancelled + counts.skipped + counts.todo)
    return { status: 'error', counts: null };
  return {
    status: counts.fail ? 'failed' : exitCode !== 0 || counts.cancelled ? 'error' :
      !counts.pass || counts.skipped || counts.todo ? 'incomplete' : 'passed',
    counts,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const names = process.argv.slice(2);
  if (!names.length || !names.every(name => /^[a-z0-9-]+$/.test(name))) throw new Error('Invalid bounded suite');
  const files = names.map(name => 'tests/' + name + '.test.ts');
  // Only the isolated server cases substitute storage and session lookup.
  const flags = names.includes('omi-spec-310-authorization')
    ? ['--experimental-test-module-mocks', '--experimental-transform-types']
    : ['--experimental-strip-types'];
  const run = spawnSync(process.execPath, [
    '--test', ...flags, '--import', './tests/register-ts-extension-loader.mjs',
    '--test-reporter=tap', ...files,
  ], { encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
  process.stdout.write(run.stdout || '');
  process.stderr.write(run.stderr || '');
  const result = summarizeTap(run.stdout || '', run.status, Boolean(run.error || run.signal));
  const folder = '.generated/spec-observations';
  mkdirSync(folder, {recursive: true});
  writeFileSync(folder + '/' + names.join(',') + '.json', JSON.stringify({
    format: 'omi-studio-suite/1', commit: process.env.GITHUB_SHA || null,
    files, ...result,
  }, null, 2) + '\n');
  // Skipped/TODO cases are never a fully successful observation. Public job
  // metadata provides the suite verdict; counts are attached for review.
  if (result.status !== 'passed') process.exitCode = 1;
}
