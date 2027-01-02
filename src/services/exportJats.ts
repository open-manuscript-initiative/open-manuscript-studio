import { contributorNameParts } from '../model/contributorName';
import { matchesLinkedHeading } from '../model/atomicTextBlocks';
import { walkManuscriptStructure } from '../model/manuscriptTreeTraversal';
import { readPlot } from '../model/functionPlot';
import { indent } from './indentPublicationMarkup';
import { tableMergeLayout, tableHeaderRows, tableCellDocument, cellNestedTable } from '../model/tableLayout';
import { visualTextBoxText, visualTextBoxDiagnostics } from '../model/textBoxes';
import { sourceAttributionLossDiagnostics } from '../model/sourceAttributionExport';
import { publicPublicationManuscript } from '../model/publicationAnnotations';
import { getOmpChapterCitation } from '../model/ompChapterCitation';
import { getIssueStudyCitationMetadata } from '../model/issueStudyCitationMetadata';
import {
  OMI_JATS_CONFORMANCE_RENDERER_VERSION,
  OMI_JATS_CONFORMANCE_TAG_SET,
  OMI_JATS_CONFORMANCE_VERSION,
} from '../model/jatsConformance';
import { assetPath } from '../model/assets';
import {
  collectCrossReferenceTargets,
  formatCrossReferenceLabel,
  type OmiCrossReferenceTarget,
} from '../model/crossReferences';
import { renderBibliography, renderCitationCluster } from '../model/cslRendering';
import { getBibliographyRecords } from '../model/citations';
import { getManuscriptFundingStatement } from '../model/semanticFields';
import { createNoteBodyDocument, noteBodyPlainText, parseNoteBodyContent } from '../model/noteRichText';
import { buildNoteLabelMap, getNoteKind } from '../model/notes';
import { renderLatexMath } from '../model/equationRendering';
import {
  buildPublicationRenderingContext,
  type OmiPublicationRenderingContext,
  type OmiRenderedSection,
} from '../model/publicationRendering';
import {
  profileSupportsOutput,
  resolvePublicationProfile,
  type OmiPublicationProfile,
} from '../model/publicationProfile';
import type {
  OmiAnnotation,
  OmiBibliographicContributor,
  OmiBibliographicRecord,
  OmiBlock,
  OmiCitation,
  OmiCrossReference,
  OmiManuscript,
} from '../types/omi';
import type { OmiAsset } from '../types/assets';

export const OMI_JATS_RENDERER_VERSION =
  OMI_JATS_CONFORMANCE_RENDERER_VERSION;
export const OMI_JATS_VERSION = OMI_JATS_CONFORMANCE_VERSION;
export const OMI_JATS_TAGSET = OMI_JATS_CONFORMANCE_TAG_SET;
export const OMI_JATS_DTD_URL =
  'https://jats.nlm.nih.gov/articleauthoring/1.4/JATS-articleauthoring1-4-mathml3.dtd' as const;

export type JatsDiagnosticSeverity = 'error' | 'warning';

export interface JatsDiagnostic {
  code: string;
  severity: JatsDiagnosticSeverity;
  message: string;
  targetId?: string;
}

export interface JatsExportResult {
  xml: string;
  context: OmiPublicationRenderingContext;
  diagnostics: JatsDiagnostic[];
  validForExport: boolean;
}

type JsonNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type?: string; attrs?: Record<string, unknown> }>;
  content?: JsonNode[];
};

interface RenderState {
  manuscript: OmiManuscript;
  context: OmiPublicationRenderingContext;
  diagnostics: JatsDiagnostic[];
  targetMap: Map<string, OmiCrossReferenceTarget>;
  musicScoreIds: Set<string>;
  crossReferenceMap: Map<string, OmiCrossReference>;
  citationMap: Map<string, OmiCitation>;
  recordMap: Map<string, OmiBibliographicRecord>;
  annotationMap: Map<string, OmiAnnotation>;
  noteLabels: Map<string, string>;
  pendingNotes: Map<string, string>;
  assetMap: Map<string, OmiAsset>;
}

/**
 * Renders a semantic OMI manuscript as NISO JATS 1.4 Article Authoring XML.
 *
 * Article Authoring is used deliberately: Studio manuscripts are portable
 * authoring/submission objects and do not yet contain mandatory journal issue
 * metadata. Publisher-specific JATS can later extend this shared rendering
 * context without changing scholarly source data.
 */
export function renderJatsArticle(
  manuscript: OmiManuscript,
  profile: OmiPublicationProfile = resolvePublicationProfile(manuscript),
): JatsExportResult {
  manuscript = publicPublicationManuscript(manuscript);
  const context = buildPublicationRenderingContext(manuscript, profile);
  const diagnostics: JatsDiagnostic[] = context.publicationIssues.map((issue) => ({
    code: `publication-${issue.code}`,
    severity: issue.severity,
    message: issue.detail
      ? `${issue.code}: ${issue.detail}`
      : issue.code,
    targetId: issue.targetId,
  }));

  diagnostics.push(...sourceAttributionLossDiagnostics(manuscript, 'JATS'));

  if (!profileSupportsOutput(profile, 'jats')) {
    diagnostics.push({
      code: 'profile-does-not-support-jats',
      severity: 'error',
      message: `Publication profile ${profile.id}@${profile.version} does not declare JATS output support.`,
    });
  }

  const targetMap = new Map(
    collectCrossReferenceTargets({
      sections: manuscript.sections,
      namedAnchors: manuscript.namedAnchors,
      crossReferenceNumbering: profile.rules.objects.numbering,
    }).map((target) => [target.id, target]),
  );
  // Music scores share the figure target kind, but their XML ids have
  // a distinct prefix. Resolve forward links without scanning per reference.
  const musicScoreIds = new Set<string>();
  if (manuscript.crossReferences?.length) {
    for (const item of walkManuscriptStructure(manuscript.sections)) {
      if (item.kind === 'block' && item.block.visual?.kind === 'music-score') musicScoreIds.add(item.block.id);
    }
  }
  const state: RenderState = {
    musicScoreIds,
    manuscript,
    context,
    diagnostics,
    targetMap,
    crossReferenceMap: new Map(
      (manuscript.crossReferences ?? []).map((reference) => [reference.id, reference]),
    ),
    citationMap: new Map(manuscript.citations.map((citation) => [citation.id, citation])),
    recordMap: new Map(
      (manuscript.bibliographicRecords ?? []).map((record) => [record.id, record]),
    ),
    annotationMap: new Map(
      manuscript.annotations.map((annotation) => [annotation.id, annotation]),
    ),
    pendingNotes: new Map(),
    noteLabels: collectNoteLabels(manuscript, profile.rules.notes.localNotePlacement === 'with-notes'),
    assetMap: new Map((manuscript.assets ?? []).map((asset) => [asset.id, asset])),
  };

  prepareNoteDefinitions(state);
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<!DOCTYPE article SYSTEM "${OMI_JATS_DTD_URL}">`,
    `<article article-type="research-article" dtd-version="${OMI_JATS_VERSION}" xml:lang="${escapeAttribute(normalizeLanguage(manuscript.locale))}" xmlns:mml="http://www.w3.org/1998/Math/MathML" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:ali="http://www.niso.org/schemas/ali/1.0/">`,
    indent(renderProcessingMeta(state), 1),
    indent(renderFront(state), 1),
    indent(renderBody(context.sections, state), 1),
    indent(renderBack(state), 1),
    '</article>',
    '',
  ]
    .filter((line) => line !== '')
    .join('\n');

  diagnostics.push(...validateJatsStructure(xml));

  return {
    xml,
    context,
    diagnostics,
    validForExport: !diagnostics.some((diagnostic) => diagnostic.severity === 'error'),
  };
}

export function jatsFileName(manuscript: Pick<OmiManuscript, 'title' | 'id'>): string {
  const title = manuscript.title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return `${title || manuscript.id || 'manuscript'}.jats.xml`;
}

/** Lightweight XML/JATS integrity checks used in browser and CI. */
export function validateJatsStructure(xml: string): JatsDiagnostic[] {
  const diagnostics: JatsDiagnostic[] = [];

  for (const required of ['<article ', '<front>', '<article-meta>', '<title-group>', '<article-title>']) {
    if (!xml.includes(required)) {
      diagnostics.push({
        code: 'jats-required-structure-missing',
        severity: 'error',
        message: `Required JATS structure is missing: ${required}`,
      });
    }
  }

  if (!xml.includes('base-tagset="authoring"')) {
    diagnostics.push({
      code: 'jats-tagset-metadata-missing',
      severity: 'error',
      message: 'JATS processing metadata does not declare the Authoring tag set.',
    });
  }

  const ids = Array.from(xml.matchAll(/\sid="([^"]+)"/g), (match) => match[1] ?? '');
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      diagnostics.push({
        code: 'duplicate-xml-id',
        severity: 'error',
        message: `Duplicate XML id: ${id}`,
        targetId: id,
      });
    }
    seen.add(id);
  }

  for (const match of xml.matchAll(/<xref\b[^>]*\brid="([^"]+)"[^>]*>/g)) {
    const rid = match[1] ?? '';
    for (const target of rid.split(/\s+/).filter(Boolean)) {
      if (!seen.has(target)) {
        diagnostics.push({
          code: 'unresolved-jats-rid',
          severity: 'error',
          message: `JATS xref points to missing XML id: ${target}`,
          targetId: target,
        });
      }
    }
  }

  return diagnostics;
}

function renderProcessingMeta(state: RenderState): string {
  const { context } = state;
  const metadata: Array<[string, string]> = [
    ['omi-renderer', `open-manuscript-studio-jats@${OMI_JATS_RENDERER_VERSION}`],
    ['omi-rendering-context', context.model],
    ['omi-manuscript-id', context.manuscriptId],
    ['omi-manuscript-version', context.manuscriptVersion],
    ['omi-head-revision', context.headRevisionId],
    ['omi-publication-profile', `${context.profile.id}@${context.profile.version}`],
  ];

  // Article Authoring intentionally has no Publishing journal-meta structure.
  // Preserve the planned citation fields in schema-supported processing metadata.
  const citation = getIssueStudyCitationMetadata(state.manuscript);
  if (citation) {
    const pairs: [string, string | undefined][] = [
      ['omi-publication-status', citation.status], ['omi-journal-title', citation.journalTitle],
      ['omi-article-doi', citation.articleDoi], ['omi-issue-doi', citation.issueDoi],
      ['omi-journal-print-issn', citation.printIssn], ['omi-journal-online-issn', citation.onlineIssn],
      ['omi-journal-volume', citation.volume], ['omi-journal-issue', citation.issue],
      ['omi-planned-publication-year', citation.year], ['omi-journal-section', citation.sectionTitle],
      ['omi-printed-pages', citation.pages], ['omi-first-printed-page', citation.firstPage],
      ['omi-last-printed-page', citation.lastPage],
    ];
    for (const [name, value] of pairs) if (value) metadata.push([name, value]);
  }

  const chapter = getOmpChapterCitation(state.manuscript);
  if (chapter) {
    const pairs: [string, string | undefined][] = [
      ['omi-publication-status', chapter.status], ['omi-chapter-doi', chapter.chapterDoi],
      ['omi-book-doi', chapter.bookDoi], ['omi-book-title', chapter.bookTitle],
      ['omi-book-publisher', chapter.publisher], ['omi-book-print-isbn', chapter.printIsbn],
      ['omi-book-electronic-isbn', chapter.electronicIsbn], ['omi-book-series-title', chapter.seriesTitle],
    ];
    for (const [name, value] of pairs) if (value) metadata.push([name, value]);
  }

  if (context.motto) {
    metadata.push(
      ['omi-motto', context.motto],
      ['omi-motto-position', context.frontMatterRules.motto.position],
      ['omi-motto-style', context.frontMatterRules.motto.style],
      ['omi-motto-alignment', context.frontMatterRules.motto.alignment],
    );
  }

  return `<processing-meta tagset-family="jats" base-tagset="authoring" mathml-version="3.0" table-model="xhtml">\n${indent(
    `<custom-meta-group>\n${indent(
      metadata
        .map(
          ([name, value]) =>
            `<custom-meta><meta-name>${escapeXml(name ?? '')}</meta-name><meta-value>${escapeXml(value ?? '')}</meta-value></custom-meta>`,
        )
        .join('\n'),
      1,
    )}\n</custom-meta-group>`,
    1,
  )}\n</processing-meta>`;
}

function renderFront(state: RenderState): string {
  const { manuscript, context } = state;
  const titleGroup = [
    `<article-title>${escapeXml(context.title)}</article-title>`,
    context.subtitle ? `<subtitle>${escapeXml(context.subtitle)}</subtitle>` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const contributors = renderContributors(state);
  const abstract = context.abstract
    ? `<abstract><p>${escapeXml(context.abstract)}</p></abstract>`
    : '<abstract/>';
  const keywords = context.keywords.length
    ? `<kwd-group kwd-group-type="author-generated">${context.keywords
        .map((keyword) => `<kwd>${escapeXml(keyword)}</kwd>`)
        .join('')}</kwd-group>`
    : '';
  // Funding metadata is retained independently of page-oriented style choices.
  const funding = getManuscriptFundingStatement(manuscript);
  const fundingGroup = funding
    ? `<funding-group><funding-statement>${escapeXml(funding)}</funding-statement></funding-group>`
    : '';

  const articleMeta = [
    `<title-group>\n${indent(titleGroup, 1)}\n</title-group>`,
    contributors,
    `<content-language>${escapeXml(normalizeLanguage(manuscript.locale))}</content-language>`,
    renderPermissions(state),
    abstract,
    keywords,
    fundingGroup,
  ]
    .filter(Boolean)
    .join('\n');

  return `<front>\n${indent(`<article-meta>\n${indent(articleMeta, 1)}\n</article-meta>`, 1)}\n</front>`;
}


function renderPermissions(state: RenderState): string {
  const metadata = state.manuscript.metadata;
  const locale = state.context.locale;
  const holder = localizedMetadataText(metadata?.copyrightHolder, locale);
  const rights = localizedMetadataText(metadata?.rights, locale);
  const year =
    typeof metadata?.copyrightYear === 'number' &&
    Number.isInteger(metadata.copyrightYear)
      ? String(metadata.copyrightYear)
      : '';
  const licenseUrl = metadata?.licenseUrl?.trim() ?? '';
  const copyrightStatement =
    holder && year
      ? `<copyright-statement>© ${escapeXml(year)} ${escapeXml(holder)}</copyright-statement>`
      : '';
  const copyrightYear = year
    ? `<copyright-year>${escapeXml(year)}</copyright-year>`
    : '';
  const copyrightHolder = holder
    ? `<copyright-holder>${escapeXml(holder)}</copyright-holder>`
    : '';
  const license =
    licenseUrl || rights
      ? `<license${licenseUrl ? ` xlink:href="${escapeAttribute(licenseUrl)}"` : ''}>${
          licenseUrl
            ? `<ali:license_ref>${escapeXml(licenseUrl)}</ali:license_ref>`
            : ''
        }${rights ? `<license-p>${escapeXml(rights)}</license-p>` : ''}</license>`
      : '';

  const content = [
    copyrightStatement,
    copyrightYear,
    copyrightHolder,
    license,
  ]
    .filter(Boolean)
    .join('');

  return content ? `<permissions>${content}</permissions>` : '<permissions/>';
}

function localizedMetadataText(
  value: Partial<Record<string, string>> | undefined,
  locale: string,
): string {
  if (!value) return '';
  const normalized = normalizeLanguage(locale).toLowerCase();
  const language = normalized.split('-')[0] ?? normalized;
  const direct = value[normalized]?.trim() || value[language]?.trim();
  if (direct) return direct;
  return Object.values(value)
    .map((item) => item?.trim() ?? '')
    .find(Boolean) ?? '';
}

function renderContributors(state: RenderState): string {
  const { context } = state;
  if (!context.contributors.length) return '';

  return `<contrib-group content-type="authors">\n${indent(
    context.contributors
      .map((contributor) => {
        const identifiers = contributor.orcid
          ? `<contrib-id contrib-id-type="orcid">${escapeXml(contributor.orcid)}</contrib-id>`
          : '';
        const parts = contributorNameParts(contributor);
        const family = parts.find(part => part.kind === 'family')?.text;
        const given = parts.find(part => part.kind === 'given')?.text;
        const style = given && parts[0]?.kind === 'family' ? 'eastern' : 'western';
        const name = family || given
          ? `<name name-style="${style}">${family ? `<surname>${escapeXml(family)}</surname>` : ''}${
              given ? `<given-names>${escapeXml(given)}</given-names>` : ''
            }</name>`
          : `<string-name>${escapeXml(contributor.displayName)}</string-name>`;
        const roles = contributor.roles
          .filter((role) => role !== 'author')
          .map((role) => `<role>${escapeXml(role)}</role>`)
          .join('');
        const corresponding = contributor.corresponding
          ? '<role content-type="corresponding-author">corresponding author</role>'
          : '';
        const affiliations = contributor.affiliations
          .map((affiliation) => {
            const department = affiliation.department?.trim();
            const organization = affiliation.organizationName?.trim();
            const position = affiliation.position?.trim();
            const parts = [
              department ? escapeXml(department) : '',
              organization
                ? `<institution>${escapeXml(organization)}</institution>`
                : '',
              position ? escapeXml(position) : '',
            ].filter(Boolean);
            const ror = affiliation.organizationIdentifier?.trim()
              ? ` <ext-link ext-link-type="uri" xlink:href="${escapeAttribute(
                  affiliation.organizationIdentifier.trim(),
                )}" xlink:title="ROR identifier">ROR</ext-link>`
              : '';
            return `<aff>${parts.join(', ')}${ror}</aff>`;
          })
          .join('');

        return `<contrib contrib-type="author" id="${xmlId('contrib', contributor.contributionId)}">${identifiers}${name}${roles}${corresponding}${affiliations}</contrib>`;
      })
      .join('\n'),
    1,
  )}\n</contrib-group>`;
}

function renderBody(
  sections: readonly OmiRenderedSection[],
  state: RenderState,
): string {
  const parts = sections.map(section => renderSection(section, state));
  if (state.pendingNotes.size) {
    // Keep unplaced public notes inspectable, but never invent a publishable
    // anchor when an import or unsupported block lost the original marker.
    for (const id of state.pendingNotes.keys()) {
      state.diagnostics.push({ code: 'unplaced-jats-note', severity: 'error', targetId: id,
        message: 'A note has no rendered anchor. Restore its marker before publication.' });
    }
    parts.push(`<sec sec-type="unplaced-notes"><p>${[...state.pendingNotes.values()].join('')}</p></sec>`);
  }
  return parts.length ? `<body>\n${indent(parts.join('\n'), 1)}\n</body>` : '<body/>';
}

function renderSection(section: OmiRenderedSection, state: RenderState): string {
  // Imported OJS studies can carry their section title as an editable first heading block.
  const first = section.blocks[0];
  const doc = first?.type === 'heading' && !first.visual && !first.children?.length ? parseStructuredContent(first.content) : undefined;
  const titleNode = doc?.type === 'doc' && doc.content?.length === 1 ? doc.content[0] : doc;
  const inline = titleNode?.content ?? [];
  const useFirstTitle = titleNode?.type === 'heading' && (
    inline.some(node => node.type === 'omiCrossReference')
      ? matchesLinkedHeading(inline, section.title)
      : textContent(titleNode) === section.title
  );
  const heading = useFirstTitle
    ? `<title id="${xmlId('block', first!.id)}">${renderInlineChildren(inline, state)}</title>`
    : `<title>${escapeXml(section.title)}</title>`;
  const blocks = (useFirstTitle ? section.blocks.slice(1) : section.blocks)
    .map((block) => renderBlockTree(block, state))
    .filter(Boolean)
    .join('\n');
  const children = section.children
    .map((child) => renderSection(child, state))
    .join('\n');
  const content = [heading, blocks, children].filter(Boolean).join('\n');

  return `<sec id="${xmlId('sec', section.id)}">\n${indent(content, 1)}\n</sec>`;
}

/** Keep all semantic child blocks in the output, in canonical preorder.
 * Rendering-only flattening never modifies manuscript content or identities. */
function renderBlockTree(block: OmiBlock, state: RenderState): string {
  const own = renderBlock(block, state);
  const descendants = (block.children ?? []).map((child) => renderBlockTree(child, state)).filter(Boolean);
  return [own, ...descendants].filter(Boolean).join('\n');
}

function renderBlock(block: OmiBlock, state: RenderState): string {
  if (block.visual) for (const diagnostic of visualTextBoxDiagnostics(block.visual)) {
    state.diagnostics.push({ ...diagnostic, severity: 'warning', message: 'This text-box view cannot represent all stored content. Original data remains in OMI; review before publication.' });
  }
  if (block.visual) {
    switch (block.visual.kind) {
      case 'text-box':
        state.diagnostics.push({ code: 'text-box-layout-fallback', severity: 'warning', message: 'Text box content is preserved as semantic text; graphical positioning is unsupported in JATS.', targetId: block.id });
        return `<boxed-text id="${xmlId('block', block.id)}"><p>${escapeXml(visualTextBoxText(block.visual))}</p></boxed-text>`;
      case 'image':
        return renderImage(block, state);
      case 'table':
        return renderTable(block, state);
      case 'chart':
        return renderChart(block, state);
      case 'equation':
        return renderEquation(block, state);
      case 'music-score':
        return renderMusicScore(block, state);
    }
  }

  const root = parseStructuredContent(block.content);
  if (!root) {
    return `<p id="${xmlId('block', block.id)}">${escapeXml(block.content)}</p>`;
  }

  const nodes = root.type === 'doc' ? root.content ?? [] : [root];
  if (!nodes.length) return `<p id="${xmlId('block', block.id)}"/>`;

  return nodes
    .map((node, index) => renderBlockNode(node, state, block.id, index))
    .join('\n');
}

function renderBlockNode(
  node: JsonNode,
  state: RenderState,
  blockId: string,
  index: number,
): string {
  const id = index === 0 ? ` id="${xmlId('block', blockId)}"` : '';

  switch (node.type) {
    case 'paragraph':
      return `<p${id}>${renderInlineChildren(node.content ?? [], state)}</p>`;
    case 'blockquote':
      return `<disp-quote${id}>${(node.content ?? [])
        .map((child) => renderBlockNode(child, state, `${blockId}-quote`, 1))
        .join('')}</disp-quote>`;
    case 'bulletList':
      return `<list${id} list-type="bullet">${(node.content ?? [])
        .map((child) => renderListItem(child, state))
        .join('')}</list>`;
    case 'orderedList':
      return `<list${id} list-type="order">${(node.content ?? [])
        .map((child) => renderListItem(child, state))
        .join('')}</list>`;
    case 'codeBlock':
      return `<preformat${id} preformat-type="${node.attrs?.language === 'output' ? 'output' : 'code'}">${escapeXml(textContent(node))}</preformat>`;
    case 'text':
      return `<p${id}>${renderInlineNode(node, state)}</p>`;
    default:
      state.diagnostics.push({
        code: 'unsupported-rich-text-block',
        severity: 'warning',
        message: `Unsupported rich-text block was flattened: ${node.type ?? 'unknown'}`,
        targetId: blockId,
      });
      return `<p${id}>${renderInlineChildren(node.content ?? [], state) || escapeXml(textContent(node))}</p>`;
  }
}

function renderListItem(node: JsonNode, state: RenderState): string {
  const children = node.content ?? [];
  const rendered = children
    .map((child) => {
      if (child.type === 'paragraph') {
        return `<p>${renderInlineChildren(child.content ?? [], state)}</p>`;
      }
      if (child.type === 'bulletList') {
        return `<list list-type="bullet">${(child.content ?? [])
          .map((item) => renderListItem(item, state))
          .join('')}</list>`;
      }
      if (child.type === 'orderedList') {
        return `<list list-type="order">${(child.content ?? [])
          .map((item) => renderListItem(item, state))
          .join('')}</list>`;
      }
      return `<p>${renderInlineChildren(child.content ?? [], state) || escapeXml(textContent(child))}</p>`;
    })
    .join('');
  return `<list-item>${rendered || '<p/>'}</list-item>`;
}

function renderInlineChildren(nodes: readonly JsonNode[], state: RenderState): string {
  return nodes.map((node) => renderInlineNode(node, state)).join('');
}

function renderInlineNode(node: JsonNode, state: RenderState): string {
  switch (node.type) {
    case 'text':
      return applyMarks(
        escapeXml(node.text ?? ''),
        node.marks ?? [],
        state,
        node.text ?? '',
      );
    case 'hardBreak':
      // A literal newline is modified by the XML indentation pass. Preserve
      // the semantic line break as a character reference in mixed content.
      return '&#10;';
    case 'omiTab':
      return ' ';
    case 'omiCitation':
      return renderCitationMarker(node, state);
    case 'omiCrossReference':
      return renderCrossReferenceMarker(node, state);
    case 'omiNote':
      return renderNoteMarker(node, state);
    default:
      return renderInlineChildren(node.content ?? [], state);
  }
}

function applyMarks(
  input: string,
  marks: readonly { type?: string; attrs?: Record<string, unknown> }[],
  state: RenderState,
  plainText: string,
): string {
  if (marks.some(mark=>mark.type==='omiHiddenText' && mark.attrs?.value===true)) return '';
  let output = input;

  for (const mark of marks) {
    switch (mark.type) {
      case 'bold':
        output = `<bold>${output}</bold>`;
        break;
      case 'italic':
        output = `<italic>${output}</italic>`;
        break;
      case 'strike':
        output = `<strike>${output}</strike>`;
        break;
      case 'omiUnderline':
        output = `<underline>${output}</underline>`;
        break;
      case 'omiSmallCaps':
        output = `<sc>${output}</sc>`;
        break;
      case 'code':
        output = `<monospace>${output}</monospace>`;
        break;
      case 'omiSuperscript':
        output = `<sup>${output}</sup>`;
        break;
      case 'omiSubscript':
        output = `<sub>${output}</sub>`;
        break;
      case 'omiLanguage': {
        const lang = stringAttr(mark.attrs, 'lang');
        if (lang) output = `<named-content xml:lang="${escapeAttribute(lang)}">${output}</named-content>`;
        break;
      }
      case 'omiLink': {
        const href = stringAttr(mark.attrs, 'href');
        if (href && /^(https?:|mailto:)/i.test(href)) {
          const title = bareLinkTitle(plainText, href);
          output = `<ext-link ext-link-type="uri" xlink:href="${escapeAttribute(href)}"${
            title ? ` xlink:title="${escapeAttribute(title)}"` : ''
          }>${output}</ext-link>`;
        }
        break;
      }
      default:
        if (mark.type) {
          state.diagnostics.push({
            code: 'unsupported-inline-mark',
            severity: 'warning',
            message: `Unsupported inline mark was omitted from JATS: ${mark.type}`,
          });
        }
        break;
    }
  }

  return output;
}

function renderCitationMarker(node: JsonNode, state: RenderState): string {
  const ids = arrayStringAttr(node.attrs, 'citationIds');
  const fallbackId = stringAttr(node.attrs, 'citationId');
  const citationIds = ids.length ? ids : fallbackId ? [fallbackId] : [];
  const citations = citationIds
    .map((id) => state.citationMap.get(id))
    .filter((citation): citation is OmiCitation => Boolean(citation));

  if (!citations.length) {
    state.diagnostics.push({
      code: 'unresolved-citation-marker',
      severity: 'error',
      message: 'Inline citation marker does not resolve to a semantic citation occurrence.',
      targetId: fallbackId,
    });
    return '<named-content content-type="unresolved-citation">[unresolved citation]</named-content>';
  }

  const recordIds = citations
    .map((citation) => citation.target)
    .filter((id) => state.recordMap.has(id));
  if (!recordIds.length) {
    state.diagnostics.push({
      code: 'unresolved-citation-target',
      severity: 'error',
      message: 'Citation occurrence does not resolve to a bibliographic record.',
      targetId: citations[0]?.id,
    });
    return '<named-content content-type="unresolved-citation">[unresolved citation]</named-content>';
  }

  const label = renderCitationCluster(
    citations,
    Array.from(state.recordMap.values()),
    state.context.profile.rules.citations.style,
    state.context.locale,
  );
  const rid = recordIds.map((id) => xmlId('ref', id)).join(' ');
  return `<xref ref-type="bibr" rid="${escapeAttribute(rid)}">${escapeXml(label)}</xref>`;
}

function renderCrossReferenceMarker(node: JsonNode, state: RenderState): string {
  const crossReferenceId = stringAttr(node.attrs, 'crossReferenceId');
  const reference = crossReferenceId
    ? state.crossReferenceMap.get(crossReferenceId)
    : undefined;

  if (!reference) {
    state.diagnostics.push({
      code: 'unresolved-cross-reference-marker',
      severity: 'error',
      message: 'Inline cross-reference marker does not resolve to a semantic cross-reference.',
      targetId: crossReferenceId,
    });
    return '<named-content content-type="unresolved-cross-reference">[unresolved reference]</named-content>';
  }

  const target = state.targetMap.get(reference.targetId);
  if (!target) {
    state.diagnostics.push({
      code: 'unresolved-cross-reference-target',
      severity: 'error',
      message: 'Cross-reference target is missing from the manuscript.',
      targetId: reference.targetId,
    });
    return '<named-content content-type="unresolved-cross-reference">[unresolved reference]</named-content>';
  }

  const label = formatCrossReferenceLabel(reference, target, state.context.locale);
  const { type, rid } = jatsDestination(target, state);
  return `<xref ref-type="${type}" rid="${rid}">${escapeXml(label)}</xref>`;
}

function renderNoteMarker(node: JsonNode, state: RenderState): string {
  const noteId = stringAttr(node.attrs, 'noteId');
  const annotation = noteId ? state.annotationMap.get(noteId) : undefined;
  if (!annotation) {
    state.diagnostics.push({
      code: 'unresolved-note-marker',
      severity: 'error',
      message: 'Inline note marker does not resolve to an annotation.',
      targetId: noteId,
    });
    return '<named-content content-type="unresolved-note">[note]</named-content>';
  }

  const unnumberedLocal = getNoteKind(annotation) === 'author-note' &&
    state.context.profile.rules.notes.localNotePlacement !== 'with-notes';
  const label = unnumberedLocal
    ? '✧'
    : (state.noteLabels.get(annotation.id) || stringAttr(node.attrs, 'label') || '');
  // Article Authoring allows fn at the point of reference, with p children.
  // Emit the definition once and keep subsequent links to that same XML id.
  const definition = state.pendingNotes.get(annotation.id) ?? '';
  state.pendingNotes.delete(annotation.id);
  return `<xref ref-type="fn" rid="${xmlId('fn', annotation.id)}">${escapeXml(label)}</xref>${definition}`;
}

function renderImage(block: OmiBlock, state: RenderState): string {
  if (block.visual?.kind !== 'image') return '';
  const target = state.targetMap.get(block.id);
  const label = target ? objectLabel(target, state) : '';
  const caption = block.visual.caption?.trim();
  const asset = block.visual.assetId
    ? state.assetMap.get(block.visual.assetId)
    : undefined;
  const source = asset ? assetPath(asset) : block.visual.src.trim();
  const annotationText = visualTextBoxText(block.visual);
  if (annotationText) state.diagnostics.push({ code: 'picture-annotation-layout-fallback', severity: 'warning', message: 'Picture annotations are preserved as text in the figure caption; graphical positioning is unsupported in JATS.', targetId: block.id });
  const graphic = `<graphic xlink:href="${escapeAttribute(source)}" mimetype="image"${mimeSubtypeAttribute(block.visual.mediaType)}/>`;

  if (!source) {
    state.diagnostics.push({
      code: 'missing-image-source',
      severity: 'warning',
      message: 'Image has no portable graphic reference for JATS publication.',
      targetId: block.id,
    });
  } else if (source.startsWith('data:')) {
    state.diagnostics.push({
      code: 'embedded-image-data-uri',
      severity: 'warning',
      message: 'Image is preserved as a data URI; a publication JATS package should externalize binary assets.',
      targetId: block.id,
    });
  }

  const alt = block.visual.alt.trim()
    ? `<alt-text>${escapeXml(block.visual.alt.trim())}</alt-text>`
    : '';
  const figureCaption = caption || label || annotationText
    ? `<caption>${label ? `<title>${escapeXml(label)}</title>` : ''}${
        [caption, annotationText].filter(Boolean).map((text) => `<p>${escapeXml(text!)}</p>`).join('')
      }</caption>`
    : '';

  return `<fig id="${xmlId('fig', block.id)}">${figureCaption}${alt}${graphic}</fig>`;
}

function bareLinkTitle(text: string, href: string): string {
  const visibleText = text.trim();
  const isUriText = /^https?:\/\/|^s?ftp:\/\//i.test(visibleText);
  if (visibleText && visibleText !== href && !isUriText) return '';

  try {
    const host = new URL(href).hostname;
    return host ? `External link to ${host}` : 'External link';
  } catch {
    return 'External link';
  }
}

function renderChart(block: OmiBlock, state: RenderState): string {
  if (block.visual?.kind !== 'chart') return '';
  const target = state.targetMap.get(block.id);
  const label = target ? objectLabel(target, state) : '';
  const caption = block.visual.caption?.trim() || block.visual.title?.trim();
  const chartPayload = JSON.stringify({
    chartType: block.visual.chartType,
    functionPlot: readPlot(block.visual.functionPlot),
    stylePreset: block.visual.stylePreset,
    showGrid: block.visual.showGrid,
    showValues: block.visual.showValues,
    showLegend: block.visual.showLegend,
    cells: block.visual.cells,
  });
  const dataUri = `data:application/vnd.omi.chart+json,${encodeURIComponent(chartPayload)}`;

  state.diagnostics.push({
    code: 'chart-semantic-media',
    severity: 'warning',
    message: 'Chart source data is preserved as OMI JSON media; a publication renderer still needs to generate the final chart graphic.',
    targetId: block.id,
  });

  return `<fig id="${xmlId('fig', block.id)}" fig-type="chart">${
    label ? `<label>${escapeXml(label)}</label>` : ''
  }${caption ? `<caption><p>${escapeXml(caption)}</p></caption>` : ''}<media mimetype="application" mime-subtype="vnd.omi.chart+json" xlink:href="${escapeAttribute(dataUri)}"/></fig>`;
}

function renderTable(block: OmiBlock, state: RenderState): string {
  if (block.visual?.kind !== 'table') return '';
  const target = state.targetMap.get(block.id);
  const label = target ? objectLabel(target, state) : '';
  const caption = block.visual.caption?.trim();
  const headerRows = tableHeaderRows(block.visual.cells,block.visual.headerRows);
  const visual=block.visual;
  const layout = tableMergeLayout(visual.cells,visual.cellMerges,headerRows);
  const head = block.visual.cells.slice(0, headerRows);
  const body = block.visual.cells.slice(headerRows);
  const renderRow = (row: string[], cellTag: 'th' | 'td',r:number) =>
    '<tr>'+row.map((cell,c)=>{
      if(layout.covered(r,c)) return '';
      const m=layout.at(r,c);
      const doc=tableCellDocument(visual,r,c);
      const renderCellNodes=(nodes:NonNullable<typeof doc>['content']):string=>(nodes??[]).map(p=>{
        const table=cellNestedTable(p);
        if(table){
          const inner=tableMergeLayout(table.cells,table.cellMerges,table.headerRows);
          return table.cells.map((row,rr)=>row.flatMap((value,cc)=>{
            if(inner.covered(rr,cc))return [];
            const rich=tableCellDocument(table,rr,cc);
            return [rich?renderCellNodes(rich.content):escapeXml(value)];
          }).join(' | ')).join('<break/>');
        }
        return p.type==='paragraph'?renderInlineChildren(p.content??[],state):renderBlockNode(p,state,block.id,1);
      }).join('<break/>');
      const rich=doc?renderCellNodes(doc.content):undefined;
      return '<'+cellTag+(m && m.rowSpan>1?' rowspan="'+m.rowSpan+'"':'')+(m && m.colSpan>1?' colspan="'+m.colSpan+'"':'')+'>'+(rich??escapeXml(cell))+'</'+cellTag+'>';
    }).join('')+'</tr>';
  const table = `<table>${
    head.length ? `<thead>${head.map((row,r) => renderRow(row, 'th',r)).join('')}</thead>` : ''
  }${body.length ? `<tbody>${body.map((row,r) => renderRow(row, 'td',r+headerRows)).join('')}</tbody>` : ''}</table>`;

  // Article Authoring allows a title inside caption, but no label on table-wrap.
  const tableCaption = label || caption
    ? `<caption>${label ? `<title>${escapeXml(label)}</title>` : ''}${
        caption ? `<p>${escapeXml(caption)}</p>` : ''
      }</caption>`
    : '';
  return `<table-wrap id="${xmlId('tbl', block.id)}">${tableCaption}${table}</table-wrap>`;
}

function renderEquation(block: OmiBlock, state: RenderState): string {
  if (block.visual?.kind !== 'equation') return '';
  const target = state.targetMap.get(block.id);
  const label = target ? objectLabel(target, state) : '';
  const latex = block.visual.latex?.trim() ||
    (block.visual.notation === 'latex' ? block.visual.source.trim() : '');
  let math: string;

  if (latex) {
    const result = renderLatexMath(latex);
    if (result.error) state.diagnostics.push({
      code: 'invalid-equation-latex', severity: 'error',
      message: result.error, targetId: block.id,
    });
    math = prefixMathMl(result.mathml);
  } else if (block.visual.notation === 'mathml') {
    math = normalizeStoredMathMl(block.visual.source, state, block.id);
  } else {
    state.diagnostics.push({
      code: 'equation-representation-fallback',
      severity: 'warning',
      message: 'Equation has no LaTeX/MathML representation; original source is preserved as plain formula text.',
      targetId: block.id,
    });
    math = `<mml:math display="block"><mml:mtext>${escapeXml(stripTags(block.visual.source))}</mml:mtext></mml:math>`;
  }

  return `<disp-formula id="${xmlId('eq', block.id)}">${
    label ? `<label>${escapeXml(label)}</label>` : ''
  }${math}</disp-formula>`;
}

function renderMusicScore(block: OmiBlock, state: RenderState): string {
  if (block.visual?.kind !== 'music-score') return '';
  const target = state.targetMap.get(block.id);
  const label = target ? objectLabel(target, state) : '';
  const title = block.visual.caption?.trim() || block.visual.title?.trim() || '';
  const notes = block.visual.notes.slice(0, 256).map((note) => note.rest ? 'rest' : `${note.step}${note.alter === 1 ? '#' : note.alter === -1 ? 'b' : ''}${note.octave}`).join(' ');

  state.diagnostics.push({
    code: 'music-score-semantic-fallback',
    severity: 'warning',
    message: 'Music score is preserved as a textual note sequence; publication-ready score media is not yet generated.',
    targetId: block.id,
  });

  return `<fig id="${xmlId('music', block.id)}"><label>${escapeXml(label)}</label>${title ? `<caption><p>${escapeXml(title)}</p></caption>` : ''}<p content-type="${escapeXml(block.visual.format)}">${escapeXml(notes)}</p></fig>`;
}

function renderBack(state: RenderState): string {
  const references = renderReferenceList(state);
  return references ? `<back>\n${indent(references, 1)}\n</back>` : '';
}

function prepareNoteDefinitions(state: RenderState): void {
  const rules = state.context.profile.rules.citations;
  const previouslyCitedTargets = new Set<string>();
  for (const note of state.manuscript.annotations) {
    if (note.type !== 'note') continue;
    const citations = note.noteCitations ?? [];
    const rich = parseNoteBodyContent(note.bodyContent);
    const paragraphs = rich?.content;
    // Never pass unsupported nodes through the general inline renderer: a
    // nested note, field, or citation needs its own semantic representation.
    const supported = !citations.length && Array.isArray(paragraphs) && paragraphs.length > 0 &&
      paragraphs.every(p => p.type === 'paragraph' && (p.content ?? []).every(node =>
        node.type === 'text' || node.type === 'hardBreak' || node.type === 'omiTab'));
    let body: string;
    if (supported) {
      body = paragraphs.map(p => `<p>${(p.content ?? []).map(node =>
        node.type === 'omiTab' ? '&#9;' : renderInlineNode(node, state).replace(/\r?\n/g, '&#10;')).join('')}</p>`).join('');
    } else if (!note.bodyContent?.trim() && !citations.length) {
      body = `<p>${escapeXml(note.body ?? '').replace(/\r?\n/g, '&#10;')}</p>`;
    } else {
      if (note.bodyContent?.trim()) {
        state.diagnostics.push({
          code: 'jats-note-rich-text-fallback', severity: 'warning', targetId: note.id,
          message: 'This note contains unsupported rich content. Only a text preview is available.',
        });
      }
      if (citations.length) {
        state.diagnostics.push({
          code: 'jats-note-citations-fallback', severity: 'warning', targetId: note.id,
          message: 'Semantic citations inside note bodies are not yet emitted as structured JATS citations.',
        });
      }
      const doc = createNoteBodyDocument(note, state.manuscript.bibliographicRecords ?? [],
        rules.noteFirstStyle ?? rules.style, state.context.locale,
        { subsequentStyle: rules.noteSubsequentStyle, previouslyCitedTargets: [...previouslyCitedTargets] });
      for (const citation of citations) previouslyCitedTargets.add(citation.target);
      body = `<p>${escapeXml(noteBodyPlainText(doc) || note.body).replace(/\r?\n/g, '&#10;')}</p>`;
    }
    const kind = getNoteKind(note);
    const type = kind === 'footnote' ? 'fn-type="other"' : `fn-type="custom" custom-type="${kind}"`;
    state.pendingNotes.set(note.id, `<fn id="${xmlId('fn', note.id)}" ${type}>${body}</fn>`);
  }
}

function renderReferenceList(state: RenderState): string {
  const bibliographyRecords = getBibliographyRecords(state.manuscript);
  if (!bibliographyRecords.length) return '';

  const order = renderBibliography(
    bibliographyRecords,
    state.context.profile.rules.citations.bibliographyStyle ?? state.context.profile.rules.citations.style,
    state.context.locale,
  ).map((entry) => entry.recordId);
  const recordMap = new Map(
    bibliographyRecords.map((record) => [record.id, record]),
  );
  const references = order
    .map((recordId) => {
      const record = recordMap.get(recordId);
      return record ? renderReference(record) : '';
    })
    .filter(Boolean)
    .join('\n');

  return `<ref-list>\n${indent(`<title>References</title>\n${references}`, 1)}\n</ref-list>`;
}

function renderReference(record: OmiBibliographicRecord): string {
  const publicationType = jatsPublicationType(record.type);
  const contributors = renderReferenceContributors(record.contributors);
  const title = [record.title, record.subtitle].filter(Boolean).join(': ');
  const titleMarkup =
    record.type === 'journal-article' ||
    record.type === 'book-chapter' ||
    record.type === 'conference-paper'
      ? `<article-title>${escapeXml(title)}</article-title>`
      : `<source>${escapeXml(title)}</source>`;
  const source =
    record.containerTitle && titleMarkup.startsWith('<article-title>')
      ? `<source>${escapeXml(record.containerTitle)}</source>`
      : '';
  const year = record.issued?.match(/\b(\d{4})\b/)?.[1];
  const yearMarkup = year ? `<year>${year}</year>` : '';
  const publisher = record.publisher
    ? `<publisher-name>${escapeXml(record.publisher)}</publisher-name>`
    : '';
  const place = record.place
    ? `<publisher-loc>${escapeXml(record.place)}</publisher-loc>`
    : '';
  const volume = record.volume ? `<volume>${escapeXml(record.volume)}</volume>` : '';
  const issue = record.issue ? `<issue>${escapeXml(record.issue)}</issue>` : '';
  const pages = renderPages(record.pages);
  const identifiers = record.identifiers
    .map((identifier) => {
      const scheme = identifier.scheme.trim().toLowerCase();
      if (!identifier.value.trim()) return '';
      return `<pub-id pub-id-type="${escapeAttribute(scheme)}">${escapeXml(identifier.value.trim())}</pub-id>`;
    })
    .join('');
  const url = record.url?.trim()
    ? `<ext-link ext-link-type="uri" xlink:href="${escapeAttribute(record.url.trim())}" xlink:title="Reference URL">${escapeXml(record.url.trim())}</ext-link>`
    : '';
  const citation = [
    contributors,
    titleMarkup,
    source,
    yearMarkup,
    volume,
    issue,
    pages,
    place,
    publisher,
    identifiers,
    url,
  ]
    .filter(Boolean)
    .join('');

  return `<ref id="${xmlId('ref', record.id)}"><element-citation publication-type="${escapeAttribute(publicationType)}">${citation}</element-citation></ref>`;
}

function renderReferenceContributors(
  contributors: readonly OmiBibliographicContributor[],
): string {
  const authors = contributors.filter((contributor) => contributor.role === 'author');
  if (!authors.length) return '';

  return `<person-group person-group-type="author">${authors
    .map((author) => {
      if (author.literalName?.trim()) {
        return `<string-name>${escapeXml(author.literalName.trim())}</string-name>`;
      }
      return `<name>${
        author.familyName?.trim()
          ? `<surname>${escapeXml(author.familyName.trim())}</surname>`
          : ''
      }${
        author.givenName?.trim()
          ? `<given-names>${escapeXml(author.givenName.trim())}</given-names>`
          : ''
      }</name>`;
    })
    .join('')}</person-group>`;
}

function renderPages(pages: string | undefined): string {
  const value = pages?.trim();
  if (!value) return '';
  const parts = value.split(/\s*[-–—]\s*/);
  if (parts.length === 2 && parts[0] && parts[1]) {
    return `<fpage>${escapeXml(parts[0])}</fpage><lpage>${escapeXml(parts[1])}</lpage>`;
  }
  return `<page-range>${escapeXml(value)}</page-range>`;
}

function objectLabel(target: OmiCrossReferenceTarget, state: RenderState): string {
  return formatCrossReferenceLabel(
    { targetId: target.id, displayStyle: 'label-number' },
    target,
    state.context.locale,
  );
}

/** Point at the element that is actually emitted. A bookmark is an alias,
 * not a second XML id or a figure in its own right. */
function jatsDestination(target: OmiCrossReferenceTarget, state: RenderState) {
  const bookmark = target.kind === 'bookmark';
  const id = target.destinationId ?? target.id;
  const kind = bookmark ? state.targetMap.get(id)?.kind : target.kind;
  if (kind === 'section') return { type: 'sec', rid: xmlId('sec', id) };
  if (kind === 'table') return { type: 'table', rid: xmlId('tbl', id) };
  if (kind === 'equation') return { type: 'disp-formula', rid: xmlId('eq', id) };
  if (bookmark && !kind) return { type: 'other', rid: xmlId('block', id) };
  const music = state.musicScoreIds.has(id);
  return { type: 'fig', rid: xmlId(music ? 'music' : 'fig', id) };
}

function collectNoteLabels(manuscript: OmiManuscript, includeLocalNotes: boolean): Map<string, string> {
  return buildNoteLabelMap(manuscript,undefined,{includeLocalNotes});
}

function parseStructuredContent(content: string): JsonNode | undefined {
  try {
    const parsed: unknown = JSON.parse(content);
    return isRecord(parsed) ? (parsed as JsonNode) : undefined;
  } catch {
    return undefined;
  }
}

function textContent(node: JsonNode): string {
  if (node.type === 'text') return node.text ?? '';
  return (node.content ?? []).map(textContent).join('');
}

function normalizeStoredMathMl(
  source: string,
  state: RenderState,
  blockId: string,
): string {
  const trimmed = source.trim().replace(/^<\?xml[^>]*>\s*/i, '');
  if (
    !/^<(?:mml:)?math\b/i.test(trimmed) ||
    /<!DOCTYPE|<!ENTITY|<script\b|<foreignObject\b|\son\w+\s*=|\b(?:href|src)\s*=/i.test(trimmed)
  ) {
    state.diagnostics.push({
      code: 'unsafe-or-unsupported-mathml',
      severity: 'warning',
      message: 'Stored MathML could not be emitted directly and was reduced to text.',
      targetId: blockId,
    });
    return `<mml:math display="block"><mml:mtext>${escapeXml(stripTags(source))}</mml:mtext></mml:math>`;
  }
  return prefixMathMl(trimmed);
}

function prefixMathMl(source: string): string {
  const withoutDefaultNamespace = source.replace(
    /\sxmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML"/g,
    '',
  );
  return withoutDefaultNamespace.replace(
    /<(\/?)((?:math|mrow|mi|mn|mo|mtext|mspace|mfrac|msqrt|mroot|msup|msub|msubsup|munder|mover|munderover|mmultiscripts|mprescripts|none|mtable|mtr|mtd|mfenced|menclose|mstyle|semantics|annotation|mpadded|mphantom))\b/g,
    '<$1mml:$2',
  );
}

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function mimeSubtypeAttribute(mediaType: string): string {
  const subtype = mediaType.split('/')[1]?.split(';')[0]?.trim();
  return subtype ? ` mime-subtype="${escapeAttribute(subtype)}"` : '';
}

function jatsPublicationType(type: string): string {
  switch (type) {
    case 'journal-article':
      return 'journal';
    case 'book':
    case 'book-chapter':
      return 'book';
    case 'conference-paper':
      return 'confproc';
    case 'thesis':
    case 'dissertation':
      return 'thesis';
    case 'report':
      return 'report';
    case 'dataset':
      return 'data';
    case 'software':
      return 'software';
    case 'web-page':
      return 'web';
    default:
      return 'other';
  }
}

function normalizeLanguage(locale: string): string {
  const trimmed = locale.trim();
  return trimmed || 'en';
}

function xmlId(prefix: string, value: string): string {
  const normalized = value
    .trim()
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${prefix}-${normalized || 'object'}`;
}

function stringAttr(
  attrs: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = attrs?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function arrayStringAttr(
  attrs: Record<string, unknown> | undefined,
  key: string,
): string[] {
  const value = attrs?.[key];
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))
    : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeAttribute(value: string): string {
  return escapeXml(value).replace(/[\r\n\t]+/g, ' ');
}
