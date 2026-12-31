import { debugFile } from '../../../../scripts/code-tools/debug-modes.mjs';
import { pairedRequest, sources, type Toolchain } from './toolchain';

export type Breakpoint = { file: string; line: number };
export type DebugCommand = { op: 'pause' | 'poll' | 'next' | 'stepIn' | 'stepOut' | 'continue' }
  | { op: 'frame'; index: number } | { op: 'variables'; ref: number }
  | { op: 'breakpoints'; points: Breakpoint[] };
type Frame = Breakpoint & { name: string };
type Scope = { name: string; ref: number };
type Variable = Scope & { type: string; value: string };
type Base = { output: string; truncated: boolean; stop: number; exitCode?: number;
  breakpoints: (Breakpoint & { verified: boolean; actual: number })[] };
export type PythonState = Base & ({ status: 'running' | 'closed' } | {
  status: 'stopped'; reason: string; frames: Frame[]; selected: number;
  scopes: Scope[]; variables: Variable[]; reference: number;
});

const string = (s: unknown, limit: number) => typeof s === 'string' && s.length <= limit;
const natural = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
function valid(state: unknown, lines: Map<string, number>): state is PythonState {
  if (!state || typeof state !== 'object') return false;
  const s = state as PythonState;
  const location = (p: Breakpoint) => p && natural(p.line) && p.line > 0 && p.line <= (lines.get(p.file) ?? 0);
  const scope = (v: Scope) => v && string(v.name, 128) && natural(v.ref);
  if (!natural(s.stop) || !string(s.output, 16384) || typeof s.truncated !== 'boolean' ||
      (s.exitCode !== undefined && !Number.isSafeInteger(s.exitCode)) ||
      !Array.isArray(s.breakpoints) || s.breakpoints.length > 128 ||
      !s.breakpoints.every(p => location(p) && location({ file: p.file, line: p.actual }) && typeof p.verified === 'boolean')) return false;
  if (s.status !== 'stopped') return s.status === 'running' || s.status === 'closed';
  return s.stop > 0 && string(s.reason, 64) && Array.isArray(s.frames) && s.frames.length <= 64 &&
    s.frames.every(f => location(f) && string(f.name, 128)) && natural(s.selected) && s.selected < Math.max(1, s.frames.length) &&
    natural(s.reference) && Array.isArray(s.scopes) && s.scopes.length <= 8 && s.scopes.every(scope) &&
    Array.isArray(s.variables) && s.variables.length <= 64 &&
    s.variables.every(v => scope(v) && string(v.value, 512) && string(v.type, 64));
}

export function supportsDebugger(tools?: Toolchain) {
  const file = tools?.files[0];
  return !!tools && !!file && !tools.pairing.remote && debugFile(file.language, file.name, true) &&
    (file.language === 'python' ? tools.pairing.interactivePython : tools.pairing.interactiveLanguages?.includes(file.language));
}

export async function openDebugger(tools: Toolchain, points: Breakpoint[], signal: AbortSignal) {
  const { pairing } = tools;
  const files = sources(tools.files);
  if (!supportsDebugger(tools) || !files?.length) throw Error('Debugger unavailable');
  const language = tools.files[0]!.language;
  const lines = new Map(files.map(f => [f.name, f.source.split('\n').length]));
  const base = { action: 'dap', imageId: pairing.imageId };
  const { session, sequence, state } = await pairedRequest(pairing,
    { ...base, operation: 'open', language, files, points }, signal);
  if (typeof session !== 'string' || !/^[a-f0-9]{64}$/.test(session)) throw Error('Invalid debugger session');
  let closed = false, pending = false, next = 1;
  function close() {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    void pairedRequest(pairing, { ...base, operation: 'close', session }, AbortSignal.timeout(5000)).catch(() => {});
  }
  signal.addEventListener('abort', close, { once: true });
  if (signal.aborted || sequence !== 0 || !valid(state, lines)) {
    close();
    throw Error('Invalid initial state');
  }
  async function send(command: DebugCommand, stop: number) {
    if (closed || pending) throw Error('Debugger unavailable');
    pending = true;
    try {
      const sequence = next++;
      const reply = await pairedRequest(pairing, { ...base, operation: 'sync', session, sequence, ...command, stop }, signal);
      if (reply.session !== session || reply.sequence !== sequence || !valid(reply.state, lines) || reply.state.stop < stop)
        throw Error('Invalid debugger state');
      return reply.state;
    } catch (error) {
      close();
      throw error;
    } finally { pending = false; }
  }
  return { state, send };
}

export const openPython = openDebugger;
