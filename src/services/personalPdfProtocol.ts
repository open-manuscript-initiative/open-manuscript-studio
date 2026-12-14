/** Shared by the browser and the independent Node service. The order and
 * units of the signed fields belong to this version of the wire contract. */
export const PERSONAL_PROTOCOL = 'omi-personal-pdf/1';
export const PERSONAL_PATH = '/omi/personal-pdf/v1';
export const PERSONAL_INSPECTION_ORIGINS = Object.freeze(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']);
export const PERSONAL_FILE = 'manuscript.pdf';
export const PERSONAL_SECRET = /^omipdf3_[a-f0-9]{64}$/;
export const PERSONAL_REGIONS = Object.freeze('AT BE BG HR CY CZ DE DK EE ES FI FR GR HU IE IT LT LU LV MT NL PL PT RO SE SI SK'.split(' '));
export const PERSONAL_LIMITS = Object.freeze({
  costMicros: 0, maxInputBytes: 16 * 1024 * 1024, maxOutputBytes: 32 * 1024 * 1024,
  retentionSeconds: 300, maxRenderSeconds: 120,
});

export interface PersonalPdfTerms {
  region: string;
  costMicros: number;
  maxInputBytes: number;
  maxOutputBytes: number;
  retentionSeconds: number;
  maxRenderSeconds: number;
}
function bounded(value: number, min: number, max: number) {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

export function personalCapabilities(terms: PersonalPdfTerms) {
  const { region, costMicros, maxInputBytes, maxOutputBytes, retentionSeconds, maxRenderSeconds } = terms;
  if (!PERSONAL_REGIONS.includes(region) || !bounded(costMicros, 0, 100_000_000) || costMicros % 10_000 ||
      !bounded(maxInputBytes, 1, PERSONAL_LIMITS.maxInputBytes) || !bounded(maxOutputBytes, 1, PERSONAL_LIMITS.maxOutputBytes) ||
      !bounded(retentionSeconds, 180, 300) || !bounded(maxRenderSeconds, 15, 120)) {
    throw new TypeError('Invalid personal PDF terms.');
  }
  return Object.freeze({
    protocol: PERSONAL_PROTOCOL, operation: 'renderPdf', profile: 'render-pdf/1',
    input: 'application/json', output: 'application/pdf', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
    specimenOnly: false, region, currency: 'EUR', costMicros, maxInputBytes, maxOutputBytes,
    retentionSeconds, maxRenderSeconds,
  } as const);
}

export type PersonalPdfCapabilities = ReturnType<typeof personalCapabilities>;

// A proof for one direction cannot be reflected back as the other proof.
// Reconstruct the canonical profile so property order on the wire is irrelevant.
export function personalProofMessage(
  direction: 'job' | 'admit', callerOrigin: string, providerOrigin: string,
  capabilities: PersonalPdfCapabilities, job: string, input: string, issued: number,
): string {
  return JSON.stringify([PERSONAL_PROTOCOL, direction, callerOrigin, providerOrigin,
    personalCapabilities(capabilities), job, input, issued]);
}
