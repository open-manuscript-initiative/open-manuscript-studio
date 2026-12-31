import { transfer } from './terminal-transfer.mjs';
import { randomBytes } from 'node:crypto';
import { validate } from './validate.mjs';

const marker = Buffer.from('OMI-PTY/1\n');
const validSize = ({ cols, rows }) => Number.isInteger(cols) && cols >= 2 && cols <= 500 &&
  Number.isInteger(rows) && rows >= 1 && rows <= 250;

// Each bridge owns its sessions. Only the Docker CLI sees the generated
// container name. Only the browser and the broker see the session token.
export function terminals(launch, daemon, dockerArgs) {
  const sessions = new Map();

  async function open(job, imageId, signal) {
    if (sessions.size >= 2 || !validSize(job)) throw Error('Cannot open terminal');
    validate(job);
    signal.throwIfAborted();
    const session = randomBytes(32).toString('hex');
    const name = 'omi-pty-' + randomBytes(16).toString('hex');
    const local = daemon();
    const args = dockerArgs(name, imageId);
    // Keep Docker's stdin/stdout as pipes. Only the guest owns a PTY.
    const child = launch('docker', [...local, ...args.slice(0, -1), '--entrypoint', 'python3',
      imageId, '-I', '-u', '/opt/omi/terminal.py'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const lifetime = new AbortController();
    const ready = Promise.withResolvers();
    let started = false, ended = false, sequence = 0, output = Buffer.alloc(0);
    let size = { cols: job.cols, rows: job.rows };
    const born = Date.now();
    let seen = born, typed = born;
    const watchdog = setInterval(() => {
      const now = Date.now();
      if (now - seen >= 90000 || now - typed >= 1200000 || now - born >= 14400000) stop();
    }, 5000).unref();

    function stop() {
      if (!sessions.delete(session)) return;
      lifetime.abort();
      clearInterval(watchdog);
      ready.reject(Error('Terminal unavailable'));
      if (ended) return;
      child.stdin.destroy();
      child.kill('SIGKILL');
      const cleanup = launch('docker', [...local, 'rm', '-f', name], { stdio: 'ignore', timeout: 5000, windowsHide: true });
      cleanup.on('error', () => {});
    }

    function sync(frame) {
      if (!started || frame.sequence !== sequence || !validSize(frame) ||
          typeof frame.data !== 'string' || frame.data.length > 21848 ||
          Buffer.byteLength(frame.data, 'base64') > 16384 || Buffer.from(frame.data, 'base64').toString('base64') !== frame.data) throw Error('Invalid terminal frame');
      const { data, cols, rows } = frame;
      seen = Date.now();
      if (data) typed = seen;
      if (!ended && (data || cols !== size.cols || rows !== size.rows)) {
        if (child.stdin.writableLength > 65536) {
          stop();
          throw Error('Terminal input overflow');
        }
        size = { cols, rows };
        child.stdin.write(JSON.stringify({ data, ...size }) + '\n');
      }
      const chunk = output.subarray(0, 32768);
      output = output.subarray(chunk.length);
      if (output.length < 65536) child.stdout.resume();
      const done = ended && !output.length;
      if (done) stop();
      return { session, sequence: sequence++, status: done ? 'closed' : 'running', data: chunk.toString('base64') };
    }

    let transferring = false;
    async function files(frame, abort) {
      if (!started || ended || transferring) throw Error('Terminal unavailable');
      transferring = true;
      // Background change checks must not extend an idle session.
      if (frame.op !== 'versions') seen = typed = Date.now();
      try {
        const reply = await transfer(launch, local, name, frame, AbortSignal.any([abort, lifetime.signal]));
        if (ended || lifetime.signal.aborted) throw Error('Closed terminal');
        return { session, reply };
      } finally { transferring = false; }
    }
    sessions.set(session, { sync, files, stop });
    child.on('error', stop);
    child.stdin.on('error', stop);
    child.stdout.on('error', stop);
    child.on('close', () => {
      ended = true;
      if (!started) stop();
    });
    child.stdout.on('data', chunk => {
      output = Buffer.concat([output, chunk]);
      if (!started && output.length >= marker.length) {
        if (!output.subarray(0, marker.length).equals(marker)) return stop();
        output = output.subarray(marker.length);
        started = true;
        ready.resolve({ status: 'running', session });
      }
      // Backpressure extends into the PTY; never discard half an ANSI sequence.
      if (output.length >= 131072) child.stdout.pause();
    });
    signal.addEventListener('abort', stop, { once: true });
    const startup = setTimeout(stop, 15000);
    try {
      const files = job.files.map(({ name, source }) => ({ name, source }));
      child.stdin.write(JSON.stringify({ files, cols: job.cols, rows: job.rows }) + '\n');
      return await ready.promise;
    } finally {
      clearTimeout(startup);
      signal.removeEventListener('abort', stop);
    }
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
      if (entry && job.operation === 'files') return entry.files(job, signal);
      if (!entry || job.operation !== 'sync') throw Error('Unknown terminal');
      return entry.sync(job);
    },
    close() { for (const entry of sessions.values()) entry.stop(); },
  };
}
