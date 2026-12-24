import { planSql } from './sqlPlan';
import { rInput, rStatistics } from './rStatistics';
import { measure, pythonTiming, luaTiming } from './performanceReport';
import { coverageSession, pythonCoverage, luaCoverage, type Coverage } from './coverage';
import { validInput, type Ask } from './consoleInput';
import { livePython, liveLua } from './liveHooks';
import { jsTrace, luaTrace, pythonTrace, traceScript } from './trace';
import { moduleLoader, runScript, pythonInput, pythonProject, luaInput, luaProject } from './guestModules';
import { planRun, type RunPlan } from './plan';
import { ConsoleStdout, File, OpenFile, WASI, WASIProcExit } from '@bjorn3/browser_wasi_shim';
import { JSException, QuickJS } from 'quickjs-wasi';
import { transform } from 'sucrase';
import { maxOutput, maxSource, type Job, type Result } from './protocol';

type Meter = ReturnType<typeof measure>;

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
        globalThis.scriptArgs ??= [];
        globalThis.readline ??= () => null;
        globalThis.prompt ??= globalThis.readline;
        globalThis.console = {
          log, info: log, warn: log, error: log, debug: log,
          table: cells => log({ kind: "table", cells }),
          plot: (expressions, xMin = -5, xMax = 5, options = {}) => log({
            ...options, kind: "plot", expressions: typeof expressions === "string" ? [expressions] : expressions, xMin, xMax
          }),
          chart: (chartType, cells, title) => log({ kind: "chart", chartType, cells, title }),
        };
      })(globalThis.__output);
    `;

const utf8 = new TextEncoder();

// Only QuickJS executes user JavaScript. Its loader sees the local plan only.
async function javascript({ module, source, language, trace }: Job, write: (data: Uint8Array) => void, plan?: RunPlan, coverage?: Coverage, meter?: Meter) {
  if (meter && plan) plan = meter.javascript(plan);
  if (coverage) plan = coverage.javascript();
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
    if (meter) {
      const notify = vm.newFunction('time', id => {
        if (id?.isNumber) meter.tick(id.toNumber());
        return vm.undefined;
      });
      vm.setProp(vm.global, '__omiClock', notify);
      notify.dispose();
    }
    vm.evalCode(guestConsole, 'console.js').dispose();
    if (coverage) {
      const notify = vm.newFunction('hit', (file, line) => {
        if (file?.isNumber && line?.isNumber) coverage.hit(file.toNumber(), line.toNumber());
        return vm.undefined;
      });
      vm.setProp(vm.global, '__omiHit', notify);
      notify.dispose();
    }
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
  } finally { meter?.memory(vm.getLinearMemorySize()); vm.dispose(); }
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
def plot(expressions, x_min=-5, x_max=5, *, y_min=None, y_max=None, x_label=None, y_label=None, title=None, caption=None):
    if isinstance(expressions, str):
        expressions = [expressions]
    print(json.dumps(dict(kind="plot", expressions=expressions, xMin=x_min, xMax=x_max, yMin=y_min,
                          yMax=y_max, xLabel=x_label, yLabel=y_label, title=title, caption=caption),
                     ensure_ascii=False, allow_nan=False, separators=(",", ":")))
omi = types.ModuleType("omi")
omi.plot = plot
omi.table, omi.chart = table, chart
sys.modules["omi"] = omi
sys.argv[0] = "-"
main = types.ModuleType("__main__")
main.__file__ = "<stdin>"
sys.modules["__main__"] = main
`;

export type Pause = (row: string) => Promise<void> | undefined;
async function command({ module, language, source, trace, explain, config, cellStart, exceptions, priority = [] }: Job, write: (data: Uint8Array) => void, plan?: RunPlan, pause?: Pause, ask?: () => Promise<string | null>, coverage?: Coverage, meter?: Meter) {
  // A fixed SQL prefix prevents SQLite CLI flags or dot commands in the source.
  const py = pythonMain + (plan && language === 'python' ? pythonProject(meter ? pythonTiming(meter.marker) : coverage ? pythonCoverage(coverage.marker) : trace ? (pause ? livePython(priority, exceptions) : pythonTrace) : undefined) :
    'exec(compile(sys.stdin.buffer.read(), "<stdin>", "exec"), main.__dict__)');
  const sqlSources = language !== 'sql' ? [] : plan ? [...plan.modules, plan.entry].map(file => file.source) : [source];
  const args = language === 'r' ? ['python', '-I', '-B', '-u', '-c', rStatistics] : language === 'sql' ? ['sqlite3', '-safe', '-batch', '-bail', '-header', '-csv', ':memory:',
    ...(explain ? planSql(sqlSources) : sqlSources).map(sql => '/* SQL */\n' + sql)]
    : language === 'python' ? ['python', '-I', '-B', '-u', '-c', py] : plan ? ['lua', '-e', luaProject(meter ? luaTiming(meter.marker) : coverage ? luaCoverage(coverage.marker) : trace ? (pause ? liveLua(priority, exceptions) : luaTrace) : config ? 'io.stdout:setvbuf("no")' : undefined)] : ['lua', '-'];
  const input = language === 'r' ? rInput(source, plan, meter?.marker, trace ? (pause ? 'live' : 'record') : '', priority) : language === 'sql' ? '' : !plan ? source : (language === 'python' ? pythonInput(plan, config?.args, cellStart) : luaInput(plan, config?.args)) +
    (config?.stdin ? config.stdin.replace(/\r\n?/g, '\n').replace(/([^\n])$/, '$1\n') : '');
  const stdin = new OpenFile(new File(utf8.encode(input), { readonly: true }));
  // No environment variables, preopened directories, sockets or native handles.
  const wasi = new WASI(args, [], [stdin, new ConsoleStdout(write), new ConsoleStdout(write)], { debug: false });
  // The shim sizes argv in UTF-16 code units, then copies UTF-8 bytes.
  // Reserve the full byte count, including non-ASCII watch names.
  const argumentBytes = args.reduce((size, value) => size + utf8.encode(value).byteLength + 1, 0);
  wasi.wasiImport.args_sizes_get = (count: number, size: number) => {
    const memory = new DataView(wasi.inst.exports.memory.buffer);
    memory.setUint32(count, args.length, true);
    memory.setUint32(size, argumentBytes, true);
    return 0;
  };
  if (meter) wasi.fds[2] = new ConsoleStdout(bytes => { if (!meter.record(bytes)) write(bytes); });
  if (coverage) {
    // Both guests have access to stdout and
    // stderr, so preserve ordinary errors on that stream.
    wasi.fds[2] = new ConsoleStdout(bytes => {
      if (!coverage.record(bytes)) write(bytes);
    });
  }
  if (pause || ask) {
    // Suspend the WASM stack at the trace write. Normal stdout remains data.
    const jspi = WebAssembly as typeof WebAssembly & {
      Suspending: new (fn: (...args: number[]) => unknown) => WebAssembly.ImportValue;
      promising: (fn: WebAssembly.ExportValue) => () => Promise<void>;
    };
    const imports: WebAssembly.ModuleImports = { ...wasi.wasiImport };
    if (ask) {
      // The bootstrap and preloaded lines share a framed read-only input.
      // Suspend only when the guest requests another read at end of file.
      const read = wasi.wasiImport.fd_read!;
      let current = stdin;
      let end = BigInt(utf8.encode(input).length);
      let eof = false;
      imports.fd_read = new jspi.Suspending((...args) => {
        if (args[0] !== 0 || wasi.fds[0] !== current || eof || current.file_pos < end) return read(...args);
        return ask().then(line => {
          if (line === null) eof = true;
          else {
            const bytes = utf8.encode(line + '\n');
            end = BigInt(bytes.length);
            current = new OpenFile(new File(bytes, { readonly: true }));
            wasi.fds[0] = current;
          }
          return read(...args);
        });
      });
    }
    if (pause) {
      const decoder = new TextDecoder();
      let pending: Promise<void> | undefined;
      const channel = 2;
      wasi.fds[channel] = new ConsoleStdout(bytes => {
        const row = decoder.decode(bytes);
        if (row.startsWith('@omi:')) pending ??= pause(row);
        else write(bytes);
      });
      const writeFd = wasi.wasiImport.fd_write!;
      imports.fd_write = new jspi.Suspending((...args) => {
        pending = undefined;
        const result = writeFd(...args);
        return pending ? (pending as Promise<void>).then(() => result) : result;
      });
    }
    const guest = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: imports, wasi_unstable: imports });
    wasi.inst = guest as typeof wasi.inst;
    try { await jspi.promising(guest.exports._start!)(); return 0; }
    catch (error) { if (error instanceof WASIProcExit) return error.code; throw error; }
  }
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasi.wasiImport, wasi_unstable: wasi.wasiImport,
  });
  try { return wasi.start(instance as Parameters<WASI['start']>[0]); }
  finally { meter?.memory((instance.exports.memory as WebAssembly.Memory).buffer.byteLength); }
}

export async function execute(job: Job, pause?: Pause, ask?: Ask): Promise<Result> {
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
  const meter = job.measure && !job.config && !job.trace && !job.coverage ? measure() : undefined;
  let plan: RunPlan | undefined;
  let coverage: Coverage | undefined;
  let status: Result['status'] = 'done';
  try {
    if (job.language === 'r' && job.config) throw new Error('Unsupported R execution mode');
    if (job.config && (!job.project || !validInput(job.config))) throw new Error('Invalid run input');
    if (job.source.includes('\0') || utf8.encode(job.source).length > maxSource) throw new Error('Invalid source');
    if (job.project || meter) {
      plan = planRun(job.project ?? [{ name: 'source.' + ({ python: 'py', javascript: 'js', typescript: 'ts', lua: 'lua', sql: 'sql', r: 'r' })[job.language], language: job.language, source: job.source }]);
      if (job.coverage && !job.trace && job.language !== 'sql' && job.language !== 'r') coverage = coverageSession(plan);
      if (plan.entry.source !== job.source || plan.entry.language !== job.language) throw new Error('Project entry changed');
    }
    if (job.language === 'javascript' || job.language === 'typescript') await javascript(job, write, plan, coverage, meter);
    else if (await command(job, write, plan, pause, ask && (() => ask(new TextDecoder().decode(buffer.subarray(0, length)), '')), coverage, meter) !== 0) status = 'failed';
  } catch (error) {
    status = 'failed';
    if (!overflow && error instanceof Error) {
      const message = utf8.encode(error.message.slice(0, maxOutput));
      buffer.set(message.subarray(0, maxOutput - length), length);
      length = Math.min(maxOutput, length + message.length);
    }
  }
  return { ...(meter && { measurements: meter.finish() }), ...(coverage ? { coverage: coverage.finish() } : {}), ...(status === 'done' && !overflow && plan?.inputs.length ? { inputs: plan.inputs } : {}),
    status: overflow ? 'overflow' : status, output: new TextDecoder().decode(buffer.subarray(0, length)) };
}
