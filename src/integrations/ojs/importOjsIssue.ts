import { createBlankManuscript } from '../../document/createBlankManuscript';
import { migrateIdentityModel } from '../../document/migrateIdentityModel';
import { ensureManuscriptRevisionStateDigests } from '../../model/revisionIntegrity';
import { createOmiStudyImportBatch } from '../../model/studyImport';
import { createInitialVersioningEnvelope, extractManuscriptState } from '../../model/versioning';
import { sha256HexSync } from '../../model/stateDigest';
import type { OmiManuscript } from '../../types/omi';
import { createManuscriptFromOjsLaunch } from './importOjsLaunchLocalized';
import type { OjsLaunchPayload } from './importOjsLaunch';

import { OJS_ISSUE_ORIGIN, ojsIssueFields } from '../../model/ojsIssuePublication';
export { OJS_ISSUE_ORIGIN };

type Data = Record<string, unknown>;
export interface IssueArticle extends Pick<OjsLaunchPayload, 'submission' | 'contributors' | 'sourceDocument'> {
  submissionExternalId: string;
  publicationExternalId: string;
  sequence: number;
}
interface IssueSection {
  externalId: string;
  title: Record<string, unknown>;
  sequence: number;
  articles: IssueArticle[];
}
export interface OjsIssueHandoff {
  protocol: 'omi-integration/1';
  profile: 'omi-integration/1/ojs';
  kind: 'issue';
  installation: NonNullable<OjsLaunchPayload['installation']>;
  context: Data;
  issue: Data;
  sections: IssueSection[];
}

function record(value: unknown): value is Data {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
function id(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]*$/.test(value);
}
function scalar(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}
export function ojsIssueDocumentMetadata(context: Data, issue: Data, locale: string, installationName?: unknown) {
  const fields = ojsIssueFields(context, issue, locale);
  const journal = fields.journal || scalar(installationName) || 'OJS';
  const identification = fields.identification || [fields.volume, fields.number, fields.year].filter(Boolean).join(' / ');
  return {
    title: [journal, identification || fields.issueTitle].filter(Boolean).join(' — '),
    titleMatter: { seriesTitle: journal, publicationYear: fields.year, issn: fields.issn, eissn: fields.eissn, doi: fields.doi },
  };
}

export async function fetchOjsIssueHandoff(token: string): Promise<OjsIssueHandoff> {
  const response = await fetch(`/integrations/ojs/issue-handoff/${encodeURIComponent(token)}`, {
    method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin',
  });
  if (!response.ok) throw new Error(`OJS issue handoff failed (HTTP ${response.status}). Open the issue again in OJS.`);
  return await response.json() as OjsIssueHandoff;
}

/** Pure assembly: the active workspace is never modified on incomplete import. */
export function createJournalIssueFromOjsHandoff(launch: OjsIssueHandoff, locale: string): OmiManuscript {
  if (launch?.protocol !== 'omi-integration/1' || launch.profile !== 'omi-integration/1/ojs' ||
      launch.kind !== 'issue' || !scalar(launch.installation?.installationId) ||
      !id(launch.context?.externalId) || !id(launch.issue?.externalId) ||
      launch.issue.published !== false || !Array.isArray(launch.sections)) {
    throw new Error('Invalid OJS planned issue handoff.');
  }
  const issue = launch.issue;
  const blank = createBlankManuscript({
    kind: 'volume', volumeKind: 'edited-volume', publicationKind: 'journal-issue', locale,
    ...ojsIssueDocumentMetadata(launch.context, issue, locale, launch.installation.displayName),
  });
  const batch = createOmiStudyImportBatch(extractManuscriptState(blank));
  const seenSections = new Set<string>();
  const seenArticles = new Set<string>();
  const origins: Array<{ externalId: string; title: Record<string, unknown>; sequence: number;
    articles: Array<{ rootSectionId: string; submissionExternalId: string; publicationExternalId: string; sequence: number; sourceFileExternalId?: string; sourceFingerprint?: string; submission: unknown }> }> = [];
  const importedAt = blank.createdAt;
  for (const section of launch.sections) {
    if (!id(section?.externalId) || seenSections.has(section.externalId) ||
        !Number.isFinite(section.sequence) || !Array.isArray(section.articles)) throw new Error('Invalid OJS issue section.');
    seenSections.add(section.externalId);
    const origin: typeof origins[number] = { externalId: section.externalId, title: record(section.title) ? section.title : {},
      sequence: section.sequence, articles: [] };
    for (const article of section.articles) {
      if (!id(article?.submissionExternalId) || !id(article.publicationExternalId) ||
          seenArticles.has(article.submissionExternalId) || !Number.isFinite(article.sequence) ||
          article.submission?.externalId !== article.submissionExternalId ||
          !article.sourceDocument || article.sourceDocument.kind !== 'docx' ||
          !Array.isArray(article.sourceDocument.paragraphs)) throw new Error('Invalid or missing OJS article source.');
      seenArticles.add(article.submissionExternalId);
      const manuscript = createManuscriptFromOjsLaunch({
        protocol: launch.protocol, profile: launch.profile, installation: launch.installation,
        submission: article.submission, contributors: article.contributors, sourceDocument: article.sourceDocument,
      }, { includeSourceNotice: false });
      if (!manuscript) throw new Error(`Could not import OJS article ${article.submissionExternalId}.`);
      const merged = batch.append(extractManuscriptState(manuscript), { importedAt, materializeMissingHeadings: true });
      origin.articles.push({ rootSectionId: merged.rootSectionId,
        submissionExternalId: article.submissionExternalId, publicationExternalId: article.publicationExternalId,
        sequence: article.sequence, sourceFileExternalId: article.sourceDocument.fileExternalId, sourceFingerprint: fingerprintOjsArticle(article),
        submission: structuredClone(article.submission) });
    }
    origins.push(origin);
  }
  const assembled = batch.finish();
  const state = {
    ...assembled,
    extensions: {
      ...assembled.extensions,
      [OJS_ISSUE_ORIGIN]: {
        version: 1, installationId: launch.installation.installationId, context: structuredClone(launch.context),
        issue: structuredClone(issue), sections: origins, importedAt,
      },
    },
  };
  // A freshly assembled issue combines independently ordered contributions
  // and section structures. Apply the same normalization as loadManuscript
  // BEFORE committing the initial snapshot, not after its digest is sealed.
  const normalized = migrateIdentityModel({ ...state, updatedAt: importedAt });
  return ensureManuscriptRevisionStateDigests({
    ...normalized,
    ...createInitialVersioningEnvelope(normalized, { summary: 'Imported planned OJS journal issue', timestamp: importedAt, completeness: 'complete' }),
  });
}

/** Stable over JSON object key order; includes the actual converted source and metadata. */
export function fingerprintOjsArticle(article: IssueArticle): string {
  const sort = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sort);
    if (record(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, sort(value[key])]));
    return value;
  };
  return sha256HexSync(new TextEncoder().encode(JSON.stringify(sort({
    publicationExternalId: article.publicationExternalId, submission: article.submission,
    contributors: article.contributors, sourceDocument: article.sourceDocument,
  }))));
}
