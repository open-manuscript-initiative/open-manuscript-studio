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
