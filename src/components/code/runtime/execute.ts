import { livePython, liveLua } from './liveHooks';
import { jsTrace, luaTrace, pythonTrace, traceScript } from './trace';
import { moduleLoader, runScript, pythonInput, pythonProject, luaInput, luaProject } from './guestModules';
import { planRun, type RunPlan } from './plan';
import { ConsoleStdout, File, OpenFile, WASI, WASIProcExit } from '@bjorn3/browser_wasi_shim';
import { JSException, QuickJS } from 'quickjs-wasi';
import { transform } from 'sucrase';
import { maxOutput, maxSource, type Job, type Result } from './protocol';

export const guestConsole = `
      ((send) => {
        delete globalThis.__output;
        const show = value => {
          if (value !== null && typeof value === "object") {
            try { return JSON.stringify(value) } catch {}
          }
          return String(value);
        };
        const log = (...args) => send(args.map(show).join(" "));
        globalThis.print = log;
        globalThis.console = {
          log, info: log, warn: log, error: log, debug: log,
          table: cells => log({ kind: "table", cells }),
          chart: (chartType, cells, title) => log({ kind: "chart", chartType, cells, title }),
        };
      })(globalThis.__output);
    `;

const utf8 = new TextEncoder();

// Only QuickJS executes user JavaScript. Its loader sees the local plan only.
async function javascript({ module, source, language, trace }: Job, write: (data: Uint8Array) => void, plan?: RunPlan) {
  const script = !plan && language === 'typescript' ? transform(source, { transforms: ['typescript'] }).code : source;
  let rejected = 0;
  const vm = await QuickJS.create({ wasm: module, memoryLimit: 32 * 1024 * 1024,
    moduleLoader: plan && !plan.commonJS ? moduleLoader(plan) : undefined,
    onUnhandledRejection: plan ? (_promise, _reason, handled) => { rejected += handled ? -1 : 1; } : undefined,
  });
  try {
    const print = vm.newFunction('print', line => {
      write(utf8.encode(line.toString().slice(0, maxOutput + 1) + '\n'));
      return vm.undefined;
    });
    vm.setProp(vm.global, '__output', print);
    print.dispose();
    vm.evalCode(guestConsole, 'console.js').dispose();
    if (plan) {
      if (trace) {
        vm.evalCode(jsTrace, 'trace.js').dispose();
        plan = { ...plan, entry: { ...plan.entry, source: traceScript(plan.entry) } };
      }
      await runScript(vm, plan);
      if (rejected > 0) throw new Error(plan.entry.name + ': unhandled promise rejection');
      return;
    }
    vm.evalCode(script, language === 'typescript' ? 'source.ts' : 'source.js').dispose();
    vm.executePendingJobs();
  } catch (error) {
    if (!(error instanceof JSException)) throw error;
    const message = error.toString() + '\n' + (error.stack ?? '');
    error.dispose();
    throw new Error(message, { cause: error });
  } finally { vm.dispose(); }
}

// Executed inside the Python WASM guest. The user's script still arrives on
// stdin and is compiled separately so its line numbers and future imports work.
const pythonMain = `
import json, sys, types
def table(cells, *, header=True, caption=None):
    print(json.dumps(dict(kind="table", cells=cells, headerRows=int(header), caption=caption),
                     ensure_ascii=False, allow_nan=False, separators=(",", ":")))
def chart(chart_type, cells, title=None, *, caption=None):
    print(json.dumps(dict(kind="chart", chartType=chart_type, cells=cells, title=title, caption=caption),
                     ensure_ascii=False, allow_nan=False, separators=(",", ":")))
omi = types.ModuleType("omi")
omi.table, omi.chart = table, chart
sys.modules["omi"] = omi
sys.argv[0] = "-"
main = types.ModuleType("__main__")
main.__file__ = "<stdin>"
sys.modules["__main__"] = main
`;

export type Pause = (row: string) => Promise<void> | undefined;
async function command({ module, language, source, trace, priority = [] }: Job, write: (data: Uint8Array) => void, plan?: RunPlan, pause?: Pause) {
  // A fixed SQL prefix prevents SQLite CLI flags or dot commands in the source.
  const py = pythonMain + (plan && language === 'python' ? pythonProject(trace ? (pause ? livePython(priority) : pythonTrace) : undefined) :
    'exec(compile(sys.stdin.buffer.read(), "<stdin>", "exec"), main.__dict__)');
  const args = language === 'sql' ? ['sqlite3', '-safe', '-batch', '-bail', '-header', '-csv', ':memory:',
    ...(plan ? [...plan.modules, plan.entry].map(file => file.source) : [source]).map(sql => '/* SQL */\n' + sql)]
    : language === 'python' ? ['python', '-I', '-B', '-u', '-c', py] : plan ? ['lua', '-e', luaProject(trace ? (pause ? liveLua(priority) : luaTrace) : undefined)] : ['lua', '-'];
  const input = language === 'sql' ? '' : !plan ? source : language === 'python' ? pythonInput(plan) : luaInput(plan);
  const stdin = new OpenFile(new File(utf8.encode(input), { readonly: true }));
  // No environment variables, preopened directories, sockets or native handles.
  const wasi = new WASI(args, [], [stdin, new ConsoleStdout(write), new ConsoleStdout(write)], { debug: false });
  if (pause) {
    // Suspend the WASM stack at the trace write. Normal stdout remains data.
    const jspi = WebAssembly as typeof WebAssembly & {
      Suspending: new (fn: (...args: number[]) => unknown) => WebAssembly.ImportValue;
      promising: (fn: WebAssembly.ExportValue) => () => Promise<void>;
    };
    const decoder = new TextDecoder();
    let pending: Promise<void> | undefined;
    const channel = 2;
    wasi.fds[channel] = new ConsoleStdout(bytes => {
      const row = decoder.decode(bytes);
      if (row.startsWith('@omi:')) pending ??= pause(row);
      else write(bytes);
    });
    const writeFd = wasi.wasiImport.fd_write!;
    const imports = { ...wasi.wasiImport, fd_write: new jspi.Suspending((...args) => {
      pending = undefined;
      const result = writeFd(...args);
      return pending ? (pending as Promise<void>).then(() => result) : result;
    }) };
    const guest = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: imports, wasi_unstable: imports });
    wasi.inst = guest as typeof wasi.inst;
    try { await jspi.promising(guest.exports._start!)(); return 0; }
    catch (error) { if (error instanceof WASIProcExit) return error.code; throw error; }
  }
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasi.wasiImport, wasi_unstable: wasi.wasiImport,
  });
  return wasi.start(instance as Parameters<WASI['start']>[0]);
}

export async function execute(job: Job, pause?: Pause): Promise<Result> {
  const buffer = new Uint8Array(maxOutput);
  let length = 0;
  let overflow = false;
  function write(bytes: Uint8Array) {
    const chunk = bytes.subarray(0, maxOutput - length);
    buffer.set(chunk, length);
    length += chunk.length;
    if (chunk.length < bytes.length) {
      overflow = true;
      throw new Error('Output limit');
    }
  }
  let plan: RunPlan | undefined;
  let status: Result['status'] = 'done';
  try {
    if (job.source.includes('\0') || utf8.encode(job.source).length > maxSource) throw new Error('Invalid source');
    if (job.project) {
      plan = planRun(job.project);
      if (plan.entry.source !== job.source || plan.entry.language !== job.language) throw new Error('Project entry changed');
    }
    if (job.language === 'javascript' || job.language === 'typescript') await javascript(job, write, plan);
    else if (await command(job, write, plan, pause) !== 0) status = 'failed';
  } catch (error) {
    status = 'failed';
    if (!overflow && error instanceof Error) {
      const message = utf8.encode(error.message.slice(0, maxOutput));
      buffer.set(message.subarray(0, maxOutput - length), length);
      length = Math.min(maxOutput, length + message.length);
    }
  }
  return { ...(status === 'done' && !overflow && plan?.inputs.length ? { inputs: plan.inputs } : {}),
    status: overflow ? 'overflow' : status, output: new TextDecoder().decode(buffer.subarray(0, length)) };
}
