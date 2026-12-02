import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { matchesSerializedUtf8, fitsSerializedUtf8Limit } from '../src/services/nativeSaveUtf8.ts';
import { sha256Hex } from '../src/model/assets.ts';

const sizes = process.argv.slice(2).length ? process.argv.slice(2).map(Number) : [1, 16, 64];
if (sizes.some(n => !Number.isSafeInteger(n) || n < 1 || n > 128)) throw new Error('Use 1–128 MiB synthetic inputs');
const sample = async (operation: () => unknown | Promise<unknown>) => {
  globalThis.gc?.();
  const before = process.memoryUsage();
  const start = performance.now();
  const result = await operation();
  const after = process.memoryUsage();
  return { result, ms: Math.round((performance.now() - start) * 100) / 100,
    heapDelta: after.heapUsed - before.heapUsed, arrayBufferDelta: after.arrayBuffers - before.arrayBuffers };
};
const results = [];
for (const mib of sizes) {
  const serialized = 'Árvíztűrő 😀 synthetic manuscript. '.repeat(Math.ceil(mib * 1024 * 1024 / 43));
  const bytes = new TextEncoder().encode(serialized);
  const reference = createHash('sha256').update(bytes).digest('hex');
  const old = await sample(() => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) === serialized);
  const bounded = await sample(() => matchesSerializedUtf8(bytes, serialized));
  const digest = await sample(() => sha256Hex(bytes));
  assert.equal(old.result, true);
  assert.equal(bounded.result, true);
  assert.equal(digest.result, reference);
  assert.equal(fitsSerializedUtf8Limit(serialized, bytes.length), true);
  assert.equal(fitsSerializedUtf8Limit(serialized, bytes.length - 1), false);
  const { result: _old, ...fullDecode } = old;
  const { result: _bounded, ...chunkedDecode } = bounded;
  const { result: _digest, ...sha256 } = digest;
  results.push({ inputBytes: bytes.length, fullDecode, chunkedDecode, sha256 });
}
console.log(JSON.stringify({ scope: 'Synthetic CPU and sampled memory deltas; not peak memory or native IPC/disk throughput', results }, null, 2));
