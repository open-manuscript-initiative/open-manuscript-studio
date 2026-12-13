import { expect, test, type Page } from '@playwright/test';

import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';

const endpoint = 'http://127.0.0.1:43871';
const pairingCode = 'a'.repeat(64);
const pdfSpecimen = '%PDF-1.7\nFragmented local PDF response\n%%EOF\n';
type Scenario = 'page-limit' | 'pending-abort' | 'error-limit';

async function exerciseResponseBudget(page: Page, scenario: Scenario) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  const remotePosts: string[] = [];
  await page.route(publicationApiRoute, route => {
    if (route.request().method() === 'POST') remotePosts.push(route.request().url());
    return route.abort();
  });

  const result = await page.evaluate(async ({ scenario, endpoint, code, specimen }) => {
    const { capturePublicationProcessor, connectWorkstation, clearPublicationProcessorSelection } =
      await import('/src/services/publicationProcessor.ts');
    const { inspectRenderedIssuePages, renderPdfArtifact } = await import('/src/services/vivliostylePdfApi.ts');
    const { localWorkstationQueue: queue } = await import('/src/services/localWorkstationQueue.ts');
    const originalFetch = window.fetch;
    const jobs: string[] = [];
    let producedBytes = 0;
    let cancelled = 0;
    let reachedEnd = false;
    let requestStarted!: () => void;
    const started = new Promise<void>(resolve => { requestStarted = resolve; });
    let allowRead!: () => void;
    const readGate = new Promise<void>(resolve => { allowRead = resolve; });
    let pullStarted!: () => void;
    const pulling = new Promise<void>(resolve => { pullStarted = resolve; });
    const totalBytes = scenario === 'page-limit' ? 17 * 1024 * 1024 : 256 * 1024;
    const chunkBytes = scenario === 'page-limit' ? 64 * 1024 : 4 * 1024;
    const encoder = new TextEncoder();
    const pdfBytes = encoder.encode(specimen);
    const jsonPrefix = encoder.encode(scenario === 'page-limit' ? '{"pageCount":1,"pages":["' : '{"error":{"message":"');
    const jsonSuffix = encoder.encode(scenario === 'page-limit' ? '"]}' : '"}}');

    // Replace only the explicitly paired loopback worker. The public processor
    // session, local queue, response lease and PDF API remain real browser code.
    window.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (url.origin !== endpoint) return originalFetch(input, init);
      if (url.pathname === '/capability') return new Response('omi-workstation-pdf/1');
      jobs.push(url.pathname);
      if (jobs.length === 1) {
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            pullStarted();
            await readGate;
            if (scenario === 'pending-abort') {
              // A fetch body whose pending read does not respond on its own.
              // Only explicit cancellation can release the local queue slot.
              return new Promise<void>(() => {});
            }
            if (producedBytes === totalBytes) {
              reachedEnd = true;
              controller.close();
              return;
            }
            const chunk = new Uint8Array(Math.min(chunkBytes, totalBytes - producedBytes)).fill(120);
            if (producedBytes === 0) chunk.set(jsonPrefix);
            producedBytes += chunk.byteLength;
            if (producedBytes === totalBytes) chunk.set(jsonSuffix, chunk.length - jsonSuffix.length);
            controller.enqueue(chunk);
          },
          cancel() { cancelled++; },
        });
        requestStarted();
        return new Response(body, {
          status: scenario === 'error-limit' ? 500 : 200,
          // A falsely small Content-Length must not bypass decoded-byte limits.
          headers: {
            'Content-Type': scenario === 'pending-abort' ? 'application/pdf' : 'application/json',
            'Content-Length': '1',
          },
        });
      }
      let offset = 0;
      return new Response(new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset === pdfBytes.length) { controller.close(); return; }
          const end = Math.min(offset + 3, pdfBytes.length);
          controller.enqueue(pdfBytes.slice(offset, end));
          offset = end;
        },
      }), {
        headers: {
          'Content-Type': 'application/pdf', 'Content-Length': String(pdfBytes.length),
          'X-OMI-PDF-Renderer': 'vivliostyle-cli', 'X-OMI-PDF-Renderer-Version': '11.0.4',
        },
      });
    };

    queue.setEnabled(true);
    try {
      await connectWorkstation(code, AbortSignal.timeout(10_000));
      const processor = await capturePublicationProcessor();
      const controller = new AbortController();
      const first = (scenario === 'page-limit'
        ? inspectRenderedIssuePages(new Blob([specimen], { type: 'application/pdf' }), processor)
        : renderPdfArtifact('<p>First document</p>', 'first.pdf', controller.signal, processor))
        .then(() => ({ rejected: false, name: '', message: '' }), error => ({
          rejected: true, name: error instanceof Error ? error.name : '',
          message: error instanceof Error ? error.message : String(error),
        }));
      await started;
      const next = renderPdfArtifact('<p>Queued document</p>', 'next.pdf', undefined, processor);
      await pulling;
      const before = { active: queue.getSnapshot().active, waiting: queue.getSnapshot().waiting.length };
      allowRead();
      if (scenario === 'pending-abort') {
        // Let the public consumer reach its pending stream read before aborting.
        await new Promise<void>(resolve => { requestAnimationFrame(() => resolve()); });
        controller.abort(new DOMException('Stop the stalled PDF transfer.', 'AbortError'));
      }
      const failure = await first;
      const artifact = await next;
      return {
        failure, before, cancelled, producedBytes, reachedEnd, totalBytes, jobs,
        artifact: { text: await artifact.blob.text(), type: artifact.blob.type,
          renderer: artifact.renderer, rendererVersion: artifact.rendererVersion },
        after: { active: queue.getSnapshot().active, waiting: queue.getSnapshot().waiting.length },
        serverConsent: sessionStorage.getItem('omi.publication.processor.server'),
      };
    } finally {
      allowRead();
      queue.cancelActiveTransfer();
      queue.setEnabled(false);
      clearPublicationProcessorSelection();
      window.fetch = originalFetch;
    }
  }, { scenario, endpoint, code: pairingCode, specimen: pdfSpecimen });
  expect(result.before).toEqual({ active: scenario === 'page-limit' ? 'inspect' : 'render', waiting: 1 });
  expect(result.failure.rejected).toBe(true);
  expect(result.cancelled).toBe(1);
  expect(result.reachedEnd).toBe(false);
  expect(result.jobs).toEqual([scenario === 'page-limit' ? '/inspect/pdf-pages' : '/render/pdf', '/render/pdf']);
  expect(result.artifact).toEqual({ text: pdfSpecimen, type: 'application/pdf', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' });
  expect(result.after).toEqual({ active: null, waiting: 0 });
  expect(result.serverConsent).toBeNull();
  expect(remotePosts).toEqual([]);
  return result;
}

test('LCC-09j: oversized streamed page evidence is cancelled before EOF and releases the next local render', async ({ page }) => {
  const result = await exerciseResponseBudget(page, 'page-limit');
  expect(result.failure.message).toMatch(/limit|size|budget/i);
  expect(result.producedBytes).toBeGreaterThan(16 * 1024 * 1024);
  // The response lease may prefetch a chunk, so do not assert an exact pull count.
  expect(result.producedBytes).toBeLessThan(result.totalBytes);
});

test('LCC-09j: aborting a stalled browser PDF read releases the local queue without server fallback', async ({ page }) => {
  const result = await exerciseResponseBudget(page, 'pending-abort');
  expect(result.failure.name).toBe('AbortError');
  expect(result.producedBytes).toBe(0);
});

test('LCC-09j: oversized streamed renderer errors use a bounded HTTP fallback and permit local recovery', async ({ page }) => {
  const result = await exerciseResponseBudget(page, 'error-limit');
  expect(result.failure.message).toBe('PDF rendering failed with HTTP 500.');
  expect(result.producedBytes).toBeGreaterThan(64 * 1024);
  expect(result.producedBytes).toBeLessThan(result.totalBytes);
});
