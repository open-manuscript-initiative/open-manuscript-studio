import { debugFile } from './debug-modes.mjs';
import { randomBytes } from 'node:crypto';
import { validate } from './validate.mjs';

function checkedPoints(points, lines) {
  if (!Array.isArray(points) || points.length > 128) throw Error('Invalid breakpoints');
  const seen = new Set();
  return points.map(({ file, line }) => {
    const key = file + ':' + line;
    if (!lines.has(file) || !Number.isSafeInteger(line) || line < 1 || line > lines.get(file) || seen.has(key))
      throw Error('Invalid breakpoint');
    seen.add(key);
    return { file, line };
  });
}

// Never forward a raw DAP request, source update or launch option.
function instruction({ op, stop, index, ref, points }, lines) {
  if (op === 'poll' || op === 'pause') return { op };
  if (op === 'breakpoints') return { op, points: checkedPoints(points, lines) };
  if (Number.isSafeInteger(stop) && stop > 0) {
    if (['continue', 'next', 'stepIn', 'stepOut'].includes(op)) return { op, stop };
    if (op === 'frame' && Number.isInteger(index) && index >= 0 && index < 64) return { op, stop, index };
    if (op === 'variables' && Number.isSafeInteger(ref) && ref > 0) return { op, stop, ref };
  }
  throw Error('Unsupported debugger operation');
}

export function debuggers(launch, daemon, dockerArgs) {
  const sessions = new Map();
  function open(job, imageId, signal) {
    validate(job);
    if (sessions.size >= 2 || !debugFile(job.language, job.files[0].name, true)) throw Error('Cannot open debugger');
    const files = job.files.map(({ name, source }) => ({ name, source }));
    const lines = new Map(files.filter(f => debugFile(job.language, f.name)).map(f => [f.name, f.source.split('\n').length]));
    const points = checkedPoints(job.points, lines);
    const session = randomBytes(32).toString('hex');
    const name = 'omi-dap-' + randomBytes(16).toString('hex');
    const local = daemon();
    const args = dockerArgs(name, imageId);
    // As in project-lsp/observe.mjs, optimizing these Tree-sitter grammars can
    // exhaust 1 GiB after parsing. Limit only the guest Node process, not the debuggee.
    const nodeArgs = job.language === 'julia' || job.language === 'powershell' ? ['--liftoff-only'] : [];
    const child = launch('docker', [...local, ...args.slice(0, -1), '--entrypoint', 'node', imageId,
      ...nodeArgs, '/opt/omi/dap-guest.mjs'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const born = Date.now();
    let seen = born, active = born, sequence = 0, pending, buffer = Buffer.alloc(0);
    const watchdog = setInterval(() => {
      const now = Date.now();
      if (now - seen >= 90000 || now - active >= 1200000 || now - born >= 14400000) stop();
    }, 5000).unref();

    function stop() {
      if (!sessions.delete(session)) return;
      clearInterval(watchdog);
      pending?.reject(Error('Debugger unavailable'));
      child.stdin.destroy();
      child.kill('SIGKILL');
      const cleanup = launch('docker', [...local, 'rm', '-f', name], { stdio: 'ignore', timeout: 5000, windowsHide: true });
      cleanup.on('error', () => {});
    }
    child.on('close', stop);
    for (const emitter of [child, child.stdin, child.stdout]) emitter.on('error', stop);
    child.stdout.on('data', chunk => {
      if (!pending || buffer.length + chunk.length > 500 * 1024) return stop();
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf(10);
      if (end < 0) return;
      if (end !== buffer.length - 1) return stop();
      try {
        const state = JSON.parse(buffer.toString('utf8', 0, end));
        if (!['running', 'stopped', 'closed'].includes(state.status)) return stop();
        buffer = Buffer.alloc(0);
        const reply = pending;
        pending = undefined;
        reply.resolve({ state, session, sequence: sequence++ });
        if (state.status === 'closed') stop();
      } catch { stop(); }
    });
    async function exchange(message, signal) {
      seen = Date.now();
      if (message.op !== 'poll') active = seen;
      const reply = pending = Promise.withResolvers();
      const timer = setTimeout(stop, 25000);
      signal.addEventListener('abort', stop, { once: true });
      try {
        child.stdin.write(JSON.stringify(message) + '\n');
        return await reply.promise;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
      }
    }
    function sync(job, signal) {
      if (pending || job.sequence !== sequence) throw Error('Invalid debugger sequence');
      return exchange(instruction(job, lines), signal);
    }
    sessions.set(session, { sync, stop });
    return exchange({ files, points, ...(job.language !== 'python' && { language: job.language }) }, signal);
  }
  return {
    async request(job, imageId, signal) {
      signal.throwIfAborted();
      if (job.imageId !== imageId) throw Error('Image changed');
      if (job.operation === 'open') return open(job, imageId, signal);
      const entry = sessions.get(job.session);
      if (job.operation === 'close') {
        entry?.stop();
        return { status: 'closed' };
      }
      if (!entry || job.operation !== 'sync') throw Error('Unknown debugger');
      return entry.sync(job, signal);
    },
    close() { for (const entry of sessions.values()) entry.stop(); },
  };
}
