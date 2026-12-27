import { useStudioStore } from './useStudioStore';
import { WORD_HYPHENATION_EXTENSION, normalizeWordHyphenation } from '../model/wordHyphenation';
import { manuscriptImportOrigin } from '../model/manuscriptImportOrigin';
import { documentImportSourcePolicy, type DocumentImportSourceOptions } from '../model/documentImportMode';
import { OMI_MANUSCRIPT_SCHEMA_URI } from '../model/omiFormatConstants';
import { createDocumentStructureProfile } from '../model/documentProfile';
import { attachImportedDocumentSource, importedDocumentSourceLabel } from '../model/importedDocumentSource';
import {
  createContribution,
  createPersonAgent,
  OMI_IDENTITY_MODEL_VERSION,
} from '../model/identity';
import { createInitialVersioningEnvelope } from '../model/versioning';
import { migrateIdentityModel } from '../document/migrateIdentityModel';
import { migrateVersioningModel } from '../document/migrateVersioningModel';
import { stageOfficeImportCommit, commitStagedOfficeImport, type StagedOfficeImport, type OfficeImportWorkspace } from '../services/reviewedOfficeCommit';
import { finishExchangeReport, type ExchangeReport } from '../model/exchange';
import { finalizeValidatedOfficeRecovery } from './lastSessionPersistence';
import type { OfficeImportReceipt } from '../services/exchangeSession';
import type { DocxManuscriptImportPlan } from '../services/docxManuscriptImport';
import type { OmiManuscript, OmiManuscriptState } from '../types/omi';

export interface ApplyDocxImportOptions extends DocumentImportSourceOptions {
  importDetectedAuthors: boolean;
  source: string;
}

export function buildDocxImportManuscript(
  plan: DocxManuscriptImportPlan,
  options: ApplyDocxImportOptions,
  current: OmiManuscript,
): OmiManuscript {
  const timestamp = new Date().toISOString();
  const manuscriptId = crypto.randomUUID();
  const agents = options.importDetectedAuthors
    ? plan.authors.map((author) =>
        createPersonAgent(
          {
            givenName: author.givenName,
            familyName: author.familyName,
            displayName: author.displayName,
            language: plan.locale ?? current.locale,
          },
          crypto.randomUUID(),
          timestamp,
        ),
      )
    : [];
  const contributions = agents.map((agent, index) =>
    createContribution(
      agent.id,
      manuscriptId,
      ['author'],
      index + 1,
      crypto.randomUUID(),
      timestamp,
    ),
  );

  const policy = documentImportSourcePolicy(options);
  const sections = policy.includeSource
    ? attachImportedDocumentSource(plan.sections, options.source, importedDocumentSourceLabel(plan.locale ?? current.locale))
    : plan.sections;
  // Document provenance has no block/section anchor and cannot constrain edits.
  const annotations = plan.annotations;

  const wordHyphenation=normalizeWordHyphenation(plan.wordHyphenation);
  const extensions={...(policy.selfAuthored?manuscriptImportOrigin(plan.fileName.toLowerCase().endsWith('.odt')?'odt':'docx',timestamp):{}),...(wordHyphenation?{[WORD_HYPHENATION_EXTENSION]:wordHyphenation}:{})};
  const state: OmiManuscriptState = {
    ...(Object.keys(extensions).length?{extensions}:{}),
    schema: OMI_MANUSCRIPT_SCHEMA_URI,
    id: manuscriptId,
    version: current.version,
    identityModelVersion: OMI_IDENTITY_MODEL_VERSION,
    locale: plan.locale ?? current.locale,
    title: plan.title,
    abstract: plan.abstract,
    keywords: plan.keywords,
    documentStructure: {...createDocumentStructureProfile('study'),...(plan.noteNumberingScope==='section'?{noteNumberingScope:'section' as const}:{})},
    sectionNumberingStyle: 'none',
    citationStyle: current.citationStyle ?? 'apa-7',
    crossReferenceNumbering: 'document',
    agents,
    contributions,
    tombstones: [],
    sections,
    annotations,
    ...(plan.proofing?{proofing:plan.proofing}:{}),
    bibliographicRecords: plan.bibliographicRecords,
    citations: plan.citations,
    citationClusters: plan.citationClusters,
    crossReferences: plan.crossReferences??[],
    ...(plan.namedAnchors?.length?{namedAnchors:plan.namedAnchors}:{}),
    ...(plan.indexEntries ? { indexEntries: plan.indexEntries } : {}),
    ...(plan.indexDefinitions ? { indexDefinitions: plan.indexDefinitions } : {}),
    ...(plan.generatedListDefinitions?.length ? { generatedListDefinitions: plan.generatedListDefinitions } : {}),
    ...(plan.generatedIndexes ? { generatedIndexes: plan.generatedIndexes } : {}),
    ...(plan.tableOfContents ? { tableOfContents: plan.tableOfContents } : {}),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const envelope = createInitialVersioningEnvelope(state, {
    summary: policy.selfAuthored
      ? `Imported self-authored ${plan.fileName.toLowerCase().endsWith('.odt') ? 'ODT' : 'DOCX'} manuscript`
      : `Imported ${plan.fileName.toLowerCase().endsWith('.odt') ? 'ODT' : 'DOCX'} manuscript: ${plan.fileName}`,
    timestamp,
    completeness: 'complete',
  });
  return { ...state, ...envelope };
}

export function applyDocxImportPlan(plan: DocxManuscriptImportPlan, options: ApplyDocxImportOptions): string {
  const manuscript = buildDocxImportManuscript(plan, options, useStudioStore.getState().manuscript);
  useStudioStore.getState().loadManuscript(manuscript);
  return manuscript.id;
}

/** Staged application adapter for the reviewed Office routes. Normalize the
 * candidate before validation, not after producing the validation evidence. */
export function stageReviewedOfficeImport(receipt: OfficeImportReceipt, options: ApplyDocxImportOptions, yieldBetweenChecks?: () => Promise<void>): Promise<StagedOfficeImport> {
  const base = useStudioStore.getState();
  const capturedOptions = { ...options };
  return stageOfficeImportCommit(receipt, base, (plan, current) =>
    migrateVersioningModel(migrateIdentityModel(buildDocxImportManuscript(plan, capturedOptions, current))), yieldBetweenChecks);
}

export function currentOfficeWorkspace(): OfficeImportWorkspace {
  const { manuscript, hasOpenDocument } = useStudioStore.getState();
  return { manuscript, hasOpenDocument };
}

interface PreparedOfficeInstallation {
  candidate: OmiManuscript;
  validation: import('../model/validation').ValidationReport;
  report: ExchangeReport;
}

function consumeReviewedOfficeInstallation(handle: StagedOfficeImport, sourceReport: ExchangeReport): PreparedOfficeInstallation {
  const current = useStudioStore.getState();
  let installation: PreparedOfficeInstallation | undefined;
  commitStagedOfficeImport(handle, current, (candidate, validation, review) => {
    const report = finishExchangeReport({ ...sourceReport, workingValidation: validation, workingStateReview: review,
      validation: { status: 'passed', scope: 'Studio authoring checks only; no canonical exchange or persistence validation.', evidenceId: validation.id },
    }, new TextEncoder().encode(JSON.stringify(candidate)));
    if (report.status !== 'completed-with-loss') throw new Error('IMPORT_WORKING_STATE_NOT_VALIDATED');
    installation = { candidate, validation, report };
  });
  if (!installation) throw new Error('IMPORT_STAGE_INVALID');
  return installation;
}

/** Explicit in-memory port for nonpersistent hosts and isolated tests.
 * The application confirmation path uses the durable port below. */
export function commitReviewedOfficeImportInMemory(handle: StagedOfficeImport, sourceReport: ExchangeReport): { id: string; report: ExchangeReport } {
  const { candidate, report } = consumeReviewedOfficeInstallation(handle, sourceReport);
  useStudioStore.getState().loadPreparedManuscript(candidate);
  return { id: candidate.id, report: { ...report, localPersistence: { status: 'memory-only' } } };
}

export async function commitReviewedOfficeImport(handle: StagedOfficeImport, sourceReport: ExchangeReport, signal: AbortSignal): Promise<{ id: string; report: ExchangeReport }> {
  const expected = currentOfficeWorkspace();
  const { candidate, validation, report } = consumeReviewedOfficeInstallation(handle, sourceReport);
  const { transactionId } = await finalizeValidatedOfficeRecovery(expected, candidate, validation, sourceReport.source.digest, signal,
    (exact) => useStudioStore.getState().loadPreparedManuscript(exact));
  return { id: candidate.id, report: { ...report, localPersistence: { status: 'session-committed', transactionId } } };
}
