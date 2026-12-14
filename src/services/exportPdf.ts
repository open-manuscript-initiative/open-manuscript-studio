import { type PublicationStyle, renderStyleBasedHtml, withPublicationStyleCss, withPrintRunningHeader, templatePublisherIdentity, loadPublicationPublisherIdentity } from './publicationStyleExport';
import { getAppliedPublicationTemplate } from '../model/publicationTemplates';
import { TABLE_LAYOUT_CSS } from './tableLayoutCss';
import { assetPath, sha256Hex } from '../model/assets';
import { combinedPublisherPrintCss } from '../model/publisherExportStyle';
import {
  profileSupportsOutput,
  resolvePublicationProfile,
  type OmiPublicationProfile,
} from '../model/publicationProfile';
import type { OmiManuscript } from '../types/omi';
import { getAssetPayload } from './assetRepository';
import { renderHtmlArticle } from './exportHtml';

export type PdfExportMode = 'print' | 'interactive';
export type PdfContentMode = 'editorial' | 'publication';

// Keep the interactive and editorial choices identical across regular
// downloads and explicitly delegated institutional exports.
export async function buildSelectedPdfSource(
  manuscript: OmiManuscript, profile: OmiPublicationProfile, mode: PdfExportMode, content: PdfContentMode,
  style?: PublicationStyle,
): Promise<string> {
  return content === 'publication'
    ? applyPdfInteractionMode(await renderStyleBasedHtml(manuscript, profile, 'print', style && { style }), mode, content)
    : buildPdfArtifactDocument(manuscript, profile, mode, content);
}

/**
 * Builds the isolated paged-media source used by browser print and PDF artifact output.
 *
 * Publication mode keeps the selected publication profile authoritative for
 * typography and page geometry. Editorial mode deliberately removes that
 * presentation layer and applies a neutral manuscript stylesheet while keeping
 * the semantic article structure, notes, references and scholarly objects.
 *
 * Print and interactive publication output both retain DOI resolver links.
 * Other hyperlinks are retained in interactive mode.
 */
export function buildPdfPrintDocument(
  manuscript: OmiManuscript,
  profile: OmiPublicationProfile = resolvePublicationProfile(manuscript),
  mode: PdfExportMode = 'print',
  contentMode: PdfContentMode = 'publication',
): string {
  const normalizedMode = normalizePdfExportMode(mode);
  const normalizedContentMode = normalizePdfContentMode(contentMode);

  if (normalizedContentMode === 'publication' && !profileSupportsOutput(profile, 'pdf')) {
    throw new Error(
      `Publication profile ${profile.id}@${profile.version} does not declare PDF output support.`,
    );
  }

  const result = renderHtmlArticle(manuscript, profile, { noteLayout: 'paged', publicationMatter: normalizedContentMode === 'publication' });
  const fatalDiagnostics = result.diagnostics.filter(
    (item) =>
      item.severity === 'error' &&
      item.code !== 'profile-does-not-support-html',
  );
  if (fatalDiagnostics.length) {
    throw new Error(
      fatalDiagnostics.map((item) => item.message).join('\n') ||
        'The manuscript is not ready for PDF output.',
    );
  }

  const stylesheet = normalizedContentMode === 'publication'
    ? buildPublicationPrintStylesheet(profile)
    : buildEditorialPrintStylesheet();
  const sourceHtml = normalizedContentMode === 'publication'
    ? result.html
    : stripEmbeddedProfileStyle(result.html);
  const styledHtml = sourceHtml.replace(
    '</head>',
    `  <style data-omi-print-style data-omi-pdf-content="${normalizedContentMode}">\n${stylesheet}\n  </style>\n</head>`,
  );

  let output = styledHtml;
  if (normalizedContentMode === 'publication' && profile.publicationStyle) {
    output = withPublicationStyleCss(output, profile.publicationStyle, 'print');
    const applied = getAppliedPublicationTemplate(manuscript);
    output = withPrintRunningHeader(output, manuscript, profile.publicationStyle,
      applied?.source === 'document-style' ? loadPublicationPublisherIdentity()
        : templatePublisherIdentity(manuscript, profile, applied?.association ?? profile.publicationStyle.name));
  }
  return applyPdfInteractionMode(output, normalizedMode, normalizedContentMode);
}

/**
 * Builds the self-contained HTML source sent to the server-side paged-media
 * renderer. Referenced manuscript assets are converted to data URLs so the
 * renderer never needs filesystem, cloud-storage or network access.
 */
export async function buildPdfArtifactDocument(
  manuscript: OmiManuscript,
  profile: OmiPublicationProfile = resolvePublicationProfile(manuscript),
  mode: PdfExportMode = 'print',
  contentMode: PdfContentMode = 'publication',
): Promise<string> {
  let html = buildPdfPrintDocument(manuscript, profile, mode, contentMode);

  for (const asset of manuscript.assets ?? []) {
    const path = assetPath(asset);
    if (!html.includes(path)) continue;

    let bytes: Uint8Array | undefined;
    try {
      bytes = await getAssetPayload(manuscript.id, asset.id);
    } catch (cause) {
      throw new Error(
        `Cannot read PDF image "${asset.originalFileName || asset.fileName}" (${asset.id}) from local storage. ` +
        'Restore the image from the original document or a verified .omi package before exporting.',
        { cause },
      );
    }
    if (!bytes) {
      throw new Error(
        `PDF image "${asset.originalFileName || asset.fileName}" (${asset.id}) is missing from local storage. ` +
        'Restore it from the original document or a verified .omi package before exporting.',
      );
    }
    if (bytes.byteLength !== asset.size || (await sha256Hex(bytes)).toLowerCase() !== asset.checksum.value.toLowerCase()) {
      throw new Error(
        `PDF image "${asset.originalFileName || asset.fileName}" (${asset.id}) failed its size or SHA-256 integrity check. ` +
        'Restore an unmodified source asset before exporting.',
      );
    }

    const dataUrl = `data:${asset.mediaType};base64,${bytesToBase64(bytes)}`;
    const escapedPath = path.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
    html = html.replace(
      new RegExp(`(["'])${escapedPath}\\1`, 'g'),
      (_match, quote: string) => `${quote}${dataUrl}${quote}`,
    );
  }

  // Do not send unresolved package-local media references to the isolated renderer.
  // Its offline policy correctly rejects them; report the offending asset in the UI first.
  const unresolved = html.match(/(?:src|href)\s*=\s*["'](media\/[^"']+)["']/i);
  if (unresolved) {
    throw new Error(
      `PDF references a media file that was not embedded: ${unresolved[1]}. ` +
      'Restore the corresponding manuscript asset before exporting.',
    );
  }

  return html;
}

export function pdfFileName(
  manuscript: Pick<OmiManuscript, 'title' | 'id'>,
  mode: PdfExportMode = 'print',
): string {
  const stem = (manuscript.title.trim() || manuscript.id || 'manuscript')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'manuscript';
  return mode === 'interactive' ? `${stem}.interactive.pdf` : `${stem}.pdf`;
}

/**
 * Applies the link semantics and metadata shared by profile-based and live
 * publication-style PDF paths.
 */
export function applyPdfInteractionMode(
  html: string,
  mode: PdfExportMode,
  contentMode: PdfContentMode = 'publication',
): string {
  const normalizedMode = normalizePdfExportMode(mode);
  const normalizedContentMode = normalizePdfContentMode(contentMode);
  const outputFormat = normalizedMode === 'interactive' ? 'pdf-interactive' : 'pdf-print';
  const bodyClass = [
    'omi-pdf-output',
    `omi-pdf-mode-${normalizedMode}`,
    `omi-pdf-content-${normalizedContentMode}`,
  ].join(' ');
  const sourceHtml = normalizedMode === 'print' ? stripPdfHyperlinks(html) : html;
  const modeAnnotatedHtml = annotatePdfBody(
    sourceHtml,
    bodyClass,
    normalizedMode,
    normalizedContentMode,
  );
  const interactionCss = normalizedMode === 'interactive'
    ? `
@media print {
  body[data-omi-pdf-mode="interactive"] a[href] {
    color: inherit;
    text-decoration: underline;
    text-decoration-thickness: .08em;
    text-underline-offset: .12em;
  }
}
`.trim()
    : '';
  const interactionStyle = interactionCss
    ? `  <style data-omi-pdf-interaction-style>\n${interactionCss}\n  </style>\n`
    : '';

  return modeAnnotatedHtml.replace(
    '</head>',
    `  <meta name="omi-output-format" content="${outputFormat}">\n  <meta name="omi-pdf-mode" content="${normalizedMode}">\n  <meta name="omi-pdf-content" content="${normalizedContentMode}">\n${interactionStyle}</head>`,
  );
}

/**
 * Opens the selected manuscript representation in a dedicated print window.
 * Browsers can print it directly or save the same print job as PDF.
 *
 * The generated HTML is navigated through an isolated Blob URL instead of
 * being reinterpreted through document.write(). This keeps DOM-derived selector
 * values away from HTML-writing sinks and preserves the popup's opener isolation.
 */
export async function openPdfPrintView(
  manuscript: OmiManuscript,
  mode: PdfExportMode = 'print',
  contentMode: PdfContentMode = 'publication',
): Promise<void> {
  const normalizedMode = normalizePdfExportMode(mode);
  const normalizedContentMode = normalizePdfContentMode(contentMode);
  // Open while the calling click still has user activation, before reading
  // assets. A Blob document cannot resolve package-relative media/ URLs.
  const target = window.open('', '_blank');
  if (!target) throw new Error('The browser blocked the PDF print window.');
  target.opener = null;
  let printUrl: string | undefined;
  try {
    const printable = await buildPdfArtifactDocument(manuscript, undefined, normalizedMode, normalizedContentMode);
    if (target.closed) throw new Error('The PDF print window was closed.');
    printUrl = URL.createObjectURL(new Blob([printable], { type: 'text/html;charset=utf-8' }));
    await printPreparedDocument(target, printUrl, pdfDocumentTitle(manuscript, normalizedMode));
  } catch (error) {
    try { target.close(); } catch { /* The user may already have navigated or closed it. */ }
    throw error;
  } finally {
    if (printUrl) URL.revokeObjectURL(printUrl);
  }
}

/** Wait for the actual Blob document, not the initial about:blank load event. */
function printPreparedDocument(target: Window, url: string, title: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let loading = false;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      clearInterval(closedCheck);
      clearTimeout(timeout);
      try { target.removeEventListener('load', onLoad); } catch { /* A navigated popup can be cross-origin. */ }
      if (error === undefined) resolve(); else reject(error);
    };
    const closedCheck = setInterval(() => {
      if (target.closed) finish(new Error('The PDF print window was closed.'));
      // Navigation replaces the Window's event listeners in some browsers.
      // Poll the same document guards so losing the old load listener is safe.
      else onLoad();
    }, 100);
    const timeout = setTimeout(() => finish(new Error('The PDF print document did not become ready in time.')), 30_000);
    const onLoad = () => {
      if (settled || loading) return;
      void (async () => {
        // A queued about:blank load must not consume the real document's handler.
        if (target.closed) throw new Error('The PDF print window was closed.');
        const document = target.document;
        if (target.location.href !== url || document.URL !== url || document.readyState !== 'complete') return;
        loading = true;
        document.title = title;
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, async (image) => {
          await image.decode();
          if (!image.naturalWidth) throw new Error('An image in the PDF print document could not be loaded.');
        }));
        if (settled) return;
        if (target.closed || target.document !== document || target.location.href !== url) {
          throw new Error('The PDF print window was closed or navigated away.');
        }
        // A user may keep the native print dialog open. Readiness timeouts
        // apply to preparation, not to their time spent choosing print options.
        clearInterval(closedCheck);
        clearTimeout(timeout);
        target.focus();
        target.print();
        finish();
      })().catch(finish);
    };
    try {
      target.addEventListener('load', onLoad);
      target.location.replace(url);
    } catch (error) { finish(error); }
  });
}

export function pdfDocumentTitle(
  manuscript: Pick<OmiManuscript, 'title' | 'id'>,
  mode: PdfExportMode = 'print',
): string {
  const title = manuscript.title.trim() || manuscript.id || 'manuscript';
  return normalizePdfExportMode(mode) === 'interactive' ? `${title} – interactive` : title;
}

function normalizePdfExportMode(mode: PdfExportMode): PdfExportMode {
  return mode === 'interactive' ? 'interactive' : 'print';
}

function normalizePdfContentMode(contentMode: PdfContentMode): PdfContentMode {
  return contentMode === 'editorial' ? 'editorial' : 'publication';
}

function buildPublicationPrintStylesheet(profile: OmiPublicationProfile): string {
  const layout = profile.rules.layout;
  const generatedPrintCss = `
@page {
  size: ${layout.pageSize};
  margin: ${layout.marginMm.top}mm ${layout.marginMm.right}mm ${layout.marginMm.bottom}mm ${layout.marginMm.left}mm;
}

@media print {
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
  }

  .omi-scholarly-article {
    max-width: none;
    width: auto;
    margin: 0;
    padding: 0;
    box-shadow: none;
  }

  h1, h2, h3, h4, h5, h6 {
    break-after: avoid;
    page-break-after: avoid;
  }

  p, li {
    orphans: 3;
    widows: 3;
  }

  figure, table, blockquote, pre, .article-contributors,
  .article-abstract, .article-keywords, .bibliography-entry {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  ${TABLE_LAYOUT_CSS}
}
`.trim();

  return [generatedPrintCss, combinedPublisherPrintCss(profile)]
    .filter((value) => value.trim())
    .join('\n\n');
}

function buildEditorialPrintStylesheet(): string {
  return `
@page {
  size: auto;
  margin: 20mm;
}

html, body {
  margin: 0;
  padding: 0;
  background: #fff;
  color: #111;
}

body {
  font-family: Georgia, "Times New Roman", serif;
  font-size: 11pt;
  line-height: 1.5;
}

.omi-scholarly-article {
  box-sizing: border-box;
  max-width: 180mm;
  width: auto;
  margin: 0 auto;
  padding: 0;
  box-shadow: none;
}

.article-front {
  margin: 0 0 2em;
}

h1 {
  font-size: 20pt;
  line-height: 1.2;
  margin: 0 0 .8em;
}

h2 {
  font-size: 15pt;
  line-height: 1.25;
  margin: 1.5em 0 .5em;
}

h3 {
  font-size: 12pt;
  line-height: 1.3;
  margin: 1.25em 0 .45em;
}

p, li {
  orphans: 3;
  widows: 3;
}

p {
  margin: .55em 0;
  text-indent: 0;
}

h1, h2, h3, h4, h5, h6 {
  break-after: avoid;
  page-break-after: avoid;
}

figure, table, blockquote, pre, .article-contributors,
.article-abstract, .article-keywords, .bibliography-entry {
  break-inside: avoid;
  page-break-inside: avoid;
}

${TABLE_LAYOUT_CSS}

img, svg, table {
  max-width: 100%;
}

pre, code {
  font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
}

.article-notes, .footnotes, [role="doc-endnotes"] {
  font-size: 9.5pt;
  line-height: 1.4;
}

@media print {
  .omi-scholarly-article {
    max-width: none;
  }
}
`.trim();
}

function stripEmbeddedProfileStyle(html: string): string {
  return html.replace(/<style>\s*[\s\S]*?<\/style>/i, '');
}

function stripPdfHyperlinks(html: string): string {
  return html.replace(/(<a\b[^>]*>)([\s\S]*?)<\/a>/gi, (whole, tag: string, label: string) =>
    /\shref="https:\/\/doi\.org\/10\.\d{4,9}\/[^">\s]+"/i.test(tag) ? whole : label);
}

function annotatePdfBody(
  html: string,
  bodyClass: string,
  mode: PdfExportMode,
  contentMode: PdfContentMode,
): string {
  return html.replace(/<body\b([^>]*)>/i, (_match, attributes: string) => {
    const classPattern = /\sclass=(['"])(.*?)\1/i;
    const classMatch = attributes.match(classPattern);
    const nextAttributes = classMatch
      ? attributes.replace(
          classPattern,
          ` class=${classMatch[1]}${classMatch[2]} ${bodyClass}${classMatch[1]}`,
        )
      : `${attributes} class="${bodyClass}"`;
    return `<body${nextAttributes} data-omi-pdf-mode="${mode}" data-omi-pdf-content="${contentMode}">`;
  });
}


function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return globalThis.btoa(binary);
}
