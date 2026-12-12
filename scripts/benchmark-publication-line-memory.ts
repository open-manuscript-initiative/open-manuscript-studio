import assert from 'node:assert/strict';
import { paginatePublicationBlocks, type PublicationFlowBlock } from '../src/components/publicationPageLayout.ts';

// Sample live JS heap at the same note lookups during both layouts. Do not
// include the forced collections in the timing benchmark.
if (!globalThis.gc) throw new Error('Run with node --expose-gc --experimental-strip-types');
const collect = globalThis.gc;
const repeats = 7;
const results = [];
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

for (const size of [2000, 10000, 20000]) {
  const blocks: PublicationFlowBlock[] = Array.from({ length: size }, (_, i) => ({
    top: 60 * i, height: 60, splittable: true, sectionId: 's' + Math.floor(i / 60), keepWithNext: i % 83 === 0,
    lines: Array.from({ length: 4 }, (_, j) => ({ top: 15 * j, height: 15, textOffset: j * 70,
      noteIds: j === 1 && i % 20 === 0 ? ['n' + i] : undefined })),
  }));
  const heights = new Map(blocks.flatMap((_, i) => i % 20 === 0 ? [['n' + i, 90] as const] : []));
  const notes = { heights, lineHeight: 15, separatorHeight: 5 };
  const checkpoints = ['n0', 'n' + (size / 2), 'n' + (size - 20)];
  for (const styled of [false, true]) {
    const metrics = styled ? (page: number) => ({ bodyHeight: 720, bodyTop: 800 * page }) : undefined;
    const expected = paginatePublicationBlocks(blocks, 720, 80, notes, metrics);
    const samples: number[][] = [];
    for (let i = 0; i <= repeats; i++) {
      const deltas: number[] = [];
      let baseline = 0;
      const measured = new class extends Map<string, number> {
        override has(id: string) {
          if (id === checkpoints[deltas.length]) {
            collect();
            deltas.push(process.memoryUsage().heapUsed - baseline);
          }
          return super.has(id);
        }
      }(heights);
      collect();
      baseline = process.memoryUsage().heapUsed;
      const actual = paginatePublicationBlocks(blocks, 720, 80, { ...notes, heights: measured }, metrics);
      assert.deepEqual(actual, expected);
      assert.equal(deltas.length, checkpoints.length);
      if (i > 0) samples.push(deltas);
    }
    results.push({ blocks: size, styled, pages: expected.pageCount,
      medianHeapDeltaBytes: checkpoints.map((_, i) => median(samples.map(sample => sample[i]!))) });
  }
}
console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch, repeats,
  scope: 'Live heap deltas at the first, middle and last note lookups during uncached numeric pagination',
  results }, null, 2));
