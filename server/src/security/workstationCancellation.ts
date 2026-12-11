import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Cooperative cancellation and cleanup evidence are scoped to one admitted
 * local workstation attempt. Shared/isolated server calls have no context.
 * Never race a still-running tool against an abort promise.
 */
interface AttemptContext {
  signal: AbortSignal;
  cleanupUnverified: boolean;
  onCleanupUnverified?: () => void;
}
const context = new AsyncLocalStorage<AttemptContext>();

export class WorkstationCleanupUnverifiedError extends Error {
  constructor() {
    super('Local cleanup could not be verified. No new workstation job is allowed.');
    this.name = 'WorkstationCleanupUnverifiedError';
  }
}

export function markWorkstationCleanupUnverified(): void {
  const attempt = context.getStore();
  if (!attempt || attempt.cleanupUnverified) return;
  attempt.cleanupUnverified = true;
  attempt.onCleanupUnverified?.();
}

/** Preserve cleanup uncertainty even when an outer stage catches a tool error. */
export async function withWorkstationCancellation<T>(signal: AbortSignal,
    operation: () => Promise<T>, onCleanupUnverified?: () => void): Promise<T> {
  signal.throwIfAborted();
  const attempt: AttemptContext = { signal, cleanupUnverified: false,
    ...(onCleanupUnverified ? { onCleanupUnverified } : {}) };
  return context.run(attempt, async () => {
    try {
      const result = await operation();
      workstationCancellationCheckpoint();
      return result;
    } catch (error) {
      if (attempt.cleanupUnverified) throw new WorkstationCleanupUnverifiedError();
      throw error;
    }
  });
}

/** Check before new stages and after an awaited stage drains. */
export function workstationCancellationCheckpoint(): void {
  const attempt = context.getStore();
  if (attempt?.cleanupUnverified) throw new WorkstationCleanupUnverifiedError();
  attempt?.signal.throwIfAborted();
}

/** Uncertain tool termination makes deletion unsafe as well as readmission. */
export function workstationCleanupUnverified(): boolean {
  return context.getStore()?.cleanupUnverified ?? false;
}

/** Await actual cleanup; a failed removal is not a successful release. */
export async function verifyWorkstationCleanup<T>(cleanup: () => Promise<T>): Promise<T> {
  try { return await cleanup(); }
  catch (error) { markWorkstationCleanupUnverified(); throw error; }
}

export function workstationCancelled(): DOMException {
  return new DOMException('Local processing cancellation requested.', 'AbortError');
}
