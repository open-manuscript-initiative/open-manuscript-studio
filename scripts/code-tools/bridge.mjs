import { debugModes } from './debug-modes.mjs';
import { debuggers } from './dap-broker.mjs';
import { terminals } from './terminal.mjs';
import { privateLatexSource } from './privateArchive.mjs';
// Explicitly started, loopback-only broker. No host paths, tool commands,
// Docker options or registry references are accepted from the editor.
import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

export const port = 39761;
const host = '127.0.0.1';
const maxBody = 6 * 1024 * 1024;
const image = 'omi-code-tools:1';

function localDaemon() {
  const socket = process.env.DOCKER_HOST || (process.platform === 'win32'
    ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock');
  if (!socket.startsWith('unix:///') && socket !== 'npipe:////./pipe/docker_engine') throw Error('A local Docker socket is required');
  return ['--host', socket];
}

const validImage = id => typeof id === 'string' && /^sha256:[a-f0-9]{64}$/.test(id);

// Resolve the operator's fixed local tag without pulling. The Docker image
// configuration ID identifies the actual immutable local image, not its tag.
export async function resolveImage(signal) {
  const { stdout } = await promisify(execFile)('docker', [...localDaemon(), 'image', 'inspect', '--format', '{{.Id}}', image],
    { encoding: 'utf8', maxBuffer: 1024, timeout: 5000, signal, windowsHide: true });
  const id = stdout.trim();
  if (!validImage(id)) throw Error('Invalid local image identity');
  return id;
}

export function dockerArgs(name, imageId) {
  if (!validImage(imageId)) throw Error('An immutable local image ID is required');
  return ['run', '--rm', '--init', '--pull=never', '--name', name, '--network=none', '--read-only',
    '--log-driver=none', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128',
    '--user=10001:10001', '--cpus=2', '--memory=1g', '--memory-swap=1g',
    '--tmpfs=/work:rw,exec,nosuid,nodev,size=128m,mode=1777',
    '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777', '--interactive', imageId];
}

export async function container(body, signal, launch = spawn, imageId) {
  const name = 'omi-job-' + randomBytes(16).toString('hex');
  const daemon = localDaemon();
  signal.throwIfAborted();
  if (imageId === undefined) imageId = await resolveImage(signal);
  signal.throwIfAborted();
  const budget = JSON.parse(body.toString()).action === 'latex' ? 9 * 1024 * 1024 : 512 * 1024;
  const child = launch('docker', [...daemon, ...dockerArgs(name, imageId)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const result = await new Promise(resolve => {
    let size = 0;
    const chunks = [];
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      child.kill('SIGKILL');
      const cleanup = launch('docker', [...daemon, 'rm', '-f', name], { stdio: 'ignore', timeout: 5000, windowsHide: true });
      cleanup.on('error', () => {});
      resolve({ status: signal.aborted ? 'timeout' : 'overflow' });
    };
    signal.addEventListener('abort', stop, { once: true });
    child.on('error', () => resolve({ status: 'unavailable' }));
    child.on('close', code => {
      signal.removeEventListener('abort', stop);
      if (code === 0) {
        try {
          const reply = JSON.parse(Buffer.concat(chunks).toString());
          if (reply && typeof reply === 'object' && !Array.isArray(reply)) {
            // The guest cannot supply or override the host's image identity.
            return resolve({ ...reply, imageId });
          }
        } catch { /* malformed guest */ }
      }
      resolve({ status: 'unavailable' });
    });
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size <= budget) chunks.push(chunk);
      else if (size - chunk.length <= budget) stop();
    });
    child.stdin.on('error', () => {});
    child.stdin.end(body);
  });
  return result;
}

export function localRunner(resolve = resolveImage, launch = spawn) {
  // One image per bridge session, including concurrent probes. A rebuilt tag
  // takes effect only after restarting and pairing again. If the original
  // image is removed Docker fails closed; no fallback to the mutable tag.
  let pinned;
  const debug = debuggers(launch, localDaemon, dockerArgs);
  const shell = terminals(launch, localDaemon, dockerArgs);
  const run = async (body, signal) => {
    pinned ??= resolve(AbortSignal.timeout(5000)).catch(error => {
      pinned = undefined;
      throw error;
    });
    const imageId = await pinned;
    const job = JSON.parse(body.toString());
    if (job.action === 'dap') return { ...await debug.request(job, imageId, signal), imageId };
    if (job.action === 'pty') return { ...await shell.request(job, imageId, signal), imageId };
    const result = await container(body, signal, launch, imageId);
    if (job.action === 'probe' && result.terminalAdapter === 1) result.interactiveTerminal = true;
    if (job.action === 'probe' && result.fileAdapter === 1) {
      result.terminalFiles = true;
      if (result.fileWatchAdapter === 1) result.terminalWatch = true;
    }
    if (job.action === 'probe' && result.sourceDebugAdapter === 1) result.interactiveLanguages = debugModes.filter(id => id !== 'python');
    if (job.action === 'probe' && result.pythonAdapter === 1) result.interactivePython = true;
    return result;
  };
  run.close = () => { shell.close(); debug.close(); };
  return run;
}

export function broker(origin, key, execute = localRunner(), transport = 'local') {
  if (!['local', 'ssh-tunnel'].includes(transport)) throw Error('Invalid transport');
  if (!/^(?:https:\/\/[\w.-]+(?::\d+)?|http:\/\/(?:localhost|127\.0\.0\.1|tauri\.localhost)(?::\d+)?|tauri:\/\/localhost)$/.test(origin)) {
    throw Error('Provide exactly one Studio origin without a trailing slash');
  }
  let pending = 0, interactiveRequests = 0;
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    const reject = code => { res.writeHead(code); res.end(); };
    if (req.headers.host !== host + ':' + server.address().port || req.headers.origin !== origin || req.url !== '/v1') return reject(403);
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return reject(204);
    if (req.method !== 'POST' || req.headers.authorization !== 'Bearer ' + key ||
        req.headers['content-type'] !== 'application/json') return reject(403);
    let slot;
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBody) return reject(413);
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      const job = JSON.parse(body.toString());
      if (!['probe', 'dap', 'pty', 'latex', 'run', 'inspect', 'complete', 'references', 'rename', 'observe', 'imports', 'packages', 'terminal', 'task', 'extension', 'notebook', 'debug', 'diagnose'].includes(job?.action)) return reject(400);
      if (transport === 'ssh-tunnel' && ['run', 'latex', 'pty', 'dap'].includes(job.action)) return reject(400);
      // Interactive sessions must not monopolize execution/LSP slots.
      if (job.action === 'pty' || job.action === 'dap') {
        if (interactiveRequests >= 4) return reject(429);
        interactiveRequests++;
        slot = 'pty';
      } else {
        if (pending >= 2) return reject(429);
        pending++;
        slot = 'job';
      }
      if (Array.isArray(job.files) && job.files.some(file => typeof file?.name === 'string' &&
          typeof file.source === 'string' && privateLatexSource(file.name, file.source))) return reject(400);
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(['run', 'observe', 'imports'].includes(job.action) ? 30000 : 45000)]);
      const result = await execute(body, signal);
      res.setHeader('Content-Type', 'application/json');
      if (job.action === 'probe' && transport === 'ssh-tunnel') {
        const remote = { ...result, transport };
        delete remote.interactiveTerminal;
        delete remote.terminalFiles;
        delete remote.fileAdapter;
        delete remote.terminalWatch;
        delete remote.fileWatchAdapter;
        delete remote.sourceDebugAdapter;
        delete remote.interactiveLanguages;
        delete remote.interactivePython;
        delete remote.pythonAdapter;
        res.end(JSON.stringify(remote));
      } else res.end(JSON.stringify(result));
    } catch { if (!res.destroyed) reject(400); }
    finally {
      if (slot === 'job') pending--;
      if (slot === 'pty') interactiveRequests--;
    }
  });
  server.on('close', () => execute.close?.());
  server.maxConnections = 12;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = process.argv[2] || 'https://studio.openmanuscript.org';
  const key = randomBytes(32).toString('hex');
  localDaemon();
  const transport = process.argv[3] === '--ssh-tunnel' ? 'ssh-tunnel' : 'local';
  if (process.argv[3] && process.argv[3] !== '--ssh-tunnel') throw Error('Unknown option');
  const server = broker(origin, key, undefined, transport);
  const shutdown = () => { server.close(); server.closeAllConnections(); };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  server.listen(port, host, () => {
    console.log('OMI Code Tools · ' + origin + '\nPairing key (this session only)\n' + key + '\nCtrl+C to stop');
  });
}
