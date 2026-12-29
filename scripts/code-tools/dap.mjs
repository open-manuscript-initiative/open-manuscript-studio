// A bounded, real Debug Adapter Protocol client for debugpy. The adapter and
// debuggee live in the same disposable guest. No attach, eval or host paths.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { frames } from './lsp.mjs';

export async function debugPython(job, root, launch = spawn) {
  const file = job.files[0];
  const line = job.line, steps = job.steps;
  if (job.language !== 'python' || !/\.py$/i.test(file.name) || !Number.isSafeInteger(line) ||
      line < 1 || line > file.source.split('\n').length || !Number.isSafeInteger(steps) || steps < 0 || steps > 5)
    return { status: 'failed', output: 'Invalid Python breakpoint or step count' };
  const child = launch('python3', ['-m', 'debugpy.adapter'], { cwd: root, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map(), events = [];
  let seq = 0, closed = false, notify;
  const stop = () => {
    if (closed) return;
    closed = true;
    for (const p of pending.values()) p.reject(Error('Adapter stopped'));
    pending.clear();
    notify?.();
    child.kill('SIGKILL');
  };
  const receive = frames(message => {
    if (message.type === 'response') {
      const p = pending.get(message.request_seq);
      pending.delete(message.request_seq);
      if (p) {
        if (message.success) p.resolve(message.body ?? {});
        else p.reject(Error('DAP request failed'));
      }
    } else if (message.type === 'event') {
      if (events.length >= 256) return stop();
      // Output and telemetry are not used; expose only selected-file frames.
      if (['initialized', 'stopped', 'terminated', 'exited'].includes(message.event)) {
        events.push(message);
        notify?.();
      }
    } else if (message.type === 'request') stop(); // no reverse terminal requests
  });
  child.stdout.on('data', chunk => { try { receive(chunk); } catch { stop(); } });
  child.on('error', stop);
  child.on('exit', stop);
  child.stdin.on('error', stop);
  const timer = setTimeout(stop, 25000);
  function request(command, args) {
    if (closed) return Promise.reject(Error('Adapter stopped'));
    const id = ++seq;
    const body = JSON.stringify({ seq: id, type: 'request', command, arguments: args });
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.stdin.write('Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
    });
  }
  async function event(name) {
    while (!closed) {
      const i = events.findIndex(e => e.event === name || e.event === 'terminated' || e.event === 'exited');
      if (i !== -1) {
        const [e] = events.splice(i, 1);
        if (e.event !== name) throw Error('Program ended before requested stop');
        return e.body ?? {};
      }
      await new Promise(resolve => { notify = resolve; });
    }
    throw Error('Adapter stopped');
  }
  try {
    await request('initialize', { adapterID: 'debugpy', linesStartAt1: true, columnsStartAt1: true,
      pathFormat: 'path', supportsRunInTerminalRequest: false });
    // debugpy answers launch only after configurationDone.
    const launched = request('launch', { program: join(root, file.name), cwd: root, console: 'internalConsole',
      justMyCode: true, subProcess: false, redirectOutput: true });
    // Observe rejection even if initialization or breakpoint setup fails first.
    void launched.catch(() => {});
    await event('initialized');
    const b = await request('setBreakpoints', { source: { path: join(root, file.name) }, breakpoints: [{ line }] });
    if (!b.breakpoints?.[0]?.verified) throw Error('Unverified breakpoint');
    await request('configurationDone', {});
    await launched;
    const snapshots = [];
    for (let i = 0; i <= steps; i++) {
      const { threadId } = await event('stopped');
      if (!Number.isSafeInteger(threadId)) throw Error('Invalid thread');
      const stack = await request('stackTrace', { threadId, startFrame: 0, levels: 16 });
      const selected = (stack.stackFrames ?? []).filter(f => job.files.some(s => join(root, s.name) === f.source?.path));
      if (!selected.length) throw Error('No selected source at stop');
      const frame = selected[0];
      const scopes = await request('scopes', { frameId: frame.id });
      const locals = (scopes.scopes ?? []).find(s => s.presentationHint === 'locals' || s.name === 'Locals');
      const data = locals ? await request('variables', { variablesReference: locals.variablesReference, start: 0, count: 32 }) : {};
      snapshots.push({ frames: selected.map(f => ({ file: job.files.find(s => join(root, s.name) === f.source.path).name,
        line: f.line, name: String(f.name).slice(0, 128) })),
        locals: (data.variables ?? []).slice(0, 32).map(v => ({ name: String(v.name).slice(0, 128), value: String(v.value).slice(0, 512) })) });
      if (i < steps) await request('next', { threadId });
    }
    await request('disconnect', { terminateDebuggee: true });
    return { status: 'done', output: JSON.stringify(snapshots, null, 2).slice(0, 65536) };
  } catch {
    return { status: 'failed', output: 'DAP session did not reach all requested stops' };
  } finally { clearTimeout(timer); stop(); }
}
