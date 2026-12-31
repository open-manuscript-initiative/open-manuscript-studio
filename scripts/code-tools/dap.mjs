// Runs only in the disposable guest. The caller serializes UI requests.
// A stop number scopes all frame indexes and variable handles to one pause.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { frames } from './lsp.mjs';

const positive = n => Number.isSafeInteger(n) && n > 0;
const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';

export function pythonSession(files, root, launch = spawn) {
  const paths = new Map(files.map(f => [join(root, f.name), f]));
  const child = launch('python3', ['-I', '-m', 'debugpy.adapter'], { cwd: root, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map(), handles = new Set();
  const initialized = Promise.withResolvers();
  let seq = 0, epoch = 0, thread, stack, selected = 0, reference = 0;
  let closed = false, ended = false, exitCode, reason = '', output = '', truncated = false;
  let installed = [], scopes = [], variables = [];
  function close() {
    if (closed) return;
    closed = true;
    initialized.reject(Error('Adapter stopped'));
    for (const p of pending.values()) p.reject(Error('Adapter stopped'));
    pending.clear();
    child.kill('SIGKILL');
  }
  void initialized.promise.catch(() => {});
  function invalidate() {
    thread = stack = undefined;
    selected = reference = 0;
    scopes = [];
    variables = [];
    handles.clear();
  }
  const receive = frames(message => {
    if (message.type === 'response') {
      const p = pending.get(message.request_seq);
      if (!p || p.command !== message.command) return close();
      pending.delete(message.request_seq);
      if (message.success === true) p.resolve(message.body ?? {});
      else p.reject(Error('DAP request failed'));
    } else if (message.type === 'event') {
      const body = message.body ?? {};
      switch (message.event) {
        case 'initialized': initialized.resolve(); break;
        case 'stopped':
          if (!positive(body.threadId)) return close();
          invalidate();
          thread = body.threadId;
          epoch++;
          reason = text(body.reason, 64);
          break;
        case 'exited':
          if (Number.isSafeInteger(body.exitCode)) exitCode = body.exitCode;
          ended = true;
          break;
        case 'terminated': ended = true; break;
        case 'output':
          if (['stdout', 'stderr'].includes(body.category) && typeof body.output === 'string') {
            output += body.output;
            if (output.length > 16384) { truncated = true; output = output.slice(-16384); }
          }
          break;
      }
    } else close(); // Includes runInTerminal and all other reverse requests.
  });
  child.stdout.on('data', chunk => { try { receive(chunk); } catch { close(); } });
  for (const emitter of [child, child.stdout, child.stdin]) emitter.on('error', close);
  child.on('close', close);
  function request(command, args) {
    if (closed) return Promise.reject(Error('Adapter stopped'));
    const id = ++seq;
    const body = JSON.stringify({ seq: id, type: 'request', command, arguments: args });
    return new Promise((resolve, reject) => {
      pending.set(id, { command, resolve, reject });
      child.stdin.write('Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
    });
  }
  async function setStops(points) {
    // setBreakpoints replaces the entire list per file, including removals.
    const next = [];
    for (const file of new Set([...installed, ...points].map(p => p.file))) {
      const path = join(root, file);
      const source = paths.get(path);
      if (!source || file !== source.name || !/\.pyw?$/i.test(file)) throw Error('Invalid source');
      const lines = source.source.split('\n').length;
      const breakpoints = points.filter(p => p.file === file).map(({ line }) => {
        if (!positive(line) || line > lines) throw Error('Invalid line');
        return { line };
      });
      const result = await request('setBreakpoints', { source: { path }, breakpoints });
      breakpoints.forEach(({ line }, i) => {
        const b = result.breakpoints?.[i];
        next.push({ file, line, verified: b?.verified === true, actual: positive(b?.line) && b.line <= lines ? b.line : line });
      });
    }
    installed = next;
  }
  async function start(points) {
    await request('initialize', { adapterID: 'debugpy', linesStartAt1: true, columnsStartAt1: true,
      pathFormat: 'path', supportsRunInTerminalRequest: false, supportsVariableType: true });
    const launched = request('launch', { program: join(root, files[0].name), cwd: root, console: 'internalConsole',
      justMyCode: true, subProcess: false, redirectOutput: true, stopOnEntry: !points.length });
    void launched.catch(close);
    await initialized.promise;
    await setStops(points);
    await request('configurationDone', {});
    await launched;
    return snapshot();
  }
  function handle(id) {
    if (!positive(id) || handles.size >= 4096 && !handles.has(id)) return 0;
    handles.add(id);
    return id;
  }
  async function inspect(id) {
    if (!handles.has(id)) throw Error('Unknown reference');
    const data = await request('variables', { variablesReference: id, start: 0, count: 65 });
    reference = id;
    variables = (data.variables ?? []).slice(0, 64).map(v => ({
      name: text(v.name, 128), value: text(v.value, 512), type: text(v.type, 64), ref: handle(v.variablesReference),
    }));
    truncated = truncated || data.variables?.length > 64;
  }
  async function select(index) {
    if (!Number.isInteger(index) || !stack[index]) throw Error('Unknown frame');
    selected = index;
    handles.clear();
    reference = 0;
    variables = [];
    const data = await request('scopes', { frameId: stack[index].id });
    scopes = (data.scopes ?? []).slice(0, 8).map(s => ({
      name: text(s.name, 128), ref: handle(s.variablesReference), local: s.presentationHint === 'locals' || s.name === 'Locals',
    })).filter(s => s.ref);
    const local = scopes.find(s => s.local);
    if (local) await inspect(local.ref);
  }
  async function snapshot() {
    if (closed && !ended) throw Error('Adapter stopped');
    if (!ended && thread && !stack) {
      const before = epoch;
      const data = await request('stackTrace', { threadId: thread, startFrame: 0, levels: 64 });
      stack = (data.stackFrames ?? []).slice(0, 64).flatMap(f => {
        const file = paths.get(f.source?.path);
        if (!file || !positive(f.line) || f.line > file.source.split('\n').length || !Number.isSafeInteger(f.id)) return [];
        return [{ id: f.id, file: file.name, line: f.line, name: text(f.name, 128) }];
      });
      if (stack.length) await select(0);
      if (epoch !== before) throw Error('Stop changed');
    }
    const result = { status: ended ? 'closed' : thread ? 'stopped' : 'running', stop: epoch,
      output, truncated, breakpoints: installed, exitCode };
    output = '';
    truncated = false;
    if (ended || !thread) return result;
    return { ...result, reason, frames: stack.map(({ file, line, name }) => ({ file, line, name })),
      selected, scopes, reference, variables };
  }
  async function command({ op, stop, index, ref, points }) {
    if (ended || op === 'poll') return snapshot();
    if (op === 'breakpoints') await setStops(points);
    else if (op === 'pause') {
      if (!thread) {
        const { threads } = await request('threads', {});
        const id = threads?.[0]?.id;
        if (!thread && !ended && positive(id)) await request('pause', { threadId: id });
      }
    } else {
      if (!thread || epoch !== stop) throw Error('Stale stop');
      if (op === 'frame') await select(index);
      else if (op === 'variables') await inspect(ref);
      else if (['continue', 'next', 'stepIn', 'stepOut'].includes(op)) {
        const threadId = thread;
        // A fast stop may arrive before the response to the resume request.
        invalidate();
        await request(op, { threadId });
      } else throw Error('Unsupported request');
    }
    return snapshot();
  }
  return { start, command, close, disconnect: () => request('disconnect', { terminateDebuggee: true }) };
}

// Compatibility for the original bounded, one-shot workspace API.
export async function debugPython(job, root, launch = spawn) {
  const { files, line, steps } = job;
  if (job.language !== 'python' || !/\.pyw?$/i.test(files[0].name) || !positive(line) ||
      line > files[0].source.split('\n').length || !Number.isSafeInteger(steps) || steps < 0 || steps > 5)
    return { status: 'failed', output: 'Invalid Python breakpoint or step count' };
  const session = pythonSession(files, root, launch);
  const timer = setTimeout(session.close, 25000);
  try {
    let state = await session.start([{ file: files[0].name, line }]);
    const snapshots = [];
    for (;;) {
      while (state.status === 'running') {
        await delay(25);
        state = await session.command({ op: 'poll' });
      }
      if (!state.frames?.length || !state.breakpoints[0].verified) throw Error('Missing stop');
      snapshots.push({ frames: state.frames, locals: state.variables.slice(0, 32).map(({ name, value }) => ({ name, value })) });
      if (snapshots.length > steps) break;
      state = await session.command({ op: 'next', stop: state.stop });
    }
    await session.disconnect();
    return { status: 'done', output: JSON.stringify(snapshots, null, 2).slice(0, 65536) };
  } catch {
    return { status: 'failed', output: 'DAP session did not reach all requested stops' };
  } finally { clearTimeout(timer); session.close(); }
}
