import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';

import type { OmiManuscript } from '../src/types/omi';
import type { IssuePdfRangePlan, ReviewedIssuePdfArtifact } from '../src/services/issuePdfRangePlanning';
import type { PublicationLayoutContext } from '../src/services/styledPublicationArtifact';
import { createOjsIssueHandoffFixture } from '../tests/fixtures/ojsIssueHandoff';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';

const endpoint = 'http://127.0.0.1:43871';
const pairingCode = 'a'.repeat(64);
const batchMedia = 'application/vnd.omi.issue-pdf-slices';
// Transport fixtures only. Actual rendering and page conformance are covered by
// the workstation suites, not by these synthetic PDF byte sequences.
const fullPdf = Buffer.from('%PDF-1.7\nSynthetic complete issue\n%%EOF\n');
const slicePdfs = [1, 2].map(n => Buffer.from('%PDF-1.7\nSynthetic slice ' + n + '\n%%EOF\n'));
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const parentDigest = digest(fullPdf);

function batchFixture(): Buffer {
  const header = Buffer.alloc(48 + 2 * 44);
  header.write('OMISLICE');
  header.writeUInt32BE(2, 8);
  header.writeUInt32BE(2, 12);
  Buffer.from(parentDigest, 'hex').copy(header, 16);
  slicePdfs.forEach((bytes, index) => {
    const entry = 48 + index * 44;
    header.writeUInt32BE(index + 1, entry);
    header.writeUInt32BE(index + 1, entry + 4);
    header.writeUInt32BE(bytes.length, entry + 8);
    Buffer.from(digest(bytes), 'hex').copy(header, entry + 12);
  });
  return Buffer.concat([header, ...slicePdfs]);
}

interface IssueState {
  source: OmiManuscript;
  context: PublicationLayoutContext;
  plan?: IssuePdfRangePlan;
  outputs?: ReviewedIssuePdfArtifact[];
  settled: boolean;
}
type PdfKind = 'parent' | 'first' | 'second';
interface DigestGate {
  reached: boolean;
  calls: Record<PdfKind, number>;
  derivations: Array<{ first: number; last: number; text: string }>;
  release(): void;
  restore(): void;
}
type IssueWindow = typeof window & { __lcc09Issue: IssueState; __lcc09IssueDigest?: DigestGate };

async function setup(page: Page, batchSupported: boolean) {
  const api = await installMockStudioApi(page);
  await signInToStudio(page);
  const remotePosts: string[] = [];
  const jobs: string[] = [];
  const renders: Array<{ html: string; fileName: string }> = [];
  await page.route(publicationApiRoute, route => {
    if (route.request().method() === 'POST') remotePosts.push(route.request().url());
    return route.abort();
  });
  const headers = {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'authorization,content-type',
    'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Expose-Headers': 'X-OMI-PDF-Renderer,X-OMI-PDF-Renderer-Version,X-OMI-Workstation-Pdf-Batch',
  };
  await page.route(endpoint + '/**', route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBe('Bearer ' + pairingCode);
    expect(request.headers().cookie).toBeUndefined();
    const url = new URL(request.url());
    if (url.pathname === '/capability') return route.fulfill({
      headers: { ...headers, ...(batchSupported ? { 'X-OMI-Workstation-Pdf-Batch': '1' } : {}) },
      body: 'omi-workstation-pdf/1',
    });
    jobs.push(url.pathname + url.search);
    if (url.pathname === '/render/pdf') {
      const input = request.postDataJSON();
      const html = String(input.html).replaceAll('\u00ad', '');
      expect(html).toContain('Imported body 7');
      expect(html).toContain('Imported body 8');
      renders.push(input);
      return route.fulfill({
        headers: { ...headers, 'X-OMI-PDF-Renderer': 'test-local', 'X-OMI-PDF-Renderer-Version': '1' },
        contentType: 'application/pdf', body: fullPdf,
      });
    }
    expect(request.postDataBuffer()).toEqual(fullPdf);
    if (url.pathname === '/inspect/pdf-pages') return route.fulfill({
      headers, json: { pageCount: 2, pages: ['Első tanulmány Imported body 7', 'Recenzió Imported body 8'] },
    });
    if (batchSupported) {
      expect(url.pathname).toBe('/slice/pdf-batch');
      expect(url.searchParams.get('ranges')).toBe('1-1,2-2');
      expect(url.searchParams.get('pageCount')).toBe('2');
      expect(url.searchParams.get('sha256')).toBe(parentDigest);
      return route.fulfill({ headers, contentType: batchMedia, body: batchFixture() });
    }
    expect(url.pathname).toBe('/slice/pdf');
    const first = Number(url.searchParams.get('firstPage'));
    expect([1, 2]).toContain(first);
    expect(url.searchParams.get('lastPage')).toBe(String(first));
    return route.fulfill({ headers, contentType: 'application/pdf', body: slicePdfs[first - 1]! });
  });
  await page.evaluate(async ({ handoff, code }) => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createJournalIssueFromOjsHandoff } = await import('/src/integrations/ojs/importOjsIssue.ts');
    const { loadPublicationStyle, loadPublicationPublisherIdentity } = await import('/src/services/publicationStyleExport.ts');
    const { connectWorkstation } = await import('/src/services/publicationProcessor.ts');
    await connectWorkstation(code, AbortSignal.timeout(10_000));
    useStudioStore.getState().loadManuscript(createJournalIssueFromOjsHandoff(handoff, 'hu'));
    useStudioStore.getState().checkpoint('export');
    const source = useStudioStore.getState().manuscript;
    (window as IssueWindow).__lcc09Issue = {
      source, context: { style: loadPublicationStyle(source), identity: loadPublicationPublisherIdentity() }, settled: false,
    };
  }, { handoff: createOjsIssueHandoffFixture(), code: pairingCode });
  return { jobs, renders, remotePosts, api };
}

function expectedExtractionJobs(batch: boolean) {
  return batch ? ['/slice/pdf-batch?' + new URLSearchParams({ ranges: '1-1,2-2', pageCount: '2', sha256: parentDigest })]
    : ['/slice/pdf?firstPage=1&lastPage=1', '/slice/pdf?firstPage=2&lastPage=2'];
}

async function holdDigest(page: Page, target: PdfKind, occurrence = 1, fail = false) {
  await page.evaluate(({ payloads, target, occurrence, fail }) => {
    const original = crypto.subtle.digest;
    let settle!: (failure: boolean) => void;
    const pending = new Promise<boolean>(resolve => { settle = resolve; });
    const gate: DigestGate = {
      reached: false, calls: { parent: 0, first: 0, second: 0 }, derivations: [],
      release: () => settle(fail),
      restore: () => { crypto.subtle.digest = original; settle(false); },
    };
    (window as IssueWindow).__lcc09IssueDigest = gate;
    crypto.subtle.digest = function (algorithm, data) {
      // Real WebCrypto captures/hashes bytes immediately. Only delivery of one
      // genuine digest result is deferred by this test.
      const computation = original.call(this, algorithm, data);
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      const kind = (['parent', 'first', 'second'] as const).find(name =>
        bytes.length === payloads[name].length && payloads[name].every((value, index) => bytes[index] === value));
      if (kind) {
        gate.calls[kind]++;
        if (kind === target && gate.calls[kind] === occurrence) {
          gate.reached = true;
          return computation.then(async result => {
            if (await pending) throw new Error('Synthetic issue provenance digest failure');
            return result;
          });
        }
      } else if (bytes[0] === 123) {
        const text = new TextDecoder().decode(bytes);
        try {
          const value = JSON.parse(text);
          if (value.protocol === 'omi-issue-pdf-slice/1') {
            gate.derivations.push({ first: value.firstPhysicalPage, last: value.lastPhysicalPage, text });
          }
        } catch { /* Other native digest inputs are outside this fixture. */ }
      }
      return computation;
    };
  }, {
    payloads: { parent: Array.from(fullPdf), first: Array.from(slicePdfs[0]!), second: Array.from(slicePdfs[1]!) },
    target, occurrence, fail,
  });
}

async function waitForDigest(page: Page) {
  await expect.poll(() => page.evaluate(() => (window as IssueWindow).__lcc09IssueDigest?.reached)).toBe(true);
}
async function releaseDigest(page: Page) {
  await page.evaluate(() => (window as IssueWindow).__lcc09IssueDigest?.release());
}
async function restoreDigest(page: Page) {
  await page.evaluate(() => {
    (window as IssueWindow).__lcc09IssueDigest?.restore();
    delete (window as IssueWindow).__lcc09IssueDigest;
  });
}
async function digestProgress(page: Page) {
  return page.evaluate(() => {
    const state = (window as IssueWindow).__lcc09Issue;
    const gate = (window as IssueWindow).__lcc09IssueDigest!;
    return { calls: gate.calls, ranges: gate.derivations.map(value => [value.first, value.last]),
      returned: state.outputs !== undefined, settled: state.settled };
  });
}

async function preparePlan(page: Page) {
  return page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { prepareIssuePdfRangePlan } = await import('/src/services/issuePdfRangePlanning.ts');
    const state = (window as IssueWindow).__lcc09Issue;
    state.plan = undefined;
    state.outputs = undefined;
    useStudioStore.getState().checkpoint('export');
    state.source = useStudioStore.getState().manuscript;
    try {
      state.plan = await prepareIssuePdfRangePlan(state.source, state.context);
      return { ok: true, pages: state.plan.pageCount };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
  });
}

async function extract(page: Page) {
  return page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { extractReviewedIssuePdfRanges } = await import('/src/services/issuePdfRangePlanning.ts');
    const { publicationLayoutKey } = await import('/src/services/styledPublicationArtifact.ts');
    const state = (window as IssueWindow).__lcc09Issue;
    const plan = state.plan!;
    state.outputs = undefined;
    state.settled = false;
    try {
      const ranges = plan.proposals.map((proposal, index) => ({
        rootSectionId: proposal.rootSectionId, firstPage: index + 1, lastPage: index + 1,
      }));
      state.outputs = await extractReviewedIssuePdfRanges(plan, ranges, {
        confirmed: true,
        currentSource: () => useStudioStore.getState().manuscript,
        currentLayoutKey: () => publicationLayoutKey(state.context),
      });
      return { ok: true, count: state.outputs.length };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
    finally { state.settled = true; }
  });
}

async function assertCompleteParity(page: Page, html: string) {
  const actual = await page.evaluate(async html => {
    const { createPublicationBuildManifest } = await import('/src/services/publicationBuildManifest.ts');
    const { buildIssuePdfSlice } = await import('/src/services/issuePdfSliceBuild.ts');
    const { pdfFileName } = await import('/src/services/exportPdf.ts');
    const { BUILD_INFO } = await import('/src/version.ts');
    const state = (window as IssueWindow).__lcc09Issue;
    const plan = state.plan!;
    const parentBytes = new Uint8Array(await plan.pdf.arrayBuffer());
    const expectedParent = createPublicationBuildManifest({
      manuscript: plan.source, profile: plan.profile, artifact: parentBytes,
      rendererInput: { value: html, mediaType: 'text/html;charset=utf-8' },
      output: { format: 'pdf-print', mediaType: 'application/pdf', fileName: pdfFileName(plan.source, 'print') },
      generator: { applicationVersion: BUILD_INFO.version, renderer: 'test-local', rendererVersion: '1' },
      createdAt: plan.parentBuild.createdAt,
    });
    const slices = await Promise.all(state.outputs!.map(async (output, index) => {
      const bytes = new Uint8Array(await output.pdf.arrayBuffer());
      const expected = buildIssuePdfSlice({
        source: plan.source, profile: plan.profile, parentBuild: plan.parentBuild, layoutKey: plan.layoutKey,
        rootSectionId: plan.proposals[index]!.rootSectionId, firstPage: index + 1, lastPage: index + 1,
        pageCount: plan.pageCount, bytes, fileName: `study-${index + 1}.pdf`, applicationVersion: BUILD_INFO.version,
      });
      // Slice timestamps are generated at completion and excluded from build
      // identity. Compare all remaining fields and the exact derivation JSON.
      expected.build.createdAt = output.build.createdAt;
      return { bytes: Array.from(bytes), build: output.build, derivation: output.derivation,
        derivationText: output.derivationText, expected };
    }));
    return { parent: plan.parentBuild, expectedParent, parentBytes: Array.from(parentBytes), slices };
  }, html);
  expect(Buffer.from(actual.parentBytes)).toEqual(fullPdf);
  expect(actual.parent).toEqual(actual.expectedParent);
  expect(actual.parent.output.digest.value).toBe(parentDigest);
  expect(actual.parent.rendererInput?.digest.value).toBe(digest(html));
  expect(actual.slices).toHaveLength(2);
  actual.slices.forEach((slice, index) => {
    expect(Buffer.from(slice.bytes)).toEqual(slicePdfs[index]);
    expect(slice.build).toEqual(slice.expected.build);
    expect(slice.derivation).toEqual(slice.expected.derivation);
    expect(slice.derivationText).toBe(slice.expected.derivationText);
    expect(slice.derivation.parentBuildId).toBe(actual.parent.id);
    expect(slice.derivation.parentPdfSha256).toBe(parentDigest);
    expect(slice.build.output.digest.value).toBe(digest(slicePdfs[index]!));
    expect(slice.build.rendererInput?.digest.value).toBe(digest(slice.derivationText));
  });
}

for (const batch of [false, true]) {
  test(`LCC-09l: ${batch ? 'batch' : 'legacy'} issue provenance matches synchronous evidence and awaits each slice`, async ({ page }) => {
    const { jobs, renders, remotePosts, api } = await setup(page, batch);
    // Batch decoding hashes each slice once for transport integrity. Hold its
    // second hash (provenance), not that earlier transport-validation phase.
    await holdDigest(page, 'first', batch ? 2 : 1);
    try {
      expect(await preparePlan(page)).toEqual({ ok: true, pages: 2 });
      const pending = extract(page);
      await waitForDigest(page);
      expect(await digestProgress(page)).toEqual({
        calls: { parent: 1, first: batch ? 2 : 1, second: batch ? 1 : 0 },
        ranges: [[1, 1]], returned: false, settled: false,
      });
      expect(jobs).toEqual(['/render/pdf', '/inspect/pdf-pages', expectedExtractionJobs(batch)[0]]);
      await releaseDigest(page);
      expect(await pending).toEqual({ ok: true, count: 2 });
      expect(await digestProgress(page)).toEqual({
        calls: { parent: 1, first: batch ? 2 : 1, second: batch ? 2 : 1 },
        ranges: [[1, 1], [2, 2]], returned: true, settled: true,
      });
    } finally { await restoreDigest(page); }
    expect(jobs).toEqual(['/render/pdf', '/inspect/pdf-pages', ...expectedExtractionJobs(batch)]);
    expect(renders).toHaveLength(1);
    await assertCompleteParity(page, renders[0]!.html);
    expect(remotePosts).toEqual([]);
    expect(api.unhandledRequests).toEqual([]);
  });
}

for (const change of ['source', 'layout', 'processor'] as const) {
  test(`LCC-09l: ${change} invalidation during slice hashing rejects the entire set and a fresh plan recovers`, async ({ page }) => {
    const batch = change === 'processor';
    const { jobs, renders, remotePosts, api } = await setup(page, batch);
    await holdDigest(page, 'first', batch ? 2 : 1);
    try {
      expect(await preparePlan(page)).toEqual({ ok: true, pages: 2 });
      const pending = extract(page);
      await waitForDigest(page);
      await page.evaluate(async ({ change, code }) => {
        if (change === 'source') {
          const { useStudioStore } = await import('/src/app/useStudioStore.ts');
          useStudioStore.getState().setTitle('Changed while article provenance was pending');
        } else if (change === 'layout') {
          (window as IssueWindow).__lcc09Issue.context.style.page.width += 1;
        } else {
          const { connectWorkstation } = await import('/src/services/publicationProcessor.ts');
          await connectWorkstation(code, AbortSignal.timeout(10_000));
        }
      }, { change, code: pairingCode });
      await releaseDigest(page);
      const result = await pending;
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(change === 'processor' ? /destination changed/ : /current unchanged issue and layout/);
      expect(await digestProgress(page)).toEqual({
        calls: { parent: 1, first: batch ? 2 : 1, second: batch ? 1 : 0 },
        ranges: [[1, 1]], returned: false, settled: true,
      });
      expect(jobs).toEqual(['/render/pdf', '/inspect/pdf-pages', expectedExtractionJobs(batch)[0]]);
    } finally { await restoreDigest(page); }

    expect(await preparePlan(page)).toEqual({ ok: true, pages: 2 });
    expect(await extract(page)).toEqual({ ok: true, count: 2 });
    expect(renders).toHaveLength(2);
    expect(jobs).toEqual([
      '/render/pdf', '/inspect/pdf-pages', expectedExtractionJobs(batch)[0],
      '/render/pdf', '/inspect/pdf-pages', ...expectedExtractionJobs(batch),
    ]);
    await assertCompleteParity(page, renders[1]!.html);
    expect(remotePosts).toEqual([]);
    expect(api.unhandledRequests).toEqual([]);
  });
}

test('LCC-09l: a second-slice digest failure discards the entire set without retry or fallback and explicit extraction recovers', async ({ page }) => {
  const { jobs, renders, remotePosts, api } = await setup(page, false);
  await holdDigest(page, 'second', 1, true);
  try {
    expect(await preparePlan(page)).toEqual({ ok: true, pages: 2 });
    const pending = extract(page);
    await waitForDigest(page);
    // The first slice has finished privately, but the caller must receive no
    // partial set while the second slice is pending or after its digest fails.
    expect(await digestProgress(page)).toEqual({
      calls: { parent: 1, first: 1, second: 1 }, ranges: [[1, 1], [2, 2]], returned: false, settled: false,
    });
    await releaseDigest(page);
    expect(await pending).toEqual({ ok: false, error: 'Synthetic issue provenance digest failure' });
    expect(await digestProgress(page)).toEqual({
      calls: { parent: 1, first: 1, second: 1 }, ranges: [[1, 1], [2, 2]], returned: false, settled: true,
    });
    expect(jobs).toEqual(['/render/pdf', '/inspect/pdf-pages', ...expectedExtractionJobs(false)]);
    expect(remotePosts).toEqual([]);
  } finally { await restoreDigest(page); }

  expect(await extract(page)).toEqual({ ok: true, count: 2 });
  expect(renders).toHaveLength(1);
  expect(jobs).toEqual(['/render/pdf', '/inspect/pdf-pages', ...expectedExtractionJobs(false), ...expectedExtractionJobs(false)]);
  await assertCompleteParity(page, renders[0]!.html);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09l: processor invalidation during the parent digest rejects the plan before any extraction', async ({ page }) => {
  const { jobs, renders, remotePosts, api } = await setup(page, true);
  await holdDigest(page, 'parent');
  try {
    const pending = preparePlan(page);
    await waitForDigest(page);
    expect(await page.evaluate(() => (window as IssueWindow).__lcc09Issue.plan === undefined)).toBe(true);
    await page.evaluate(async code => {
      const { connectWorkstation } = await import('/src/services/publicationProcessor.ts');
      await connectWorkstation(code, AbortSignal.timeout(10_000));
    }, pairingCode);
    await releaseDigest(page);
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/destination changed/);
    expect(await page.evaluate(() => (window as IssueWindow).__lcc09Issue.plan === undefined)).toBe(true);
    expect(jobs).toEqual(['/render/pdf', '/inspect/pdf-pages']);
  } finally { await restoreDigest(page); }

  expect(await preparePlan(page)).toEqual({ ok: true, pages: 2 });
  expect(jobs).toEqual(['/render/pdf', '/inspect/pdf-pages', '/render/pdf', '/inspect/pdf-pages']);
  expect(renders).toHaveLength(2);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

for (const stage of ['parent', 'batch integrity', 'slice provenance'] as const) {
  test(`LCC-09o: ${stage} shares the tab limit with independent exports until verification completes`, async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 2 });
    });
    const { jobs, renders, remotePosts, api } = await setup(page, true);
    await holdDigest(page, stage === 'parent' ? 'parent' : 'first', stage === 'slice provenance' ? 2 : 1);
    try {
      if (stage !== 'parent') expect(await preparePlan(page)).toEqual({ ok: true, pages: 2 });
      const pending = stage === 'parent' ? preparePlan(page) : extract(page);
      await waitForDigest(page);
      const competing = await page.evaluate(async () => {
        const { preparePublicationArtifactWithBuildSidecar } = await import('/src/services/publicationBuildSidecar.ts');
        const { resolvePublicationProfile } = await import('/src/model/publicationProfile.ts');
        const { localWorkstationQueue } = await import('/src/services/localWorkstationQueue.ts');
        const { source } = (window as IssueWindow).__lcc09Issue;
        const artifact = new Blob(['other']);
        let read = false;
        artifact.arrayBuffer = async () => { read = true; throw new Error('Unexpected artifact read'); };
        try {
          await preparePublicationArtifactWithBuildSidecar({
            manuscript: source, profile: resolvePublicationProfile(source), artifact, format: 'html', fileName: 'other.html',
            mediaType: 'text/html', renderer: 'test-html', rendererVersion: '1',
          });
          return { read };
        } catch (error) {
          return { read, active: localWorkstationQueue.getSnapshot().active,
            name: error instanceof Error ? error.name : String(error) };
        }
      });
      expect(competing).toEqual({ read: false, active: null, name: 'PublicationProvenanceBudgetError' });
      await releaseDigest(page);
      expect((await pending).ok).toBe(true);
    } finally { await restoreDigest(page); }
    if (stage === 'parent') expect(await extract(page)).toEqual({ ok: true, count: 2 });
    expect(jobs).toEqual(['/render/pdf', '/inspect/pdf-pages', ...expectedExtractionJobs(true)]);
    await assertCompleteParity(page, renders[0]!.html);
    expect(remotePosts).toEqual([]);
    expect(api.unhandledRequests).toEqual([]);
  });
}
