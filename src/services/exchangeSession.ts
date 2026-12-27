import type { OmiManuscriptState, OmiSection } from '../types/omi';
import type { TexFinding } from '../editor/latexPreflight';
import { walkManuscriptStructure } from '../model/manuscriptTreeTraversal';
import type { DocxManuscriptImportPlan } from './docxManuscriptImport';
import { createExchangeReport, digestBytes, exchangeProfile, finishExchangeReceipt, type ExchangeFormat, type ExchangeReport } from '../model/exchange';
import { buildArtifactValidationEvidence } from '../model/artifactValidationEvidence';
import { collectAdapterLossObservations } from '../model/structuredExchangeLoss';
import { hasExpectedExchangeArtifactEnvelope } from './exchangeArtifactInspection';

async function digestBuffer(buffer: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) return digestBytes(new Uint8Array(buffer));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return `sha256:${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** A receipt holds the immutable original File independently of the editable candidate. */
export interface OfficeImportReceipt {
  original: File;
  plan: DocxManuscriptImportPlan;
  report: ExchangeReport;
}
// The receipt is an application-local review handle, not an authenticated
// SPEC-340 wire decision. Never accept a reconstructed or replayed handle.
interface OfficeReviewBinding {
  original: File;
  candidateDigest: string;
  reportDigest: string;
  consumed: boolean;
}
const officeReviewBindings = new WeakMap<OfficeImportReceipt, OfficeReviewBinding>();
function digestReviewValue(value: unknown): string {
  return digestBytes(new TextEncoder().encode(JSON.stringify(value)));
}

/** Synchronous last check immediately before the host's create-copy action.
 *  The caller must separately check the current workspace and permissions.
 *  No existing document or original source file may be overwritten here.
 */
export function consumeOfficeImportReview(receipt: OfficeImportReceipt): DocxManuscriptImportPlan {
  const binding = officeReviewBindings.get(receipt);
  if (!binding || binding.consumed || receipt.original !== binding.original ||
    receipt.report.status !== 'prepared' ||
    receipt.report.events.some((event) => event.severity === 'error') ||
    digestReviewValue(receipt.plan) !== binding.candidateDigest ||
    digestReviewValue(receipt.report) !== binding.reportDigest) {
    throw new Error('IMPORT_REVIEW_INVALID');
  }
  // Consume before returning, including when a subsequent host action fails.
  // Retrying requires a fresh preparation and review.
  binding.consumed = true;
  return receipt.plan;
}

export function cancelOfficeImportReview(receipt: OfficeImportReceipt): void {
  const binding = officeReviewBindings.get(receipt);
  if (binding) binding.consumed = true;
}

export class OfficeImportPreparationError extends Error {
  readonly report: ExchangeReport;
  readonly original: File;
  constructor(report: ExchangeReport, original: File) {
    super('IMPORT_EXECUTION_FAILED');
    this.name = 'OfficeImportPreparationError';
    this.report = report;
    this.original = original;
  }
}
export async function prepareOfficeImport(
  file: File, format: 'docx' | 'odt', parser: (file: File) => Promise<DocxManuscriptImportPlan>,
): Promise<OfficeImportReceipt> {
  if (file.size > 200 * 1024 * 1024) throw new Error('RESOURCE_LIMIT');
  if (!new RegExp(`\\.${format}$`, 'i').test(file.name)) throw new Error('INVALID_SOURCE');
  const buffer = await file.arrayBuffer();
  const report = createExchangeReport(exchangeProfile('import', format), new Uint8Array(), true);
  report.source = { digest: await digestBuffer(buffer), bytes: buffer.byteLength, retained: true };
  // File extension is not evidence of the actual format: retain the original
  // and refuse a committable candidate when its package envelope is invalid.
  const sourceAccepted = buffer.byteLength <= 200 * 1024 * 1024
    && hasExpectedExchangeArtifactEnvelope(format, new Uint8Array(buffer));
  report.artifactValidation = [buildArtifactValidationEvidence('source', format, report.source.digest,
    buffer.byteLength > 0, sourceAccepted, report.createdAt)];
  if (!sourceAccepted) {
    throw new OfficeImportPreparationError({
      ...report, status: 'failed', events: [...report.events, {
        code: buffer.byteLength > 200 * 1024 * 1024 ? 'RESOURCE_LIMIT' : 'INVALID_SOURCE_ENVELOPE',
        severity: 'error', disposition: 'unverifiable', sourceLocator: '/',
        feature: 'source-preflight',
        consequence: 'The source package is invalid or exceeds the import size limit. No candidate was committed.',
      }],
    }, file);
  }
  const buffered = { name: file.name, type: file.type, size: file.size, lastModified: file.lastModified,
    arrayBuffer: async () => buffer } as File;
  let plan: DocxManuscriptImportPlan;
  try { plan = await parser(buffered); }
  catch {
    throw new OfficeImportPreparationError({ ...report, status: 'failed', events: [...report.events, {
      code: 'IMPORT_EXECUTION_FAILED', severity: 'error', disposition: 'unverifiable', sourceLocator: '/',
      feature: 'source-parser', consequence: 'Parsing failed; the original file is unchanged. No candidate was committed.',
    }] }, file);
  }
  // A successful parser call is not proof that it returned an editable
  // manuscript candidate. Reject invalid adapter contracts before UI commit.
  if (!plan || typeof plan.title !== 'string' ||
    !Array.isArray(plan.sections) || !Array.isArray(plan.warnings)) {
    throw new OfficeImportPreparationError({
      ...report, status: 'failed', events: [...report.events, {
        code: 'INVALID_IMPORT_CANDIDATE', severity: 'error',
        disposition: 'unverifiable', sourceLocator: '/', feature: 'source-mapping',
        consequence: 'The adapter returned no valid editable manuscript candidate. The source is unchanged.',
      }],
    }, file);
  }
  // Keep diagnostics independent of hidden text/provenance and editable blocks.
  report.events.push(...plan.warnings.map((warning) => ({ code: warning.code, severity: warning.severity,
    disposition: 'unknown' as const, sourceLocator: warning.sourcePart ?? '/', feature: warning.code,
    consequence: warning.message })));
  report.validation = { status: 'not-run', scope: 'Adapter parsing passed; OMI-SPEC-180 manuscript validation has not run.' };
  // Bind the exact JSON representation used by the Studio import adapter,
  // not a portable OMI manuscript or an independently validated candidate.
  const receipt = { original: file, plan, report };
  try {
    const candidateDigest = digestReviewValue(plan);
    report.preparedCandidate = { digest: candidateDigest, representation: 'studio-import-plan-json' };
    officeReviewBindings.set(receipt, {
      original: file, candidateDigest, reportDigest: digestReviewValue(report), consumed: false,
    });
  } catch {
    throw new OfficeImportPreparationError({ ...report, status: 'failed', events: [...report.events, {
      code: 'INVALID_IMPORT_CANDIDATE', severity: 'error', disposition: 'unverifiable',
      sourceLocator: '/', feature: 'source-mapping', consequence: 'The prepared candidate cannot be bound to a review.',
    }] }, file);
  }
  return receipt;
}
export async function reportExportArtifact(report: ExchangeReport, artifact: Blob): Promise<ExchangeReport> {
  const buffer = await artifact.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const format = report.mapping.target as ExchangeFormat;
  const validEnvelope = hasExpectedExchangeArtifactEnvelope(format, bytes);
  const digest = await digestBuffer(buffer);
  const evidence = buildArtifactValidationEvidence('target', format, digest, bytes.byteLength > 0,
    validEnvelope, new Date().toISOString());
  const inspected = { ...report, artifactValidation: [...(report.artifactValidation ?? []).filter(item => item.role !== 'target'), evidence] };
  return finishExchangeReceipt(inspected, { digest, bytes: bytes.byteLength }, validEnvelope ? [] : [{ code: 'INVALID_ARTIFACT_ENVELOPE',
    severity: 'error', disposition: 'unverifiable', sourceLocator: '/', feature: 'output', consequence: 'The generated artifact does not match its declared file type.' }]);
}
export async function beginExportReport(format: ExchangeFormat, source: string): Promise<ExchangeReport> {
  const bytes = new TextEncoder().encode(source);
  const report = createExchangeReport(exchangeProfile('export', format), new Uint8Array(), true);
  report.source = { digest: await digestBuffer(bytes.buffer), bytes: bytes.byteLength, retained: true };
  return report;
}

type LatexReview = (findings: TexFinding[]) => boolean | Promise<boolean>;
type LatexReviewResult = { accepted: boolean; findings: TexFinding[]; changed: boolean };

/** Application-owned report lifecycle; UI adapters own notices and file delivery. */
export class ExportExchangeSession {
  private report: ExchangeReport;
  private phase: 'preparing' | 'reviewing' | 'inspecting' | 'ready' | 'delivering' | 'terminal' = 'preparing';
  private candidate: Blob | null = null;
  private constructor(report: ExchangeReport) { this.report = report; }
  static async begin(format: ExchangeFormat, source: string): Promise<ExportExchangeSession> {
    return new ExportExchangeSession(await beginExportReport(format, source));
  }
  /** Shared by the dedicated publication surfaces and the generic exchange.
   * Only a linked source in a covered destination needs the expensive check.
   * Unknown destinations conservatively include destination-specific findings.
   */
  static async reviewPublicationLatex(sections: readonly OmiSection[], format: string | undefined,
    review: LatexReview, current: () => boolean): Promise<LatexReviewResult> {
    if (format && !['pdf', 'html', 'jats', 'docx'].includes(format)) return { accepted: true, findings: [], changed: false };
    let linked = false;
    for (const entry of walkManuscriptStructure(sections)) {
      if (entry.kind === 'block' && entry.block.content?.includes('omiLatexMap')) { linked = true; break; }
    }
    if (!linked) return { accepted: true, findings: [], changed: false };
    const sourceDigest = digestReviewValue(sections);
    const { forDestination, latexPreflight } = await import('../editor/latexPreflight');
    if (!current() || digestReviewValue(sections) !== sourceDigest) return { accepted: false, findings: [], changed: true };
    const findings = forDestination(latexPreflight(sections), format);
    const allowed = !findings.length || await review(structuredClone(findings));
    const changed = !current() || digestReviewValue(sections) !== sourceDigest;
    return { accepted: allowed && !changed, findings, changed };
  }
  async reviewLatexPreflight(source: OmiManuscriptState, review: LatexReview, current: () => boolean): Promise<boolean> {
    if (this.phase !== 'preparing') throw new Error('EXPORT_SESSION_CLOSED');
    this.phase = 'reviewing';
    try {
      if (digestReviewValue(source) !== this.report.source.digest) throw new Error('EXPORT_SESSION_SOURCE_CHANGED');
      const result = await ExportExchangeSession.reviewPublicationLatex(source.sections, this.report.mapping.target, review, current);
      if (this.phase !== 'reviewing') throw new Error('EXPORT_SESSION_CLOSED');
      // Keep filenames, source fragments and source coordinates in the local dialog.
      const reasons = new Set(result.findings.map(item => item.reason));
      for (const reason of reasons) this.report.events.push({
        code: 'LATEX_PREFLIGHT_' + reason.toUpperCase(), severity: 'warning', disposition: 'unverifiable',
        sourceLocator: '/', feature: 'latex-coverage', consequence: 'The linked LaTeX source contains a publication coverage warning.',
      });
      const changed = result.changed || digestReviewValue(source) !== this.report.source.digest;
      if (!result.accepted || changed) {
        this.report.events.push({ code: changed ? 'LATEX_PREFLIGHT_SOURCE_CHANGED' : 'LATEX_PREFLIGHT_DECLINED',
          severity: 'warning', disposition: 'unknown', sourceLocator: '/', feature: 'latex-coverage',
          consequence: 'Preparation was cancelled; the source remains available.' });
        this.cancel();
        return false;
      }
      this.phase = 'preparing';
      return true;
    } catch (error) {
      this.fail();
      throw error;
    }
  }
  recordAdapterDiagnostics(result: unknown): void {
    if (this.phase !== 'preparing') throw new Error('EXPORT_SESSION_CLOSED');
    const observations = collectAdapterLossObservations(result);
    if (observations.length) this.report = { ...this.report, adapterLossObservations: [...(this.report.adapterLossObservations ?? []), ...observations] };
    if (result && typeof result === 'object' && 'metadataConversion' in result && Array.isArray(result.metadataConversion)) {
      const observations = result.metadataConversion.filter((item) => item && typeof item === 'object'
        && ['preserved', 'normalized', 'omitted', 'unverified'].includes(item.disposition)
        && typeof item.sourceLocator === 'string' && typeof item.code === 'string');
      this.report = { ...this.report, metadataConversion: structuredClone(observations) };
    }
    if (!result || typeof result !== 'object' || !('warnings' in result) || !Array.isArray(result.warnings)) return;
    this.report = { ...this.report, events: [...this.report.events, ...result.warnings
      .filter((item): item is string => typeof item === 'string').map((message) => ({
        code: 'ADAPTER_WARNING', severity: 'warning' as const, disposition: 'unknown' as const,
        sourceLocator: '/', feature: `${this.report.mapping.target}-mapping`, consequence: message,
      }))] };
  }
  async inspectArtifact(blob: Blob): Promise<Blob> {
    if (this.phase !== 'preparing') throw new Error('EXPORT_SESSION_CLOSED');
    this.phase = 'inspecting';
    try {
      // Snapshot the native immutable Blob once. Slicing preserves bytes and
      // avoids another full byte-array allocation for large publications.
      const candidate: Blob = Blob.prototype.slice.call(blob, 0, undefined, blob.type);
      const inspected = await reportExportArtifact(this.report, candidate);
      if (this.phase !== 'inspecting') throw new Error('EXPORT_SESSION_CLOSED');
      this.report = inspected;
      if (this.report.status === 'failed') throw new Error('OUTPUT_INVALID');
      this.candidate = candidate;
      this.phase = 'ready';
      return candidate;
    } catch (error) {
      this.fail();
      throw error;
    }
  }

  /** Invoke only the trusted delivery port with the exact inspected Blob.
   * In web builds the callback starts synchronously inside the user gesture.
   * Browser handoff is not proof of durable storage on the user's device.
   */
  async deliverArtifact<T extends { saved: boolean }>(
    deliver: (candidate: Blob) => T | Promise<T>,
  ): Promise<{ delivery: T; report: ExchangeReport }> {
    if (this.phase !== 'ready' || !this.candidate) throw new Error('OUTPUT_NOT_INSPECTED');
    this.phase = 'delivering';
    const candidate = this.candidate;
    try {
      const delivery = await deliver(candidate);
      if (!delivery || typeof delivery.saved !== 'boolean') throw new Error('INVALID_DELIVERY_RESULT');
      if (this.phase !== 'delivering') throw new Error('EXPORT_SESSION_CLOSED');
      this.report = { ...this.report, status: delivery.saved ? 'completed-with-loss' : 'cancelled' };
      this.phase = 'terminal';
      this.candidate = null;
      return { delivery, report: structuredClone(this.report) };
    } catch (error) {
      this.fail();
      throw error;
    }
  }

  cancel(): ExchangeReport {
    if (this.phase !== 'terminal') {
      this.phase = 'terminal';
      this.candidate = null;
      this.report = { ...this.report, status: 'cancelled' };
    }
    return structuredClone(this.report);
  }

  fail(): ExchangeReport {
    if (this.phase === 'terminal') return structuredClone(this.report);
    this.phase = 'terminal';
    this.candidate = null;
    this.report = { ...this.report, status: 'failed', events: [...this.report.events, {
      code: 'EXPORT_EXECUTION_FAILED', severity: 'error', disposition: 'unverifiable',
      sourceLocator: '/', feature: 'output', consequence: 'Artifact generation or delivery failed; the source remains available.',
    }] };
    return structuredClone(this.report);
  }
}
