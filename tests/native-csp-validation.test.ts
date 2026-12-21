import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { toPortableOmiManuscript } from '../src/services/omiPortableFormat.ts';
import { validateOmiManuscriptSchema } from '../src/services/omiSchemaValidation.ts';
import { validateStudioManuscript } from '../src/services/manuscriptValidation.ts';
import { parseValidationReport, serializeValidationReport } from '../src/services/validationReport.ts';

// Run this file with --disallow-code-generation-from-strings. A top-level Ajv
// compiler import would fail before any test runs, as it did in the native app.
test('runtime forbids string compilation, matching the native script policy', () => {
  assert.throws(() => new Function('return true'), EvalError);
});

test('portable manuscript validation works with dynamic code generation forbidden', () => {
  const source = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Natív próba 😀' });
  const portable = toPortableOmiManuscript(source);
  assert.deepEqual(validateOmiManuscriptSchema(portable), []);
  assert.ok(validateOmiManuscriptSchema({ ...portable, locale: '!' }).length);
  assert.ok(validateOmiManuscriptSchema({ ...portable, id: '😀'.repeat(2049) }).length);
  assert.ok(validateOmiManuscriptSchema({ ...portable, createdAt: 'yesterday' }).length);
  assert.ok(validateOmiManuscriptSchema({ ...portable, assets: [{ id: 'image', mediaType: 'image/png', uri: 'http://[' }] }).length);
});

test('validation report generation, export and reopening work under the native policy', async () => {
  const source = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Natív próba' });
  const report = await validateStudioManuscript(source, { createdAt: '2026-11-02T12:00:00Z' });
  assert.deepEqual(parseValidationReport(serializeValidationReport(report)), report);
  assert.throws(() => parseValidationReport(JSON.stringify({ ...report, createdAt: '2026-02-30T12:00:00Z' })));
  assert.throws(() => parseValidationReport(JSON.stringify({ ...report, exclusions: [...report.exclusions, report.exclusions[0]] })));
});


test('profiled graphical text validates without runtime code generation', async () => {
  const { createTextBox } = await import('../src/model/textBoxes.ts');
  const { decodeTextBoxContent, TEXT_BOX_CONTENT_PROFILE } = await import('../src/model/textBoxContent.ts');
  assert.deepEqual(decodeTextBoxContent(createTextBox('Native Ő').content, TEXT_BOX_CONTENT_PROFILE).diagnostics, []);
  assert.deepEqual(decodeTextBoxContent('{}', TEXT_BOX_CONTENT_PROFILE).diagnostics, ['text-box-invalid-content']);
});


test('research project envelope validates and round-trips with dynamic code generation forbidden', async () => {
  const { createGraphWorkspace } = await import('../src/modules/genealogy/model.ts');
  const { createResearchProjectFile, parseResearchProjectFile } = await import('../src/modules/genealogy/projectFile.ts');
  const project = createResearchProjectFile(createGraphWorkspace());
  assert.deepEqual(parseResearchProjectFile(JSON.stringify(project)), project);
});

test('the SPEC-360 decision file validator runs under the native script policy', async () => {
  const { default: validate } = await import('../src/schemas/generated/graphReviewCheckpoint.js');
  const { readFile } = await import('node:fs/promises');
  const checkpoint = JSON.parse(await readFile(new URL('./fixtures/graph-review-checkpoint.json', import.meta.url), 'utf8'));
  assert.equal(validate(checkpoint), true);
  assert.equal(validate({ ...checkpoint, version: 'unsupported' }), false);
  assert.equal(validate({ ...checkpoint, notes: 'unexpected' }), false);
});
