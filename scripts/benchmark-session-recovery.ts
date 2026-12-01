import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { recoverySessionDigest, sessionStorageGeneration, decideOfficeRecovery, type OfficeRecoverySession } from '../src/services/officeImportRecovery.ts';

const args = process.argv.slice(2);
const sizes = args.length ? args.map(Number) : [320, 2000, 10000];
if (sizes.some(size => !Number.isSafeInteger(size) || size < 1 || size > 20000)) throw new Error('Use 1–20000 synthetic paragraphs');

const round = (value: number) => Math.round(value * 100) / 100;
function sample<T>(operation: () => T) {
  const before = process.memoryUsage();
  const start = performance.now();
  const value = operation();
  const wallMs = performance.now() - start;
  const after = process.memoryUsage();
  return { value, wallMs: round(wallMs), heapDeltaBytes: after.heapUsed - before.heapUsed, arrayBufferDeltaBytes: after.arrayBuffers - before.arrayBuffers };
}
function summary(samples: { wallMs: number; heapDeltaBytes: number; arrayBufferDeltaBytes: number }[]) {
  const times = samples.map(item => item.wallMs).sort((a, b) => a - b);
  return { medianMs: times[Math.floor(times.length / 2)], maxMs: times.at(-1),
    heapDeltaBytes: samples.map(item => item.heapDeltaBytes),
    arrayBufferDeltaBytes: samples.map(item => item.arrayBufferDeltaBytes) };
}

const results = sizes.map(paragraphs => {
  const manuscript = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Synthetic benchmark' });
  const section = manuscript.sections[0]!;
  section.blocks = Array.from({ length: paragraphs }, (_, i) => ({
    id: 'benchmark-' + i, type: 'paragraph' as const,
    content: ('Árvíztűrő tükörfúrógép. Synthetic scholarly paragraph ' + i + '. ').repeat(8),
  }));
  const prior: OfficeRecoverySession = { version: 2, manuscript, desktopSession: null,
    selectedSectionId: section.id, savedAt: '2026-01-01T00:00:00.000Z' };
  const expected = sessionStorageGeneration(prior, null);
  const bytes = Buffer.byteLength(JSON.stringify(prior));
  const reference = 'sha256:' + createHash('sha256').update(JSON.stringify(prior)).digest('hex');
  assert.equal(expected.sessionDigest, reference);
  const hashes = [], comparisons = [], clones = [];
  for (let i = 0; i < 5; i++) {
    globalThis.gc?.();
    const hashed = sample(() => recoverySessionDigest(prior));
    assert.equal(hashed.value, reference);
    hashes.push({ wallMs: hashed.wallMs, heapDeltaBytes: hashed.heapDeltaBytes, arrayBufferDeltaBytes: hashed.arrayBufferDeltaBytes });
    const next = { ...prior, savedAt: '2026-01-01T00:00:0' + (i + 1) + '.000Z' };
    const compared = sample(() => decideOfficeRecovery(prior, null, { kind: 'save-session', expected, session: next }));
    assert.equal(compared.value.kind, 'save-session');
    comparisons.push({ wallMs: compared.wallMs, heapDeltaBytes: compared.heapDeltaBytes, arrayBufferDeltaBytes: compared.arrayBufferDeltaBytes });
    const cloned = sample(() => structuredClone(prior));
    assert.equal(cloned.value.manuscript.id, manuscript.id);
    clones.push({ wallMs: cloned.wallMs, heapDeltaBytes: cloned.heapDeltaBytes, arrayBufferDeltaBytes: cloned.arrayBufferDeltaBytes });
  }
  return { paragraphs, snapshotBytes: bytes, hash: summary(hashes), compareAndSwapDecision: summary(comparisons), structuredClone: summary(clones) };
});
console.log(JSON.stringify({ schemaVersion: 1, runtime: { node: process.version, platform: process.platform, architecture: process.arch },
  scope: 'synthetic snapshot CPU and memory deltas only; excludes actual IndexedDB, editor rendering and disk flush',
  results }, null, 2));
