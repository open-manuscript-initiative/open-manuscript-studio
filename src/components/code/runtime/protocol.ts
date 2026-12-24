import { validMeasurements, type Measurements } from './measurements';
import { validInputs } from '../../../model/codeFiles';
import type { ProjectFile } from '../checks/project';
import type { CodeLanguage } from '../../../editor/codeDocument';

export const runnable = ['javascript', 'typescript', 'python', 'lua', 'sql', 'r'] as const satisfies readonly CodeLanguage[];
export type Runnable = typeof runnable[number];
export const canRun = (language: CodeLanguage): language is Runnable => runnable.some(id => id === language);

export const maxSource = 256 * 1024;
export const maxOutput = 64 * 1024;
export const timeLimit = 5000;
export const coverageLimit = 12000;
export type LineReport = { name: string; lines: number[] };
export type Job = { explain?: boolean; measure?: boolean; exceptions?: boolean; cellStart?: number; coverage?: boolean; config?: import('./consoleInput').RunInput; priority?: string[]; trace?: boolean; project?: ProjectFile[]; language: Runnable; source: string; module: WebAssembly.Module };
export type Result = { measurements?: Measurements; coverage?: LineReport[]; status: 'done' | 'failed' | 'overflow'; output: string; inputs?: string[] };

export function decodeResult(data: unknown): Result | undefined {
  if (!data || typeof data !== 'object') return;
  const { status, output, inputs, coverage, measurements } = data as Partial<Result>;
  if (measurements !== undefined && !validMeasurements(measurements)) return;
  if (coverage !== undefined) {
    let count = 0;
    if (!Array.isArray(coverage) || coverage.length > 256 || !coverage.every(row => row &&
        typeof row.name === 'string' && row.name.length <= 512 && Array.isArray(row.lines) &&
        (count += row.lines.length) <= coverageLimit &&
        row.lines.every((n: number) => Number.isSafeInteger(n) && !!n && Math.abs(n) <= maxSource + 1))) return;
  }
  if ((status === 'done' || status === 'failed' || status === 'overflow') &&
      typeof output === 'string' && output.length <= maxOutput &&
    (inputs === undefined || (status === 'done' && validInputs(inputs)))) return { status, output, ...(measurements && { measurements }), ...(coverage ? { coverage } : {}), ...(inputs ? { inputs } : {}) };
}

// These pinned command-line WASM binaries each declare one private, growable
// memory with no maximum. Add a 1024-page (64 MiB) limit before compilation.
// Reject an unfamiliar layout on dependency changes instead of running uncapped.
export function boundedModule(bytes: Uint8Array<ArrayBuffer>) {
  let pos = 8;
  function readSize() {
    let n = 0;
    for (let shift = 0; shift < 35 && pos < bytes.length; shift += 7) {
      const byte = bytes[pos++]!;
      n += (byte & 127) * 2 ** shift;
      if (byte < 128) return n;
    }
    throw new Error('Invalid runtime');
  }
  while (pos < bytes.length) {
    const section = bytes[pos++];
    const size = readSize();
    const end = pos + size;
    if (section !== 5) { pos = end; continue; }
    if (size > 4 || bytes[pos - 1] !== size || bytes[pos] !== 1 || bytes[pos + 1] !== 0) break;
    const start = pos;
    pos += 2;
    if (readSize() > 1024 || pos !== end) break;
    const bounded = new Uint8Array(bytes.length + 2);
    bounded.set(bytes.subarray(0, end));
    bounded[start - 1] = size + 2;
    bounded[start + 1] = 1;
    bounded.set([0x80, 0x08], end);
    bounded.set(bytes.subarray(end), end + 2);
    return WebAssembly.compile(bounded);
  }
  throw new Error('Unsupported runtime memory');
}
