import { sha256HexSync } from '../model/stateDigest.ts';
import { OMI_PUBLICATION_BUILD_MODEL, OMI_PUBLICATION_BUILD_VERSION, type OmiPublicationBuild } from '../model/publicationBuild.ts';
import type { PdfContentMode } from './exportPdf';
import type { PreparedPublicationArtifactSidecar } from './publicationBuildSidecar';
import type { PdfEnvironmentReview } from './pdfEnvironmentReview';
import {
  fontFamilyKey, PDF_ENVIRONMENT_CONDITIONS, PDF_ENVIRONMENT_MAX_FAMILIES, PDF_ENVIRONMENT_PROTOCOL,
  validatePdfEnvironmentFields, type PdfEnvironment,
} from './pdfEnvironmentProtocol.ts';

export const PDF_ENVIRONMENT_BUILD_MAX_BYTES = 64 * 1024;
export const PDF_ENVIRONMENT_RECEIPT_MAX_BYTES = 128 * 1024;
const protocol = 'omi-pdf-environment-receipt/1';
const encoder = new TextEncoder();
const hash = (value: string) => sha256HexSync(encoder.encode(value));

interface ReceiptFields {
  protocol: typeof protocol;
  provider: 'personal' | 'institutional';
  view: PdfContentMode;
  buildId: string;
  buildSha256: string;
  requestSha256: string;
  rendererInputSha256: string;
  pdfSha256: string;
  renderer: PdfEnvironment['renderer'];
  rendererVersion: PdfEnvironment['rendererVersion'];
  declarationSha256: string | null;
  fonts: PdfEnvironment['fonts'];
  missingFamilies: number | null;
  incomplete: boolean;
  substitutionAccepted: boolean;
  reference: 'none' | 'fonts' | 'icc' | 'fonts-and-icc';
  printPreset: {
    standard: 'pdfx-4' | 'pdfx-1a';
    condition: PdfEnvironment['iccProfiles'][number]['condition'];
    icc: { version: string; sha256: string } | null;
  };
  iccApplied: false;
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid PDF environment receipt.');
}

function ordered(value: unknown, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value));
  const names = Object.keys(value);
  check(names.length === keys.length && names.every((name, i) => name === keys[i]));
}

function isDigest(value: unknown) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

// Check the closed shape before serializing any untrusted, possibly nested input.
function validate(fields: ReceiptFields) {
  ordered(fields, [
    'protocol', 'provider', 'view', 'buildId', 'buildSha256', 'requestSha256', 'rendererInputSha256',
    'pdfSha256', 'renderer', 'rendererVersion', 'declarationSha256', 'fonts', 'missingFamilies',
    'incomplete', 'substitutionAccepted', 'reference', 'printPreset', 'iccApplied',
  ]);
  const { provider, view, buildId, declarationSha256, missingFamilies, incomplete, reference, printPreset } = fields;
  check(fields.protocol === protocol && (provider === 'personal' || provider === 'institutional') &&
    (view === 'editorial' || view === 'publication') && typeof buildId === 'string' &&
    /^urn:omi:publication-build:sha256:[0-9a-f]{64}$/.test(buildId) &&
    [fields.buildSha256, fields.requestSha256, fields.rendererInputSha256, fields.pdfSha256].every(isDigest));
  ordered(printPreset, ['standard', 'condition', 'icc']);
  const { standard, condition, icc } = printPreset;
  check((standard === 'pdfx-4' || standard === 'pdfx-1a') && PDF_ENVIRONMENT_CONDITIONS.includes(condition) &&
    fields.iccApplied === false && typeof incomplete === 'boolean');
  if (icc !== null) ordered(icc, ['version', 'sha256']);
  const { fonts } = validatePdfEnvironmentFields({
    protocol: PDF_ENVIRONMENT_PROTOCOL, renderer: fields.renderer, rendererVersion: fields.rendererVersion,
    fonts: fields.fonts, iccProfiles: icc === null ? [] : [{ condition, ...icc }],
  });
  for (const font of fields.fonts) ordered(font, ['family', 'versions']);
  check(['none', 'fonts', 'icc', 'fonts-and-icc'].includes(reference));
  if (declarationSha256 === null) {
    check(missingFamilies === null && !fonts.length && icc === null && reference === 'none');
  } else {
    check(isDigest(declarationSha256) && missingFamilies !== null && Number.isSafeInteger(missingFamilies) &&
      missingFamilies >= 0 && missingFamilies + fonts.length <= PDF_ENVIRONMENT_MAX_FAMILIES);
  }
  check(fields.substitutionAccepted === (missingFamilies !== 0 || incomplete));
  if (reference === 'icc' || reference === 'fonts-and-icc') check(icc !== null);
  if (reference === 'fonts' || reference === 'fonts-and-icc') {
    check(!fields.substitutionAccepted && fonts.length && fonts.every(font => !font.versions.includes(0)));
  }
}

function serialize(fields: ReceiptFields) {
  const receiptSha256 = hash(JSON.stringify(fields));
  return JSON.stringify({ ...fields, receiptSha256 }, null, 2) + '\n';
}

/** Check the exact file representation and internal checksum. This is not a signature.
 * Verification against the PDF, build and optional declaration is a separate step. */
export function parsePdfEnvironmentReceipt(bytes: Uint8Array) {
  check(bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= PDF_ENVIRONMENT_RECEIPT_MAX_BYTES);
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const { receiptSha256, ...fields } = JSON.parse(raw) as ReceiptFields & { receiptSha256: string };
  validate(fields);
  check(isDigest(receiptSha256) && serialize(fields) === raw);
  return { ...fields, receiptSha256 };
}

/** Only use an approved review and the verified result of that same export.
 * Do not change the publication-build contract or read the PDF a second time. */
export function createPdfEnvironmentReceipt(input: {
  provider: ReceiptFields['provider']; view: PdfContentMode; report: PdfEnvironmentReview;
  substitutionAccepted: boolean; requestSha256: string; pdfSha256: string;
  sidecar: PreparedPublicationArtifactSidecar;
}) {
  const { provider, view, report, substitutionAccepted, requestSha256, pdfSha256, sidecar } = input;
  check(!report.blocked && report.needsAcknowledgement === substitutionAccepted);
  const { sidecarText, buildId } = sidecar;
  // The supplemental receipt has a tighter budget than normal build delivery.
  // Never discard an already verified PDF solely because of a long title or ID.
  if (sidecarText.length > PDF_ENVIRONMENT_BUILD_MAX_BYTES) return null;
  const buildBytes = encoder.encode(sidecarText);
  if (buildBytes.byteLength > PDF_ENVIRONMENT_BUILD_MAX_BYTES) return null;
  const build = JSON.parse(sidecarText) as OmiPublicationBuild;
  check(build.id === buildId && build.model === OMI_PUBLICATION_BUILD_MODEL && build.version === OMI_PUBLICATION_BUILD_VERSION &&
    (build.output.format === 'pdf-print' || build.output.format === 'pdf-interactive') && build.output.mediaType === 'application/pdf' &&
    build.output.digest.algorithm === 'sha256' && pdfSha256 === build.output.digest.value &&
    build.rendererInput?.mediaType === 'text/html;charset=utf-8' && build.rendererInput.digest.algorithm === 'sha256');
  const { renderer, rendererVersion } = build.generator;
  check(renderer === 'vivliostyle-cli' && rendererVersion === '11.0.4');
  const { environment, incomplete, standard, condition, icc } = report;
  // Author font attributes can contain arbitrary manuscript text. Only copy
  // names and revisions from the validated public declaration, never the source.
  const requested = new Set(report.families.map(item => fontFamilyKey(item.family)));
  const fonts = environment?.manifest.fonts.filter(item => requested.has(fontFamilyKey(item.family))) ?? [];
  const fields: ReceiptFields = {
    protocol, provider, view, buildId, buildSha256: sha256HexSync(buildBytes), requestSha256,
    rendererInputSha256: build.rendererInput.digest.value, pdfSha256, renderer, rendererVersion,
    declarationSha256: environment?.digest ?? null, fonts, missingFamilies: environment ? report.missing.length : null,
    incomplete, substitutionAccepted, reference: report.referenceScope,
    printPreset: { standard, condition, icc: icc ? { version: icc.version, sha256: icc.sha256 } : null },
    iccApplied: false,
  };
  validate(fields);
  return serialize(fields);
}
