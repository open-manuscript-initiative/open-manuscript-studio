import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createIncrementalPublicationPaginator, paginatePublicationBlocks, type PublicationFlowBlock } from '../src/components/publicationPageLayout.ts';

const sizes = process.argv.slice(2).length ? process.argv.slice(2).map(Number) : [300, 2000, 10000];
if (sizes.some(n => !Number.isSafeInteger(n) || n < 100 || n > 20000)) throw new Error('Use 100–20000 synthetic blocks');
const body = 720, overhead = 80, repeats = 7;
function measure<T>(operation: () => T) {
  globalThis.gc?.();
  const before = process.memoryUsage();
  const start = performance.now();
  const result = operation();
  const ms = performance.now() - start;
  const after = process.memoryUsage();
  return { result, ms, heapDeltaBytes: after.heapUsed - before.heapUsed, rssDeltaBytes: after.rss - before.rss };
}
function summarize(samples: { ms: number; heapDeltaBytes: number; rssDeltaBytes: number }[]) {
  const quantile = (values: number[], q: number) => values.sort((a,b) => a-b)[Math.ceil(q * values.length) - 1]!;
  return { samples: samples.length, medianMs: quantile(samples.map(s => s.ms), 0.5), p95Ms: quantile(samples.map(s => s.ms), 0.95),
    medianHeapDeltaBytes: quantile(samples.map(s => s.heapDeltaBytes), 0.5), medianRssDeltaBytes: quantile(samples.map(s => s.rssDeltaBytes), 0.5) };
}
const results = [];
for (const size of sizes) for (const withNotes of [false, true]) {
  const blocks: PublicationFlowBlock[] = Array.from({ length: size }, (_, i) => ({
    top: i * 60, height: 60, splittable: true,
    lines: Array.from({ length: 4 }, (_, j) => ({ top: j * 15, height: 15, textOffset: j * 70,
      noteIds: withNotes && j === 1 && i % 20 === 0 ? ['note-' + i] : undefined })),
  }));
  const notes = withNotes ? { heights: new Map(blocks.flatMap((_, i) => i % 20 === 0 ? [['note-' + i, 90] as const] : [])), lineHeight: 15, separatorHeight: 5 } : undefined;
  const changed = blocks.map((block, i) => i === Math.floor(size * 0.8) ? { ...block, lines: block.lines!.map((line, j) => j === 2 ? { ...line, textOffset: line.textOffset + 1 } : line) } : block);
  const expected = paginatePublicationBlocks(blocks, body, overhead, notes);
  const expectedChanged = paginatePublicationBlocks(changed, body, overhead, notes);
  // Change character positions across an actual early page boundary without
  // changing line boxes. Clone the measurements as a worker message would.
  // Without notes this fixture has exactly twelve whole blocks per sheet.
  const continuation = withNotes ? (() => {
    const crossing = expectedChanged.flowBreaks.find(point => point.textOffset > 0);
    assert.ok(crossing);
    const revised = structuredClone(changed);
    for (const line of revised[crossing.blockIndex]!.lines!) if (line.textOffset >= crossing.textOffset) line.textOffset++;
    const expectedRevised = paginatePublicationBlocks(revised, body, overhead, notes);
    assert.notDeepEqual(expectedRevised.flowBreaks, expectedChanged.flowBreaks);
    return { revised, expectedRevised };
  })() : undefined;
  // The opening article has twenty short, unsplit paragraphs. A longer note
  // moves a paragraph onto sheet two. The next article starts on a new sheet.
  const reflow = notes ? (() => {
    const article = blocks.map((block, i) => i < 20
      ? { ...block, keepTogether: true, noteIds: i === 0 ? ['note-0'] : [] }
      : i === 20 ? { ...block, forcePageBreakBefore: true } : block);
    const revised = structuredClone(article);
    const taller = { ...notes, heights: new Map(notes.heights).set('note-0', 135) };
    const initial = paginatePublicationBlocks(article, body, overhead, notes);
    const expectedTaller = paginatePublicationBlocks(revised, body, overhead, taller);
    assert.notEqual(initial.placements[9]!.pageIndex, expectedTaller.placements[9]!.pageIndex);
    return { article, revised, taller, expectedTaller };
  })() : undefined;
  const cold = [], warm = [], incremental = [], changedCold = [], continuationEdit = [], noteReflow = [];
  let reusedTails = 0;
  let cacheHits = 0, reusedPlacements = 0;
  for (let i = 0; i < repeats; i++) {
    const paginator = createIncrementalPublicationPaginator();
    const first = measure(() => paginator.paginate(blocks, body, overhead, notes));
    const hit = measure(() => paginator.paginate(blocks, body, overhead, notes));
    const edit = measure(() => paginator.paginate(changed, body, overhead, notes));
    const full = measure(() => paginatePublicationBlocks(changed, body, overhead, notes));
    assert.deepEqual(first.result, expected);
    assert.deepEqual(hit.result, expected);
    assert.deepEqual(edit.result, expectedChanged);
    assert.deepEqual(full.result, expectedChanged);
    if (continuation) {
      const { result, ...sample } = measure(() => paginator.paginate(continuation.revised, body, overhead, notes));
      assert.deepEqual(result, continuation.expectedRevised);
      if (result.placements === edit.result.placements) reusedPlacements++;
      continuationEdit.push(sample);
    }
    if (reflow) {
      paginator.clear();
      const initial = paginator.paginate(reflow.article, body, overhead, notes);
      const { result, ...sample } = measure(() => paginator.paginate(reflow.revised, body, overhead, reflow.taller));
      assert.deepEqual(result, reflow.expectedTaller);
      if (result.placements.at(-1) === initial.placements.at(-1)) reusedTails++;
      noteReflow.push(sample);
    }
    if (hit.result === first.result) cacheHits++;
    for (const [target, sample] of [[cold, first], [warm, hit], [incremental, edit], [changedCold, full]] as const) {
      target.push({ ms: sample.ms, heapDeltaBytes: sample.heapDeltaBytes, rssDeltaBytes: sample.rssDeltaBytes });
    }
    paginator.clear();
  }
  results.push({ blocks: size, withNotes, pages: expected.pageCount, cacheHits, cold: summarize(cold), warm: summarize(warm),
    incremental: summarize(incremental), changedCold: summarize(changedCold),
    ...(continuation ? { continuationEdit: summarize(continuationEdit), reusedPlacements,
      noteReflow: summarize(noteReflow), noteReflowPages: reflow!.expectedTaller.pageCount, reusedTails } : {}) });
}
console.log(JSON.stringify({ scope: 'Synthetic numeric pagination only; excludes DOM, worker messaging, paint and peak memory', node: process.version, platform: process.platform, arch: process.arch, repeats, results }, null, 2));
