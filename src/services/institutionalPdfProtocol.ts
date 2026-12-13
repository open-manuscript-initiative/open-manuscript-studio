/** Separate from the public two-page probe. One institution, one EU region,
 * no fees, and a single operator-reviewed, self-contained publication. */
export const INSTITUTIONAL_PROTOCOL = 'omi-institutional-pdf/1';
export const INSTITUTIONAL_PATH = '/omi/institutional-pdf/v1';
export const INSTITUTIONAL_FILE = 'manuscript.pdf';
export const INSTITUTIONAL_INPUT_BYTES = 16 * 1024 * 1024;
export const INSTITUTIONAL_OUTPUT_BYTES = 32 * 1024 * 1024;

const regions = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' '));
export function validInstitutionalRegion(region: unknown): region is string {
  return typeof region === 'string' && regions.has(region);
}

export function institutionalCapabilities(region: string) {
  if (!validInstitutionalRegion(region)) throw new TypeError('Invalid processing region.');
  return Object.freeze({
    protocol: INSTITUTIONAL_PROTOCOL, operation: 'renderPdf', profile: 'render-pdf/1',
    input: 'application/json', output: 'application/pdf',
    renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
    specimenOnly: false, region, costMicros: 0, retentionSeconds: 300,
    maxInputBytes: INSTITUTIONAL_INPUT_BYTES, maxOutputBytes: INSTITUTIONAL_OUTPUT_BYTES,
  } as const);
}
