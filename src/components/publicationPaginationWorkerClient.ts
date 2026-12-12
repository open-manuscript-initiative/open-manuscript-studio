import { packPublicationBlocks } from './publicationPaginationTransfer';
import type { PublicationFlowBlock, PublicationFootnotes } from './publicationPageLayout';
import type { PublicationPaginationConfiguration, PublicationPaginationResult, PublicationWorkerRequest, PublicationWorkerResponse } from './publicationPaginationEngine';

export interface PublicationWorkerPort {
  onmessage: ((event: MessageEvent<PublicationWorkerResponse>) => void) | null;
  onerror: ((event: Event) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: PublicationWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
}

export function createPublicationPaginationWorkerClient(
  configuration: PublicationPaginationConfiguration,
  factory: () => PublicationWorkerPort = () => new Worker(new URL('./publicationPagination.worker.ts', import.meta.url), { type: 'module' }) as unknown as PublicationWorkerPort,
  timeoutMs = 15_000,
) {
  let worker: PublicationWorkerPort | undefined;
  let disabled = false;
  let backgrounded = false;
  let nextId = 0;
  let pending: { id: number; resolve: (result: PublicationPaginationResult | null) => void; timer: ReturnType<typeof setTimeout> } | undefined;
  const settle = (result: PublicationPaginationResult | null) => {
    if (!pending) return;
    const current = pending;
    pending = undefined;
    clearTimeout(current.timer);
    current.resolve(result);
    if (backgrounded) release();
  };
  const release = () => {
    const port = worker;
    worker = undefined;
    if (port) {
      port.onmessage = null;
      port.onerror = null;
      port.onmessageerror = null;
      port.terminate();
    }
    settle(null);
  };
  const stop = () => {
    disabled = true;
    release();
  };
  const ensure = () => {
    if (disabled) return undefined;
    if (worker) return worker;
    try {
      const port = factory();
      worker = port;
      port.onmessage = ({ data }) => {
        if (worker !== port || !pending || data.id !== pending.id) return;
        if ('failed' in data) stop();
        else settle(data.result);
      };
      port.onerror = port.onmessageerror = () => { if (worker === port) stop(); };
      worker.postMessage({ kind: 'configure', configuration });
    } catch {
      stop();
    }
    return worker;
  };
  return {
    get available() { return !disabled; },
    async paginate(blocks: readonly PublicationFlowBlock[], footnotes: PublicationFootnotes, budgetBytes?: number): Promise<PublicationPaginationResult | null> {
      const port = ensure();
      if (!port || pending) return null;
      return new Promise(resolve => {
        const id = ++nextId;
        pending = { id, resolve, timer: setTimeout(stop, timeoutMs) };
        try {
          const packet = packPublicationBlocks(blocks);
          if (packet) port.postMessage({ kind: 'paginate-packed', id, packet, footnotes, budgetBytes }, [packet.geometry.buffer]);
          else port.postMessage({ kind: 'paginate', id, blocks, footnotes, budgetBytes });
        } catch { stop(); }
      });
    },
    // Structural invalidation is not a worker failure. Restart lazily on the next pass.
    cancelPending() { if (pending) release(); },
    setBackgrounded(value: boolean) {
      backgrounded = value;
      // Let an active computation finish: discarding it would force the
      // canvas to repeat the same calculation on the main thread.
      if (value && !pending) release();
    },
    clearCache() { try { worker?.postMessage({ kind: 'clear' }); } catch { stop(); } },
    close: stop,
  };
}
