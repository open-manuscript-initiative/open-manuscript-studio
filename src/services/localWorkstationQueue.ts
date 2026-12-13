/** In-memory, opt-in, per-tab scheduling for an already selected local processor.
 * No document bytes, paths, credentials or provider choice enter the scheduler.
 */
export const LOCAL_QUEUE_MAX_WAITING = 4;
export const LOCAL_QUEUE_MAX_BYTES = 128 * 1024 * 1024;
export const LOCAL_QUEUE_WAIT_MS = 90_000;
const LOCAL_RESPONSE_MS = 120_000;

export type LocalOperation = 'render' | 'press' | 'proof' | 'inspect' | 'slice' | 'import' | 'jats' | 'epub' | 'other';
export type LocalJobPriority = 'normal' | 'high';
interface Job { id: number; operation: LocalOperation; priority: LocalJobPriority; bytes: number }
export interface LocalQueueSnapshot {
  enabled: boolean;
  paused: boolean;
  active: LocalOperation | null;
  awaitingAdmission: boolean;
  activeCancellable: boolean;
  activeCancellationRequested: boolean;
  waiting: readonly Readonly<Job>[];
  waitingBytes: number;
}
type Release = () => void;
interface Pending {
  job: Job;
  resolve: (release: Release) => void;
  reject: (error: unknown) => void;
  dispose: () => void;
}
const cancelled = () => new DOMException('Local queued operation cancelled.', 'AbortError');
export class LocalQueueBusyError extends Error {
  constructor() { super('Local processing is busy. Enable the local queue or retry locally. No server fallback.'); }
}
export class LocalQueueLimitError extends Error {
  constructor() { super('Local queue limit reached. Cancel waiting jobs or retry locally. No server fallback.'); }
}

export function localOperation(path: string): LocalOperation {
  switch (path.split('?')[0]) {
    case '/render/pdf': return 'render';
    case '/render/press': return 'press';
    case '/validate/press-connection': return 'press';
    case '/render/press-proof': return 'proof';
    case '/inspect/pdf-pages': return 'inspect';
    case '/slice/pdf': case '/slice/pdf-batch': return 'slice';
    case '/import/pdf': return 'import';
    case '/validate/jats': return 'jats';
    case '/validate/epub': return 'epub';
    default: return 'other';
  }
}

// Strings and Blobs are immutable. Copy mutable buffer sources at submission
// so later edits cannot change the confirmed request while it waits. Bound
// strings conservatively by three UTF-8 bytes per UTF-16 code unit.
export function localQueueBody(body: BodyInit): { body: BodyInit; bytes: number | null } {
  if (typeof body === 'string') return { body, bytes: body.length * 3 };
  if (body instanceof Blob) return { body, bytes: body.size };
  if (body instanceof ArrayBuffer) return { body: body.byteLength <= LOCAL_QUEUE_MAX_BYTES ? body.slice(0) : body, bytes: body.byteLength };
  if (ArrayBuffer.isView(body)) {
    return { body: body.byteLength <= LOCAL_QUEUE_MAX_BYTES ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength).slice() : body, bytes: body.byteLength };
  }
  // Existing immediate requests remain supported, but opaque or streaming
  // inputs cannot be queued with a trustworthy byte bound.
  return { body, bytes: null };
}

export class LocalWorkstationQueue {
  private enabled = false;
  private paused = false;
  private active: Job | null = null;
  private admission: AbortController | null = null;
  private transfer: AbortController | null = null;
  private nextId = 0;
  private pending: Pending[] = [];
  private listeners = new Set<() => void>();
  private snapshot: LocalQueueSnapshot = Object.freeze({ enabled: false, paused: false, active: null, awaitingAdmission: false,
    activeCancellable: false, activeCancellationRequested: false,
    waiting: Object.freeze([]), waitingBytes: 0 });

  private readonly waitMs: number;
  constructor(waitMs = LOCAL_QUEUE_WAIT_MS) { this.waitMs = waitMs; }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getSnapshot = (): LocalQueueSnapshot => this.snapshot;

  private publish() {
    this.snapshot = Object.freeze({ enabled: this.enabled, paused: this.paused,
      active: this.active?.operation ?? null, awaitingAdmission: this.admission !== null,
      activeCancellable: this.transfer !== null && !this.transfer.signal.aborted,
      activeCancellationRequested: this.transfer?.signal.aborted ?? false,
      waiting: Object.freeze(this.pending.map(p => Object.freeze({ ...p.job }))),
      waitingBytes: this.pending.reduce((sum, p) => sum + p.job.bytes, 0) });
    this.listeners.forEach(listener => listener());
  }

  private take(job: Job): Release {
    this.active = job;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (this.active === job) { this.active = null; this.transfer = null; }
      this.pump();
      this.publish();
    };
  }
  private pump() {
    if (this.active || this.paused || !this.pending.length) return;
    const index = this.pending.findIndex(p => p.job.priority === 'high');
    const pending = this.pending.splice(index < 0 ? 0 : index, 1)[0]!;
    pending.dispose();
    pending.resolve(this.take(pending.job));
  }
  private remove(id: number, error: unknown) {
    const index = this.pending.findIndex(p => p.job.id === id);
    if (index < 0) return;
    const pending = this.pending.splice(index, 1)[0]!;
    pending.dispose();
    pending.reject(error);
    this.pump();
    this.publish();
  }
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) {
      this.paused = false;
      this.cancelWaiting();
    } else this.publish();
  }
  setPaused(paused: boolean) {
    if (!this.enabled) return;
    this.paused = paused;
    this.pump();
    this.publish();
  }
  setPriority(id: number, priority: LocalJobPriority) {
    const pending = this.pending.find(p => p.job.id === id);
    if (!pending) return;
    pending.job.priority = priority;
    this.publish();
  }
  /** The tab's active transfer may still be waiting for a workstation
   * permit. Only that body-free wait is cancellable here, not a running job. */
  beginAdmission(): { signal: AbortSignal; finish: () => void } {
    if (!this.active || this.admission) throw new Error('Invalid local admission state.');
    const controller = new AbortController();
    this.admission = controller;
    this.publish();
    return { signal: controller.signal, finish: () => {
      if (this.admission === controller) { this.admission = null; this.publish(); }
    } };
  }
  cancelAdmission(reason: unknown = cancelled()) {
    this.admission?.abort(reason);
  }

  /** Cancel only this tab's current transfer, never another client's job.
   * The workstation retains its own admission until the tool drains. */
  beginTransfer(): AbortSignal {
    if (!this.active || this.admission || this.transfer) throw new Error('Invalid local transfer state.');
    this.transfer = new AbortController();
    this.publish();
    return this.transfer.signal;
  }
  cancelActiveTransfer() {
    this.transfer?.abort(new DOMException('Local processing cancellation requested.', 'AbortError'));
    this.publish();
  }

  cancel(id: number) { this.remove(id, cancelled()); }
  cancelWaiting(reason: unknown = cancelled()) {
    this.cancelAdmission(reason);
    const pending = this.pending.splice(0);
    for (const p of pending) { p.dispose(); p.reject(reason); }
    this.publish();
  }

  async acquire(operation: LocalOperation, bytes: number | null, signal?: AbortSignal): Promise<Release> {
    signal?.throwIfAborted();
    const job: Job = { id: ++this.nextId, operation, priority: 'normal', bytes: bytes ?? 0 };
    if (!this.active && !this.paused && this.pending.length === 0) {
      const release = this.take(job);
      this.publish();
      return release;
    }
    if (!this.enabled) throw new LocalQueueBusyError();
    if (bytes === null || !Number.isSafeInteger(bytes) || bytes < 0 ||
        this.pending.length >= LOCAL_QUEUE_MAX_WAITING ||
        this.snapshot.waitingBytes + bytes > LOCAL_QUEUE_MAX_BYTES) throw new LocalQueueLimitError();
    return new Promise<Release>((resolve, reject) => {
      const onAbort = () => this.remove(job.id, signal?.reason ?? cancelled());
      const timer = setTimeout(() => this.remove(job.id, new DOMException('Local queue wait expired.', 'TimeoutError')), this.waitMs);
      this.pending.push({ job, resolve, reject, dispose: () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      } });
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
      else this.publish();
    });
  }
}

export const localWorkstationQueue = new LocalWorkstationQueue();

/** Retain the local transfer slot until the returned stream ends, is cancelled,
 * or reaches the bounded delivery timeout. Only fixed HTTP response metadata
 * is needed by publication consumers; never buffer a second response copy.
 */
export function holdLocalResponse(response: Response, release: Release, signal?: AbortSignal,
    timeoutMs = LOCAL_RESPONSE_MS): Response {
  if (!response.body) { release(); return response; }
  const reader = response.body.getReader();
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  const complete = () => {
    if (settled) return false;
    settled = true;
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    release();
    return true;
  };
  const cancelReader = (reason: unknown) => {
    return reader.cancel(reason).catch(() => {}).finally(() => reader.releaseLock()).catch(() => {});
  };
  const fail = (reason: unknown) => {
    if (!complete()) return;
    streamController?.error(reason);
    void cancelReader(reason);
  };
  const abort = () => fail(signal?.reason ?? cancelled());
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      timer = setTimeout(() => fail(new DOMException('Local response delivery expired.', 'TimeoutError')), timeoutMs);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
    },
    async pull(controller) {
      if (settled) return;
      try {
        const { done, value } = await reader.read();
        if (settled) return;
        if (done) {
          controller.close();
          reader.releaseLock();
          complete();
        } else controller.enqueue(value);
      } catch (error) { fail(error); }
    },
    cancel(reason) {
      if (complete()) return cancelReader(reason);
    },
  });
  try {
    return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers });
  } catch (error) {
    fail(error);
    throw error;
  }
}
