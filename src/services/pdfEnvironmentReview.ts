import { getPublicationCoverSheet, EMPTY_COVER_TEXT } from '../model/publicationCoverSheet';
import { getPublicationMatter } from '../model/publicationMatter';
import { defaultPrintProductionSettings } from '../model/printProduction';
import type { OmiManuscript } from '../types/omi';
import type { PdfContentMode } from './exportPdf';
import {
  fontFamilyKey, parsePdfEnvironment, PDF_ENVIRONMENT_MAX_BYTES, PDF_ENVIRONMENT_MAX_FAMILIES,
  type PdfEnvironment, type ReviewedEnvironment,
} from './pdfEnvironmentProtocol';
import type { PublicationStyle } from './publicationStyleExport';

const generic = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong']);
const entities: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/** Look at declared primary names. Fallback lists, glyph coverage, font
 * substitution, variable font axes and PDF/X validation are separate checks. */
export function reviewPdfEnvironment(
  manuscript: OmiManuscript, content: PdfContentMode, style: PublicationStyle, html: string,
  environment: ReviewedEnvironment, reference?: PdfEnvironment,
) {
  const requested = new Map<string, string>();
  let incomplete = false;
  function add(name?: string) {
    if (!name?.trim()) return;
    const key = fontFamilyKey(name);
    if (generic.has(key) || requested.has(key)) return;
    if (requested.size >= PDF_ENVIRONMENT_MAX_FAMILIES || name.length > 128) {
      incomplete = true;
      return;
    }
    requested.set(key, name.trim());
  }
  if (content === 'editorial') {
    // The neutral manuscript stylesheet ignores the publication template.
    add('Georgia');
  } else {
    add(style.fonts.body.family);
    add(style.fonts.note.family);
    for (const item of style.paragraphStyles.items) add(item.properties.fontFamily);
    // Cover sheets may supersede old individual panels. Check the effective
    // sheets and pages present in this HTML, not separate frame-layout drafts.
    const matter = getPublicationMatter(manuscript);
    if (matter) {
      const pages = matter.pages.filter(page => ['half-title', 'series-page', 'title-page', 'imprint-page'].includes(page.kind));
      for (const kind of ['cover-outside', 'cover-inside'] as const) {
        if (html.includes('data-publication-matter="' + kind + '"')) {
          pages.push(getPublicationCoverSheet(matter, kind, style.page.width, style.page.height));
        }
      }
      for (const page of pages) {
        if (!page.enabled || !html.includes('data-publication-matter="' + page.kind + '"')) continue;
        if (page.content !== EMPTY_COVER_TEXT) add(page.appearance.fontFamily);
        for (const frame of page.frames ?? []) {
          if (frame.kind === 'text' && frame.content !== EMPTY_COVER_TEXT) add(frame.style.fontFamily);
        }
      }
    }
  }
  if (content === 'editorial' || !style.overrideAuthorFonts) {
    // Read only the bounded source-font attribute emitted by exportHtml.
    // Avoid parsing an untrusted document into a live DOM or loading assets.
    for (const match of html.matchAll(/<span data-omi-source-font="([^"]{1,768})"/g)) {
      add(match[1].replace(/&(?:amp|lt|gt|quot|#39);/g, entity => entities[entity]));
      if (incomplete) break;
    }
  }
  const offered = new Map(environment?.manifest.fonts.map(font => [fontFamilyKey(font.family), font]));
  const families = Array.from(requested, ([key, family]) => ({ family, versions: offered.get(key)?.versions }));
  const missing = families.filter(font => !font.versions).map(font => font.family);
  // A normal PDF job cannot apply the printer profile. Compare the condition
  // separately so users can check their saved print preset without implying
  // that this service performs conversion or validates a PDF/X standard.
  const { standard, condition } = style.printProduction ?? defaultPrintProductionSettings();
  const icc = environment?.manifest.iccProfiles.find(profile => profile.condition === condition);
  // A local reference can pin font revisions, the printer's profile, or
  // both. Ignore unrelated families, compare exact sets without rounding.
  const expected = new Map(reference?.fonts.map(font => [fontFamilyKey(font.family), font.versions]));
  const different = !expected.size ? [] : families.filter(({ family, versions }) => {
    const required = expected.get(fontFamilyKey(family));
    return !versions || !required || required.includes(0) || versions.length !== required.length ||
      required.some(value => !versions.includes(value));
  }).map(font => font.family);
  const target = reference?.iccProfiles.find(profile => profile.condition === condition);
  const iccMismatch = !!reference?.iccProfiles.length &&
    (!target || !icc || target.version !== icc.version || target.sha256 !== icc.sha256);
  const blocked = !!reference && (!environment || iccMismatch || different.length > 0 ||
    (expected.size > 0 && incomplete) || (!target && !families.length));
  // Keep the scope of the comparison without retaining the local file.
  const checkedFonts = expected.size > 0 && families.length > 0;
  const referenceScope = checkedFonts ? (target ? 'fonts-and-icc' : 'fonts') : (target ? 'icc' : 'none');
  return {
    environment, families, missing, incomplete, standard, condition, icc, different, iccMismatch,
    compared: !!reference, blocked, referenceScope,
    needsAcknowledgement: !blocked && (!environment || incomplete || missing.length > 0),
  } as const;
}

export type PdfEnvironmentReview = ReturnType<typeof reviewPdfEnvironment>;

export class InvalidPdfReference extends Error {}

export async function readPdfReference(file: Blob) {
  try {
    if (!file.size || file.size > PDF_ENVIRONMENT_MAX_BYTES) throw new InvalidPdfReference();
    const reference = parsePdfEnvironment(new Uint8Array(await file.arrayBuffer()));
    if (!reference.iccProfiles.length && !reference.fonts.length) throw new InvalidPdfReference();
    return reference;
  } catch { throw new InvalidPdfReference(); }
}
