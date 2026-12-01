import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv2020/dist/2020.js';
import { validateReviewReport, reviewReportFreshness } from './fixtures/spec-340-contract/static/tools/validation-report-review-0.1.mjs';
import { artifactValidationManifest, type ArtifactValidationEvidence } from '../src/model/artifactValidationEvidence.ts';
import { reviewStudioCanonicalExchange } from '../scripts/review-studio-canonical-exchange.mjs';
import { summarizeStructuredLoss } from '../src/model/structuredExchangeLoss.ts';
import { digestBytes, createExchangeReport, exchangeProfile, finishExchangeReport, compareRoundTripInvariants, type ExchangeFormat } from '../src/model/exchange.ts';
import { assessmentOutcome, capabilityStatement, isAssessmentCurrent, MODEL_SUITE, runModelAssessment } from '../src/model/conformance.ts';
import { beginExportReport, ExportExchangeSession, OfficeImportPreparationError, prepareOfficeImport, reportExportArtifact, consumeOfficeImportReview, cancelOfficeImportReview } from '../src/services/exchangeSession.ts';
import type { DocxManuscriptImportPlan } from '../src/services/docxManuscriptImport.ts';
import { createStoreZip, textZipEntry } from '../src/services/simpleZip.ts';
import { toPortableOmiManuscript } from '../src/services/omiPortableFormat.ts';
import { listStudioExchangeAdapters, resolveStudioExchangeAdapter, isDirectExportFormat, isStudioExportAvailable, type DirectExportFormat, type OfficeImportFormat } from '../src/model/exchangeAdapterRegistry.ts';
import { buildRegisteredExport, prepareRegisteredOfficeImport } from '../src/services/exchangeAdapters.ts';
import { createVersionedTestManuscript } from './testManuscriptFixture.ts';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { stageOfficeImportCommit, commitStagedOfficeImport, cancelStagedOfficeImport } from '../src/services/reviewedOfficeCommit.ts';
import { executeValidationChecks, isValidationReportCurrent } from '../src/model/validation.ts';
import { validateStudioManuscript } from '../src/services/manuscriptValidation.ts';
import { buildWorkingStateReviewReport, currentWorkingStateReviewSubject, workingStateReviewManifest, type WorkingStateReviewReport } from '../src/services/workingStateReviewReport.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';
import { currentOfficeWorkspace, commitReviewedOfficeImportInMemory } from '../src/app/docxImportActions.ts';
import { confirmReviewedOfficeImport } from '../src/app/useReviewedOfficeConfirmation.ts';
import { createOfficeRecoveryRecord, decideOfficeRecovery, recoverySessionDigest, type OfficeRecoverySession } from '../src/services/officeImportRecovery.ts';
import { executeOfficeRecoveryTransaction, buildOfficeRecoverySession } from '../src/app/lastSessionPersistence.ts';
import { createSessionStorageQueue } from '../src/services/sessionStorageQueue.ts';
import { restoredWorkingSession } from '../src/services/documentSessionManager.ts';

const implementation = { name: 'Studio test', version: 'test', build: 'test', revision: 'test-sha', dependencies: 'test-deps' };
const bytes = new TextEncoder().encode('árvíztűrő 中文 العربية');

test('export application session binds inspected bytes and separates delivery, cancellation and failure', async () => {
  const job = await ExportExchangeSession.begin('pdf', 'synthetic source');
  await assert.rejects(job.deliverArtifact(() => ({ saved: true })), /OUTPUT_NOT_INSPECTED/);
  job.recordAdapterDiagnostics({ warnings: ['Known limitation', 42] });
  await job.inspectArtifact(new Blob(['%PDF-1.7 synthetic']));
  const { report: cancelled } = await job.deliverArtifact(() => ({ saved: false }));
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.lossless, false);
  assert.ok(cancelled.events.some((item) => item.code === 'ADAPTER_WARNING'));
  const invalid = await ExportExchangeSession.begin('pdf', 'synthetic source');
  await assert.rejects(invalid.inspectArtifact(new Blob(['not a PDF'])), /OUTPUT_INVALID/);
  await assert.rejects(invalid.deliverArtifact(() => ({ saved: true })), /OUTPUT_NOT_INSPECTED/);
  assert.ok(invalid.fail().events.some((item) => item.code === 'INVALID_ARTIFACT_ENVELOPE'));
  const valid = await ExportExchangeSession.begin('omi-json', 'exact source');
  const artifact = new Blob([JSON.stringify(toPortableOmiManuscript(createVersionedTestManuscript()))]);
  await valid.inspectArtifact(artifact);
  const { report: saved } = await valid.deliverArtifact(() => ({ saved: true }));
  assert.equal(saved.status, 'completed-with-loss');
  assert.equal(saved.output?.digest, digestBytes(new Uint8Array(await artifact.arrayBuffer())));
  saved.events.length = 0;
  assert.ok(valid.fail().events.some((item) => item.code === 'INSPECTION_INCOMPLETE'), 'Returned reports cannot mutate application session state');
});

test('versioned mappings separate direction and publication from semantic exchange', () => {
  assert.equal(exchangeProfile('import', 'docx').source, 'docx');
  assert.equal(exchangeProfile('export', 'docx').target, 'docx');
  assert.equal(exchangeProfile('export', 'pdf').projection, 'publication');
  assert.throws(() => exchangeProfile('import', 'pdf'), /MAPPING_UNAVAILABLE/);
});

test('reports bind actual bytes without mutating input or asserting zero loss', () => {
  const source = createExchangeReport(exchangeProfile('export', 'omi'), bytes, true);
  const before = structuredClone(source);
  const result = finishExchangeReport(source, bytes);
  assert.deepEqual(source, before);
  assert.equal(result.status, 'completed-with-loss');
  assert.equal(result.output?.digest, digestBytes(bytes));
  assert.equal(result.source.digest, result.output?.digest);
  assert.equal(result.coverage, 'incomplete');
  assert.equal(result.lossless, false);
  assert.equal(result.roundTrip, 'not-assessed');
  assert.ok(!JSON.stringify(result).includes('árvíztűrő'));
});

test('empty output and mandatory errors never yield completed output', () => {
  const report = createExchangeReport(exchangeProfile('export', 'docx'), bytes, true);
  assert.equal(finishExchangeReport(report, new Uint8Array()).status, 'failed');
  assert.equal(finishExchangeReport(report, bytes, [{ code: 'BROKEN_REFERENCE', severity: 'error', disposition: 'unverifiable', feature: 'note', sourceLocator: '/notes/1', consequence: 'Required note target missing' }]).status, 'failed');
});

test('round-trip evidence must exist and compare exact declared invariants', () => {
  assert.deepEqual(compareRoundTripInvariants(['text', 'language', 'notes'], { text: 'a', language: 'hu' }, { text: 'a', language: 'de' }), [
    { invariant: 'text', outcome: 'pass' }, { invariant: 'language', outcome: 'fail' }, { invariant: 'notes', outcome: 'indeterminate' },
  ]);
  assert.equal(compareRoundTripInvariants(['toString'], {}, {})[0].outcome, 'indeterminate');
});

test('office receipt retains the immutable source independently from editable candidate', async () => {
  const originalZip = createStoreZip([textZipEntry('word/document.xml', 'source')]);
  const original = new File([originalZip.buffer as ArrayBuffer], 'test.docx');
  const plan = { title: 'Editable', sections: [], warnings: [{ code: 'text-boxes-flattened', severity: 'warning', message: 'Flattened' }] } as DocxManuscriptImportPlan;
  const receipt = await prepareOfficeImport(original, 'docx', async (file) => {
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), originalZip);
    return plan;
  });
  plan.title = 'Changed';
  assert.deepEqual(new Uint8Array(await receipt.original.arrayBuffer()), originalZip);
  assert.equal(receipt.report.status, 'prepared');
  assert.equal(receipt.report.events[1].code, 'text-boxes-flattened');
  await assert.rejects(prepareOfficeImport(original, 'odt', async () => plan), /INVALID_SOURCE/);
  await assert.rejects(prepareOfficeImport({ size: 201 * 1024 * 1024 } as File, 'docx', async () => plan), /RESOURCE_LIMIT/);
});

test('failed parsing never returns a committable receipt or modifies the original', async () => {
  const original = new File([createStoreZip([textZipEntry('content.xml', 'unchanged')]).buffer as ArrayBuffer], 'bad.odt');
  await assert.rejects(prepareOfficeImport(original, 'odt', async () => { throw new Error('invalid XML'); }), (error) => {
    assert.ok(error instanceof OfficeImportPreparationError);
    assert.equal(error.report.status, 'failed');
    assert.equal(error.original, original);
    return true;
  });
  assert.ok((await original.arrayBuffer()).byteLength > 30);
});

test('asynchronous artifact receipts hash actual bytes and reject wrong output envelopes', async () => {
  const source = 'private manuscript text';
  const report = await beginExportReport('docx', source);
  assert.equal(report.source.digest, digestBytes(new TextEncoder().encode(source)));
  const invalid = await reportExportArtifact(report, new Blob(['not a zip']));
  assert.equal(invalid.status, 'failed');
  assert.ok(invalid.events.some((item) => item.code === 'INVALID_ARTIFACT_ENVELOPE'));
  const zip = createStoreZip([textZipEntry('word/document.xml', '<document/>')]);
  const valid = await reportExportArtifact(report, new Blob([zip]));
  assert.equal(valid.status, 'completed-with-loss');
  assert.equal(valid.output?.digest, digestBytes(zip));
  assert.equal(valid.validation.status, 'not-run');
  assert.equal(valid.coverage, 'incomplete');
});

test('disclosures are build-bound and never fabricate support for undeclared features', () => {
  const statement = capabilityStatement(implementation, 'web');
  assert.equal(statement.assertionLevel, 'disclosure');
  assert.equal(statement.verification, 'not-independent');
  assert.equal(statement.outcome, 'indeterminate');
  const collaboration = statement.capabilities.find((item) => item.specification === 'OMI-SPEC-190');
  assert.equal(collaboration?.status, 'conditional');
  assert.ok(collaboration?.prerequisites.length);
});

test('suite accounts for all 72 Draft requirements, without promoting partial evidence', () => {
  const report = runModelAssessment(implementation, 'test');
  assert.equal(report.evidence.coverage.length, 72);
  assert.equal(new Set(report.evidence.coverage.map((item) => item.requirement)).size, 72);
  assert.ok(report.evidence.results.every((item) => item.status === 'pass'));
  assert.ok(report.evidence.coverage.some((item) => item.status === 'not-run'));
  assert.equal(report.evidence.outcome, 'indeterminate');
  assert.equal(report.evidence.complete, false);
  assert.equal(MODEL_SUITE.approved, false);
});

test('mandatory failure dominates missing evidence and unapproved suites cannot pass', () => {
  assert.equal(assessmentOutcome(['pass', 'fail', 'not-run'], false, false, false), 'nonconformant');
  for (const status of ['skip', 'error', 'not-run'] as const) assert.equal(assessmentOutcome(['pass', status], true, true, true), 'indeterminate');
  assert.equal(assessmentOutcome([], true, true, true), 'indeterminate');
  assert.equal(assessmentOutcome(['pass'], true, false, true), 'indeterminate');
  assert.equal(assessmentOutcome(['pass'], true, true, true), 'conformant');
});

test('evidence becomes stale for changed builds, dependencies, environment or tampered results', () => {
  const report = runModelAssessment(implementation, 'web');
  assert.equal(isAssessmentCurrent(report, implementation, 'web'), true);
  assert.equal(isAssessmentCurrent(report, { ...implementation, revision: 'new' }, 'web'), false);
  assert.equal(isAssessmentCurrent(report, { ...implementation, dependencies: 'new' }, 'web'), false);
  assert.equal(isAssessmentCurrent(report, implementation, 'android'), false);
  report.evidence.results[0].status = 'fail';
  assert.equal(isAssessmentCurrent(report, implementation, 'web'), false);
});


test('exchange inspection refuses fake and truncated ZIPs rather than reporting completed export', async () => {
  const report = await beginExportReport('docx', 'source');
  const validZip = createStoreZip([textZipEntry('word/document.xml', 'known synthetic fixture')]);
  const ok = await reportExportArtifact(report, new Blob([validZip]));
  assert.equal(ok.status, 'completed-with-loss');
  assert.equal(ok.validation.status, 'not-run', 'Envelope preflight is not DOCX semantic validation');
  for (const bytes of [
    new Uint8Array([0x50, 0x4b, 3, 4]),
    validZip.slice(0, validZip.length - 12),
    new Uint8Array(validZip.length).fill(0x50),
  ]) {
    const rejected = await reportExportArtifact(report, new Blob([bytes]));
    assert.equal(rejected.status, 'failed');
    assert.ok(rejected.events.some((event) => event.code === 'INVALID_ARTIFACT_ENVELOPE'));
    assert.equal(rejected.output, undefined);
  }
  const tampered = validZip.slice();
  const central = tampered.findIndex((byte, index) => byte === 0x50 &&
    tampered[index + 1] === 0x4b && tampered[index + 2] === 1 && tampered[index + 3] === 2);
  assert.ok(central > 0);
  tampered[central] = 0;
  assert.equal((await reportExportArtifact(report, new Blob([tampered]))).status, 'failed');
});

test('exchange inspection requires canonical OMI JSON and a JATS article envelope', async () => {
  const manuscript = createVersionedTestManuscript();
  const valid = JSON.stringify(toPortableOmiManuscript(manuscript));
  const source = await beginExportReport('omi-json', valid);
  assert.equal((await reportExportArtifact(source, new Blob([valid]))).status, 'completed-with-loss');

  for (const value of [
    '{ "synthetic": true }',
    '<html><body>not JSON</body></html>',
    '{"omi":{"version":"999.0.0","format":"manuscript"}}',
  ]) {
    const inspected = await reportExportArtifact(source, new Blob([value]));
    assert.equal(inspected.status, 'failed');
    assert.ok(inspected.events.some((event) => event.code === 'INVALID_ARTIFACT_ENVELOPE'));
  }

  const jats = await beginExportReport('jats', 'source');
  assert.equal((await reportExportArtifact(jats, new Blob(['<p>arbitrary content</p>']))).status, 'failed');
  const article = await reportExportArtifact(jats,
    new Blob(['<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE article SYSTEM "local.dtd"><article dtd-version="1.4"><front/><body/></article>']));
  assert.equal(article.status, 'completed-with-loss');
  assert.equal(article.validation.status, 'not-run', 'DTD validation remains a separate mandatory release gate');
});


test('office preflight rejects fake or broken DOCX/ODT archives and preserves source bytes', async () => {
  const invalid = new File(['not a ZIP package'], 'fake.docx');
  let parserInvoked = false;
  await assert.rejects(
    prepareOfficeImport(invalid, 'docx', async () => {
      parserInvoked = true;
      throw new Error('Should not be invoked for invalid input.');
    }),
    (error) => {
      assert.ok(error instanceof OfficeImportPreparationError);
      assert.equal(error.original, invalid);
      assert.equal(error.report.status, 'failed');
      assert.ok(error.report.events.some((event) => event.code === 'INVALID_SOURCE_ENVELOPE'));
      return true;
    },
  );
  assert.equal(parserInvoked, false);
  assert.equal(await invalid.text(), 'not a ZIP package');
});

test('office preflight rejects a parser that returns a non-committable candidate', async () => {
  const zip = createStoreZip([textZipEntry('content.xml', '<office:text/>')]);
  const original = new File([zip.buffer as ArrayBuffer], 'candidate.odt');
  await assert.rejects(
    prepareOfficeImport(original, 'odt', async () => ({
      title: 'Missing editable document sections', warnings: [],
    } as unknown as DocxManuscriptImportPlan)),
    (error) => {
      assert.ok(error instanceof OfficeImportPreparationError);
      assert.equal(error.report.status, 'failed');
      assert.ok(error.report.events.some((event) => event.code === 'INVALID_IMPORT_CANDIDATE'));
      return true;
    },
  );
  assert.deepEqual(new Uint8Array(await original.arrayBuffer()), zip);
});

test('SPEC-350 capability disclosure includes explicitly limited Draft plugin and API scopes', () => {
  const declaration = capabilityStatement(implementation, 'web');
  const plugin = declaration.capabilities.find((item) => item.specification === 'OMI-SPEC-300');
  const api = declaration.capabilities.find((item) => item.specification === 'OMI-SPEC-310');
  assert.equal(plugin?.status, 'partial');
  assert.equal(api?.status, 'conditional');
  assert.ok(plugin?.limitations.some((x) => x.includes('does not execute plugin code')));
  assert.ok(api?.limitations.some((x) => x.includes('does not authorize')));
  assert.equal(declaration.verification, 'not-independent');
  assert.equal(declaration.outcome, 'indeterminate');
});

test('SPEC-350 rejects rewritten, incomplete or overclaimed self-assessments even with a recomputed digest', () => {
  const original = runModelAssessment(implementation, 'web');
  assert.equal(isAssessmentCurrent(original, implementation, 'web'), true);

  function rehash(evidence: typeof original.evidence): string {
    return digestBytes(new TextEncoder().encode(JSON.stringify(evidence)));
  }
  const changes: Array<(report: typeof original) => void> = [
    (r) => { r.evidence.coverage.pop(); },
    (r) => { r.evidence.results.pop(); },
    (r) => { r.evidence.results[0]!.status = 'skip'; },
    (r) => { r.evidence.results[0]!.fixtureDigest = 'sha256:' + '0'.repeat(64); },
    (r) => { r.evidence.coverage[0]!.status = r.evidence.coverage[0]!.status === 'not-run' ? 'partially-evidenced' : 'not-run'; },
    (r) => { Object.assign(r.evidence, { verification: 'independent' }); },
    (r) => { Object.assign(r.evidence, { complete: true, outcome: 'conformant' }); },
    (r) => { Object.assign(r.evidence.suite, { approved: true }); },
    (r) => { Object.assign(r.evidence, { waivers: ['unapproved-bypass'] }); },
  ];
  for (const tamper of changes) {
    const altered = structuredClone(original);
    tamper(altered);
    altered.evidenceDigest = rehash(altered.evidence);
    assert.equal(isAssessmentCurrent(altered, implementation, 'web'), false);
  }
  assert.equal(isAssessmentCurrent(original, implementation, 'web'), true,
    'Validation must not mutate the original report');
});


test('Office candidate review is bound to the exact prepared plan and report', async () => {
  const zip = createStoreZip([textZipEntry('word/document.xml', 'source')]);
  const source = new File([zip.buffer as ArrayBuffer], 'review.docx');
  const prepare = () => prepareOfficeImport(source, 'docx', async () => ({
    title: 'Reviewed', sections: [], warnings: [],
  } as unknown as DocxManuscriptImportPlan));
  const receipt = await prepare();
  assert.equal(receipt.report.preparedCandidate?.digest,
    digestBytes(new TextEncoder().encode(JSON.stringify(receipt.plan))));
  assert.throws(() => consumeOfficeImportReview({ ...receipt }), /IMPORT_REVIEW_INVALID/);
  const tampered = await prepare();
  tampered.plan.title = 'Replaced candidate';
  assert.throws(() => consumeOfficeImportReview(tampered), /IMPORT_REVIEW_INVALID/);
  const changedReport = await prepare();
  changedReport.report.events.length = 0;
  assert.throws(() => consumeOfficeImportReview(changedReport), /IMPORT_REVIEW_INVALID/);
  const changedSource = await prepare();
  changedSource.original = new File(['different'], 'review.docx');
  assert.throws(() => consumeOfficeImportReview(changedSource), /IMPORT_REVIEW_INVALID/);
  assert.equal(consumeOfficeImportReview(receipt).title, 'Reviewed');
  assert.throws(() => consumeOfficeImportReview(receipt), /IMPORT_REVIEW_INVALID/);
  assert.deepEqual(new Uint8Array(await source.arrayBuffer()), zip);
});

test('Office review cannot be consumed after cancellation or known adapter error', async () => {
  const zip = createStoreZip([textZipEntry('content.xml', 'source')]);
  const source = new File([zip.buffer as ArrayBuffer], 'review.odt');
  const receipt = await prepareOfficeImport(source, 'odt', async () => ({
    title: 'Reviewed', sections: [], warnings: [],
  } as unknown as DocxManuscriptImportPlan));
  cancelOfficeImportReview(receipt);
  assert.throws(() => consumeOfficeImportReview(receipt), /IMPORT_REVIEW_INVALID/);
  const failed = await prepareOfficeImport(source, 'odt', async () => ({
    title: 'Incomplete', sections: [], warnings: [{ code: 'BROKEN_REFERENCE', severity: 'error', message: 'Broken reference' }],
  } as unknown as DocxManuscriptImportPlan));
  assert.throws(() => consumeOfficeImportReview(failed), /IMPORT_REVIEW_INVALID/);
  assert.equal(failed.report.status, 'prepared');
  assert.ok(failed.report.events.some((event) => event.severity === 'error'));
});

test('reviewed export delivers only the original inspected immutable Blob', async () => {
  const job = await ExportExchangeSession.begin('pdf', 'source');
  const bytes = new TextEncoder().encode('%PDF-1.7 reviewed content');
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const inspected = await job.inspectArtifact(blob);
  assert.notEqual(inspected, blob);
  assert.equal(inspected.type, 'application/pdf');
  let calls = 0;
  let received: Blob | undefined;
  const delivery = job.deliverArtifact((candidate) => {
    calls++;
    received = candidate;
    return { saved: true, path: 'example.pdf' };
  });
  assert.equal(calls, 1, 'trusted browser delivery port runs synchronously within click');
  await assert.rejects(job.deliverArtifact(() => { calls++; return { saved: true }; }), /OUTPUT_NOT_INSPECTED/);
  const result = await delivery;
  assert.equal(received, inspected);
  assert.deepEqual(new Uint8Array(await inspected.arrayBuffer()), bytes);
  assert.equal(result.report.output?.digest, digestBytes(bytes));
  assert.equal(result.delivery.path, 'example.pdf');
  assert.equal(calls, 1);
  assert.throws(() => job.recordAdapterDiagnostics({ warnings: ['late warning'] }), /EXPORT_SESSION_CLOSED/);
  await assert.rejects(job.inspectArtifact(new Blob(['%PDF-1.7 substitute'])), /EXPORT_SESSION_CLOSED/);
  assert.equal(job.fail().status, 'completed-with-loss', 'terminal result cannot be rewritten');
});

test('export inspection and delivery reject replay, late inspection and failed ports', async () => {
  const job = await ExportExchangeSession.begin('pdf', 'source');
  const inspection = job.inspectArtifact(new Blob(['%PDF-1.7 approved']));
  await assert.rejects(job.inspectArtifact(new Blob(['%PDF-1.7 replaced'])), /EXPORT_SESSION_CLOSED/);
  await assert.rejects(job.deliverArtifact(() => ({ saved: true })), /OUTPUT_NOT_INSPECTED/);
  await inspection;
  await assert.rejects(job.deliverArtifact(() => { throw new Error('write failed'); }), /write failed/);
  assert.equal(job.fail().status, 'failed');
  await assert.rejects(job.deliverArtifact(() => ({ saved: true })), /OUTPUT_NOT_INSPECTED/);

  const abandoned = await ExportExchangeSession.begin('pdf', 'source');
  const pending = abandoned.inspectArtifact(new Blob(['%PDF-1.7 abandoned']));
  abandoned.fail();
  await assert.rejects(pending, /EXPORT_SESSION_CLOSED/);
  await assert.rejects(abandoned.deliverArtifact(() => ({ saved: true })), /OUTPUT_NOT_INSPECTED/);
  assert.equal(abandoned.fail().status, 'failed');
});

test('export delivery cannot claim success when the port returns an invalid receipt', async () => {
  const job = await ExportExchangeSession.begin('pdf', 'source');
  await job.inspectArtifact(new Blob(['%PDF-1.7 candidate']));
  await assert.rejects(job.deliverArtifact(() => ({ saved: 'yes' } as unknown as { saved: boolean })), /INVALID_DELIVERY_RESULT/);
  assert.equal(job.fail().status, 'failed');
});


test('Studio adapter registry declares only existing scoped routes and preserves platform eligibility', () => {
  const routes = listStudioExchangeAdapters();
  assert.equal(routes.length, 15);
  assert.equal(new Set(routes.map(route => route.id)).size, routes.length);
  assert.deepEqual(routes.filter(route => route.direction === 'import').map(route => route.format), ['docx', 'odt']);
  assert.equal(routes.filter(route => route.invocation === 'direct-export').length, 9);
  assert.equal(routes.filter(route => route.invocation === 'host-composed-export').length, 4);
  assert.ok(routes.every(route => route.evidence === 'partial' && route.formatEdition === 'unverified'));
  assert.ok(Object.isFrozen(routes) && routes.every(Object.isFrozen));
  assert.deepEqual(routes.filter(route => route.direction === 'export' && !route.mobile).map(route => route.format).sort(), ['idml', 'mif', 'sla', 'xtg']);
  for (const route of routes) {
    assert.equal(isStudioExportAvailable(route.format, false), true);
    assert.deepEqual(exchangeProfile(route.direction, route.format).adapter, route);
    assert.equal(exchangeProfile(route.direction, route.format).projection, route.projection);
    if (route.direction === 'export') {
      assert.equal(isDirectExportFormat(route.format), route.invocation === 'direct-export');
      assert.equal(isStudioExportAvailable(route.format, true), route.mobile);
    }
  }
  assert.throws(() => resolveStudioExchangeAdapter('import', 'epub'), /MAPPING_UNAVAILABLE/);
  assert.throws(() => resolveStudioExchangeAdapter('export', '__proto__'), /MAPPING_UNAVAILABLE/);
});

test('registered direct export generates an actual inspected canonical JSON artifact', async () => {
  const manuscript = createVersionedTestManuscript();
  const result = await buildRegisteredExport('omi-json', manuscript);
  const session = await ExportExchangeSession.begin('omi-json', JSON.stringify(manuscript));
  await session.inspectArtifact(result.blob);
  const { report } = await session.deliverArtifact(() => ({ saved: true }));
  assert.ok(result.fileName.endsWith('.omi.json'));
  assert.equal(report.output?.digest, digestBytes(new Uint8Array(await result.blob.arrayBuffer())));
  assert.equal(report.mapping.adapter?.id, 'urn:omi:studio:adapter:export:omi-json');
  assert.equal(report.lossless, false);
  await assert.rejects(buildRegisteredExport('pdf' as DirectExportFormat, manuscript), /MAPPING_UNAVAILABLE/);
});

test('registered Office imports reject wrong routes and malformed source before candidate review', async () => {
  await assert.rejects(prepareRegisteredOfficeImport(new File(['fake'], 'test.docx'), 'docx'), OfficeImportPreparationError);
  await assert.rejects(prepareRegisteredOfficeImport(new File(['fake'], 'test.odt'), 'odt'), OfficeImportPreparationError);
  await assert.rejects(prepareRegisteredOfficeImport(new File(['fake'], 'test.pdf'), 'pdf' as OfficeImportFormat), /MAPPING_UNAVAILABLE/);
});


test('local conversion receipts disclose the canonical contract boundary and do not claim a wire result', async () => {
  const office = createStoreZip([textZipEntry('word/document.xml', 'source')]);
  const receipt = await prepareOfficeImport(new File([office.buffer as ArrayBuffer], 'source.docx'), 'docx', async () => ({
    title: 'Reviewed', sections: [], warnings: [],
  } as unknown as DocxManuscriptImportPlan));
  const canonical = receipt.report.canonicalContract!;
  assert.equal(canonical.status, 'not-run');
  assert.equal(canonical.contract.specVersion, '0.7.0');
  assert.equal(canonical.contract.canonicalVersion, '0.3.0');
  assert.ok(canonical.blockers.includes('SOURCE_VERSION_UNKNOWN'));
  assert.ok(canonical.blockers.includes('CANONICAL_ARTIFACT_UNBOUND'));
  assert.equal(canonical.commitAuthorized, false);
  const session = await ExportExchangeSession.begin('docx', 'local state');
  await session.inspectArtifact(new Blob([office]));
  const { report } = await session.deliverArtifact(() => ({ saved: true }));
  assert.equal(report.canonicalContract?.status, 'not-run');
  assert.ok(report.canonicalContract?.blockers.includes('MANDATORY_INVARIANTS_UNPROVEN'));
  assert.equal(report.canonicalContract?.commitAuthorized, false);
  const pdf = await beginExportReport('pdf', 'local state');
  assert.deepEqual(pdf.canonicalContract?.blockers, ['ROUTE_OUTSIDE_CANONICAL_SCOPE']);
});

function canonicalWireFixture() {
  const profileBytes = readFileSync(new URL('./fixtures/spec-340-contract/static/examples/omi-exchange/0.1.0/canonical-mapping-profile.json', import.meta.url));
  const p = JSON.parse(profileBytes.toString('utf8'));
  const sourceBytes = createStoreZip([textZipEntry('word/document.xml', 'synthetic input')]);
  const optionsBytes = new TextEncoder().encode('{}');
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  // Real source bytes, but not a proven native edition or authorized mapping.
  // The only truthful wire result for this blocked preflight is termination.
  const q = {
    profile: 'urn:omi:profile:transformation-request:0.1.0', requestId: 'studio-review-test',
    negotiation: {
      specVersion: p.specVersion, operation: p.operation, mapping: { id: p.id, version: p.version },
      source: { format: 'docx', versionDetection: 'unknown' },
      target: { format: 'omi', version: '0.3.0' }, canonicalVersion: '0.3.0',
      requiredInvariants: p.invariants.required, satisfiedPreconditions: ['original-retained'],
      policy: { authorization: 'unknown', externalResources: 'unknown', activeContent: 'unknown', originalRetained: true },
    },
    mappingDigest: digestBytes(profileBytes), sourceArtifact: { digest: digestBytes(sourceBytes), bytes: sourceBytes.byteLength },
    optionsDigest: digestBytes(optionsBytes), engine: { id: 'studio-test', version: 'test' },
    limits: { maxBytes: 4 * 1024 * 1024, maxDepth: 64, maxTimeMs: 5000 },
    privateData: 'excluded', purpose: 'semantic-interchange', commitMode: 'review-only',
  };
  const requestBytes = encode(q);
  const r = {
    profile: 'urn:omi:profile:transformation-result:0.1.0', requestId: q.requestId, requestDigest: digestBytes(requestBytes),
    mappingDigest: q.mappingDigest, sourceDigest: q.sourceArtifact.digest, engine: q.engine,
    status: 'failed', coverage: 'incomplete', candidate: null as null | object,
    validation: { outcome: 'not-run', subjectDigest: null as string | null, evidenceDigest: null as string | null },
    invariants: [], loss: { state: 'unknown', reportDigest: null },
    recovery: { originalDigest: q.sourceArtifact.digest, retained: true }, terminationCode: 'FAILED' as string | null,
  };
  return { profileBytes, sourceBytes, optionsBytes, requestBytes, q, r, encode };
}
test('pinned canonical reviewer accepts bound termination but refuses altered raw source or request', () => {
  const f = canonicalWireFixture();
  const input = { profileBytes: f.profileBytes, sourceBytes: f.sourceBytes, optionsBytes: f.optionsBytes, requestBytes: f.requestBytes, resultBytes: f.encode(f.r) };
  const checked = reviewStudioCanonicalExchange(input);
  assert.equal(checked.outcome, 'consistent-within-scope', JSON.stringify(checked));
  assert.equal(checked.evidenceStatus, 'unverified');
  const altered = reviewStudioCanonicalExchange({ ...input, sourceBytes: new TextEncoder().encode('substitute') });
  assert.equal(altered.outcome, 'invalid');
  assert.ok(altered.diagnostics.some((d: { code: string }) => d.code === 'SOURCE_BINDING_MISMATCH'));
  const ambiguous = new TextEncoder().encode('{"profile":"a","profile":"b"}');
  assert.equal(reviewStudioCanonicalExchange({ ...input, requestBytes: ambiguous }).outcome, 'invalid');
});
test('canonical wire reviewer refuses completed claims without negotiated versions and mandatory evidence', async () => {
  const f = canonicalWireFixture();
  const output = await buildRegisteredExport('omi-json', createVersionedTestManuscript());
  const outputBytes = new Uint8Array(await output.blob.arrayBuffer());
  f.r.status = 'completed-with-loss';
  f.r.terminationCode = null;
  f.r.candidate = { format: 'omi', version: '0.3.0', digest: digestBytes(outputBytes), bytes: outputBytes.byteLength, acceptance: 'review-required' };
  f.r.validation.subjectDigest = digestBytes(outputBytes);
  const checked = reviewStudioCanonicalExchange({ profileBytes: f.profileBytes, sourceBytes: f.sourceBytes, optionsBytes: f.optionsBytes,
    requestBytes: f.requestBytes, resultBytes: f.encode(f.r), outputBytes });
  assert.equal(checked.outcome, 'invalid');
  for (const code of ['NEGOTIATION_INCOMPATIBLE', 'COMPLETION_REQUIRES_VALIDATION', 'MANDATORY_INVARIANT_UNPROVEN']) {
    assert.ok(checked.diagnostics.some((d: { code: string }) => d.code === code), JSON.stringify(checked));
  }
});


test('structured loss observations distinguish material loss, normalization and uncertainty', async () => {
  const session = await ExportExchangeSession.begin('pdf', 'source');
  const semantic = { code: 'note-not-preserved', targetId: 'note-1', severity: 'warning', message: 'PRIVATE_BODY' };
  const unknown = { code: 'future-adapter-code', targetId: 'object-1', severity: 'warning', message: 'PRIVATE_BODY' };
  session.recordAdapterDiagnostics({
    semanticLosses: [semantic, semantic, unknown, { ...semantic, targetId: 'invalid' + String.fromCharCode(10) + 'locator' }],
    diagnostics: [semantic, { ...unknown, targetId: 'unrelated' }],
    metadataConversion: [
      { code: 'OMITTED', sourceLocator: '/metadata', disposition: 'omitted' },
      { code: 'NORMALIZED', sourceLocator: '/locale', disposition: 'normalized' },
      { code: 'PRESERVED', sourceLocator: '/title', disposition: 'preserved' },
      { code: 'UNVERIFIED', sourceLocator: '/', disposition: 'unverified' },
    ],
    warnings: ['Unclassified warning'],
  });
  const inspected = await session.inspectArtifact(new Blob(['%PDF-1.7 reviewed']));
  const { report } = await session.deliverArtifact(() => ({ saved: true }));
  const loss = summarizeStructuredLoss(report);
  assert.deepEqual(loss.counts, { loss: 2, normalized: 1, unverified: 2, preserved: 1 });
  assert.equal(loss.findings.length, 6);
  assert.equal(loss.sourceDigest, report.source.digest);
  assert.equal(loss.candidateDigest, digestBytes(new Uint8Array(await inspected.arrayBuffer())));
  assert.equal(loss.totalMaterialLosses, null);
  assert.equal(loss.coverage, 'incomplete');
  assert.equal(loss.lossless, false);
  assert.ok(!JSON.stringify(loss).includes('PRIVATE_BODY'));
  assert.ok(!JSON.stringify(loss).includes('unrelated'));
  assert.ok(!loss.findings.some(item => item.locator.startsWith('invalid')));
  assert.deepEqual(loss, summarizeStructuredLoss(report));
  assert.deepEqual(loss, summarizeStructuredLoss({ ...report, adapterLossObservations: [...report.adapterLossObservations!].reverse() }));
});

test('generic import warnings and absent typed findings cannot imply zero loss', async () => {
  const source = createStoreZip([textZipEntry('word/document.xml', 'source')]);
  const receipt = await prepareOfficeImport(new File([source.buffer as ArrayBuffer], 'source.docx'), 'docx', async () => ({
    title: 'Reviewed', sections: [], warnings: [{ code: 'unknown-construct', severity: 'warning', message: 'Unknown source construct' }],
  } as unknown as DocxManuscriptImportPlan));
  const summary = summarizeStructuredLoss(receipt.report);
  assert.equal(summary.counts.loss, 0);
  assert.equal(summary.totalMaterialLosses, null);
  assert.equal(summary.lossless, false);
  assert.equal(summary.unclassifiedEvents, 2);
  assert.equal(summary.candidateDigest, receipt.report.preparedCandidate?.digest);
  assert.equal(consumeOfficeImportReview(receipt).title, 'Reviewed');
});

test('registered Office export retains typed adapter observations alongside legacy warnings', async () => {
  const manuscript = createVersionedTestManuscript();
  manuscript.abstracts = { ...manuscript.abstracts, 'de-DE': 'Andere Zusammenfassung' };
  manuscript.locale = 'hu';
  const output = await buildRegisteredExport('odt', manuscript);
  const session = await ExportExchangeSession.begin('odt', JSON.stringify(manuscript));
  session.recordAdapterDiagnostics(output);
  await session.inspectArtifact(output.blob);
  const { report } = await session.deliverArtifact(() => ({ saved: true }));
  const summary = summarizeStructuredLoss(report);
  assert.ok(summary.findings.some(item => item.origin === 'metadata' && item.locator === '/abstracts/de-DE' && item.disposition === 'loss'));
  assert.ok(report.events.some(item => item.code === 'ADAPTER_WARNING'));
  assert.ok(!JSON.stringify(summary).includes('Andere Zusammenfassung'));
  assert.equal(summary.totalMaterialLosses, null);
});


const artifactSchemaAjv = new Ajv2020({ strict: true });
artifactSchemaAjv.addFormat('date-time', { type: 'string', validate: (value: string) => {
  try { return new Date(value).toISOString() === value; } catch { return false; }
} });
const validateArtifactReportSchema = artifactSchemaAjv.compile(JSON.parse(readFileSync(
  new URL('./fixtures/spec-340-contract/static/schemas/omi-validation-report-0.1.schema.json', import.meta.url), 'utf8',
)));
function checkArtifactEvidence(evidence: ArtifactValidationEvidence, format: ExchangeFormat, actual: Uint8Array) {
  const report = evidence.report, manifest = artifactValidationManifest(format);
  assert.equal(validateArtifactReportSchema(report), true, JSON.stringify(validateArtifactReportSchema.errors));
  assert.equal(validateReviewReport(report, manifest).outcome, 'valid-within-scope');
  assert.equal(report.subject.stateDigest.value, digestBytes(actual).slice(7));
  assert.equal(report.subject.representation, format);
  assert.equal(report.summary.complete, false);
  assert.equal(report.checks[1]?.status, 'skipped');
  assert.equal(report.checks[2]?.status, 'skipped');
  assert.equal(reviewReportFreshness(report, manifest, report.subject, manifest), 'current');
  const stale = { ...report.subject, stateDigest: { ...report.subject.stateDigest, value: digestBytes(new TextEncoder().encode('substitute')).slice(7) } };
  assert.equal(reviewReportFreshness(report, manifest, stale, manifest), 'stale');
  return report;
}

test('Office preparation records actual source-byte validation evidence without claiming native conformance', async () => {
  const source = createStoreZip([textZipEntry('word/document.xml', 'source')]);
  const receipt = await prepareOfficeImport(new File([source.buffer as ArrayBuffer], 'source.docx'), 'docx', async () => ({
    title: 'Reviewed', sections: [], warnings: [],
  } as unknown as DocxManuscriptImportPlan));
  const evidence = receipt.report.artifactValidation![0]!;
  assert.equal(evidence.role, 'source');
  const report = checkArtifactEvidence(evidence, 'docx', source);
  assert.equal(report.checks[0]?.status, 'pass');
  assert.equal(report.summary.outcome, 'indeterminate');
  assert.equal(receipt.report.validation.status, 'not-run');
  assert.equal(receipt.report.canonicalContract?.status, 'not-run');
  assert.equal(consumeOfficeImportReview(receipt).title, 'Reviewed');

  const invalid = new TextEncoder().encode('PRIVATE_CONTENT');
  await assert.rejects(prepareOfficeImport(new File([invalid], 'bad.docx'), 'docx', async () => {
    throw new Error('Parser must not run');
  }), (error: unknown) => {
    assert.ok(error instanceof OfficeImportPreparationError);
    const failed = checkArtifactEvidence(error.report.artifactValidation![0]!, 'docx', invalid);
    assert.equal(failed.summary.outcome, 'invalid');
    assert.equal(failed.checks[0]?.status, 'fail');
    assert.ok(!JSON.stringify(failed).includes('PRIVATE_CONTENT'));
    return true;
  });
});

test('export evidence is bound to the exact delivered or rejected candidate bytes', async () => {
  const session = await ExportExchangeSession.begin('pdf', 'source');
  const candidate = await session.inspectArtifact(new Blob(['%PDF-1.7 reviewed']));
  const { report } = await session.deliverArtifact(() => ({ saved: true }));
  const evidence = report.artifactValidation![0]!;
  assert.equal(evidence.role, 'target');
  const verified = checkArtifactEvidence(evidence, 'pdf', new Uint8Array(await candidate.arrayBuffer()));
  assert.equal('sha256:' + verified.subject.stateDigest.value, report.output?.digest);
  assert.equal(verified.summary.outcome, 'indeterminate');
  assert.equal(verified.checks[0]?.status, 'pass');

  const failed = await ExportExchangeSession.begin('pdf', 'source');
  const invalid = new TextEncoder().encode('not a PDF');
  await assert.rejects(failed.inspectArtifact(new Blob([invalid])), /OUTPUT_INVALID/);
  const failure = failed.fail();
  assert.equal(failure.output, undefined);
  assert.equal(checkArtifactEvidence(failure.artifactValidation![0]!, 'pdf', invalid).summary.outcome, 'invalid');
});

test('unsupported preflight never reports a pass and portable JSON parsing is scoped', async () => {
  const unsupported = await ExportExchangeSession.begin('latex', 'source');
  const latex = await unsupported.inspectArtifact(new Blob(['\\documentclass{article}']));
  const { report } = await unsupported.deliverArtifact(() => ({ saved: true }));
  const skipped = checkArtifactEvidence(report.artifactValidation![0]!, 'latex', new Uint8Array(await latex.arrayBuffer()));
  assert.equal(skipped.checks[0]?.status, 'skipped');
  assert.equal(skipped.summary.outcome, 'indeterminate');

  const actual = await buildRegisteredExport('omi-json', createVersionedTestManuscript());
  const portable = await ExportExchangeSession.begin('omi-json', 'source');
  await portable.inspectArtifact(actual.blob);
  const { report: result } = await portable.deliverArtifact(() => ({ saved: true }));
  const checked = checkArtifactEvidence(result.artifactValidation![0]!, 'omi-json', new Uint8Array(await actual.blob.arrayBuffer()));
  assert.equal(checked.checks[0]?.id, 'studio-portable-json-parser');
  assert.equal(checked.checks[0]?.status, 'pass');
  assert.equal(checked.summary.outcome, 'indeterminate');
});

async function officeStageFixture() {
  const zip = createStoreZip([textZipEntry('word/document.xml', 'source')]);
  const receipt = await prepareOfficeImport(new File([zip.buffer as ArrayBuffer], 'source.docx'), 'docx', async () => ({
    title: 'Reviewed import', sections: [], warnings: [],
  } as unknown as DocxManuscriptImportPlan));
  const workspace = { manuscript: createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Existing manuscript' }), hasOpenDocument: true };
  const candidate = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Reviewed import' });
  return { receipt, workspace, candidate };
}

test('staged Office import validates a detached new copy and commits only the retained candidate once', async () => {
  const { receipt, workspace, candidate } = await officeStageFixture();
  const before = structuredClone(workspace.manuscript);
  const handle = await stageOfficeImportCommit(receipt, workspace, (plan) => {
    assert.equal(plan.title, 'Reviewed import');
    return candidate;
  });
  assert.equal(handle.validation.summary.outcome, 'valid');
  assert.equal(handle.validation.profile, 'authoring');
  assert.equal(handle.sourceDigest, receipt.report.source.digest);
  assert.equal(handle.preparedPlanDigest, receipt.report.preparedCandidate?.digest);
  assert.equal(handle.original, receipt.original);
  assert.deepEqual(workspace.manuscript, before);
  candidate.title = 'Mutated external candidate';
  const id = commitStagedOfficeImport(handle, workspace, (copy) => {
    assert.equal(copy.title, 'Reviewed import');
    assert.ok(isValidationReportCurrent(copy, handle.validation));
  });
  assert.equal(id, candidate.id);
  assert.throws(() => commitStagedOfficeImport(handle, workspace, () => assert.fail()), /IMPORT_STAGE_INVALID/);
  await assert.rejects(stageOfficeImportCommit(receipt, workspace, () => candidate), /IMPORT_REVIEW_INVALID/);
});

test('staged Office import refuses stale, cancelled, and reconstructed handles', async () => {
  const first = await officeStageFixture();
  const handle = await stageOfficeImportCommit(first.receipt, first.workspace, () => first.candidate);
  assert.throws(() => commitStagedOfficeImport({ ...handle }, first.workspace, () => assert.fail()), /IMPORT_STAGE_INVALID/);
  first.workspace.manuscript.title = 'Edited after preparation';
  assert.throws(() => commitStagedOfficeImport(handle, first.workspace, () => assert.fail()), /IMPORT_WORKSPACE_CHANGED/);
  assert.throws(() => commitStagedOfficeImport(handle, first.workspace, () => assert.fail()), /IMPORT_STAGE_INVALID/);
  const second = await officeStageFixture();
  const cancelled = await stageOfficeImportCommit(second.receipt, second.workspace, () => second.candidate);
  cancelStagedOfficeImport(cancelled);
  assert.throws(() => commitStagedOfficeImport(cancelled, second.workspace, () => assert.fail()), /IMPORT_STAGE_INVALID/);
});

test('invalid authoring evidence and same-document candidates cannot authorize workspace writes', async () => {
  const first = await officeStageFixture();
  first.candidate.locale = '!';
  const invalid = await stageOfficeImportCommit(first.receipt, first.workspace, () => first.candidate);
  assert.equal(invalid.validation.summary.outcome, 'invalid');
  invalid.validation.summary.outcome = 'valid';
  assert.throws(() => commitStagedOfficeImport(invalid, first.workspace, () => assert.fail()), /IMPORT_WORKING_STATE_NOT_VALIDATED/);
  const second = await officeStageFixture();
  await assert.rejects(stageOfficeImportCommit(second.receipt, second.workspace, (_plan, current) => current), /IMPORT_NEW_COPY_REQUIRED/);
});

test('failed host writes consume the staged handle without claiming rollback', async () => {
  const { receipt, workspace, candidate } = await officeStageFixture();
  const handle = await stageOfficeImportCommit(receipt, workspace, () => candidate);
  assert.throws(() => commitStagedOfficeImport(handle, workspace, () => { throw new Error('host failure'); }), /host failure/);
  assert.throws(() => commitStagedOfficeImport(handle, workspace, () => assert.fail()), /IMPORT_STAGE_INVALID/);
});

async function reviewedApplicationFixture(locale = 'hu') {
  const document = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Imported copy' });
  const zip = createStoreZip([textZipEntry('word/document.xml', 'source')]);
  const receipt = await prepareOfficeImport(new File([zip.buffer as ArrayBuffer], 'source.docx'), 'docx', async () => ({
    fileName: 'source.docx', title: document.title, titleSource: 'filename', locale,
    authors: [], keywords: [], sections: document.sections, annotations: [], bibliographicRecords: [],
    citations: [], citationClusters: [], warnings: [],
  } as unknown as DocxManuscriptImportPlan));
  return receipt;
}
const reviewedOptions = { importDetectedAuthors: false, source: 'source.docx', importMode: 'editorial' as const, includeSource: false };

test('shared Office confirmation installs the exact validated candidate and binds completion receipt', async () => {
  const previous = useStudioStore.getState();
  try {
    const base = currentOfficeWorkspace();
    const receipt = await reviewedApplicationFixture();
    const result = await confirmReviewedOfficeImport(receipt, reviewedOptions, base, new AbortController().signal, commitReviewedOfficeImportInMemory);
    assert.ok(result?.status === 'committed');
    const installed = useStudioStore.getState().manuscript;
    assert.equal(installed.id, result.id);
    assert.notEqual(installed.id, base.manuscript.id);
    assert.equal(result.report.status, 'completed-with-loss');
    assert.equal(result.report.localPersistence?.status, 'memory-only');
    assert.equal(result.report.output?.digest, digestBytes(new TextEncoder().encode(JSON.stringify(installed))));
    assert.ok(result.report.workingValidation);
    assert.equal(isValidationReportCurrent(installed, result.report.workingValidation), true);
    assert.ok(result.report.workingStateReview);
    assertWorkingReview(result.report.workingStateReview);
    assert.deepEqual(result.report.workingStateReview.subject, currentWorkingStateReviewSubject(installed));
    assert.equal(result.report.canonicalContract?.status, 'not-run');
  } finally { useStudioStore.setState(previous); }
});

test('shared Office confirmation retains invalid findings without replacing the open manuscript', async () => {
  const base = currentOfficeWorkspace();
  const receipt = await reviewedApplicationFixture('!');
  const result = await confirmReviewedOfficeImport(receipt, reviewedOptions, base, new AbortController().signal, commitReviewedOfficeImportInMemory);
  assert.ok(result?.status === 'failed');
  assert.equal(result.report.status, 'failed');
  assert.equal(result.report.output, undefined);
  assert.equal(result.report.workingValidation?.summary.outcome, 'invalid');
  assert.ok(result.report.workingStateReview);
  assertWorkingReview(result.report.workingStateReview);
  assert.equal(result.report.workingStateReview.summary.outcome, 'invalid');
  assert.equal(currentOfficeWorkspace().manuscript, base.manuscript);
  assert.equal(currentOfficeWorkspace().hasOpenDocument, base.hasOpenDocument);
});

test('shared Office confirmation ignores cancellation before the workspace write', async () => {
  const base = currentOfficeWorkspace();
  const receipt = await reviewedApplicationFixture();
  const controller = new AbortController();
  const pending = confirmReviewedOfficeImport(receipt, reviewedOptions, base, controller.signal, commitReviewedOfficeImportInMemory);
  setTimeout(() => controller.abort(), 0);
  assert.equal(await pending, null);
  assert.equal(currentOfficeWorkspace().manuscript, base.manuscript);
  assert.equal(currentOfficeWorkspace().hasOpenDocument, base.hasOpenDocument);
});

function assertWorkingReview(report: WorkingStateReviewReport) {
  const manifest = workingStateReviewManifest('authoring');
  assert.equal(validateArtifactReportSchema(report), true, JSON.stringify(validateArtifactReportSchema.errors));
  assert.equal(validateReviewReport(report, manifest).outcome, 'valid-within-scope');
}

test('SPEC-180 working review is schema-compatible and becomes stale on state or history changes', async () => {
  const manuscript = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Private manuscript title' });
  const local = await validateStudioManuscript(manuscript);
  const review = buildWorkingStateReviewReport(local);
  const manifest = workingStateReviewManifest('authoring');
  assertWorkingReview(review);
  assert.equal(review.summary.outcome, 'valid');
  assert.equal(review.subject.stateDigest.value, local.subject.stateDigest);
  assert.equal(review.subject.evidenceDigest.value, local.subject.evidenceDigest);
  assert.ok(!JSON.stringify(review).includes('Private manuscript title'));
  assert.equal(reviewReportFreshness(review, manifest, currentWorkingStateReviewSubject(manuscript), manifest), 'current');
  const changed = structuredClone(manuscript);
  changed.title = 'Changed';
  assert.equal(reviewReportFreshness(review, manifest, currentWorkingStateReviewSubject(changed), manifest), 'stale');
  const changedHistory = structuredClone(manuscript);
  changedHistory.revisionHistory.revisions[0]!.snapshot.state.title = 'Modified history';
  const subject = currentWorkingStateReviewSubject(changedHistory);
  assert.equal(subject.stateDigest.value, review.subject.stateDigest.value);
  assert.notEqual(subject.evidenceDigest.value, review.subject.evidenceDigest.value);
  assert.equal(reviewReportFreshness(review, manifest, subject, manifest), 'stale');
});

test('wire truncation downgrades a local pass and retains a known error beyond the bound', async () => {
  const manuscript = createBlankManuscript({ kind: 'study', locale: 'en', title: 'Fixture' });
  const warning = { code: 'fixture-warning', severity: 'warning' as const, path: '' };
  const clean = () => ({ findings: [] });
  const warnings = Array.from({ length: 70 }, () => ({ ...warning }));
  const adapters = { identifiers: () => ({ findings: warnings }), references: clean, anchors: clean, history: clean,
    translations: clean, portability: clean, assets: clean, publication: clean };
  const local = await executeValidationChecks(manuscript, 'authoring', adapters);
  assert.equal(local.summary.outcome, 'valid');
  const review = buildWorkingStateReviewReport(local);
  assertWorkingReview(review);
  assert.equal(review.summary.outcome, 'indeterminate');
  assert.equal(review.checks[0]?.status, 'skipped');
  assert.equal(review.checks[0]?.truncated, true);
  assert.equal(review.diagnostics.length, 64);
  const invalid = await executeValidationChecks(manuscript, 'authoring', {
    ...adapters, identifiers: () => ({ findings: [...warnings, { code: 'fixture-error', severity: 'error' as const, path: '' }] }),
  });
  const failed = buildWorkingStateReviewReport(invalid);
  assertWorkingReview(failed);
  assert.equal(failed.summary.outcome, 'invalid');
  assert.equal(failed.checks[0]?.knownError, true);
  assert.equal(failed.diagnostics[0]?.code, 'FIXTURE-ERROR');
  const omittedError = await executeValidationChecks(manuscript, 'authoring', {
    ...adapters, identifiers: () => ({ findings: [...Array.from({ length: 200 }, () => ({ ...warning })), { code: 'fixture-error', severity: 'error' as const, path: '' }] }),
  });
  const omitted = buildWorkingStateReviewReport(omittedError);
  assertWorkingReview(omitted);
  assert.equal(omitted.summary.outcome, 'invalid');
  assert.equal(omitted.summary.errors, 0);
  assert.equal(omitted.checks[0]?.knownError, true);
  assert.equal(omitted.checks[0]?.truncated, true);
});

test('SPEC-180 review keeps the privately bound observations on successful commit', async () => {
  const { receipt, workspace, candidate } = await officeStageFixture();
  const staged = await stageOfficeImportCommit(receipt, workspace, () => candidate);
  staged.review.subject.stateDigest.value = '0'.repeat(64);
  staged.review.summary.outcome = 'invalid';
  commitStagedOfficeImport(staged, workspace, (installed, local, review) => {
    assertWorkingReview(review);
    assert.equal(review.summary.outcome, 'valid');
    assert.equal(review.subject.stateDigest.value, local.subject.stateDigest);
    assert.deepEqual(review.subject, currentWorkingStateReviewSubject(installed));
  });
});

async function officeRecoveryFixture() {
  const prior = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Prior working document' });
  const candidate = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Imported copy' });
  const before = { version: 1, manuscript: prior, selectedSectionId: null, savedAt: '2026-12-01T10:00:00.000Z' };
  const after: OfficeRecoverySession = { version: 2, manuscript: candidate, selectedSectionId: null,
    desktopSession: { activeTabId: 'new-tab', tabs: [
      { id: 'old-tab', manuscriptId: prior.id, manuscript: prior },
      { id: 'new-tab', manuscriptId: candidate.id, manuscript: candidate },
    ] }, savedAt: '2026-12-01T10:01:00.000Z' };
  const validation = await validateStudioManuscript(candidate);
  const sourceDigest = digestBytes(new TextEncoder().encode('original bytes'));
  const record = createOfficeRecoveryRecord(recoverySessionDigest(before), sourceDigest, validation, after);
  const token = { id: record.id, recordDigest: record.recordDigest };
  return { before, after, record, token, validation, sourceDigest };
}

test('recovery journal prepares without replacing the session and commits the exact new copy once', async () => {
  const { before, after, record, token } = await officeRecoveryFixture();
  assert.deepEqual(decideOfficeRecovery(before, undefined, { kind: 'baseline' }), { kind: 'baseline', digest: record.beforeDigest });
  assert.deepEqual(decideOfficeRecovery(before, undefined, { kind: 'prepare', record }), { kind: 'prepare', record });
  assert.deepEqual(decideOfficeRecovery(before, record, { kind: 'inspect' }), { kind: 'pending', ...token, stale: false });
  assert.throws(() => decideOfficeRecovery(before, record, { kind: 'prepare', record }), /IMPORT_RECOVERY_ALREADY_PENDING/);
  assert.deepEqual(decideOfficeRecovery(before, record, { kind: 'commit', ...token }), { kind: 'commit', session: after });
  assert.throws(() => decideOfficeRecovery(after, undefined, { kind: 'commit', ...token }), /IMPORT_RECOVERY_NOT_PENDING/);
  assert.deepEqual(decideOfficeRecovery(after, undefined, { kind: 'inspect' }), { kind: 'empty' });
});

test('recovery rejects a newer autosave or wrong token and discards without restoring old content', async () => {
  const { before, record, token } = await officeRecoveryFixture();
  const newer = structuredClone(before);
  newer.manuscript.title = 'New unsaved edit';
  assert.equal(decideOfficeRecovery(newer, record, { kind: 'inspect' }).kind, 'pending');
  assert.deepEqual(decideOfficeRecovery(newer, record, { kind: 'inspect' }), { kind: 'pending', ...token, stale: true });
  assert.throws(() => decideOfficeRecovery(newer, record, { kind: 'commit', ...token }), /IMPORT_RECOVERY_STALE/);
  assert.throws(() => decideOfficeRecovery(newer, record, { kind: 'discard', ...token, id: 'foreign' }), /IMPORT_RECOVERY_TOKEN_MISMATCH/);
  assert.deepEqual(decideOfficeRecovery(newer, record, { kind: 'discard', ...token }), { kind: 'discard' });
  assert.equal(newer.manuscript.title, 'New unsaved edit');
  assert.throws(() => decideOfficeRecovery(newer, undefined, { kind: 'prepare', record }), /IMPORT_RECOVERY_STALE/);
});

test('recovery detects changed candidate, stale validation, and mismatched active tab', async () => {
  const { before, after, record, token, validation, sourceDigest } = await officeRecoveryFixture();
  const changed = structuredClone(record);
  changed.nextSession.manuscript.title = 'Tampered';
  assert.throws(() => decideOfficeRecovery(before, changed, { kind: 'commit', ...token }), /IMPORT_RECOVERY_INVALID/);
  const stale = structuredClone(after);
  stale.manuscript.title = 'Not the validated manuscript';
  assert.throws(() => createOfficeRecoveryRecord(record.beforeDigest, sourceDigest, validation, stale), /IMPORT_RECOVERY_NOT_VALIDATED/);
  const badTab = structuredClone(after);
  badTab.desktopSession!.activeTabId = 'old-tab';
  assert.throws(() => createOfficeRecoveryRecord(record.beforeDigest, sourceDigest, validation, badTab), /IMPORT_RECOVERY_CANDIDATE_INVALID/);
  const firstOpen = createOfficeRecoveryRecord(null, sourceDigest, validation, after);
  assert.equal(decideOfficeRecovery(undefined, undefined, { kind: 'prepare', record: firstOpen }).kind, 'prepare');
});

test('IndexedDB adapter queues session replacement and journal deletion together and awaits transaction completion', async () => {
  const { before, after, record, token } = await officeRecoveryFixture();
  const requests = new Map<string, { result: unknown; onsuccess?: () => void }>();
  const writes: unknown[][] = [];
  const tx = {
    oncomplete: () => {}, onabort: () => {}, error: null,
    abort() { this.onabort(); },
    objectStore: () => ({
      get(key: string) {
        const request = { result: key === 'last-session' ? before : record, onsuccess: undefined };
        requests.set(key, request);
        return request;
      },
      put(value: unknown, key: string) { writes.push(['put', key, value]); },
      delete(key: string) { writes.push(['delete', key]); },
    }),
  };
  const db = { transaction(store: string, mode: string) {
    assert.equal(store, 'session'); assert.equal(mode, 'readwrite'); return tx;
  } } as unknown as IDBDatabase;
  const pending = executeOfficeRecoveryTransaction(db, { kind: 'commit', ...token });
  let completed = false;
  void pending.then(() => { completed = true; }, () => {});
  requests.get('last-session')!.onsuccess!();
  assert.deepEqual(writes, []);
  requests.get('office-import-recovery-v1')!.onsuccess!();
  assert.deepEqual(writes, [['put', 'last-session', after], ['delete', 'office-import-recovery-v1']]);
  await Promise.resolve();
  assert.equal(completed, false);
  tx.oncomplete();
  assert.deepEqual(await pending, { kind: 'commit', session: after });

  const aborted = executeOfficeRecoveryTransaction(db, { kind: 'commit', ...token });
  requests.get('last-session')!.onsuccess!();
  requests.get('office-import-recovery-v1')!.onsuccess!();
  tx.onabort();
  await assert.rejects(aborted, /IMPORT_RECOVERY_ABORTED/);
});

test('session storage queue prevents an older autosave from overtaking journal writes or clear', async () => {
  const queue = createSessionStorageQueue();
  const order: string[] = [];
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  const first = queue.run(async () => { order.push('save-start'); await barrier; order.push('save-end'); });
  const journal = queue.run(() => { order.push('journal'); throw new Error('simulated quota failure'); });
  const clear = queue.run(() => { order.push('clear'); });
  const laterSave = queue.run(() => { order.push('new-save'); });
  const failure = assert.rejects(journal, /quota failure/);
  await Promise.resolve();
  assert.deepEqual(order, ['save-start']);
  release();
  await Promise.all([first, failure, clear, laterSave]);
  assert.deepEqual(order, ['save-start', 'save-end', 'journal', 'clear', 'new-save']);
});

test('prospective Office recovery preserves desktop tabs and pending outgoing edits without installing a copy', () => {
  const old = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Old' });
  const other = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Other' });
  const candidate = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'New' });
  const edited = structuredClone(old);
  edited.title = 'Unsaved outgoing edit';
  const pending = { baseRevisionId: edited.headRevisionId, startedAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z', mixedActors: false, summaries: ['edit'],
    events: [{ operation: 'manuscript.title.set' as const, targetId: edited.id }] };
  const current = { ...restoredWorkingSession(edited), pendingChangeSet: pending, hasOpenDocument: true };
  const desktop = { activeTabId: 'old', tabs: [
    { ...restoredWorkingSession(old), id: 'old', manuscriptId: old.id, title: old.title },
    { ...restoredWorkingSession(other), id: 'other', manuscriptId: other.id, title: other.title },
  ] };
  const snapshot = buildOfficeRecoverySession(current, desktop, candidate, () => 'new-tab');
  assert.equal(snapshot.desktopSession?.activeTabId, 'new-tab');
  assert.equal(snapshot.desktopSession?.tabs.length, 3);
  assert.equal(snapshot.desktopSession?.tabs[0]?.manuscript.title, 'Unsaved outgoing edit');
  assert.deepEqual(snapshot.desktopSession?.tabs[0]?.pendingChangeSet, pending);
  assert.deepEqual(snapshot.desktopSession?.tabs[1]?.manuscript, other);
  assert.deepEqual(snapshot.manuscript, candidate);
  assert.equal(desktop.tabs[0]?.manuscript.title, 'Old');
  assert.notEqual(snapshot.manuscript, candidate);
  assert.throws(() => buildOfficeRecoverySession(current, desktop, other), /IMPORT_RECOVERY_NEW_COPY_REQUIRED/);
  assert.equal(buildOfficeRecoverySession(current, null, candidate).desktopSession, null);
});

test('compensating rollback never overwrites a newer persisted session or another pending journal', async () => {
  const { after, record } = await officeRecoveryFixture();
  const previous = { ...after, manuscript: createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Prior' }), desktopSession: null };
  const expectedDigest = recoverySessionDigest(after)!;
  const operation = { kind: 'rollback-commit' as const, expectedDigest, previousSession: previous };
  assert.deepEqual(decideOfficeRecovery(after, undefined, operation), { kind: 'rollback-commit', session: previous });
  assert.deepEqual(decideOfficeRecovery(after, undefined, { ...operation, previousSession: null }), { kind: 'rollback-commit', session: null });
  const newer = structuredClone(after);
  newer.savedAt = '2026-12-01T10:30:00.000Z';
  assert.throws(() => decideOfficeRecovery(newer, undefined, operation), /IMPORT_RECOVERY_ROLLBACK_CONFLICT/);
  assert.throws(() => decideOfficeRecovery(after, record, operation), /IMPORT_RECOVERY_ROLLBACK_CONFLICT/);
});

test('default Office confirmation requires durable storage and never silently falls back to memory', async () => {
  const base = currentOfficeWorkspace();
  const receipt = await reviewedApplicationFixture();
  assert.equal(typeof indexedDB, 'undefined');
  const result = await confirmReviewedOfficeImport(receipt, reviewedOptions, base, new AbortController().signal);
  assert.ok(result?.status === 'failed');
  assert.equal(result.report.output, undefined);
  assert.equal(result.report.localPersistence, undefined);
  assert.equal(currentOfficeWorkspace().manuscript, base.manuscript);
});

test('durable confirmation installs after transaction completion and compensates late cancellation', async (t) => {
  const priorStore = useStudioStore.getState();
  const previousGlobal = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const data = new Map<string, unknown>();
  let beforeCommitNotification: (() => void) | undefined;
  let storageCommitted = false;
  const db = {
    transaction() {
      const mutations: (() => void)[] = [];
      let aborted = false, notified = false, commitQueued = false;
      const tx = {
        oncomplete: () => {}, onabort: () => {}, error: null,
        abort() { aborted = true; queueMicrotask(() => tx.onabort()); },
        objectStore: () => ({
          get(key: string) {
            const request = { result: structuredClone(data.get(key)), onsuccess: () => {} };
            queueMicrotask(() => request.onsuccess());
            return request;
          },
          put(value: unknown, key: string) {
            const captured = structuredClone(value);
            mutations.push(() => { data.set(key, captured); });
          },
          delete(key: string) {
            if (key === 'office-import-recovery-v1' && mutations.length) commitQueued = true;
            mutations.push(() => { data.delete(key); });
          },
        }),
      };
      // The mock commits only after request callbacks have queued all writes.
      setTimeout(() => {
        if (aborted || notified) return;
        notified = true;
        for (const mutate of mutations) mutate();
        if (commitQueued) {
          storageCommitted = true;
          beforeCommitNotification?.();
        }
        tx.oncomplete();
      }, 0);
      return tx;
    },
  };
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {
    open() { const request = { result: db, onsuccess: () => {} }; queueMicrotask(() => request.onsuccess()); return request; },
  } });
  t.after(() => {
    useStudioStore.setState(priorStore);
    if (previousGlobal) Object.defineProperty(globalThis, 'indexedDB', previousGlobal);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  });
  const original = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Before import' });
  useStudioStore.getState().loadManuscript(original);
  const base = currentOfficeWorkspace();
  const receipt = await reviewedApplicationFixture();
  beforeCommitNotification = () => assert.equal(currentOfficeWorkspace().manuscript, base.manuscript);
  const result = await confirmReviewedOfficeImport(receipt, reviewedOptions, base, new AbortController().signal);
  assert.ok(result?.status === 'committed');
  assert.equal(storageCommitted, true);
  assert.equal(result.report.localPersistence?.status, 'session-committed');
  assert.ok(result.report.localPersistence?.transactionId);
  assert.equal(data.has('office-import-recovery-v1'), false);
  assert.deepEqual((data.get('last-session') as OfficeRecoverySession).manuscript, currentOfficeWorkspace().manuscript);
  const secondBase = currentOfficeWorkspace();
  const second = await reviewedApplicationFixture();
  const controller = new AbortController();
  beforeCommitNotification = () => controller.abort();
  const cancelled = await confirmReviewedOfficeImport(second, reviewedOptions, secondBase, controller.signal);
  assert.equal(cancelled, null);
  assert.equal(currentOfficeWorkspace().manuscript, secondBase.manuscript);
  assert.deepEqual((data.get('last-session') as OfficeRecoverySession).manuscript, secondBase.manuscript);
  assert.equal(data.has('office-import-recovery-v1'), false);
});
