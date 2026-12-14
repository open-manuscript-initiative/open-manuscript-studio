import { readOjsIssueOrigin } from '../model/ojsIssueOrigin';
import { journalEpubLabels } from '../i18n/journalEpub';
import { OJS_ARTICLE_METADATA, getIssueStudyCitationMetadata, projectIssueStudyCitationMetadata, journalTitles } from '../model/issueStudyCitationMetadata';
import { ojsIssueSectionLabels } from '../model/ojsIssuePublication';
import { listOjsIssueTransferTargets } from '../model/ojsIssueTransferTargets';
import { validatePrintedIssueRanges, type PrintedPageRange } from '../model/ojsIssuePrintedPages';
import { publicationShortcodeValues } from '../model/publicationShortcodes';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { renderHtmlArticle } from './exportHtml';
import { inlinePublicationArtifactImages } from './publicationHtmlArtifact';
import { ImageEditingError } from '../model/imageEditing';
import { inspectSvgImage } from './svgImageEditing';
import { visualTextBoxText } from '../model/textBoxes';
import { publicationSemanticLossDiagnostics, semanticLossWarnings, type PublicationSemanticLoss } from '../model/publicationSemanticLoss';
import { publicPublicationManuscript } from '../model/publicationAnnotations';
import { contributorNameParts } from '../model/contributorName';
import { buildPublicationRenderingContext } from '../model/publicationRendering';
import { readOmpVolumeOrigin } from '../model/ompVolumeOrigin';
import { requireCompleteOmpChapterMapping } from '../model/ompChapterTransferTargets';
import { projectOmpChapterCitation } from '../model/ompChapterCitation';
import { getPublicationMatter } from '../model/publicationMatter';
import { sha256Hex } from '../model/assets';
import { getAssetPayload } from './assetRepository';
import { getDocumentStructureProfile } from '../model/documentProfile';
import { resolvePublicationProfile } from '../model/publicationProfile';
import type { OmiBlock, OmiManuscript } from '../types/omi';
import { createStoreZip, textZipEntry } from './simpleZip';

export interface EpubExportResult {
  blob: Blob;
  bytes: Uint8Array;
  fileName: string;
  semanticLosses: PublicationSemanticLoss[];
  warnings: string[];
}

export const OMI_EPUB_PUBLICATION_RENDERER_VERSION = '0.4.0' as const;
type ReviewedRanges = readonly (PrintedPageRange & { rootSectionId: string })[];
interface EpubCover { bytes: Uint8Array; mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; alt: string }

/** Resolve only referenced, integrity-checked portable images; no remote fetch. */
export async function buildEpubPublicationExport(manuscript: OmiManuscript, assetOwnerId = manuscript.id, reviewedRanges?: ReviewedRanges): Promise<EpubExportResult> {
  const journalIssue = !!readOjsIssueOrigin(manuscript);
  const rendered = renderHtmlArticle(manuscript, undefined, { publicationMatter: journalIssue, inlineTitleMatter: journalIssue });
  if (!rendered.validForExport) throw new Error(rendered.diagnostics.filter(item => item.severity === 'error').map(item => item.message).join('\n'));
  const html = await inlinePublicationArtifactImages(rendered.html, manuscript, 32 * 1024 * 1024, true, assetOwnerId);
  const volume = getDocumentStructureProfile(manuscript).kind === 'volume';
  let cover: EpubCover | undefined;
  const front = volume ? getPublicationMatter(manuscript)?.pages.find(page => page.kind === 'front-cover' && page.enabled) : undefined;
  if (front?.image) {
    const asset = manuscript.assets?.find(item => item.id === front.image!.assetId);
    if (!asset || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(asset.mediaType)) throw new Error('EPUB cover requires an imported raster image.');
    const bytes = await getAssetPayload(assetOwnerId, asset.id);
    if (!bytes || bytes.length !== asset.size || bytes.length > 16 * 1024 * 1024 || await sha256Hex(bytes) !== asset.checksum.value.toLowerCase()) throw new Error('EPUB cover image integrity check failed.');
    cover = { bytes, mediaType: asset.mediaType as EpubCover['mediaType'], alt: front.image.alt || manuscript.title };
  }
  const result = buildEpubExport(manuscript, { html, splitVolume: volume, cover, reviewedRanges });
  const blocking = result.semanticLosses.filter(loss => ['epub-semantic-projection-fallback', 'epub-image-unavailable', 'epub-unsupported-content', 'note-not-preserved'].includes(loss.code));
  if (blocking.length) throw new Error(blocking.map(loss => loss.message).join('\n'));
  if (result.bytes.byteLength > 32 * 1024 * 1024) throw new Error('EPUB exceeds the 32 MiB publication transfer limit.');
  return result;
}

export function buildEpubExport(manuscript: OmiManuscript, options: { html?: string; splitVolume?: boolean; cover?: EpubCover; reviewedRanges?: ReviewedRanges } = {}): EpubExportResult {
  manuscript = publicPublicationManuscript(manuscript);
  let semanticLosses = publicationSemanticLossDiagnostics(manuscript, 'EPUB');
  const profile = resolvePublicationProfile(manuscript);
  const context = buildPublicationRenderingContext(manuscript, profile);
  const revisionDate = new Date(manuscript.updatedAt);
  const timestamp = Number.isFinite(revisionDate.getTime()) ? revisionDate : new Date();
  const modified = timestamp.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const language = normalizeLanguage(context.locale);
  const issue = !!readOjsIssueOrigin(manuscript);
  const targets = issue ? listOjsIssueTransferTargets(manuscript) : [];
  const articles = new Map(targets.map(target => [target.rootSectionId, {
    submissionId: target.submissionId, metadata: projectIssueStudyCitationMetadata(manuscript, target.rootSectionId, language),
  }]));
  const issueCitation = articles.values().next().value?.metadata;
  if (options.reviewedRanges) validatePrintedIssueRanges(targets, options.reviewedRanges);
  const study = getIssueStudyCitationMetadata(manuscript);
  const imported = manuscript.extensions?.[OJS_ARTICLE_METADATA] as { titles?: unknown; doi?: string } | undefined;
  const titles = journalTitles(study?.titles ?? imported?.titles);
  const printPages: { id: string; label: string }[] = [];
  const identifier = `urn:uuid:${manuscript.id}`;

  const body = context.sections.map(renderSection).join('\n');
  let xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escapeXml(language)}" lang="${escapeXml(language)}"><head><meta charset="utf-8"/><title>${escapeXml(context.title)}</title><link rel="stylesheet" type="text/css" href="styles.css"/></head><body><article><header><h1>${escapeXml(context.title)}</h1>${context.subtitle ? `<p class="subtitle">${escapeXml(context.subtitle)}</p>` : ''}${context.contributors.length ? `<p class="authors">${context.contributors.map((item) => contributorNameParts(item).map((part) => `<span class="author-${part.kind}-name">${escapeXml(part.text)}</span>`).join(' ')).join(', ')}</p>` : ''}${context.abstract ? `<section class="abstract"><h2>${label(language, 'abstract')}</h2><p>${escapeXml(context.abstract)}</p></section>` : ''}${context.keywords.length ? `<p class="keywords"><strong>${label(language, 'keywords')}:</strong> ${context.keywords.map(escapeXml).join('; ')}</p>` : ''}</header>${body}</article></body></html>`;

  // Reuse the public HTML renderer rather than reconstructing scholarly labels.
  // The original text-only adapter remains an explicit fallback for malformed
  // legacy HTML fragments. Never suppress its semantic-loss diagnostics.
  let sharedProjection = false;
  const extraEntries: ReturnType<typeof textZipEntry>[] = [];
  const extraManifest: string[] = [];
  try {
    const rendered = renderHtmlArticle(manuscript, profile, { publicationMatter: false });
    const html = options.html ?? rendered.html;
    const start = html.indexOf('<article class="omi-scholarly-article"');
    const end = html.lastIndexOf('</article>');
    if (start < 0 || end < start) throw new Error('No scholarly HTML article.');
    const fragment = html.slice(start, end + '</article>'.length)
      .replace(/<(br|img|col|hr|wbr|source|input)\b([^<>]*?)\s*\/?>/gi, '<$1$2/>');
    const candidate = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' +
      escapeXml(language) + '"><head><title>' + escapeXml(context.title) +
      '</title><link rel="stylesheet" type="text/css" href="styles.css"/></head><body>' + fragment + '</body></html>';
    const document = new DOMParser({ onError: (_level, message) => { throw new Error(message); } }).parseFromString(candidate, 'application/xhtml+xml');
    // Strip active elements, non-XHTML graphics and unsafe attributes. Keep
    // semantic tables, notes and inline formatting; package only embedded
    // raster and admitted static SVG image bytes in this synchronous exporter.
    const nodes = Array.from(document.getElementsByTagName('*'));
    const visualLosses = new Set<string>();
    let unsupportedContent = false;
    for (const element of nodes) {
      if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' ||
          ['script', 'iframe', 'object', 'embed', 'form', 'style', 'audio', 'video', 'source', 'input'].includes(element.localName ?? '')) {
        const parent = element.parentNode;
        if (parent) {
          unsupportedContent = true;
          if (element.localName === 'svg' || element.localName === 'math') {
            const placeholder = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
            placeholder.appendChild(document.createTextNode('[Graphic]'));
            parent.replaceChild(placeholder, element);
          } else parent.removeChild(element);
        }
        continue;
      }
      for (const attribute of Array.from(element.attributes)) {
        const key = attribute.name.toLowerCase();
        if (key.startsWith('on') || ['srcset', 'action', 'formaction', 'xml:base', 'http-equiv'].includes(key) ||
            (key === 'style' && !/^[a-zA-Z0-9 .,:;#%+-]*$/.test(attribute.value))) {
          element.removeAttribute(attribute.name);
        }
        if (key === 'href' && !/^(?:#[A-Za-z0-9_.:-]+$|styles\.css$|https?:\/\/|mailto:)/i.test(attribute.value))
          element.removeAttribute(attribute.name);
      }
      if (element.localName === 'a' && element.getAttribute('role') === 'doc-noteref') element.setAttribute('epub:type', 'noteref');
      if (element.localName === 'li' && element.getAttribute('role') === 'doc-endnote') {
        element.setAttribute('epub:type', 'endnote');
        element.removeAttribute('role'); // Retain list-item semantics inside the doc-endnotes section.
      }
      if (element.localName === 'img') {
        const data = /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/.exec(element.getAttribute('src') ?? '');
        if (!data || data[2]!.length > 16 * 1024 * 1024) {
          const placeholder = document.createElementNS('http://www.w3.org/1999/xhtml', 'span');
          placeholder.appendChild(document.createTextNode(element.getAttribute('alt') || '[Image unavailable]'));
          element.parentNode?.replaceChild(placeholder, element);
          visualLosses.add('image');
          continue;
        }
        const bytes = Uint8Array.from(atob(data[2]!), char => char.charCodeAt(0));
        if (data[1] === 'svg+xml') inspectSvgImage(bytes);
        const id = 'image-' + (extraEntries.length + 1);
        const href = 'images/' + id + '.' + (data[1] === 'jpeg' ? 'jpg' : data[1] === 'svg+xml' ? 'svg' : data[1]);
        extraEntries.push({ name: 'EPUB/' + href, bytes });
        extraManifest.push('<item id="' + id + '" href="' + href + '" media-type="image/' + data[1] + '"/>');
        element.setAttribute('src', href);
      } else if (element.hasAttribute('src')) element.removeAttribute('src');
    }
    const article = document.getElementsByTagName('article')[0]!;
    const element = (name: string, value: string) => {
      const node = document.createElementNS('http://www.w3.org/1999/xhtml', name);
      node.appendChild(document.createTextNode(value));
      return node;
    };
    const supplements = (parent: typeof article, primary: string, variants: Record<string, string>,
      abstracts: Record<string, string | undefined> | undefined) => {
      for (const [translations, className] of [[variants, 'translated-title'], [abstracts, 'translated-abstract']] as const) {
        for (const [lang, value] of Object.entries(translations ?? {})) {
          if (!value || normalizeLanguage(lang) === normalizeLanguage(primary)) continue;
          const node = element('p', value);
          node.setAttribute('class', className);
          node.setAttribute('xml:lang', normalizeLanguage(lang));
          parent.appendChild(node);
        }
      }
    };
    const pageStart = (parent: typeof article, page: string) => {
      const id = 'printed-page-' + page;
      if (document.getElementById(id)) throw new Error('Duplicate printed page anchor.');
      const marker = element('span', '');
      marker.setAttribute('id', id);
      marker.setAttribute('epub:type', 'pagebreak');
      marker.setAttribute('role', 'doc-pagebreak');
      marker.setAttribute('aria-label', page);
      marker.setAttribute('title', page);
      parent.insertBefore(marker, parent.firstChild);
      printPages.push({ id, label: page });
    };
    const front = article.getElementsByTagName('header')[0] ?? article;
    supplements(front, language, titles, manuscript.abstracts);
    if (study?.firstPage && /^\d+$/.test(study.firstPage)) pageStart(front, study.firstPage);
    if (issue) {
      const matter = publicationShortcodeValues(manuscript);
      for (const key of ['imprint', 'editorial-board'] as const) {
        if (matter[key]) {
          const section = element('div', '');
          section.setAttribute('class', key);
          for (const line of matter[key].split('\n')) section.appendChild(element('p', line));
          front.appendChild(section);
        }
      }
      for (const target of targets) {
        const root = manuscript.sections.find(item => item.id === target.rootSectionId)!;
        const section = document.getElementById('sec-' + htmlIdentifier(root.id));
        if (!section) throw new Error('Missing issue article boundary.');
        const metadata = articles.get(root.id)?.metadata;
        const articleLanguage = root.studyMetadata?.locale ?? language;
        section.setAttribute('xml:lang', normalizeLanguage(articleLanguage));
        const metadataBlock = element('div', '');
        if (metadata?.articleDoi) {
          const url = 'https://doi.org/' + metadata.articleDoi;
          const link = element('a', url);
          link.setAttribute('href', url);
          metadataBlock.appendChild(link);
        }
        if (root.studyMetadata?.abstract) metadataBlock.appendChild(element('p', root.studyMetadata.abstract));
        supplements(metadataBlock, articleLanguage, metadata?.titles ?? {}, root.studyMetadata?.abstracts);
        section.insertBefore(metadataBlock, section.firstChild?.nextSibling ?? null);
        const range = options.reviewedRanges?.find(item => item.rootSectionId === root.id);
        if (range) pageStart(section, String(range.firstPrintedPage));
      }
    }
    xhtml = new XMLSerializer().serializeToString(document);
    sharedProjection = true;
    // Retain relationship diagnostics where the OMI semantic model itself
    // cannot be reconstructed, and visual diagnostics for unverified objects.
    semanticLosses = semanticLosses.map(loss => loss.code === 'note-not-preserved' &&
      xhtml.includes('id="note-' + htmlIdentifier(loss.targetId) + '"') ?
      { ...loss, code: 'note-role-projected-as-endnote', message: 'EPUB preserves the public note body and hyperlink, but projects the original note role into a reflowable note list; native OMI note identity and role are not round-trippable.' } : loss);
    if (unsupportedContent) semanticLosses.push({ code: 'epub-unsupported-content', severity: 'warning',
      targetId: manuscript.id, message: 'EPUB cannot preserve one or more non-XHTML graphics or active objects.' });
    if (visualLosses.size) semanticLosses.push({ code: 'epub-image-unavailable', severity: 'warning',
      targetId: manuscript.id, message: 'EPUB omitted an image not available as an embedded raster or safe SVG. Restore its asset before export.' });
  } catch (error) {
    if (error instanceof ImageEditingError) throw error;
    printPages.length = 0;
    extraEntries.length = 0;
    extraManifest.length = 0;
    semanticLosses.push({ code: 'epub-semantic-projection-fallback', severity: 'warning',
      targetId: manuscript.id, message: 'EPUB used the legacy text-only projection because the shared HTML could not be converted to XHTML.' });
  }
  let documents = [{ id: 'article', href: 'article.xhtml', xhtml }];
  const targetDocuments = new Map<string, string>();
  if (options.splitVolume && context.sections.length) {
    if (!sharedProjection) throw new Error('Cannot split a volume without the semantic XHTML projection.');
    const origin = readOmpVolumeOrigin(manuscript) as { mode?: string } | undefined;
    const chapters = origin?.mode === 'chapters' ? requireCompleteOmpChapterMapping(manuscript) : [];
    const split = splitVolumeXhtml(xhtml, context.sections.map(section => {
      const chapter = chapters.find(item => item.rootSectionId === section.id);
      const citation = chapter ? projectOmpChapterCitation(manuscript, chapter.rootSectionId) : undefined;
      const article = articles.get(section.id);
      return { id: 'sec-' + htmlIdentifier(section.id), title: section.title, articleId: article?.submissionId,
        doi: citation?.chapterDoi ?? article?.metadata?.articleDoi };
    }), language, context.title);
    documents = split.documents;
    for (const [id, href] of split.targets) targetDocuments.set(id, href);
  }
  if (options.cover) {
    const cover = options.cover;
    const id = 'image-' + (extraEntries.length + 1);
    const extension = cover.mediaType === 'image/jpeg' ? 'jpg' : cover.mediaType.slice(6);
    const href = 'images/' + id + '.' + extension;
    extraEntries.push({ name: 'EPUB/' + href, bytes: new Uint8Array(cover.bytes) });
    extraManifest.push('<item id="' + id + '" href="' + href + '" media-type="' + cover.mediaType + '" properties="cover-image"/>');
    const front = documents[0]!;
    front.xhtml = front.xhtml.replace(/<body(?:\s[^>]*)?>/, tag => tag + '<figure class="epub-cover"><img src="' + href + '" alt="' + escapeXml(cover.alt) + '"/></figure>');
    if (!front.xhtml.includes('src="' + href + '"')) throw new Error('Cannot insert EPUB cover into front matter.');
  }
  const groups = ojsIssueSectionLabels(manuscript, language);
  const toc = (sections: typeof context.sections): string => '<ol>' + sections.map(section => {
    const id = sharedProjection ? htmlIdentifier(section.id) : section.id;
    const group = groups.get(section.id);
    if (options.splitVolume && targetDocuments.size && !targetDocuments.has('sec-' + id)) throw new Error('Missing EPUB navigation target.');
    return '<li><a href="' + escapeXml(targetDocuments.get('sec-' + id) ?? 'article.xhtml') + '#sec-' + escapeXml(id) + '">' +
      escapeXml((group ? group.label + ' — ' : '') + (section.title || 'Section')) + '</a>' + (section.children.length ? toc(section.children) : '') + '</li>';
  }).join('') + '</ol>';
  const { contents: navTitle, printPages: pageTitle } = journalEpubLabels(language);
  const pageList = printPages.length ? '<nav epub:type="page-list"><h2>' + pageTitle + '</h2><ol>' +
    printPages.map(page => '<li><a href="' + (targetDocuments.get(page.id) ?? 'article.xhtml') +
      '#' + page.id + '">' + page.label + '</a></li>').join('') + '</ol></nav>' : '';
  const nav = '<?xml version="1.0" encoding="UTF-8"?>' +
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' +
    escapeXml(language) + '"><head><title>' + navTitle + '</title></head><body><nav epub:type="toc"><h1>' +
    navTitle + '</h1>' + toc(context.sections) + '</nav>' + pageList + '</body></html>';

  const matter = manuscript.titleMatter;
  const metadataText = (tag: string, value: string | undefined) => value?.trim() ? '<dc:' + tag + '>' + escapeXml(value.trim()) + '</dc:' + tag + '>' : '';
  const bookIdentifiers = [matter?.isbn, matter?.electronicIsbn].filter((value): value is string => !!value && /^(?:97[89]\d{10}|\d{9}[\dX])$/i.test(value.replace(/[\s-]/g, '')));
  const nativeDoi = study?.articleDoi ?? (typeof imported?.doi === 'string' ? imported.doi : undefined);
  const doi = (issue ? issueCitation?.issueDoi : study || imported ? nativeDoi : matter?.doi)?.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  const bookMetadata = [...new Set(bookIdentifiers.map(value => value.replace(/[\s-]/g, '').toUpperCase()))].map(value => metadataText('identifier', 'urn:isbn:' + value)).join('') +
    (doi && /^10\.\d{4,9}\/[^\s<>"']+$/u.test(doi) ? metadataText('identifier', 'https://doi.org/' + doi) : '') +
    metadataText('publisher', matter?.publisherName) + metadataText('description', context.abstract) +
    (matter?.seriesTitle?.trim() ? '<meta property="belongs-to-collection" id="series">' + escapeXml(matter.seriesTitle.trim()) + '</meta><meta refines="#series" property="collection-type">series</meta>' : '');
  const journalMetadata = Object.entries(titles).filter(([lang]) => normalizeLanguage(lang) !== language)
    .map(([lang, value]) => '<dc:title xml:lang="' + escapeXml(lang) + '">' + escapeXml(value) + '</dc:title>').join('') +
    Object.entries(manuscript.abstracts ?? {}).filter(([lang, value]) => value && normalizeLanguage(lang) !== language)
      .map(([lang, value]) => '<dc:description xml:lang="' + escapeXml(normalizeLanguage(lang)) + '">' + escapeXml(value!) + '</dc:description>').join('') +
    [study?.journalTitle ?? manuscript.metadata?.publicationVenue?.name, study?.issueDoi && 'https://doi.org/' + study.issueDoi,
      (study?.printIssn ?? issueCitation?.printIssn) && 'ISSN (print) ' + (study?.printIssn ?? issueCitation?.printIssn),
      (study?.onlineIssn ?? issueCitation?.onlineIssn) && 'ISSN (online) ' + (study?.onlineIssn ?? issueCitation?.onlineIssn),
      study && [study.volume, study.issue, study.year].filter(Boolean).join(' / ')]
      .filter((value): value is string => !!value).map(value => metadataText('relation', value)).join('');
  const documentManifest = documents.map(item => '<item id="' + item.id + '" href="' + item.href + '" media-type="application/xhtml+xml"/>').join('');
  const spine = documents.map(item => '<itemref idref="' + item.id + '"/>').join('');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${escapeXml(language)}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="pub-id">${escapeXml(identifier)}</dc:identifier><dc:title>${escapeXml(context.title)}</dc:title><dc:language>${escapeXml(language)}</dc:language><meta property="dcterms:modified">${modified}</meta>${context.contributors.map((item) => `<dc:creator>${escapeXml(item.displayName)}</dc:creator>`).join('')}${bookMetadata}${journalMetadata}</metadata><manifest>${documentManifest}<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="styles.css" media-type="text/css"/>${extraManifest.join('')}</manifest><spine>${spine}</spine></package>`;

  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
  const css = `body{font-family:serif;line-height:1.5;max-width:42em;margin:0 auto;padding:1.5em}h1,h2,h3,h4,h5,h6{line-height:1.2}.subtitle{font-size:1.15em}.authors{font-style:italic}.author-given-name,.author-family-name,.author-literal-name{font:inherit}.abstract{margin:1.5em 0}.keywords{margin-bottom:2em}section{margin-top:1.75em}img{max-width:100%;height:auto}table{border-collapse:collapse;max-width:100%}td,th{border:1px solid currentColor;padding:.25em}figure{margin:1em 0}.epub-cover{text-align:center;break-after:page}figcaption{font-size:.9em}.note-ref{font-size:.8em}`;

  const entries = [
    textZipEntry('mimetype', 'application/epub+zip'),
    textZipEntry('META-INF/container.xml', container),
    textZipEntry('EPUB/package.opf', opf),
    textZipEntry('EPUB/nav.xhtml', nav),
    ...documents.map(item => textZipEntry('EPUB/' + item.href, item.xhtml)),
    textZipEntry('EPUB/styles.css', css),
    ...extraEntries,
  ];
  if (options.splitVolume && (extraEntries.length > 100 || entries.some(entry => entry.bytes.byteLength > 16 * 1024 * 1024) || entries.reduce((size, entry) => size + entry.bytes.byteLength, 0) > 32 * 1024 * 1024)) {
    throw new Error('Volume EPUB exceeds the bounded publication package limits.');
  }
  const bytes = createStoreZip(entries, timestamp);
  const copy = bytes.slice();
  return {
    semanticLosses,
    warnings: semanticLossWarnings(semanticLosses),
    bytes,
    blob: new Blob([copy.buffer], { type: 'application/epub+zip' }),
    fileName: `${fileStem(manuscript)}.epub`,
  };
}

function htmlIdentifier(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_.:-]+/g, '-').replace(/^-+|-+$/g, '') || 'object';
}
function renderSection(section: ReturnType<typeof buildPublicationRenderingContext>['sections'][number]): string {
  const level = Math.min(6, section.depth + 2);
  const heading = section.number ? `${section.number} ${section.title}` : section.title;
  return `<section id="sec-${escapeXml(section.id)}"><h${level}>${escapeXml(heading)}</h${level}>${section.blocks.map(renderBlock).join('')}${section.children.map(renderSection).join('')}</section>`;
}

function renderBlock(block: OmiBlock): string {
  if (block.visual) {
    const caption = 'caption' in block.visual ? block.visual.caption : undefined;
    return `<p>${escapeXml(visualTextBoxText(block.visual)).replace(/\n/g, '<br/>')}</p><p class="visual-placeholder">[${escapeXml(block.visual.kind)}${caption ? `: ${escapeXml(caption)}` : ''}]</p>`;
  }
  const text = plainText(block.content);
  return text ? `<p>${escapeXml(text)}</p>` : '';
}

function plainText(value: string): string {
  if (!value.trim()) return '';
  try {
    return textFromJson(JSON.parse(value) as unknown).replace(/\s+/g, ' ').trim();
  } catch {
    return value.trim();
  }
}

function textFromJson(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const node = value as { text?: unknown; content?: unknown[] };
  if (typeof node.text === 'string') return node.text;
  return (node.content ?? []).map(textFromJson).join(' ');
}

function normalizeLanguage(locale: string): string {
  return locale.trim().replace(/_/g, '-').toLowerCase() || 'en';
}

function label(language: string, key: 'abstract' | 'keywords'): string {
  const lang = language.split('-')[0];
  if (lang === 'hu') return key === 'abstract' ? 'Absztrakt' : 'Kulcsszavak';
  if (lang === 'de') return key === 'abstract' ? 'Zusammenfassung' : 'Schlüsselwörter';
  return key === 'abstract' ? 'Abstract' : 'Keywords';
}

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function fileStem(manuscript: Pick<OmiManuscript, 'title' | 'id'>): string {
  return manuscript.title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72) || manuscript.id || 'manuscript';
}


/** Split only the direct semantic body sections. Preserve original note and
 * bibliography markup in back matter and resolve every internal fragment
 * against its actual owning XHTML document, including reciprocal note links. */
export function splitVolumeXhtml(xhtml: string, roots: readonly { id: string; title: string; doi?: string; articleId?: number }[], language: string, bookTitle: string) {
  const parse = (value: string) => new DOMParser({ onError: (_level, message) => { throw new Error(message); } }).parseFromString(value, 'application/xhtml+xml');
  const serializer = new XMLSerializer();
  const original = parse(xhtml);
  const articles = Array.from(original.getElementsByTagName('article'));
  const article = articles[0];
  const direct = article ? Array.from(article.childNodes).filter(node => node.nodeType === 1) : [];
  const bodies = direct.filter(node => (node as NonNullable<typeof article>).getAttribute('class') === 'article-body');
  if (!article || bodies.length !== 1 || !roots.length || roots.length > 100) throw new Error('Unsupported volume XHTML structure or chapter count.');
  const body = bodies[0]!;
  const sections = Array.from(body.childNodes).filter(node => node.nodeType === 1);
  if (sections.length !== roots.length || sections.some((node, index) => {
    const element = node as NonNullable<typeof article>;
    return element.localName !== 'section' || element.getAttribute('id') !== roots[index]!.id;
  })) throw new Error('Volume XHTML chapter boundaries do not match the semantic roots.');
  // Never discard non-whitespace text in containers when partitioning.
  for (const node of [...Array.from(article.childNodes), ...Array.from(body.childNodes)]) {
    if (node.nodeType !== 1 && (node.textContent ?? '').trim()) throw new Error('Unexpected volume XHTML content outside semantic sections.');
  }
  const position = direct.indexOf(body);
  const serialize = (nodes: typeof direct) => nodes.map(node => serializer.serializeToString(node)).join('');
  const shell = (title: string, content: string, doi?: string) => '<?xml version="1.0" encoding="UTF-8"?>' +
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' + escapeXml(language) +
    '"><head><title>' + escapeXml(title) + '</title>' + (doi ? '<meta name="DC.identifier" content="' + escapeXml('https://doi.org/' + doi) + '"/>' : '') +
    '<link rel="stylesheet" type="text/css" href="styles.css"/></head><body><article>' + content + '</article></body></html>';
  const parts = [{ id: 'article', href: 'article.xhtml', xml: shell(bookTitle, serialize(direct.slice(0, position))) },
    ...sections.map((node, index) => {
      const root = roots[index]!;
      const id = root.articleId ? 'article-' + root.articleId : 'chapter-' + (index + 1);
      return { id, href: id + '.xhtml', xml: shell(root.title || bookTitle, serializer.serializeToString(node), root.doi) };
    })];
  if (position + 1 < direct.length) parts.push({ id: 'back', href: 'back.xhtml', xml: shell(bookTitle, serialize(direct.slice(position + 1))) });
  const parsed = parts.map(part => ({ ...part, doc: parse(part.xml) }));
  const targets = new Map<string, string>();
  for (const part of parsed) for (const element of Array.from(part.doc.getElementsByTagName('*'))) {
    const id = element.getAttribute('id');
    if (!id) continue;
    if (!/^[A-Za-z0-9_.:-]+$/.test(id) || targets.has(id)) throw new Error('Ambiguous volume EPUB fragment: ' + id);
    targets.set(id, part.href);
  }
  for (const part of parsed) for (const element of Array.from(part.doc.getElementsByTagName('a'))) {
    const href = element.getAttribute('href');
    if (!href?.startsWith('#')) continue;
    const owner = targets.get(href.slice(1));
    if (!owner) throw new Error('Unresolved volume EPUB fragment: ' + href);
    if (owner !== part.href) element.setAttribute('href', owner + href);
  }
  return { targets, documents: parsed.map(part => ({ id: part.id, href: part.href, xhtml: serializer.serializeToString(part.doc) })) };
}
