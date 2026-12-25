import {
  createContribution,
  createPersonAgent,
  OMI_IDENTITY_MODEL_VERSION,
} from '../model/identity';
import {
  createDocumentStructureProfile,
  type OmiDocumentKind,
  type OmiVolumeKind,
} from '../model/documentProfile';
import { escapeLatexText } from '../services/latexEscaping';
import { OMI_MANUSCRIPT_SCHEMA_URI } from '../model/omiFormatConstants';
import { ensureManuscriptRevisionStateDigests } from '../model/revisionIntegrity';
import { codeFileName, type CodeLanguage } from '../model/codeFiles';
import { createEmptyStudy } from '../model/sectionStructure';
import { createInitialVersioningEnvelope } from '../model/versioning';
import type { OmiManuscript, OmiManuscriptState } from '../types/omi';
import { normalizeTitleMatter, type OmiTitleMatter } from '../model/frontMatter';
import { createPublicationMatter, PUBLICATION_MATTER_EXTENSION, type PublicationMatter } from '../model/publicationMatter';
import { applyPublicationTemplate, type PublicationTemplate } from '../model/publicationTemplates';

export interface CreateBlankManuscriptInput {
  kind: OmiDocumentKind;
  volumeKind?: OmiVolumeKind;
  locale?: string;
  title?: string;
  project?: { notes?: string; language?: CodeLanguage };
  publicationKind?: PublicationMatter['publicationKind'];
  titleMatter?: OmiTitleMatter;
  publicationTemplate?: PublicationTemplate;
  author?: {
    displayName: string;
    givenName?: string;
    familyName?: string;
    preferredPublicName?: string;
    email: string;
    affiliation?: string;
    affiliationRorId?: string;
    country?: string;
    url?: string;
    orcid?: string;
    biography?: Record<string, string>;
  };
}

export function createBlankManuscript(
  input: CreateBlankManuscriptInput,
): OmiManuscript {
  const now = new Date().toISOString();
  const manuscriptId = crypto.randomUUID();
  const authorName = input.author?.displayName.trim();
  const author = authorName
      ? createPersonAgent({
        givenName: input.author?.givenName ?? '',
        familyName: input.author?.familyName ?? '',
        displayName: authorName,
        email: input.author?.email,
        affiliation: input.author?.affiliation,
        affiliationRorId: input.author?.affiliationRorId,
        country: input.author?.country,
        url: input.author?.url,
        orcid: input.author?.orcid,
        biography: input.author?.biography,
        language: input.locale,
      }, crypto.randomUUID(), now)
    : null;
  const rootStudyId = input.kind !== 'volume' ? crypto.randomUUID() : null;
  const root = rootStudyId ? createEmptyStudy(rootStudyId) : undefined;
  if (input.kind === 'project' && root) {
    const notes = input.project?.notes?.trim();
    if (notes) root.blocks = notes.split(/\r?\n/).map(line => ({
      id: crypto.randomUUID(), type: 'paragraph',
      content: JSON.stringify({ type: 'doc', content: [
        { type: 'paragraph', ...(line ? { content: [{ type: 'text', text: line }] } : {}) },
      ] }),
    }));
    const language = input.project?.language;
    if (language) root.blocks.push({
      id: crypto.randomUUID(), type: 'paragraph',
      content: JSON.stringify({ type: 'doc', content: [{ type: 'codeBlock',
        attrs: { language, omiSourceName: codeFileName('main', language) },
        ...(language === 'latex' && { content: [{ type: 'text', text: [
          '\\documentclass[11pt,a4paper]{article}', '\\usepackage{amsmath,amssymb,graphicx}',
          '\\usepackage{iftex}', '\\ifPDFTeX\\usepackage[T1]{fontenc}\\usepackage{lmodern}\\fi',
          '\\title{' + escapeLatexText(input.title?.trim() || 'LaTeX') + '}', '\\date{}',
          '\\begin{document}', '\\maketitle', '', '\\section{Introduction}\\label{sec:intro}', '',
          '\\[E = mc^2\\]', '', '\\end{document}',
        ].join('\n') }] }),
      }] }),
    });
  }
  let state: OmiManuscriptState = {
    schema: OMI_MANUSCRIPT_SCHEMA_URI,
    id: manuscriptId,
    version: '0.1.0-alpha.1',
    identityModelVersion: OMI_IDENTITY_MODEL_VERSION,
    locale: input.locale?.trim() || 'en',
    title: input.kind === 'project' ? input.title?.trim() ?? '' : input.title ?? '',
    titleMatter: normalizeTitleMatter(input.titleMatter),
    subtitle: undefined,
    abstract: '',
    keywords: [],
    citationStyle: 'apa-7',
    documentStructure: createDocumentStructureProfile(
      input.kind,
      input.publicationKind === 'journal-issue' ? 'edited-volume' : input.volumeKind,
    ),
    agents: author ? [author] : [],
    contributions: author
      ? [{
          ...createContribution(
            author.id,
            rootStudyId ?? manuscriptId,
            ['author'],
            1,
            crypto.randomUUID(),
            now,
          ),
          ...(input.author?.preferredPublicName?.trim()
            ? { attributionName: input.author.preferredPublicName.trim() }
            : {}),
        }]
      : [],
    tombstones: [],
    sections: root ? [root] : [],
    annotations: [],
    bibliographicRecords: [],
    sourceAttributions: [],
    bibliographyAdditionalRecordIds: [],
    citations: [],
    citationClusters: [],
    crossReferences: [],
    assets: [],
    createdAt: now,
    updatedAt: now,
  };

  if (input.kind === 'volume' && input.publicationKind) {
    state.extensions = { ...state.extensions, [PUBLICATION_MATTER_EXTENSION]: {
      ...createPublicationMatter(state), publicationKind: input.publicationKind,
    } };
  }
  if (input.publicationTemplate) state = applyPublicationTemplate(state, input.publicationTemplate);

  const summary = input.kind === 'project' ? 'Created OMI project' : input.kind === 'study'
    ? 'Created blank OMI study'
    : input.publicationKind === 'journal-issue'
      ? 'Created blank OMI journal issue'
      : input.volumeKind === 'monograph'
        ? 'Created blank OMI monograph'
        : 'Created blank OMI edited volume';

  return ensureManuscriptRevisionStateDigests({
    ...state,
    ...createInitialVersioningEnvelope(state, {
      summary,
      timestamp: now,
      completeness: 'complete',
    }),
  });
}
