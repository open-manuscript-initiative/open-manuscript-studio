import { readActions, type ActionRequest } from './actionProtocol';
import { readOutline } from '../navigation';
import { readWebOptions, readSymbols, type SymbolRequest } from './symbols';
import { readRename } from '../../../model/codeRename';
import { scripts, readProject, type ProjectFile, type ProjectInput } from './project';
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
    return this.request(input, signal, data => readReport(data, input.source.length, this.types));
  }

  project(input: ProjectInput, signal: AbortSignal) {
    return this.request(input, signal, data => readProject(data, input.files, this.types));
  }

  rename(files: ProjectFile[], previous: string, signal: AbortSignal) {
    return this.request({ files, previous }, signal, data => readRename(data, files));
  }

  actions(input: ActionRequest, signal: AbortSignal) {
    return this.request(input, signal, data => readActions(data, input.files));
  }

  outline(files: ProjectFile[], signal: AbortSignal) {
    return this.request({ files, outline: true }, signal, data => readOutline(data, files));
  }

  webCompletion(input: SymbolRequest, signal: AbortSignal) {
    return this.request(input, signal, data => readWebOptions(data, input));
  }

  symbols(input: SymbolRequest, signal: AbortSignal) {
    return this.request(input, signal, data => readSymbols(data, input));
  }

  private request<T>(input: ActionRequest | { files: ProjectFile[]; outline: true } | SymbolRequest | CheckInput | ProjectInput | { files: ProjectFile[]; previous: string }, signal: AbortSignal,
    read: (data: unknown) => T | undefined): Promise<T | undefined> {
    return new Promise(resolve => {
      if (signal.aborted) { resolve(undefined); return; }
      let done = false;
      const abort = () => finish();
      const finish = (value?: T) => {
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
        this.worker ??= 'outline' in input || ('action' in input && !this.types)
          ? new Worker(new URL('./outline.worker.ts', import.meta.url), { type: 'module', name: 'omi-source-outline' })
          : 'mode' in input && ['html', 'css', 'latex'].includes(input.files[0]?.language ?? '')
          ? new Worker(new URL('./webSymbols.worker.ts', import.meta.url), { type: 'module', name: 'omi-web-symbols' })
          : 'mode' in input && input.files[0]?.language === 'python'
          ? new Worker(new URL('./python.worker.ts', import.meta.url), { type: 'module', name: 'omi-python-symbols' })
          : 'mode' in input && (input.mode === 'signature' || input.mode === 'info') && !scripts.includes(input.files[0]?.language ?? '')
          ? new Worker(new URL('./callHelp.worker.ts', import.meta.url), { type: 'module', name: 'omi-signature-help' })
          : this.types
          ? new Worker(new URL('./types.worker.ts', import.meta.url), { type: 'module', name: 'omi-type-check' })
          : new Worker(new URL('./check.worker.ts', import.meta.url), { type: 'module', name: 'omi-code-check' });
        this.worker.onmessage = event => finish(read(event.data));
        this.worker.onerror = event => { event.preventDefault(); abort(); };
        this.worker.onmessageerror = abort;
        this.worker.postMessage(input);
      } catch { abort(); }
    });
  }
}
