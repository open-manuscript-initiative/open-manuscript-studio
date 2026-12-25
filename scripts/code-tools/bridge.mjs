// Explicitly started, loopback-only broker. No host paths, tool commands,
// Docker options or registry references are accepted from the editor.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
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

export function dockerArgs(name) {
  return ['run', '--rm', '--init', '--pull=never', '--name', name, '--network=none', '--read-only',
    '--log-driver=none', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128',
    '--user=10001:10001', '--cpus=2', '--memory=1g', '--memory-swap=1g',
    '--tmpfs=/work:rw,exec,nosuid,nodev,size=128m,mode=1777',
    '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777', '--interactive', image];
}

export async function container(body, signal, launch = spawn) {
  const name = 'omi-job-' + randomBytes(16).toString('hex');
  const daemon = localDaemon();
  signal.throwIfAborted();
  const child = launch('docker', [...daemon, ...dockerArgs(name)], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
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
        try { return resolve(JSON.parse(Buffer.concat(chunks).toString())); } catch { /* malformed guest */ }
      }
      resolve({ status: 'unavailable' });
    });
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size <= 512 * 1024) chunks.push(chunk);
      else if (size - chunk.length <= 512 * 1024) stop();
    });
    child.stdin.on('error', () => {});
    child.stdin.end(body);
  });
  return result;
}

export function broker(origin, key, execute = container) {
  if (!/^(?:https:\/\/[\w.-]+(?::\d+)?|http:\/\/(?:localhost|127\.0\.0\.1|tauri\.localhost)(?::\d+)?|tauri:\/\/localhost)$/.test(origin)) {
    throw Error('Provide exactly one Studio origin without a trailing slash');
  }
  let pending = 0;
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
    if (pending >= 2) return reject(429);
    pending++;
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
      if (!['probe', 'run', 'inspect', 'complete', 'references', 'rename', 'observe'].includes(job?.action)) return reject(400);
      const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(['run', 'observe'].includes(job.action) ? 30000 : 45000)]);
      const result = await execute(body, signal);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result));
    } catch { if (!res.destroyed) reject(400); }
    finally { pending--; }
  });
  server.maxConnections = 12;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = process.argv[2] || 'https://studio.openmanuscript.org';
  const key = randomBytes(32).toString('hex');
  localDaemon();
  broker(origin, key).listen(port, host, () => {
    console.log('OMI Code Tools · ' + origin + '\nPairing key (this session only)\n' + key + '\nCtrl+C to stop');
  });
}
