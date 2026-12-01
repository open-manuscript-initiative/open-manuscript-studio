import type { OmiManuscript } from '../types/omi';
import type { DocxManuscriptImportPlan } from './docxManuscriptImport';
import { consumeOfficeImportReview, type OfficeImportReceipt } from './exchangeSession';
import { validateStudioManuscript } from './manuscriptValidation';
import { buildWorkingStateReviewReport, type WorkingStateReviewReport } from './workingStateReviewReport';
import { fingerprintValidationSubject, isValidationReportCurrent, type ValidationReport, type ValidationSubject } from '../model/validation';

/** Application-local staged transaction. The handle exposes findings, never the
 * mutable candidate. This is not a canonical SPEC-340 wire decision. */
export interface StagedOfficeImport {
  readonly original: File;
  readonly sourceDigest: string;
  readonly preparedPlanDigest: string;
  readonly validation: ValidationReport;
  readonly review: WorkingStateReviewReport;
}
export interface OfficeImportWorkspace {
  manuscript: OmiManuscript;
  hasOpenDocument: boolean;
}
interface Binding {
  base: OfficeImportWorkspace;
  subject: ValidationSubject;
  candidate: OmiManuscript;
  validation: ValidationReport;
  review: WorkingStateReviewReport;
}
const staged = new WeakMap<StagedOfficeImport, Binding>();

/** Consume the reviewed adapter plan once, build a detached new copy, and run
 * the existing authoring validator before invoking any workspace write. The
 * builder must be pure with respect to the workspace and persistent storage. */
export async function stageOfficeImportCommit(
  receipt: OfficeImportReceipt,
  base: OfficeImportWorkspace,
  build: (plan: DocxManuscriptImportPlan, current: OmiManuscript) => OmiManuscript,
  yieldBetweenChecks?: () => Promise<void>,
): Promise<StagedOfficeImport> {
  const subject = fingerprintValidationSubject(base.manuscript);
  const capturedBase = { manuscript: base.manuscript, hasOpenDocument: base.hasOpenDocument };
  const plan = consumeOfficeImportReview(receipt);
  const sourceDigest = receipt.report.source.digest;
  const preparedPlanDigest = receipt.report.preparedCandidate!.digest;
  const candidate = structuredClone(build(structuredClone(plan), structuredClone(base.manuscript)));
  if (!candidate.id || candidate.id === base.manuscript.id) throw new Error('IMPORT_NEW_COPY_REQUIRED');
  const validation = await validateStudioManuscript(candidate, { profile: 'authoring', yieldBetweenChecks });
  const review = buildWorkingStateReviewReport(validation);
  const handle: StagedOfficeImport = {
    original: receipt.original, sourceDigest, preparedPlanDigest, validation: structuredClone(validation), review: structuredClone(review),
  };
  staged.set(handle, { base: capturedBase, subject, candidate, validation, review });
  return handle;
}

/** Commit only the exact privately retained and validated candidate. The host
 * supplies a fresh workspace snapshot and one synchronous new-copy loader.
 * No disk/database atomicity, crash recovery or rollback after a host write
 * is asserted; failed or stale handles are terminal. */
export function commitStagedOfficeImport(
  handle: StagedOfficeImport,
  current: OfficeImportWorkspace,
  loadNewCopy: (candidate: OmiManuscript, validation: ValidationReport, review: WorkingStateReviewReport) => void,
): string {
  const binding = staged.get(handle);
  if (!binding) throw new Error('IMPORT_STAGE_INVALID');
  staged.delete(handle);
  if (current.manuscript !== binding.base.manuscript || current.hasOpenDocument !== binding.base.hasOpenDocument) {
    throw new Error('IMPORT_WORKSPACE_CHANGED');
  }
  const actual = fingerprintValidationSubject(current.manuscript);
  if (actual.manuscriptId !== binding.subject.manuscriptId || actual.headRevisionId !== binding.subject.headRevisionId
    || actual.stateDigest !== binding.subject.stateDigest || actual.evidenceDigest !== binding.subject.evidenceDigest) {
    throw new Error('IMPORT_WORKSPACE_CHANGED');
  }
  if (binding.validation.summary.outcome !== 'valid' || !binding.validation.summary.complete
    || !isValidationReportCurrent(binding.candidate, binding.validation)) {
    throw new Error('IMPORT_WORKING_STATE_NOT_VALIDATED');
  }
  const id = binding.candidate.id;
  loadNewCopy(structuredClone(binding.candidate), structuredClone(binding.validation), structuredClone(binding.review));
  return id;
}

export function cancelStagedOfficeImport(handle: StagedOfficeImport): void {
  staged.delete(handle);
}
