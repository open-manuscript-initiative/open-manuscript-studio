/** Serialize this runtime's recovery writes, autosaves and explicit clears.
 * Rejections are reported to the caller but never poison the next queued task.
 * IndexedDB remains the cross-context compare-and-swap boundary. */
export function createSessionStorageQueue() {
  let tail: Promise<void> = Promise.resolve();
  return {
    run<T>(task: () => T | Promise<T>): Promise<T> {
      const result = tail.then(task);
      tail = result.then(() => undefined, () => undefined);
      return result;
    },
  };
}

/** Keep at most one waiting background autosave. A request received during
 * the active write schedules one trailing write, which reads the latest
 * workspace only when its position in the storage queue is reached. Explicit
 * flushes and journal operations still use run() directly and retain order. */
export function createCoalescedSessionSave(
  queue: ReturnType<typeof createSessionStorageQueue>,
  save: () => void | Promise<void>,
  onError: (error: unknown) => void,
) {
  let queued = false;
  return {
    request(): void {
      if (queued) return;
      queued = true;
      void queue.run(async () => {
        queued = false;
        await save();
      }).catch(onError);
    },
  };
}
