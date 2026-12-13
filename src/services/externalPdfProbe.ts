import { PROBE_CAPABILITIES, PROBE_TOKEN, type ProbeCapabilities } from './pdfProviderProtocol';
import { captureServerComputeIdentity } from './serverComputePolicy';
import { getStudioApiBaseUrl } from './studioServer';
import {
  checkPdfCapabilities, providerOrigin, RemotePdfError as PdfProbeError, renderRemotePdf,
  type RemotePdfProgress as ProbeProgress,
} from './remotePdfJob';

export { PdfProbeError, type ProbeProgress };
export type ProbeResult = { bytes: number; sha256: string; cleanupConfirmed: boolean };
interface ProbeOptions {
  token: string;
  approvedOrigin: string;
  signal: AbortSignal;
  onProgress: (state: ProbeProgress) => void;
}
export interface PdfProbeSession {
  readonly origin: string;
  readonly capabilities: ProbeCapabilities;
  readonly expiresAt: number;
  run(options: ProbeOptions): Promise<ProbeResult>;
}

/** The only public operation has no HTML, file, endpoint override or document
 * parameter. The verified PDF is discarded. A probe cannot select a processor. */
export async function discoverPdfProbe(input: string, signal: AbortSignal): Promise<PdfProbeSession> {
  const origin = providerOrigin(input);
  const api = getStudioApiBaseUrl();
  const identity = captureServerComputeIdentity();
  const current = () => {
    if (api !== getStudioApiBaseUrl() || !identity() || providerOrigin(origin) !== origin) throw new PdfProbeError('consent');
  };
  await checkPdfCapabilities(origin, PROBE_CAPABILITIES, signal);
  current();
  const expires = Date.now() + 120_000;
  let used = false;
  return Object.freeze({
    origin, capabilities: PROBE_CAPABILITIES, expiresAt: expires,
    async run(options: ProbeOptions) {
      if (used || signal.aborted || Date.now() >= expires) throw new PdfProbeError('consent');
      used = true;
      if (options.approvedOrigin !== origin) throw new PdfProbeError('consent');
      if (typeof options.token !== 'string' || !PROBE_TOKEN.test(options.token)) throw new PdfProbeError('authorization');
      const { artifact, sha256, cleanupConfirmed } = await renderRemotePdf(
        { kind: 'sample', token: options.token }, origin, options, current);
      return Object.freeze({ bytes: artifact.blob.size, sha256, cleanupConfirmed });
    },
  });
}
