import { publicationDoi } from './publicationDoi';
import { importedOjsIssueFields } from './ojsIssuePublication';
import type { OmiManuscriptState } from '../types/omi';
import { toRoman } from './sectionNumbering';
import { collectPublicationContributors } from './publicationRendering';
import { getDocumentStructureProfile } from './documentProfile';
import { partitionManuscriptStudies } from './sectionStructure';
import { OJS_ARTICLE_METADATA, getIssueStudyCitationMetadata, projectIssueStudyCitationMetadata } from './issueStudyCitationMetadata';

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
  'roman-volume': 'romanVolume',
  'issue-doi': 'issue-doi',
} as const;
export type RunningHeaderToken = keyof typeof RUNNING_HEADER_TOKENS;
export function normalizeRunningShortcodes(text: string): string {
  return text.replaceAll('{{shortArticleTitle}}', '{{short-article-title}}').replace(/\[omi:([a-z][a-z0-9-]*)\]/g, (match, key: string) =>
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
  const normalized = normalizeRunningShortcodes(text);
  return RUNNING_STUDY_FIELDS.some(key => normalized.includes('{{' + key + '}}'));
}
function short(value: string) {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > 72 ? text.slice(0, 71).trimEnd() + '…' : text;
}
export function createRunningStudyFields(state: OmiManuscriptState) {
  const structure = getDocumentStructureProfile(state);
  const rootBySection = new Map<string, string>();
  const values = new Map<string, RunningStudyValues>();
  const authorNames = (id: string) => collectPublicationContributors(id === state.id ? state : { id, agents: state.agents, contributions: state.contributions }).map(person => person.displayName).join(', ');
  const make = (id: string, title: string, doi: string, authors: string): RunningStudyValues => ({ 'article-doi': doi, 'article-title': title, 'short-article-title': getRunningTitle(state, id) || short(title), 'article-authors': authors });
  if (structure.kind === 'volume' && structure.volumeKind === 'edited-volume') {
    for (const study of partitionManuscriptStudies(state.sections)) {
      const root = study.sections.find(section => section.id === study.rootSectionId);
      if (!root) continue;
      let doi = '';
      try { doi = projectIssueStudyCitationMetadata(state, root.id, state.locale)?.articleDoi ?? ''; } catch { /* invalid identity: never borrow another DOI */ }
      const fields = make(root.id, root.title, doi, authorNames(root.id));
      const visit = (section: typeof root) => {
        if (!section || values.has(section.id)) return;
        rootBySection.set(section.id, root.id);
        values.set(section.id, fields);
        section.children?.forEach(visit);
      };
      study.sections.forEach(visit);
    }
    return { bySection: values, rootBySection, fallback: emptyRunningStudyValues() };
  }
  return { bySection: values, rootBySection, fallback: make(state.id, state.title, documentArticleDoi(state) ?? '', authorNames(state.id)) };
}

export function documentArticleDoi(state: OmiManuscriptState): string | undefined {
  const citation = getIssueStudyCitationMetadata(state);
  if (citation) return publicationDoi(citation.articleDoi);
  const imported = state.extensions?.[OJS_ARTICLE_METADATA];
  if (imported && typeof imported === 'object' && 'doi' in imported) return publicationDoi(imported.doi);
  if (getDocumentStructureProfile(state).kind === 'study') return publicationDoi(state.titleMatter?.doi);
  return undefined;
}

export function runningStudyStringName(key: RunningStudyField) { return 'omi_running_' + key.replaceAll('-', '_'); }

export const RUNNING_TITLES_EXTENSION = 'urn:omi:studio:running-titles';
export function getRunningTitle(state: Pick<OmiManuscriptState, 'extensions'>, id: string): string {
  const values = state.extensions?.[RUNNING_TITLES_EXTENSION];
  if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.hasOwn(values, id)) return '';
  const value = (values as Record<string, unknown>)[id];
  return typeof value === 'string' && value.length <= 256 ? value : '';
}

export function withRunningTitle(state: OmiManuscriptState, id: string, value: string): OmiManuscriptState {
  if (value.length > 256) throw new Error('Running title is too long.');
  const existing = state.extensions?.[RUNNING_TITLES_EXTENSION];
  const titles = { ...(existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {}) } as Record<string, unknown>;
  delete titles[id];
  const next = value.trim() ? { ...titles, [id]: value.trim() } : titles;
  const extensions = { ...state.extensions };
  if (Object.keys(next).length) extensions[RUNNING_TITLES_EXTENSION] = next;
  else delete extensions[RUNNING_TITLES_EXTENSION];
  return { ...state, extensions };
}

export function runningRomanVolume(volume: string): string {
  return /^\d{1,4}$/.test(volume) && Number(volume) >= 1 && Number(volume) <= 3999 ? toRoman(Number(volume)) : volume;
}

export function runningIssueDoi(state: Pick<OmiManuscriptState, 'extensions'>): string {
  return publicationDoi(importedOjsIssueFields(state)?.doi ?? getIssueStudyCitationMetadata(state)?.issueDoi) ?? '';
}
