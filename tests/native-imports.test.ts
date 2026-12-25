// Explicit developer test only. Execute the fixed examples in temporary
// directories using installed compilers, without accepting external input.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { exampleJob, extendedImports, importExamples } from '../scripts/code-tools/importExamples.mjs';
import { guest } from '../scripts/code-tools/guest.mjs';
import { runtimeSites, readImports } from '../src/components/code/runtime/importSamples.ts';
import { languageForFile } from '../src/model/codeFiles.ts';

for (const examples of [importExamples, extendedImports]) {
  for (const language of Object.keys(examples)) {
    test(language + (examples === extendedImports ? ' extended' : '') + ' native import trace', async () => {
      const { job, expected, count } = exampleJob(language, examples);
      const files = job.files.map(file => ({ ...file, language: languageForFile(file.name) }));
      const plan = runtimeSites(files[0]);
      assert.deepEqual(plan.sites, job.sites);
      const root = mkdtempSync(join(tmpdir(), 'omi-import-'));
      try {
        const response = await guest({ ...job, sites: plan.sites }, root);
        assert.deepEqual(response, { status: 'done', truncated: false, samples: [{ site: 0, value: expected, count }] });
        const report = readImports(files, plan, response);
        assert.ok('rows' in report);
        assert.deepEqual(report.rows[0].targets, files.length > 1 ? [1] : []);
      } finally { rmSync(root, { recursive: true, force: true }); }
    });
  }
}
