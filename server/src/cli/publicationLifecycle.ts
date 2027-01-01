import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { identityPrisma } from '../lib/identityPrisma.js';
import { acknowledgeDeposit, checkPublications, registerTarget, targetSchema, unbindTarget } from '../signatures/publicationLifecycle.js';

async function json(path: string) {
  const info = await stat(path);
  if (!info.isFile() || info.size > 65536) throw Error();
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}
async function fileDigest(path: string) {
  const info = await stat(path);
  if (!info.isFile() || !info.size) throw Error();
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

const [command, file, pdf, html, extra] = process.argv.slice(2);
try {
  if (command === 'bind' && file && pdf && html && !extra) {
    const target = targetSchema.parse(await json(file));
    for (const [path, expected] of [[pdf, target.artifacts.pdf], [html, target.artifacts.html]] as const) {
      if (path === '-' ? expected !== undefined : await fileDigest(path) !== expected) throw Error();
    }
    await registerTarget(target);
    console.log('Publication bound.');
  } else if (command === 'unbind' && file && !pdf) {
    await unbindTarget(await json(file));
    console.log('Pending binding removed.');
  } else if (command === 'check' && !file) {
    const result = await checkPublications();
    console.log(JSON.stringify(result));
    if (result.failed) process.exitCode = 1;
  } else if (command === 'archive' && file && pdf && !html) {
    await acknowledgeDeposit(file, await json(pdf));
    console.log('Archive acknowledgment recorded.');
  } else {
    console.error('Use bind MANIFEST PDF|- HTML|-, unbind MANIFEST, check or archive SIGNATURE_ID ACK_JSON');
    process.exitCode = 2;
  }
} catch {
  console.error('Publication operation failed. Check the binding, file hashes and publication status.');
  process.exitCode = 1;
} finally {
  await Promise.all([prisma.$disconnect(), identityPrisma.$disconnect()]);
}
