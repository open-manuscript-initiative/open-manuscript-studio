/** A public, synthetic interoperability check. This profile never accepts a manuscript. */
export const PROBE_PROTOCOL = 'omi-pdf-probe/1';
export const PROBE_PATH = '/omi/compute/v1';
export const PROBE_DOCUMENT = Object.freeze({
  html: '<!doctype html><html lang="hu"><head><meta charset="utf-8"><style>@page{size:A5;margin:18mm}h2{break-before:page}</style></head><body><h1>OMI PDF 1</h1><p>Árvíztűrő tükörfúrógép</p><h2>OMI PDF 2</h2><p>End of sample</p></body></html>',
  fileName: 'omi-probe.pdf',
});
export const PROBE_BODY = JSON.stringify(PROBE_DOCUMENT);
export const PROBE_MAX_BYTES = 4 * 1024 * 1024;
export const PROBE_TOKEN = /^omipdf1_[a-f0-9]{64}$/;
export const PROBE_CAPABILITIES = Object.freeze({
  protocol: PROBE_PROTOCOL, operation: 'renderPdf', profile: 'render-pdf/1',
  input: 'application/json', output: 'application/pdf',
  renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
  specimenOnly: true, costMicros: 0, retentionSeconds: 300,
  maxInputBytes: 4096, maxOutputBytes: PROBE_MAX_BYTES,
} as const);
export type ProbeCapabilities = typeof PROBE_CAPABILITIES;
export type ProbeStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
export interface ProbeReceipt {
  protocol: typeof PROBE_PROTOCOL;
  job: string;
  input: string;
  status: ProbeStatus;
  progress: number;
  output: string | null;
}
