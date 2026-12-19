import { readReport, type CheckInput, type Report } from './protocol';

// One request at a time per worker. Only a successfully completed worker can
// be reused. Edits and timeouts discard the in-flight worker and its messages.
export class CheckSession {
  private worker?: Worker;
  private readonly types: boolean;

  constructor(types: boolean) { this.types = types; }

  dispose() {
    this.worker?.terminate();
    this.worker = undefined;
  }

  run(input: CheckInput, signal: AbortSignal): Promise<Report | undefined> {
    return new Promise(resolve => {
      if (signal.aborted) { resolve(undefined); return; }
      let done = false;
      const abort = () => finish();
      const finish = (value?: Report) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (!value) this.dispose();
        else if (this.worker) this.worker.onmessage = this.worker.onerror = this.worker.onmessageerror = null;
        resolve(value);
      };
      const timer = setTimeout(abort, 5000);
      signal.addEventListener('abort', abort, { once: true });
      try {
        this.worker ??= this.types
          ? new Worker(new URL('./types.worker.ts', import.meta.url), { type: 'module', name: 'omi-type-check' })
          : new Worker(new URL('./check.worker.ts', import.meta.url), { type: 'module', name: 'omi-code-check' });
        this.worker.onmessage = event => finish(readReport(event.data, input.source.length, this.types));
        this.worker.onerror = event => { event.preventDefault(); abort(); };
        this.worker.onmessageerror = abort;
        this.worker.postMessage(input);
      } catch { abort(); }
    });
  }
}
