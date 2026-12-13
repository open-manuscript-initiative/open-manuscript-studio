/** A small, public description of the provider's rendering environment.
 * Shared by the browser, the offline inspector and both HTTPS launchers.
 * There are no per-document queries, paths, URLs or font/profile payloads. */
export const PDF_ENVIRONMENT_PROTOCOL = 'omi-pdf-environment/1';
export const PDF_ENVIRONMENT_HEADER = 'X-OMI-Compute-Environment';
export const PDF_ENVIRONMENT_MAX_BYTES = 65_536;
export const PDF_ENVIRONMENT_MAX_FAMILIES = 128;
export const PDF_ENVIRONMENT_CONDITIONS = ['fogra51', 'fogra52', 'fogra39', 'printer-cmyk'] as const;

export interface PdfEnvironment {
  readonly protocol: typeof PDF_ENVIRONMENT_PROTOCOL;
  readonly renderer: 'vivliostyle-cli';
  readonly rendererVersion: '11.0.4';
  readonly fonts: readonly Readonly<{ family: string; versions: readonly number[] }>[];
  readonly iccProfiles: readonly Readonly<{
    condition: typeof PDF_ENVIRONMENT_CONDITIONS[number]; version: string; sha256: string;
  }>[];
}

export type ReviewedEnvironment = Readonly<{ digest: string; manifest: PdfEnvironment }> | null;

function requireValid(value: unknown): asserts value {
  if (!value) throw new TypeError('Invalid PDF environment.');
}
function fields(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  requireValid(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}

export function fontFamilyKey(family: string): string {
  return family.trim().replace(/ +/g, ' ').normalize('NFC').toLowerCase();
}

/** The wire format uses compact JSON and optional final LF. Round-tripping
 * catches duplicate keys at any depth, including repeated metadata
 * such as a second version or an alternate ICC digest. */
export function parsePdfEnvironment(bytes: Uint8Array): PdfEnvironment {
  requireValid(bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= PDF_ENVIRONMENT_MAX_BYTES);
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const data: unknown = JSON.parse(raw);
  const environment = validatePdfEnvironmentFields(data);
  const compact = JSON.stringify(data);
  requireValid(raw === compact || raw === compact + '\n');
  return environment;
}

/** Validate the same font and ICC records for declarations and receipt subsets.
 * Network and file inputs must go through their bounded byte parsers. */
export function validatePdfEnvironmentFields(data: unknown): PdfEnvironment {
  const conditions = PDF_ENVIRONMENT_CONDITIONS;
  fields(data, ['protocol', 'renderer', 'rendererVersion', 'fonts', 'iccProfiles']);
  requireValid(data.protocol === PDF_ENVIRONMENT_PROTOCOL && data.renderer === 'vivliostyle-cli' &&
    data.rendererVersion === '11.0.4' && Array.isArray(data.fonts) && data.fonts.length <= PDF_ENVIRONMENT_MAX_FAMILIES &&
    Array.isArray(data.iccProfiles) && data.iccProfiles.length <= conditions.length);
  const seen = new Set<string>();
  const fonts = data.fonts.map((font: unknown) => {
    fields(font, ['family', 'versions']);
    const { family, versions } = font;
    requireValid(typeof family === 'string' && family.length > 0 && family.length <= 128 &&
      family === family.trim() && /^[\p{L}\p{M}\p{N} ._()&+'-]+$/u.test(family) && /[\p{L}\p{N}]/u.test(family));
    const key = fontFamilyKey(family);
    requireValid(!seen.has(key));
    seen.add(key);
    requireValid(Array.isArray(versions) && versions.length >= 1 && versions.length <= 32 &&
      versions.every(version => Number.isSafeInteger(version) && version >= 0 && version <= 0xffffffff) &&
      new Set(versions).size === versions.length);
    return Object.freeze({ family, versions: Object.freeze(versions as number[]) });
  });
  const profiles = new Set<string>();
  const iccProfiles = data.iccProfiles.map((icc: unknown) => {
    fields(icc, ['condition', 'version', 'sha256']);
    const { version, sha256 } = icc;
    const condition = conditions.find(name => name === icc.condition);
    requireValid(condition && !profiles.has(condition) &&
      typeof version === 'string' && /^[24]\.\d\.\d$/.test(version) &&
      typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256));
    profiles.add(condition);
    return Object.freeze({ condition, version, sha256 });
  });
  return Object.freeze({
    protocol: data.protocol, renderer: data.renderer, rendererVersion: data.rendererVersion,
    fonts: Object.freeze(fonts), iccProfiles: Object.freeze(iccProfiles),
  });
}
