import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPdfWorkerServer } from '../../../server/src/workers/pdfWorkerServer.ts';
import { decodeEpubCheckInput, validateEpubForPublication } from '../../../server/src/services/epubCheckGate.ts';
import { executeWorkstationEpubCheck } from '../../../server/src/services/epubCheckExecutor.ts';

const proof = JSON.parse(await readFile(process.argv[2]!, 'utf8'));
const bytes = decodeEpubCheckInput(proof.artifactBase64, proof.build.output.digest.value);
const dir = await mkdtemp(join(tmpdir(), 'omi-journal-'));
const socket = join(dir, 'worker.sock');
const worker = createPdfWorkerServer();
try {
  await new Promise<void>((resolve, reject) => { worker.once('error', reject).listen(socket, resolve); });
  process.env.PDF_WORKER_SOCKET = socket;
  const receipt = await validateEpubForPublication(bytes, 'journal-acceptance');
  assert.equal(receipt.valid, true);
  assert.equal(receipt.sha256, proof.build.output.digest.value);
  const damaged = Buffer.from(bytes);
  const offset = damaged.indexOf('application/epub+zip');
  assert.ok(offset > 0);
  damaged[offset] = 0x7a;
  const rejected = await validateEpubForPublication(damaged, 'journal-acceptance');
  assert.equal(rejected.valid, false);
  assert.ok(rejected.codes.length > 0);
  console.log('Isolated EPUBCheck', receipt.version, 'accepted', receipt.sha256, 'and rejected the damaged rendition', rejected.codes);
  // Exercise the workstation path against the same pinned distribution and
  // exact bytes, without invoking the publication worker socket.
  process.env.EPUBCHECK_JAR = '/opt/epubcheck/epubcheck.jar';
  const local = JSON.parse((await executeWorkstationEpubCheck(bytes)).toString('utf8'));
  assert.deepEqual(local, receipt);
  const localRejected = JSON.parse((await executeWorkstationEpubCheck(damaged)).toString('utf8'));
  assert.deepEqual(localRejected, rejected);
  console.log('Local EPUBCheck accepted the identical journal artifact and rejected its damaged copy.');
} finally {
  await new Promise<void>(resolve => { worker.close(() => resolve()); });
  await rm(dir, { recursive: true, force: true });
}
