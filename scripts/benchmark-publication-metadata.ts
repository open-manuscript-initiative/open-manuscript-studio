import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createVersionedTestManuscript } from '../tests/testManuscriptFixture.ts';
import { extractManuscriptState } from '../src/model/versioning.ts';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { createPublicationBuildManifestAsync } from '../src/services/publicationBuildManifest.ts';
import { PublicationProvenanceBudgetError, publicationProvenanceBudget as budget } from '../src/services/publicationProvenanceBudget.ts';

const mode = process.argv[2] ?? 'normal';
if (mode !== 'normal' && mode !== 'busy') throw new Error('Use normal or busy.');
const manuscript = createVersionedTestManuscript();
const section = manuscript.sections[0]!;
const block = section.blocks[0]!;
section.blocks = Array.from({ length: 12_000 }, (_, i) => ({
  ...block, id: 'b' + i,
  content: JSON.stringify({ type: 'paragraph', content: [
    { type: 'text', text: i + ' A próbatördelés szövege a jegyzetekkel együtt 😀 '.repeat(10) },
  ] }),
}));
const head = manuscript.revisionHistory.revisions[0]!;
head.id = 'revision-perf-fixed';
manuscript.headRevisionId = head.id;
manuscript.revisionHistory.headRevisionId = head.id;
manuscript.revisionHistory.rootRevisionId = head.id;
head.snapshot.state = extractManuscriptState(manuscript);
const input = {
  manuscript, profile: resolvePublicationProfile(manuscript), artifact: new Blob(['%PDF-1.7\nTest\n%%EOF']),
  output: { format: 'pdf-print' as const, mediaType: 'application/pdf', fileName: 'x.pdf' },
  generator: { applicationVersion: '1', renderer: 'test', rendererVersion: '1' },
};

const held = mode === 'busy' ? budget.acquire() : undefined;
const heldBytes = held ? budget.limits.maxInputBytes - 65536 : 0;
const samples = [];
let buildId: string | undefined;
try {
  held?.reserve(heldBytes);
  for (let i = 0; i < 6; i++) {
    globalThis.gc?.();
    const before = process.memoryUsage();
    const start = performance.now();
    // Stop the clock at the first yield, before file read completion and native hashing.
    const pending = createPublicationBuildManifestAsync(input);
    const ms = performance.now() - start;
    const after = process.memoryUsage();
    if (held) {
      await assert.rejects(pending, error => error instanceof PublicationProvenanceBudgetError && error.reason === 'busy');
    } else {
      const result = await pending;
      buildId ??= result.id;
      assert.equal(result.id, buildId);
    }
    assert.equal(budget.inputBytes, heldBytes);
    assert.equal(budget.activeBuilds, held ? 1 : 0);
    if (i > 0) samples.push({
      ms: Math.round(ms * 100) / 100, heapDelta: after.heapUsed - before.heapUsed,
      arrayBufferDelta: after.arrayBuffers - before.arrayBuffers,
    });
  }
} finally { held?.release(); }
function median(values: number[]) { return values.sort((a, b) => a - b)[Math.floor(values.length / 2)]; }
console.log(JSON.stringify({
  scope: 'Synthetic synchronous preparation only. Memory deltas are samples, not peaks.',
  mode, node: process.version, blocks: section.blocks.length, buildId, samples,
  medianMs: median(samples.map(sample => sample.ms)),
  medianArrayBufferDelta: median(samples.map(sample => sample.arrayBufferDelta)),
}, null, 2));
