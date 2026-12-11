/** One-shot worker jobs have a single owner and deadline. Terminating the
 * worker before settling prevents a canceled attempt from publishing a result.
 * This transport never contacts a processing server.
 */
export interface LocalWorkerPort<Request> {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: Event) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: Request): void;
  terminate(): void;
}

export type LocalWorkerOutcome<Result> =
  | { status: 'completed'; value: Result }
  | { status: 'failed'; reason: 'startup' | 'runtime' | 'invalid-response' | 'timeout' };

export async function runBoundedLocalWorker<Request, Result>(
  factory: () => LocalWorkerPort<Request>,
  request: Request,
  decode: (response: unknown) => Result | undefined,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<LocalWorkerOutcome<Result>> {
  signal?.throwIfAborted();
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('Invalid local worker deadline.');
  let port: LocalWorkerPort<Request>;
  try { port = factory(); }
  catch { return { status: 'failed', reason: 'startup' }; }
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function cleanup(): boolean {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      port.onmessage = null;
      port.onerror = null;
      port.onmessageerror = null;
      port.terminate();
      return true;
    }
    function finish(result: LocalWorkerOutcome<Result>) {
      if (cleanup()) resolve(result);
    }
    function abort() {
      if (cleanup()) reject(signal?.reason ?? new DOMException('Local work canceled.', 'AbortError'));
    }
    port.onmessage = ({ data }) => {
      if (settled) return;
      if (signal?.aborted) { abort(); return; }
      let value: Result | undefined;
      try { value = decode(data); } catch { value = undefined; }
      if (value === undefined) finish({ status: 'failed', reason: 'invalid-response' });
      else finish({ status: 'completed', value });
    };
    port.onerror = (event) => {
      event.preventDefault();
      finish({ status: 'failed', reason: 'runtime' });
    };
    port.onmessageerror = () => finish({ status: 'failed', reason: 'invalid-response' });
    timer = setTimeout(() => finish({ status: 'failed', reason: 'timeout' }), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    try { port.postMessage(request); }
    catch { finish({ status: 'failed', reason: 'startup' }); }
  });
}
