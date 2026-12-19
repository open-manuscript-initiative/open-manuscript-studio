import { ConsoleStdout, File, OpenFile, WASI } from '@bjorn3/browser_wasi_shim';
import { JSException, QuickJS } from 'quickjs-wasi';
import { transform } from 'sucrase';
import { maxOutput, maxSource, type Job, type Result } from './protocol';

const utf8 = new TextEncoder();

// This module runs only in a disposable worker. Only the guest VM parses
// executable JavaScript. No DOM, module loader or Studio APIs are installed.
async function javascript({ module, source, language }: Job, write: (data: Uint8Array) => void) {
  const script = language === 'typescript' ? transform(source, { transforms: ['typescript'] }).code : source;
  const vm = await QuickJS.create({ wasm: module, memoryLimit: 32 * 1024 * 1024 });
  try {
    const print = vm.newFunction('print', line => {
      write(utf8.encode(line.toString().slice(0, maxOutput + 1) + '\n'));
      return vm.undefined;
    });
    vm.setProp(vm.global, '__output', print);
    print.dispose();
    vm.evalCode(`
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
    `, 'console.js').dispose();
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
exec(compile(sys.stdin.buffer.read(), "<stdin>", "exec"), main.__dict__)
`;

async function command({ module, language, source }: Job, write: (data: Uint8Array) => void) {
  // A fixed SQL prefix prevents SQLite CLI flags or dot commands in the source.
  const args = language === 'sql' ? ['sqlite3', '-safe', '-batch', '-header', '-csv', ':memory:', '/* SQL */\n' + source]
    : language === 'python' ? ['python', '-I', '-B', '-u', '-c', pythonMain] : ['lua', '-'];
  const stdin = new OpenFile(new File(utf8.encode(language === 'sql' ? '' : source), { readonly: true }));
  // No environment variables, preopened directories, sockets or native handles.
  const wasi = new WASI(args, [], [stdin, new ConsoleStdout(write), new ConsoleStdout(write)], { debug: false });
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasi.wasiImport, wasi_unstable: wasi.wasiImport,
  });
  return wasi.start(instance as Parameters<WASI['start']>[0]);
}

export async function execute(job: Job): Promise<Result> {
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
  let status: Result['status'] = 'done';
  try {
    if (job.source.includes('\0') || utf8.encode(job.source).length > maxSource) throw new Error('Invalid source');
    if (job.language === 'javascript' || job.language === 'typescript') await javascript(job, write);
    else if (await command(job, write) !== 0) status = 'failed';
  } catch (error) {
    status = 'failed';
    if (!overflow && error instanceof Error) {
      const message = utf8.encode(error.message.slice(0, maxOutput));
      buffer.set(message.subarray(0, maxOutput - length), length);
      length = Math.min(maxOutput, length + message.length);
    }
  }
  return { status: overflow ? 'overflow' : status, output: new TextDecoder().decode(buffer.subarray(0, length)) };
}
