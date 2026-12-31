import { validate } from './validate.mjs';

// A separate pipe keeps shell escape sequences and file transfers independent.
// The session supplies the container name. No browser path reaches docker argv.
export function transfer(launch, local, name, { op, name: path, expected, source, names }, signal) {
  let message = { op };
  if (op === 'versions') {
    if (!Array.isArray(names) || !names.length || names.length > 256) throw Error('Invalid watch list');
    validate({ files: names.map(name => ({ name, source: '' })) });
    if (new Set(names.map(name => name.normalize())).size !== names.length) throw Error('Ambiguous watch list');
    message.names = names;
  } else if (op !== 'list') {
    if (op !== 'read' && op !== 'write') throw Error('Unsupported file transfer');
    validate({ files: [{ name: path, source: op === 'write' ? source : '' }] });
    message.name = path;
    if (op === 'write') {
      if (expected !== null && (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected))) throw Error('Missing digest');
      Object.assign(message, { expected, source });
    }
  }
  return new Promise((resolve, reject) => {
    const child = launch('docker', [...local, 'exec', '--interactive', '--user=10001:10001', '--workdir=/work',
      name, 'python3', '-I', '-B', '/opt/omi/terminal-files.py'],
    { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, signal, timeout: 10000, killSignal: 'SIGKILL' });
    let buffer = Buffer.alloc(0);
    function fail() {
      child.kill('SIGKILL');
      reject(Error('File transfer unavailable'));
    }
    for (const stream of [child, child.stdin, child.stdout]) stream.on('error', fail);
    child.stdout.on('data', chunk => {
      if (buffer.length + chunk.length > 480 * 1024) return fail();
      buffer = Buffer.concat([buffer, chunk]);
    });
    child.on('close', code => {
      if (code !== 0 || signal.aborted) return fail();
      try {
        const reply = JSON.parse(buffer.toString());
        if (!['ok', 'blocked', 'conflict'].includes(reply.status)) return fail();
        resolve(reply);
      } catch { fail(); }
    });
    child.stdin.end(JSON.stringify(message));
  });
}
