import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Cooperative cancellation is scoped to an admitted local workstation job.
 * The isolated/shared server uses these same tools without this context.
 * Never race a still-running tool against an abort promise: its normal
 * completion/timeout and the enclosing finally blocks must be awaited.
 */
const context = new AsyncLocalStorage<AbortSignal>();

export function withWorkstationCancellation<T>(signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  return context.run(signal, async () => {
    const result = await operation();
    signal.throwIfAborted();
    return result;
  });
}

/** Check before starting each new stage and after an awaited stage drains. */
export function workstationCancellationCheckpoint(): void {
  context.getStore()?.throwIfAborted();
}

export function workstationCancelled(): DOMException {
  return new DOMException('Local processing cancellation requested.', 'AbortError');
}
