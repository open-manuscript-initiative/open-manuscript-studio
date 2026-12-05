import type { OmiManuscriptState } from '../types/omi';
import { collectPublicationContributors } from './publicationRendering';
import { getDocumentStructureProfile } from './documentProfile';
import { partitionManuscriptStudies } from './sectionStructure';
import { getIssueStudyCitationMetadata, projectIssueStudyCitationMetadata } from './issueStudyCitationMetadata';

export const RUNNING_STUDY_FIELDS = ['article-doi', 'article-title', 'short-article-title', 'article-authors'] as const;
export type RunningStudyField = typeof RUNNING_STUDY_FIELDS[number];
export type RunningStudyValues = Record<RunningStudyField, string>;
export const emptyRunningStudyValues = (): RunningStudyValues => ({ 'article-doi': '', 'article-title': '', 'short-article-title': '', 'article-authors': '' });
/** Shared catalog for live preview, named-page CSS and header editor. */
export const RUNNING_HEADER_TOKENS = {
  'page-number': 'pageNumber',
  'article-doi': 'article-doi',
  'article-title': 'article-title',
  'short-article-title': 'short-article-title',
  'article-authors': 'article-authors',
  'section-title': 'sectionTitle',
  'short-section-title': 'shortSectionTitle',
  'journal': 'journalTitle',
  'volume': 'volume',
  'number': 'issue',
  'year': 'year',
} as const;
export type RunningHeaderToken = keyof typeof RUNNING_HEADER_TOKENS;
export function normalizeRunningShortcodes(text: string): string {
  return text.replace(/\[omi:([a-z][a-z0-9-]*)\]/g, (match, key: string) =>
    Object.hasOwn(RUNNING_HEADER_TOKENS, key) ? '{{' + RUNNING_HEADER_TOKENS[key as RunningHeaderToken] + '}}' : match);
}
export function containsSectionRunningShortcodes(text: string): boolean {
  return /\{\{(?:sectionTitle|shortSectionTitle)\}\}/.test(normalizeRunningShortcodes(text));
}
export function appendRunningHeaderToken(text: string, token: RunningHeaderToken): string | undefined {
  if (!Object.hasOwn(RUNNING_HEADER_TOKENS, token)) return undefined;
  const next = text + (text && !/\s$/.test(text) ? ' ' : '') + '[omi:' + token + ']';
  return next.length <= 1000 ? next : undefined;
}
export function containsStudyRunningShortcodes(text: string): boolean {
  return RUNNING_STUDY_FIELDS.some(key => text.includes('[omi:' + key + ']') || text.includes('{{' + key + '}}'));
}
function short(value: string) {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > 72 ? text.slice(0, 71).trimEnd() + '…' : text;
}
export function createRunningStudyFields(state: OmiManuscriptState) {
  const structure = getDocumentStructureProfile(state);
  const values = new Map<string, RunningStudyValues>();
  const authorNames = (id: string) => collectPublicationContributors({ id, agents: state.agents, contributions: state.contributions }).map(person => person.displayName).join(', ');
  const make = (title: string, doi: string, authors: string): RunningStudyValues => ({ 'article-doi': doi, 'article-title': title, 'short-article-title': short(title), 'article-authors': authors });
  if (structure.kind === 'volume' && structure.volumeKind === 'edited-volume') {
    for (const study of partitionManuscriptStudies(state.sections)) {
      const root = study.sections.find(section => section.id === study.rootSectionId);
      if (!root) continue;
      let doi = '';
      try { doi = projectIssueStudyCitationMetadata(state, root.id, state.locale)?.articleDoi ?? ''; } catch { /* invalid identity: never borrow another DOI */ }
      const fields = make(root.title, doi, authorNames(root.id));
      for (const section of study.sections) values.set(section.id, fields);
    }
    return { bySection: values, fallback: emptyRunningStudyValues() };
  }
  const citation = getIssueStudyCitationMetadata(state);
  const doi = citation?.articleDoi ?? (structure.kind === 'study' ? state.titleMatter?.doi ?? '' : '');
  return { bySection: values, fallback: make(state.title, doi, authorNames(state.id)) };
}
export function runningStudyStringName(key: RunningStudyField) { return 'omi_running_' + key.replaceAll('-', '_'); }
