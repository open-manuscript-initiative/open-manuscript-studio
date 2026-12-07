import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseOmiJson } from '../src/services/omiPortableFormat.ts';
import { buildOmiContainer } from '../src/services/omiContainer.ts';
import { inspectOmiContainer } from '../src/services/omiContainerImport.ts';

const [phase, path] = process.argv.slice(2);
const source = parseOmiJson(readFileSync('tests/native-safe-save/old.omi.json', 'utf8'));
if (phase === 'prepare') {
  const bundle = await buildOmiContainer(source);
  assert.ok(bundle.validForExport, JSON.stringify(bundle.diagnostics));
  writeFileSync(path, bundle.bytes);
} else {
  assert.equal(phase, 'verify');
  const bytes = readFileSync(path);
  const plan = await inspectOmiContainer(bytes);
  assert.ok(plan.validForImport, JSON.stringify(plan.diagnostics));
  assert.deepEqual(plan.manuscript.sections, source.sections);
  assert.deepEqual(plan.manuscript.annotations, source.annotations);
  assert.deepEqual(plan.manuscript.revisionHistory, source.revisionHistory);
  assert.equal(plan.manuscript.headRevisionId, source.headRevisionId);
  console.log('Reopened restored OMI package including image, notes and revision history:', createHash('sha256').update(bytes).digest('hex'));
}
