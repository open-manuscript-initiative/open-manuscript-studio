import { test, expect } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('transferred and cloned publication measurements match fresh pagination in a browser worker', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await installMockStudioApi(page);
  await signInToStudio(page);
  const results = await page.evaluate(async () => {
    const { packPublicationBlocks } = await import('/src/components/publicationPaginationTransfer.ts');
    const { createPublicationPaginationEngine } = await import('/src/components/publicationPaginationEngine.ts');
    const { clonePublicationStyleTemplate } = await import('/src/services/publicationStyleExport.ts');
    const style = clonePublicationStyleTemplate();
    style.pageStyles = { version: 1, styles: [], sections: [], pages: [] };
    const configuration = { style, sections: [{ id: 'one', title: '', blocks: [] }],
      topMargin: 20, scale: 1, pageGap: 20, usablePageHeight: 720, pageOverhead: 80 };
    const worker = new Worker('/src/components/publicationPagination.worker.ts', { type: 'module' });
    const serialize = (input: unknown) => JSON.stringify(input, (_, value) => value instanceof Map ? [...value] : value);
    const median = (input: number[]) => input.sort((a, b) => a - b)[Math.floor(input.length / 2)];
    const rows = [];
    let id = 0;
    try {
      worker.postMessage({ kind: 'configure', configuration });
      for (const size of [300, 2000, 10000]) {
        const blocks = Array.from({ length: size }, (_, i) => ({
          top: i * 60, height: 60, sectionId: 'one', leadingHeight: 15, splittable: true, keepTogether: false,
          keepWithNext: false, forcePageBreakBefore: false, keepSectionTogether: undefined, keepSectionId: undefined,
          insertedPagesBefore: undefined, insertedPagesAfter: undefined, noteIds: i % 20 ? [] : ['n' + i],
          lines: Array.from({ length: 4 }, (_, j) => ({ top: j * 15, height: 15, textOffset: j * 70,
            noteIds: j === 1 && i % 20 === 0 ? ['n' + i] : undefined })),
        }));
        const footnotes = { heights: new Map(blocks.flatMap((b) => b.noteIds.map((n) => [n, 90] as const))),
          lineHeight: 15, separatorHeight: 5 };
        const clone = { send: [] as number[], total: [] as number[] };
        const transfer = { send: [] as number[], total: [] as number[] };
        let bytes = 0;
        // Warm both formats once, then alternate which goes first. Disable
        // cache reuse so the second request cannot benefit from the first.
        for (let i = 0; i < 8; i++) {
          blocks[Math.floor(size * 0.8)].lines[2].textOffset++;
          const expected = serialize(createPublicationPaginationEngine(configuration)(blocks, footnotes, 0));
          for (const packed of [i % 2 === 0, i % 2 !== 0]) {
            const received = new Promise<MessageEvent>((resolve, reject) => {
              worker.onmessage = resolve;
              worker.onerror = reject;
            });
            const start = performance.now();
            if (packed) {
              const packet = packPublicationBlocks(blocks);
              if (!packet) throw new Error('Expected compact publication measurements');
              bytes = packet.geometry.byteLength;
              worker.postMessage({ kind: 'paginate-packed', id: ++id, packet, footnotes, budgetBytes: 0 }, [packet.geometry.buffer]);
              if (packet.geometry.byteLength !== 0) throw new Error('The publication buffer was copied');
            } else worker.postMessage({ kind: 'paginate', id: ++id, blocks, footnotes, budgetBytes: 0 });
            const sent = performance.now();
            const { data } = await received;
            const end = performance.now();
            if (data.id !== id || serialize(data.result) !== expected) {
              throw new Error(`Layout mismatch for ${size} blocks, iteration ${i}, packed=${packed}`);
            }
            if (i > 0) {
              const group = packed ? transfer : clone;
              group.send.push(sent - start);
              group.total.push(end - start);
            }
          }
        }
        rows.push({ blocks: size, geometryBytes: bytes, samples: transfer.total.length,
          cloneSendMs: median(clone.send), transferSendMs: median(transfer.send),
          cloneRoundTripMs: median(clone.total), transferRoundTripMs: median(transfer.total) });
      }
    } finally { worker.terminate(); }
    return rows;
  });
  await testInfo.attach('publication-transfer.json', {
    body: JSON.stringify({ browser: page.context().browser()?.version(), results }, null, 2), contentType: 'application/json',
  });
  expect(results.map(row => row.samples)).toEqual([7, 7, 7]);
});
