import { createInitialVersioningEnvelope, extractManuscriptState } from '../../model/versioning';
import type { ReviewManuscriptSnapshot } from '../../services/peerReviewApi';
import { applyOjsReviewAnnotations } from './applyOjsReviewAnnotations';
import { noteBodyPlainText, type NoteJsonNode } from '../../model/noteRichText';
import { normalizeExternalHref, normalizeInlineLanguageTag } from '../../model/richText';
import { createSampleManuscript } from '../../document/sampleManuscript';
import { createDocumentStructureProfile } from '../../model/documentProfile';
import {
  createContribution,
  createPersonAgent,
  type CreditRole,
} from '../../model/identity';
import type { OmiAnnotation, OmiManuscript } from '../../types/omi';

interface OjsLocalizedValue {
  [locale: string]: unknown;
}

type OjsKeywordValue = OjsLocalizedValue | unknown[];

interface OjsContributor {
  externalId?: string;
  name?: { given?: string; family?: string };
  preferredPublicName?: string | OjsLocalizedValue;
  email?: string;
  affiliation?: string;
  affiliations?: Array<{
    name?: string | OjsLocalizedValue;
    ror?: string | null;
  }>;
  country?: string | null;
  url?: string | null;
  biography?: OjsLocalizedValue;
  competingInterests?: OjsLocalizedValue;
  sequence?: number;
  primaryContact?: boolean;
  includeInBrowse?: boolean;
  roles?: string[];
  creditRoles?: Array<{ role?: string; degree?: string }>;
  identifiers?: Array<{ scheme?: string; value?: string }>;
}

interface OjsSubmission {
  externalId?: string;
  publicationExternalId?: string;
  /** Planned-issue editorial projection; not a publication confirmation. */
  citationMetadata?: { doi?: string | null; pages?: string | null };
  primaryLocale?: string;
  title?: OjsLocalizedValue;
  subtitle?: OjsLocalizedValue;
  abstract?: OjsLocalizedValue;
  keywords?: OjsKeywordValue;
  status?: string;
  updatedAt?: string | null;
}

interface OjsSourceInlineText {
  kind: 'text';
  text?: string;
  semantics?: unknown;
  language?: unknown;
}

interface OjsSourceFootnoteReference {
  kind: 'footnoteReference';
  footnoteId?: string;
}

interface OjsSourceEndnoteReference {
  kind: 'endnoteReference';
  endnoteId?: string;
}

type OjsSourceInline =
  | OjsSourceInlineText
  | OjsSourceFootnoteReference
  | OjsSourceEndnoteReference;

interface OjsSourceParagraph {
  text?: string;
  styleId?: string;
  styleName?: string;
  outlineLevel?: number;
  headingLevel?: number;
  inline?: OjsSourceInline[];
}

interface OjsSourceNote {
  id?: string;
  text?: string;
  bodyContent?: string;
}

export interface OjsSourceDocument {
  kind?: 'docx';
  reviewSnapshot?: ReviewManuscriptSnapshot;
  reviewAnnotations?: Array<{ id: string; body: string; paragraphText: string; paragraphIndex?: number; targetText: string; status: 'open' | 'resolved'; replyToCommentId?: string; createdAt?: string }>;
  fileExternalId?: string;
  fileName?: string;
  mediaType?: string;
  paragraphs?: OjsSourceParagraph[];
  footnotes?: OjsSourceNote[];
  endnotes?: OjsSourceNote[];
}

export interface OjsLaunchPayload {
  protocol: string;
  profile: string;
  installation?: {
    installationId?: string;
    displayName?: string;
    baseUrl?: string;
  };
  context?: { externalId?: string; path?: string } | null;
  submission?: OjsSubmission | null;
  contributors?: OjsContributor[];
  files?: Array<Record<string, unknown>>;
  sourceDocument?: OjsSourceDocument;
  actor?: { externalId?: string } | null;
  scope?: string[];
  expiresAt?: string;
}

const STORAGE_KEY = 'omi:ojs-launch';

function localizedString(
  value: string | OjsLocalizedValue | undefined,
  locale: string,
): string {
  if (typeof value === 'string') return value.trim();
  if (!value) return '';
  const preferred = value[locale];
  if (typeof preferred === 'string') return preferred;
  const first = Object.values(value).find((item) => typeof item === 'string');
  return typeof first === 'string' ? first : '';
}

function normalizeKeywordList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const keyword = item.trim();
    if (!keyword) continue;
    const key = keyword.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(keyword);
  }
  return result;
}

function localizedStrings(
  value: OjsKeywordValue | undefined,
  locale: string,
): string[] {
  if (!value) return [];

  // OJS 3.5 may expose keywords directly as a string array rather than a
  // locale-keyed object. Accept that representation first.
  if (Array.isArray(value)) {
    return normalizeKeywordList(value);
  }

  const preferred = value[locale];
  const preferredKeywords = normalizeKeywordList(preferred);
  if (preferredKeywords.length) return preferredKeywords;

  for (const item of Object.values(value)) {
    const keywords = normalizeKeywordList(item);
    if (keywords.length) return keywords;
  }
  return [];
}

function plainText(value: string): string {
  if (!value.includes('<')) return value;
  const document = new DOMParser().parseFromString(value, 'text/html');
  return document.body.textContent?.trim() ?? '';
}

const CREDIT_ROLE_IDS: readonly CreditRole[] = [
  'conceptualization',
  'data-curation',
  'formal-analysis',
  'funding-acquisition',
  'investigation',
  'methodology',
  'project-administration',
  'resources',
  'software',
  'supervision',
  'validation',
  'visualization',
  'writing-original-draft',
  'writing-review-editing',
];

function importedCreditRoles(
  values: OjsContributor['creditRoles'],
): CreditRole[] {
  if (!values) return [];
  const allowed = new Set<string>(CREDIT_ROLE_IDS);
  return values
    .map((item) => item.role?.split('/').filter(Boolean).at(-1) ?? '')
    .filter((role): role is CreditRole => allowed.has(role));
}

export function readOjsLaunchPayload(): OjsLaunchPayload | null {
  const raw = sessionStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      (parsed as { protocol?: unknown }).protocol !== 'omi-integration/1' ||
      (parsed as { profile?: unknown }).profile !== 'omi-integration/1/ojs'
    ) {
      return null;
    }
    return parsed as OjsLaunchPayload;
  } catch {
    return null;
  }
}

export function clearOjsLaunchPayload(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}

export function consumeOjsLaunchPayload(): OjsLaunchPayload | null {
  const launch = readOjsLaunchPayload();
  if (launch) clearOjsLaunchPayload();
  return launch;
}

export function createManuscriptFromOjsLaunch(
  launch: OjsLaunchPayload,
): OmiManuscript | null {
  const imported = createOjsImportBase(launch);
  return imported ? finalizeOjsImport(imported.manuscript, launch, imported.paragraphBlockIds) : null;
}

/** Start the imported history with the final content, including pending
 * comments, instead of carrying the sample document's unrelated snapshot. */
export function finalizeOjsImport(
  manuscript: OmiManuscript, launch: OjsLaunchPayload, paragraphBlockIds: ReadonlyMap<number, string>,
  mergedBlocks?: ReadonlyMap<string, string>,
): OmiManuscript {
  const result = applyOjsReviewAnnotations(manuscript, launch, paragraphBlockIds, mergedBlocks);
  return {
    ...result,
    ...createInitialVersioningEnvelope(extractManuscriptState(result), {
      summary: 'Imported OJS manuscript', timestamp: result.updatedAt, completeness: 'shallow',
    }),
  };
}

/** Keep source positions through title removal and heading inference. They
 * are import-local and must never be serialized as manuscript identifiers. */
export function createOjsImportBase(launch: OjsLaunchPayload): {
  manuscript: OmiManuscript;
  paragraphBlockIds: Map<number, string>;
} | null {
  const submission = launch.submission;
  if (!submission?.externalId) return null;

  const locale = submission.primaryLocale?.trim() || 'en';
  const now = new Date().toISOString();
  const base = createSampleManuscript();
  const title =
    localizedString(submission.title, locale) ||
    `OJS submission ${submission.externalId}`;
  const subtitle = localizedString(submission.subtitle, locale);
  const abstract = plainText(localizedString(submission.abstract, locale));
  const keywords = localizedStrings(submission.keywords, locale);

  const sourceContributors = launch.contributors ?? [];
  const agents = sourceContributors.map((contributor) => {
    const orcid = contributor.identifiers?.find(
      (identifier) => identifier.scheme?.toLowerCase() === 'orcid',
    )?.value;
    const primaryAffiliation = contributor.affiliations?.[0];
    const affiliation =
      localizedString(primaryAffiliation?.name, locale) ||
      contributor.affiliation ||
      '';
    const biography = plainText(
      localizedString(contributor.biography, locale),
    );
    return createPersonAgent(
      {
        givenName: contributor.name?.given ?? '',
        familyName: contributor.name?.family ?? '',
        affiliation,
        affiliationRorId: primaryAffiliation?.ror || undefined,
        email: contributor.email,
        country: contributor.country || undefined,
        url: contributor.url || undefined,
        biography: biography ? { [locale]: biography } : undefined,
        orcid: orcid || undefined,
        language: locale,
      },
      crypto.randomUUID(),
      now,
    );
  });

  const contributions = agents.map((agent, index) => {
    const source = sourceContributors[index];
    const contribution = createContribution(
      agent.id,
      base.id,
      ['author'],
      source?.sequence ?? index + 1,
      crypto.randomUUID(),
      now,
    );
    contribution.corresponding = source?.primaryContact ?? false;
    contribution.attributionName =
      localizedString(source?.preferredPublicName, locale) || undefined;
    contribution.includeInPublicationList = source?.includeInBrowse ?? true;
    contribution.creditRoles = importedCreditRoles(source?.creditRoles);
    const competingInterests = plainText(
      localizedString(source?.competingInterests, locale),
    );
    if (competingInterests) {
      contribution.competingInterests = {
        status: 'unclassified',
        statements: { [locale]: competingInterests },
      };
    }
    return contribution;
  });

  const imported = buildSourceContent(
    launch.sourceDocument,
    locale,
    title,
    subtitle,
    now,
  );

  const manuscript: OmiManuscript = {
    ...base,
    // An OJS submission is one study, even when its source has many sections.
    documentStructure: createDocumentStructureProfile('study'),
    locale,
    title,
    subtitle: subtitle || undefined,
    abstract,
    keywords,
    agents,
    contributions,
    sections: imported.sections.length
      ? imported.sections
      : [createFallbackImportSection(launch, submission.externalId, locale)],
    annotations: imported.annotations,
    createdAt: now,
    updatedAt: submission.updatedAt || now,
  };
  return { manuscript, paragraphBlockIds: imported.paragraphBlockIds };
}

export function buildSourceContent(
  source: OjsSourceDocument | undefined,
  locale: string,
  manuscriptTitle: string,
  manuscriptSubtitle: string,
  importedAt: string,
): {
  sections: OmiManuscript['sections'];
  annotations: OmiAnnotation[];
  paragraphBlockIds: Map<number, string>;
} {
  const paragraphBlockIds = new Map<number, string>();
  if (source?.kind !== 'docx' || !Array.isArray(source.paragraphs)) {
    return { sections: [], annotations: [], paragraphBlockIds };
  }

  const sections: OmiManuscript['sections'] = [];
  const annotations: OmiAnnotation[] = [];
  const footnotes = createNoteMap(source.footnotes);
  const endnotes = createNoteMap(source.endnotes);
  let noteNumber = 0;
  let current = createSection(defaultBodyTitle(locale));
  const normalizedTitle = normalizeComparison(manuscriptTitle);
  const normalizedSubtitle = normalizeComparison(manuscriptSubtitle);

  const pushCurrent = () => {
    if (current.blocks.length || sections.length === 0) sections.push(current);
  };

  for (const [index, paragraph] of source.paragraphs.entries()) {
    const text = paragraph.text?.trim() ?? '';
    const hasNoteReference = paragraph.inline?.some(isSourceNoteReference) ?? false;
    if (!text && !hasNoteReference) continue;

    const normalized = normalizeComparison(text);
    if (
      text &&
      (normalized === normalizedTitle ||
        (normalizedSubtitle && normalized === normalizedSubtitle))
    ) {
      continue;
    }

    const headingLevel = inferHeadingLevel(paragraph, locale);
    if (text && headingLevel && !hasNoteReference) {
      if (current.blocks.length) pushCurrent();
      current = createSection(text);
      continue;
    }

    const blockId = crypto.randomUUID();
    paragraphBlockIds.set(index, blockId);
    const built = buildParagraphContent(
      paragraph,
      blockId,
      footnotes,
      endnotes,
      noteNumber,
      importedAt,
    );
    noteNumber = built.nextNoteNumber;
    annotations.push(...built.annotations);

    current.blocks.push({
      id: blockId,
      type: 'paragraph',
      content: built.content,
    });
  }

  if (current.blocks.length) pushCurrent();
  return {
    sections: sections.filter((section) => section.blocks.length > 0),
    paragraphBlockIds,
    annotations,
  };
}

function inferHeadingLevel(
  paragraph: OjsSourceParagraph,
  locale: string,
): number | undefined {
  if (
    Number.isInteger(paragraph.headingLevel) &&
    (paragraph.headingLevel ?? 0) >= 1 &&
    (paragraph.headingLevel ?? 0) <= 9
  ) {
    return paragraph.headingLevel;
  }

  if (
    Number.isInteger(paragraph.outlineLevel) &&
    (paragraph.outlineLevel ?? -1) >= 0 &&
    (paragraph.outlineLevel ?? -1) <= 8
  ) {
    return (paragraph.outlineLevel ?? 0) + 1;
  }

  const styleValues = [paragraph.styleId, paragraph.styleName]
    .filter((value): value is string => Boolean(value?.trim()))
    .map((value) =>
      value
        .trim()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLocaleLowerCase()
        .replace(/[\s_.-]+/g, ''),
    );

  for (const styleValue of styleValues) {
    const match = /(?:heading|head|uberschrift|cimsor|outline|chapter|section).*?([1-9])/i.exec(
      styleValue,
    );
    if (match?.[1]) return Number(match[1]);

    if (/^(?:heading|head|uberschrift|cimsor|chapter|section)$/i.test(styleValue)) {
      return 1;
    }
  }

  return inferHeadingLevelFromText(paragraph.text, locale);
}

function inferHeadingLevelFromText(
  value: string | undefined,
  locale: string,
): number | undefined {
  const text = value?.trim() ?? '';
  if (!text || text.length > 160 || text.split(/\s+/).length > 18) {
    return undefined;
  }

  const numbered = /^(\d+(?:\.\d+){0,5})[.)]?\s+\S/.exec(text);
  if (numbered?.[1]) {
    return Math.min(6, numbered[1].split('.').length);
  }

  const roman = /^(?:[IVXLCDM]{1,8})[.)]\s+\S/i.exec(text);
  if (roman) return 1;

  const normalized = normalizeComparison(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');

  const common = locale.toLowerCase().startsWith('hu')
    ? [
        'bevezetes',
        'elozmenyek',
        'modszertan',
        'eredmenyek',
        'megbeszeles',
        'osszefoglalas',
        'osszegzes',
        'kovetkeztetesek',
        'irodalomjegyzek',
        'bibliografia',
        'fuggelek',
      ]
    : locale.toLowerCase().startsWith('de')
      ? [
          'einleitung',
          'hintergrund',
          'methoden',
          'ergebnisse',
          'diskussion',
          'zusammenfassung',
          'schlussfolgerungen',
          'literatur',
          'literaturverzeichnis',
          'anhang',
        ]
      : [
          'introduction',
          'background',
          'methods',
          'methodology',
          'results',
          'discussion',
          'summary',
          'conclusion',
          'conclusions',
          'references',
          'bibliography',
          'appendix',
        ];

  if (common.includes(normalized)) return 1;

  const letters = text.match(/\p{L}/gu) ?? [];
  const upper = text.match(/\p{Lu}/gu) ?? [];
  if (
    letters.length >= 4 &&
    upper.length / letters.length >= 0.85 &&
    !/[.!?;:]$/.test(text)
  ) {
    return 1;
  }

  return undefined;
}

function createNoteMap(notes: OjsSourceNote[] | undefined): Map<string, OjsSourceNote> {
  return new Map(
    (notes ?? [])
      .filter((note) => note.id !== undefined)
      .map((note) => [String(note.id), note]),
  );
}

function isSourceNoteReference(
  item: OjsSourceInline,
): item is OjsSourceFootnoteReference | OjsSourceEndnoteReference {
  return (
    (item.kind === 'footnoteReference' && Boolean(item.footnoteId)) ||
    (item.kind === 'endnoteReference' && Boolean(item.endnoteId))
  );
}

function buildParagraphContent(
  paragraph: OjsSourceParagraph,
  blockId: string,
  footnotes: Map<string, OjsSourceNote>,
  endnotes: Map<string, OjsSourceNote>,
  startingNoteNumber: number,
  importedAt: string,
): {
  content: string;
  annotations: OmiAnnotation[];
  nextNoteNumber: number;
} {
  const inline = paragraph.inline;
  if (!inline?.length) {
    return {
      content: paragraph.text?.trim() ?? '',
      annotations: [],
      nextNoteNumber: startingNoteNumber,
    };
  }

  const nodes: Array<Record<string, unknown>> = [];
  const annotations: OmiAnnotation[] = [];
  let noteNumber = startingNoteNumber;

  const appendText = (
    value: string,
    marks: Array<Record<string, unknown>> = [],
  ) => {
    const lines = value.split('\n');
    lines.forEach((line, index) => {
      if (line) {
        nodes.push({
          type: 'text',
          text: line,
          ...(marks.length ? { marks } : {}),
        });
      }
      if (index < lines.length - 1) nodes.push({ type: 'hardBreak' });
    });
  };

  for (const item of inline) {
    if (item.kind === 'text') {
      appendText(item.text ?? '', sourceTextMarks(item));
      continue;
    }

    const isEndnote = item.kind === 'endnoteReference';
    const sourceNoteId = isEndnote
      ? item.endnoteId?.trim()
      : item.footnoteId?.trim();
    if (!sourceNoteId) continue;

    const noteKind = isEndnote ? 'endnote' : 'footnote';
    const sourceNote = (isEndnote ? endnotes : footnotes).get(sourceNoteId);
    const richBody = importedNoteBody(sourceNote?.bodyContent);
    const body = richBody ? noteBodyPlainText(richBody) : (typeof sourceNote?.text === 'string' ? sourceNote.text : '');

    noteNumber += 1;
    const noteId = `note-${crypto.randomUUID()}`;
    const anchorId = `anchor-${crypto.randomUUID()}`;
    const label = String(noteNumber);

    nodes.push({
      type: 'omiNote',
      attrs: {
        noteId,
        anchorId,
        label,
        noteType: noteKind,
      },
    });

    annotations.push({
      id: noteId,
      type: 'note',
      noteKind,
      anchorId,
      targetBlockId: blockId,
      body,
      ...(richBody ? { bodyContent: JSON.stringify(richBody) } : {}),
      renderingHint: noteKind,
      createdAt: importedAt,
      modifiedAt: importedAt,
    });
  }

  return {
    content: JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: nodes }],
    }),
    annotations,
    nextNoteNumber: noteNumber,
  };
}

function sourceTextMarks(
  item: OjsSourceInlineText,
): Array<Record<string, unknown>> {
  const marks: Array<Record<string, unknown>> = [];
  const semantics = Array.isArray(item.semantics) ? item.semantics : [];

  for (const semantic of semantics) {
    switch (semantic) {
      case 'strong':
        marks.push({ type: 'bold' });
        break;
      case 'emphasis':
        marks.push({ type: 'italic' });
        break;
      case 'strike':
        marks.push({ type: 'strike' });
        break;
      case 'underline':
        marks.push({ type: 'omiUnderline' });
        break;
      case 'small-caps':
        marks.push({ type: 'omiSmallCaps' });
        break;
      case 'superscript':
        marks.push({ type: 'omiSuperscript' });
        break;
      case 'subscript':
        marks.push({ type: 'omiSubscript' });
        break;
      case 'code':
        marks.push({ type: 'code' });
        break;
      default:
        break;
    }
  }

  if (typeof item.language === 'string' && item.language.trim()) {
    marks.push({
      type: 'omiLanguage',
      attrs: { lang: item.language.trim() },
    });
  }

  return marks;
}

function createSection(title: string): OmiManuscript['sections'][number] {
  return {
    id: crypto.randomUUID(),
    title,
    blocks: [],
  };
}

function createFallbackImportSection(
  launch: OjsLaunchPayload,
  submissionId: string,
  locale: string,
): OmiManuscript['sections'][number] {
  const fileNames = (launch.files ?? [])
    .map((file) => typeof file.name === 'string' ? file.name : null)
    .filter((value): value is string => Boolean(value));
  const labels = fallbackLabels(locale);
  const parts = [
    `${labels.imported} ${submissionId}.`,
    launch.installation?.displayName
      ? `${labels.source}: ${launch.installation.displayName}.`
      : '',
    fileNames.length
      ? `${labels.files}: ${fileNames.join(', ')}.`
      : labels.noFiles,
    labels.noContent,
  ].filter(Boolean);

  return {
    id: crypto.randomUUID(),
    title: labels.section,
    blocks: [{
      id: crypto.randomUUID(),
      type: 'paragraph',
      content: parts.join(' '),
    }],
  };
}

function defaultBodyTitle(locale: string): string {
  if (locale.toLowerCase().startsWith('hu')) return 'Kézirat';
  if (locale.toLowerCase().startsWith('de')) return 'Manuskript';
  return 'Manuscript';
}

function fallbackLabels(locale: string) {
  if (locale.toLowerCase().startsWith('hu')) {
    return {
      section: 'OJS-import',
      imported: 'Importálva az OJS-ből, beküldésazonosító:',
      source: 'Forrás',
      files: 'Elérhető OJS-fájlok',
      noFiles: 'Az OJS nem adott át fájllistát.',
      noContent: 'A forrásfájl tartalma nem volt átadható vagy feldolgozható.',
    };
  }
  if (locale.toLowerCase().startsWith('de')) {
    return {
      section: 'OJS-Import',
      imported: 'Aus OJS importiert, Einreichungs-ID:',
      source: 'Quelle',
      files: 'Verfügbare OJS-Dateien',
      noFiles: 'OJS hat keine Dateiliste übermittelt.',
      noContent: 'Der Inhalt der Quelldatei konnte nicht übertragen oder verarbeitet werden.',
    };
  }
  return {
    section: 'OJS import',
    imported: 'Imported from OJS submission',
    source: 'Source',
    files: 'Available OJS files',
    noFiles: 'OJS did not provide a file list.',
    noContent: 'The source file content could not be transferred or processed.',
  };
}

function normalizeComparison(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

/** The launch envelope is external data: import only the note editor's text schema. */
function importedNoteBody(value: string | undefined): NoteJsonNode | null {
  if (typeof value !== 'string' || value.length > 1_000_000) return null;
  try {
    const document = JSON.parse(value);
    let count = 0;
    const clean = (node: NoteJsonNode, depth: number): NoteJsonNode => {
      if (!node || typeof node !== 'object' || ++count > 50_000 || depth > 32) throw new Error('Invalid note');
      if (node.type === 'text' && typeof node.text === 'string') {
        const marks = (Array.isArray(node.marks) ? node.marks : []).flatMap((mark) => {
          if (!mark || typeof mark !== 'object') return [];
          if (['bold', 'italic', 'strike', 'code', 'omiUnderline', 'omiSmallCaps', 'omiSuperscript', 'omiSubscript'].includes(mark.type ?? '')) return [{ type: mark.type! }];
          if (mark.type === 'omiLink') {
            const href = typeof mark.attrs?.href === 'string' ? normalizeExternalHref(mark.attrs.href) : undefined;
            return href ? [{ type: mark.type, attrs: { href } }] : [];
          }
          if (mark.type === 'omiLanguage') {
            const lang = typeof mark.attrs?.lang === 'string' ? normalizeInlineLanguageTag(mark.attrs.lang) : undefined;
            return lang ? [{ type: mark.type, attrs: { lang } }] : [];
          }
          if (mark.type === 'omiSourceFont' && typeof mark.attrs?.family === 'string') {
            const family = mark.attrs.family.trim().slice(0, 128);
            return family ? [{ type: mark.type, attrs: { family } }] : [];
          }
          return [];
        });
        return { type: 'text', text: node.text, ...(marks.length ? { marks } : {}) };
      }
      if (node.type === 'hardBreak') return { type: 'hardBreak' };
      if (node.type !== 'doc' && node.type !== 'paragraph') throw new Error('Invalid note node');
      if (!Array.isArray(node.content)) throw new Error('Invalid note content');
      const content = node.content.map((child) => clean(child, depth + 1));
      if (content.some((child) => node.type === 'doc' ? child.type !== 'paragraph' : !['text', 'hardBreak'].includes(child.type ?? ''))) throw new Error('Invalid note structure');
      return { type: node.type, content };
    };
    return document?.type === 'doc' ? clean(document, 0) : null;
  } catch { return null; }
}
