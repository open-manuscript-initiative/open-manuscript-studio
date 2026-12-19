import { QuickJSAsyncFFI } from '@jitl/quickjs-wasmfile-release-asyncify/ffi';
import loader from '@jitl/quickjs-wasmfile-release-asyncify/emscripten-module';
import { newQuickJSAsyncWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';
import { guestConsole, type Pause } from './execute';
import { script, commonLoader, moduleLoader } from './guestModules';
import { scriptHook, traceScript } from './trace';
import { planRun } from './plan';
import { maxOutput, type Job, type Result } from './protocol';

// Asyncify keeps the guest stack intact even inside synchronous functions.
// Only the isolated guest compiles source. Host callbacks accept strings only.
export async function liveScript(job: Job, pause: Pause): Promise<Result> {
  const plan = planRun(job.project!);
  plan.entry = { ...plan.entry, source: traceScript(plan.entry) };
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
    const hook = vm.newAsyncifiedFunction('pause', async row => {
      if (vm.typeof(row) === 'string') await pause(vm.getString(row).slice(0, 512));
    });
    vm.setProp(vm.global, '__pause', hook);
    hook.dispose();
    vm.unwrapResult(vm.evalCode(guestConsole + scriptHook(true), 'debug.js')).dispose();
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
      plan.entry.name, { type: plan.commonJS ? 'global' : 'module' }));
    try {
      vm.unwrapResult(vm.runtime.executePendingJobs());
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
