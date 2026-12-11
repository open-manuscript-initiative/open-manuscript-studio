import { runBoundedLocalWorker, type LocalWorkerPort } from './boundedLocalWorker';
import {
  decodeScreenImageWorkerReply, SCREEN_IMAGE_WORKER_TIMEOUT_MS,
  type ScreenImageWorkerRequest,
} from './screenImageWorkerProtocol';

export async function renderScreenImageOffThread(source: Blob, width: number, height: number, signal?: AbortSignal) {
  return runBoundedLocalWorker(
    () => new Worker(new URL('./screenImageRendition.worker.ts', import.meta.url), { type: 'module' }) as unknown as LocalWorkerPort<ScreenImageWorkerRequest>,
    { kind: 'screen-raster/1', source, width, height },
    decodeScreenImageWorkerReply,
    SCREEN_IMAGE_WORKER_TIMEOUT_MS,
    signal,
  );
}
