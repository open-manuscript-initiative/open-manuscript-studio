import { validInput, type Ask } from './consoleInput';
import { QuickJSAsyncFFI } from '@jitl/quickjs-wasmfile-release-asyncify/ffi';
import loader from '@jitl/quickjs-wasmfile-release-asyncify/emscripten-module';
import { newQuickJSAsyncWASMModuleFromVariant, newVariant, type QuickJSAsyncContext, type JSContextPointerPointer } from 'quickjs-emscripten-core';
import { guestConsole, type Pause } from './execute';
import { script, commonLoader, moduleLoader } from './guestModules';
import { liveJS } from './liveHooks';
import { rowLimit } from './debugFrames';
import { traceScript } from './trace';
import { planRun } from './plan';
import type { ProjectFile } from '../checks/project';
import { maxOutput, type Job, type Result } from './protocol';

// The pinned 0.32 runtime exposes only a synchronous executePendingJobs.
// Jobs resumed after await may themselves hit a breakpoint. Keep the low-level
// Asyncify bridge here and test it whenever the QuickJS version changes.
async function drain(vm: QuickJSAsyncContext) {
  const rt = vm.runtime['rt'].value;
  const memory = vm.getMemory(rt);
  // Force cwrap through Asyncify even though every argument is numeric.
  const run = memory.module.cwrap('QTS_ExecutePendingJob', 'number',
    ['number', 'number', 'number'], { async: true }) as QuickJSAsyncFFI['QTS_ExecutePendingJob_MaybeAsync'];
  while (vm.runtime.hasPendingJob()) {
    const owner = memory.newMutablePointerArray(1);
    try {
      const ptr = await run(rt, 1, owner.value.ptr as JSContextPointerPointer);
      const value = memory.heapValueHandle(ptr);
      try {
        if (vm.typeof(value) !== 'number') throw new Error(vm.getString(value));
      } finally { value.dispose(); }
    } finally { owner.dispose(); }
  }
}

// Asyncify keeps the guest stack intact even inside synchronous functions.
// Only the isolated guest compiles source. Host callbacks accept strings only.
export async function liveScript(job: Job, pause: Pause, ask?: Ask): Promise<Result> {
  const plan = planRun(job.project!);
  const paths = [plan.entry, ...plan.modules].map(file => file.name);
  function instrument(file: ProjectFile, index: number): ProjectFile {
    if (file.language === 'json') return file;
    // Strip types before adding reads of imports. A type-only usage would
    // otherwise turn into a live import of a symbol that does not exist.
    const js: ProjectFile = { ...file, source: script(file), language: 'javascript' };
    return { ...js, source: traceScript(js, index, job.priority, undefined, job.exceptions) };
  }
  if (!job.config) {
    plan.entry = instrument(plan.entry, 0);
    plan.modules = plan.modules.map((file, i) => instrument(file, i + 1));
  }
  const runtime = await newQuickJSAsyncWASMModuleFromVariant(newVariant({
    type: 'async', importFFI: async () => QuickJSAsyncFFI, importModuleLoader: async () => loader,
  }, { wasmModule: job.module }));
  const vm = runtime.newContext();
  vm.runtime.setMemoryLimit(32 * 1024 * 1024);
  const buffer = new Uint8Array(maxOutput);
  let length = 0;
  let overflow = false;
  const output = () => new TextDecoder().decode(buffer.subarray(0, length));
  try {
    const print = vm.newFunction('print', line => {
      if (overflow || vm.typeof(line) !== 'string') return;
      const value = vm.getString(line).slice(0, maxOutput + 1) + '\n';
      const { read, written } = new TextEncoder().encodeInto(value, buffer.subarray(length));
      length += written;
      overflow = read !== value.length;
    });
    vm.setProp(vm.global, '__output', print);
    print.dispose();
    if (job.config) {
      if (!validInput(job.config)) throw new Error('Invalid run input');
      const { args, stdin } = job.config;
      const lines = stdin ? stdin.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n') : [];
      let eof = false;
      const read = vm.newAsyncifiedFunction('readline', async prompt => {
        const label = prompt && vm.typeof(prompt) === 'string' ? vm.getString(prompt).slice(0, 512) : '';
        const value = lines.length ? lines.shift()! : ask && !eof ? await ask(output(), label) : null;
        if (value === null) eof = true;
        return value === null ? vm.null : vm.newString(value);
      });
      vm.setProp(vm.global, 'readline', read);
      vm.setProp(vm.global, 'prompt', read);
      read.dispose();
      const values = vm.newArray();
      args.forEach((value, i) => {
        const arg = vm.newString(value);
        vm.setProp(values, i, arg);
        arg.dispose();
      });
      vm.setProp(vm.global, 'scriptArgs', values);
      values.dispose();
      vm.unwrapResult(vm.evalCode(guestConsole, '<omi:console>')).dispose();
    } else {
      const hook = vm.newAsyncifiedFunction('pause', async row => {
        if (vm.typeof(row) === 'string') await pause(vm.getString(row).slice(0, rowLimit + 1));
      });
      vm.setProp(vm.global, '__pause', hook);
      hook.dispose();
      vm.unwrapResult(vm.evalCode(guestConsole + liveJS(paths), '<omi:debug>')).dispose();
    }
    if (plan.commonJS) {
      const factories = vm.newObject();
      try {
        for (const file of [...plan.modules, plan.entry]) {
          const factory = vm.unwrapResult(vm.evalCode('(function(module,exports,require){' + script(file, true) + '\n})', file.name));
          vm.setProp(factories, file.name, factory);
          factory.dispose();
        }
        vm.setProp(vm.global, '__factories', factories);
      } finally { factories.dispose(); }
    } else {
      const modules = moduleLoader(plan);
      vm.runtime.setModuleLoader(modules.load, modules.normalize);
    }
    const result = vm.unwrapResult(await vm.evalCodeAsync(plan.commonJS ? commonLoader(plan) : script(plan.entry),
      plan.commonJS ? '<omi:loader>' : plan.entry.name, { type: plan.commonJS ? 'global' : 'module' }));
    try {
      await drain(vm);
      const state = vm.getPromiseState(result);
      if (state.type === 'rejected') {
        try { throw new Error(vm.getString(state.error)); } finally { state.error.dispose(); }
      }
      if (state.type === 'pending') throw new Error('Pending module promise');
      if (state.value !== result) state.value.dispose();
    } finally { result.dispose(); }
    return { status: overflow ? 'overflow' : 'done', output: output() };
  } catch (error) {
    return { status: 'failed', output: (output() + String(error)).slice(0, maxOutput) };
  } finally { vm.dispose(); }
}
