import { sourceSession } from './source-debug.mjs';
// Fixed Docker entry point. The first line is the only project transfer.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { pythonSession } from './dap.mjs';
import { validate } from './validate.mjs';

const root = process.cwd();
let session;
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
function stop() {
  session?.close();
  input.close();
  process.stdin.destroy();
}
process.stdin.on('end', stop);
setTimeout(stop, 14400000).unref();
try {
  for await (const line of input) {
    const job = JSON.parse(line);
    let result;
    if (!session) {
      validate(job);
      for (const { name, source } of job.files) {
        const path = join(root, name);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, source, { flag: 'wx' });
      }
      session = job.language ? sourceSession(job, root) : pythonSession(job.files, root);
      result = await session.start(job.points);
    } else result = await session.command(job);
    process.stdout.write(JSON.stringify(result) + '\n');
    if (result.status === 'closed') break;
  }
} finally { stop(); }
