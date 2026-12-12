import { isNativeStudioRuntime } from '../platform/nativeServerSelection';
import { readBoundedResponseBlob } from './boundedResponseBlob';
import { validationSha256 } from './validationResponse';

declare const __OMI_LOCAL_VIEWER__: { name: string; digest: string; size: number };
// Only the self-contained offline entry includes this program.
declare const __OMI_OFFLINE_VIEWER__: string | undefined;
export const bundledPrintViewer = typeof __OMI_OFFLINE_VIEWER__ === 'string';

export type ViewerFrameSource = { src: string } | { srcDoc: string };
export const staticViewerSource = { src: import.meta.env.BASE_URL + 'local-typesetter/index.html' };

// A single build-pinned program per tab. Never retain the message port, DOM,
// manuscript, fonts, pagination results or readiness state between attempts.
let verifiedViewer: string | undefined;

export async function localPublicationViewer(signal: AbortSignal): Promise<ViewerFrameSource> {
  // Let an immediately superseded mount cancel before starting a download.
  await Promise.resolve();
  signal.throwIfAborted();
  if (typeof __OMI_OFFLINE_VIEWER__ === 'string') return { srcDoc: __OMI_OFFLINE_VIEWER__ };
  if (isNativeStudioRuntime() || !globalThis.crypto?.subtle || !('srcdoc' in HTMLIFrameElement.prototype)) {
    return staticViewerSource;
  }
  if (verifiedViewer !== undefined) return { srcDoc: verifiedViewer };

  const { name, digest, size } = __OMI_LOCAL_VIEWER__;
  const response = await fetch(import.meta.env.BASE_URL + 'local-typesetter/' + name, {
    signal, cache: 'no-store', mode: 'same-origin', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
  });
  if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/html') {
    void response.body?.cancel().catch(() => {});
    throw new Error('Local viewer unavailable.');
  }
  const blob = await readBoundedResponseBlob(response, size, signal);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length !== size || await validationSha256(bytes) !== digest) {
    throw new Error('Local viewer integrity check failed.');
  }
  signal.throwIfAborted();
  verifiedViewer = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return { srcDoc: verifiedViewer };
}
