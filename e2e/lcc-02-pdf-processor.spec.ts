import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';
import { createOjsIssueHandoffFixture } from '../tests/fixtures/ojsIssueHandoff';

const endpoint = 'http://127.0.0.1:43871';
const code = 'a'.repeat(64);
// Transport fixtures only. The real qpdf and Vivliostyle acceptance remains in
// the worker/print-production suites.
const fullPdf = '%PDF-1.7\nSynthetic complete issue\n%%EOF\n';

const batchMedia = 'application/vnd.omi.issue-pdf-slices';
const parentDigest = createHash('sha256').update(fullPdf).digest('hex');
function batchFixture(): Buffer {
  const outputs = [1,2].map(n => Buffer.from('%PDF-1.7\nSynthetic slice '+n+'\n%%EOF\n'));
  const header = Buffer.alloc(48+2*44);
  header.write('OMISLICE');
  header.writeUInt32BE(2,8);
  header.writeUInt32BE(2,12);
  Buffer.from(parentDigest,'hex').copy(header,16);
  outputs.forEach((bytes,index) => {
    const entry=48+index*44;
    header.writeUInt32BE(index+1,entry);
    header.writeUInt32BE(index+1,entry+4);
    header.writeUInt32BE(bytes.length,entry+8);
    createHash('sha256').update(bytes).digest().copy(header,entry+12);
  });
  return Buffer.concat([header,...outputs]);
}

async function setup(page: Page) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  let remotePosts = 0;
  await page.route(publicationApiRoute, route => {
    if (route.request().method() === 'POST') remotePosts++;
    return route.abort();
  });
  const headers = {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'authorization,content-type',
    'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Expose-Headers': 'X-OMI-PDF-Renderer,X-OMI-PDF-Renderer-Version',
  };
  return { headers, remotePosts: () => remotePosts };
}

for (const batchSupported of [false,true]) {
test('LCC-09d: complete OJS issue retains local provenance and destination ('+(batchSupported?'batch':'legacy')+')', async ({page}) => {
  const {headers, remotePosts} = await setup(page);
  const localJobs: string[] = [];
  await page.route(endpoint + '/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers});
    expect(request.headers().authorization).toBe('Bearer ' + code);
    expect(request.headers().cookie).toBeUndefined();
    const url = new URL(request.url());
    if (url.pathname === '/capability') return route.fulfill({headers:{...headers,
      ...(batchSupported ? {'X-OMI-Workstation-Pdf-Batch':'1','Access-Control-Expose-Headers':'X-OMI-Workstation-Pdf-Batch'} : {})}, body:'omi-workstation-pdf/1'});
    localJobs.push(url.pathname + url.search);
    if (url.pathname === '/render/pdf') {
      // Print hyphenation deliberately inserts discretionary soft hyphens.
      // Assert that both source articles survive without requiring identical HTML spelling.
      const html = String(request.postDataJSON().html).replaceAll('\u00ad', '');
      expect(html).toContain('Imported body 7');
      expect(html).toContain('Imported body 8');
      return route.fulfill({headers:{...headers, 'X-OMI-PDF-Renderer':'test-local', 'X-OMI-PDF-Renderer-Version':'1'},
        contentType:'application/pdf', body:fullPdf});
    }
    expect(request.postDataBuffer()?.toString()).toBe(fullPdf);
    if (url.pathname === '/inspect/pdf-pages') {
      return route.fulfill({headers, json:{pageCount:2, pages:['Első tanulmány Imported body 7','Recenzió Imported body 8']}});
    }
    if (batchSupported) {
      expect(url.pathname).toBe('/slice/pdf-batch');
      expect(url.searchParams.get('ranges')).toBe('1-1,2-2');
      expect(url.searchParams.get('pageCount')).toBe('2');
      expect(url.searchParams.get('sha256')).toBe(parentDigest);
      return route.fulfill({headers,contentType:batchMedia,body:batchFixture()});
    }
    expect(url.pathname).toBe('/slice/pdf');
    return route.fulfill({headers, contentType:'application/pdf',
      body:'%PDF-1.7\nSynthetic slice ' + url.searchParams.get('firstPage') + '\n%%EOF\n'});
  });
  const result = await page.evaluate(async ({handoff, code}) => {
    const {useStudioStore} = await import('/src/app/useStudioStore.ts');
    const {createJournalIssueFromOjsHandoff} = await import('/src/integrations/ojs/importOjsIssue.ts');
    const {loadPublicationStyle, loadPublicationPublisherIdentity} = await import('/src/services/publicationStyleExport.ts');
    const {prepareIssuePdfRangePlan, extractReviewedIssuePdfRanges} = await import('/src/services/issuePdfRangePlanning.ts');
    const {connectWorkstation, selectServerProcessor} = await import('/src/services/publicationProcessor.ts');
    await connectWorkstation(code, AbortSignal.timeout(10000));
    useStudioStore.getState().loadManuscript(createJournalIssueFromOjsHandoff(handoff, 'hu'));
    useStudioStore.getState().checkpoint('export');
    const source = useStudioStore.getState().manuscript;
    const context = {style:loadPublicationStyle(source), identity:loadPublicationPublisherIdentity()};
    const plan = await prepareIssuePdfRangePlan(source, context);
    const ranges = plan.proposals.map((proposal, index) => ({rootSectionId:proposal.rootSectionId, firstPage:index+1, lastPage:index+1}));
    const review = {confirmed:true as const, currentSource:() => source, currentLayoutKey:() => plan.layoutKey};
    const slices = await extractReviewedIssuePdfRanges(plan, ranges, review);
    selectServerProcessor();
    let rejected = false;
    try { await extractReviewedIssuePdfRanges(plan, ranges, review); }
    catch (error) { rejected = error instanceof Error && error.message.includes('destination changed'); }
    return {
      kind:plan.processor.kind, renderer:plan.renderer, version:plan.rendererVersion, pages:plan.pageCount,
      slices:slices.map(slice => ({first:slice.derivation.firstPhysicalPage, last:slice.derivation.lastPhysicalPage,
        parentMatches:slice.derivation.parentPdfSha256 === plan.parentBuild.output.digest.value})),
      rejected,
    };
  }, {handoff:createOjsIssueHandoffFixture(), code});
  expect(result).toEqual({kind:'workstation', renderer:'test-local', version:'1', pages:2,
    slices:[{first:1,last:1,parentMatches:true},{first:2,last:2,parentMatches:true}], rejected:true});
  expect(localJobs).toEqual(batchSupported ? ['/render/pdf','/inspect/pdf-pages',
    '/slice/pdf-batch?'+new URLSearchParams({ranges:'1-1,2-2',pageCount:'2',sha256:parentDigest})] :
    ['/render/pdf','/inspect/pdf-pages','/slice/pdf?firstPage=1&lastPage=1','/slice/pdf?firstPage=2&lastPage=2']);
  expect(remotePosts()).toBe(0);
});

}

test('LCC-02: malformed PDF and inconsistent page evidence fail locally without retries', async ({page}) => {
  const {headers, remotePosts} = await setup(page);
  const jobs: string[] = [];
  await page.route(endpoint + '/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers});
    const path = new URL(request.url()).pathname;
    if (path === '/capability') return route.fulfill({headers, body:'omi-workstation-pdf/1'});
    jobs.push(path);
    if (path === '/inspect/pdf-pages') return route.fulfill({headers, json:{pageCount:3,pages:['one','two']}});
    return route.fulfill({headers, contentType:'application/pdf', body:'Not a PDF'});
  });
  const failures = await page.evaluate(async ({code, fullPdf}) => {
    const {connectWorkstation, capturePublicationProcessor} = await import('/src/services/publicationProcessor.ts');
    const {renderPdfArtifact, inspectRenderedIssuePages, sliceRenderedIssuePdf} = await import('/src/services/vivliostylePdfApi.ts');
    await connectWorkstation(code, AbortSignal.timeout(10000));
    const processor = await capturePublicationProcessor();
    const pdf = new Blob([fullPdf], {type:'application/pdf'});
    const bad = new Blob(['not a PDF'], {type:'application/pdf'});
    const attempts = [
      () => renderPdfArtifact('<p>source</p>', 'test.pdf', undefined, processor),
      () => inspectRenderedIssuePages(pdf, processor),
      () => sliceRenderedIssuePdf(pdf, 1, 1, processor),
      () => inspectRenderedIssuePages(bad, processor),
      () => sliceRenderedIssuePdf(bad, 1, 1, processor),
    ];
    const rejected: boolean[] = [];
    for (const attempt of attempts) {
      try { await attempt(); rejected.push(false); } catch { rejected.push(true); }
    }
    return rejected;
  }, {code,fullPdf});
  expect(failures).toEqual([true,true,true,true,true]);
  expect(jobs).toEqual(['/render/pdf','/inspect/pdf-pages','/slice/pdf']);
  expect(remotePosts()).toBe(0);
});

test('LCC-08i: local package selection changes invalidate previous local and shared-server leases', async ({page}) => {
  const {headers, remotePosts} = await setup(page);
  let localPosts = 0;
  await page.route(endpoint + '/**', route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers});
    if (request.method() === 'POST') localPosts++;
    return route.fulfill({headers, body:'omi-workstation-pdf/1'});
  });
  const result = await page.evaluate(async code => {
    const {connectWorkstation, capturePublicationProcessor, selectServerProcessor,
      clearPublicationProcessorSelection, hasPairedWorkstation} = await import('/src/services/publicationProcessor.ts');
    async function rejects(lease: Awaited<ReturnType<typeof capturePublicationProcessor>>) {
      try {
        await lease.post('/render/pdf', 'application/json', 'application/pdf', '{}');
        return false;
      } catch (error) {
        return error instanceof Error && error.message.includes('destination changed');
      }
    }
    await connectWorkstation(code, AbortSignal.timeout(10000));
    const local = await capturePublicationProcessor();
    clearPublicationProcessorSelection();
    const localRejected = await rejects(local);
    const paired = hasPairedWorkstation();
    selectServerProcessor();
    const shared = await capturePublicationProcessor();
    clearPublicationProcessorSelection();
    const sharedRejected = await rejects(shared);
    return {localRejected, sharedRejected, paired, serverConsent:sessionStorage.getItem('omi.publication.processor.server')};
  }, code);
  expect(result).toEqual({localRejected:true, sharedRejected:true, paired:false, serverConsent:null});
  expect(localPosts).toBe(0);
  expect(remotePosts()).toBe(0);
});


test('LCC-08v: paused local queue preserves destination, priority and cancellation before transmission', async ({page}) => {
  const {headers, remotePosts} = await setup(page);
  const localJobs: string[] = [];
  await page.route(endpoint + '/**', route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({status:204, headers});
    expect(req.headers().authorization).toBe('Bearer ' + code);
    const path = new URL(req.url()).pathname;
    if (path === '/capability') return route.fulfill({headers, body:'omi-workstation-pdf/1'});
    localJobs.push(path);
    return route.fulfill({headers, body:'test result'});
  });
  const result = await page.evaluate(async code => {
    const {connectWorkstation, capturePublicationProcessor, selectServerProcessor} = await import('/src/services/publicationProcessor.ts');
    const {localWorkstationQueue: queue} = await import('/src/services/localWorkstationQueue.ts');
    await connectWorkstation(code, AbortSignal.timeout(10000));
    queue.setEnabled(true);
    queue.setPaused(true);
    const first = await capturePublicationProcessor();
    const stale = first.post('/render/pdf', 'application/json', 'application/pdf', '{}')
      .then(() => false, error => error instanceof Error && error.message.includes('destination changed'));
    const queuedBeforeSwitch = queue.getSnapshot().waiting.length;
    selectServerProcessor();
    const staleRejected = await stale;
    await connectWorkstation(code, AbortSignal.timeout(10000));
    const local = await capturePublicationProcessor();
    const run = async (path: string) => {
      const response = await local.post(path, 'application/json', 'application/json', '{}');
      return response.text();
    };
    const normal = run('/validate/jats');
    const high = run('/render/pdf');
    const cancelled = run('/slice/pdf?private=not-transmitted')
      .then(() => false, error => error instanceof DOMException && error.name === 'AbortError');
    const jobs = queue.getSnapshot().waiting;
    queue.setPriority(jobs[1]!.id, 'high');
    queue.cancel(jobs[2]!.id);
    const cancelledBeforeSend = await cancelled;
    const queuedBeforeResume = queue.getSnapshot().waiting.length;
    queue.setPaused(false);
    const delivered = await Promise.all([normal, high]);
    queue.setEnabled(false);
    return {queuedBeforeSwitch, staleRejected, cancelledBeforeSend, queuedBeforeResume, delivered,
      remaining:queue.getSnapshot().waiting.length};
  }, code);
  expect(result).toEqual({queuedBeforeSwitch:1, staleRejected:true, cancelledBeforeSend:true,
    queuedBeforeResume:2, delivered:['test result','test result'], remaining:0});
  expect(localJobs).toEqual(['/render/pdf','/validate/jats']);
  expect(remotePosts()).toBe(0);
});


test('LCC-08w: compatible local worker receives no document until a one-use permit arrives', async ({page}) => {
  const {headers, remotePosts} = await setup(page);
  const permit = 'c'.repeat(64);
  const cors = {...headers,
    'Access-Control-Allow-Headers':'authorization,content-type,x-omi-workstation-permit',
    'Access-Control-Expose-Headers':'X-OMI-Workstation-Queue'};
  let reserveCount = 0, documentCount = 0;
  let grant!: () => void;
  const gate = new Promise<void>(resolve => { grant = resolve; });
  await page.route(endpoint + '/**', async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({status:204, headers:cors});
    expect(req.headers().authorization).toBe('Bearer ' + code);
    const path = new URL(req.url()).pathname;
    if (path === '/capability') return route.fulfill({headers:{...cors,'X-OMI-Workstation-Queue':'1'},body:'omi-workstation-pdf/1'});
    if (path === '/queue/reserve') {
      reserveCount++;
      expect(req.postData()).toBeNull();
      await gate;
      return route.fulfill({headers:cors,json:{protocol:'omi-workstation-admission/1',permit}});
    }
    if (path === '/queue/release') {
      expect(req.headers()['x-omi-workstation-permit']).toBe(permit);
      expect(req.postData()).toBeNull();
      return route.fulfill({headers:cors,status:204});
    }
    expect(path).toBe('/render/pdf');
    expect(req.headers()['x-omi-workstation-permit']).toBe(permit);
    expect(req.postData()).toBe('{"html":"private specimen"}');
    documentCount++;
    return route.fulfill({headers:cors,body:'test result'});
  });
  const result = page.evaluate(async code => {
    const {connectWorkstation,capturePublicationProcessor} = await import('/src/services/publicationProcessor.ts');
    const {localWorkstationQueue:queue} = await import('/src/services/localWorkstationQueue.ts');
    await connectWorkstation(code,AbortSignal.timeout(10000));
    queue.setEnabled(true);
    const local = await capturePublicationProcessor();
    const response = await local.post('/render/pdf','application/json','application/pdf','{"html":"private specimen"}',AbortSignal.timeout(15000));
    const body = await response.text();
    queue.setEnabled(false);
    return body;
  },code);
  try {
    await expect.poll(() => reserveCount).toBe(1);
    expect(documentCount).toBe(0);
  } finally { grant(); }
  expect(await result).toBe('test result');
  expect(documentCount).toBe(1);
  expect(remotePosts()).toBe(0);
});


test('LCC-08y: recovery-required admission rejection never transmits a document or falls back', async ({page}) => {
  const {headers, remotePosts} = await setup(page);
  const cors = {...headers,
    'Access-Control-Allow-Headers':'authorization,content-type,x-omi-workstation-permit',
    'Access-Control-Expose-Headers':'X-OMI-Workstation-Queue,X-OMI-Workstation-Status'};
  let reserves=0, documents=0;
  await page.route(endpoint + '/**', async route => {
    const req=route.request();
    if(req.method()==='OPTIONS') return route.fulfill({status:204,headers:cors});
    expect(req.headers().authorization).toBe('Bearer ' + code);
    const path=new URL(req.url()).pathname;
    if(path==='/capability') return route.fulfill({headers:{...cors,'X-OMI-Workstation-Queue':'1'},body:'omi-workstation-pdf/1'});
    if(path==='/queue/reserve'){
      reserves++;
      expect(req.postData()).toBeNull();
      return route.fulfill({status:503,headers:{...cors,'X-OMI-Workstation-Status':'cleanup-unverified'},
        json:{error:{code:'WORKSTATION_CLEANUP_UNVERIFIED'}}});
    }
    documents++;
    return route.fulfill({status:500,headers:cors,body:'unexpected request'});
  });
  const result=await page.evaluate(async code=>{
    const {connectWorkstation,capturePublicationProcessor,WorkstationCleanupUnverifiedError}=await import('/src/services/publicationProcessor.ts');
    const {localWorkstationQueue:queue}=await import('/src/services/localWorkstationQueue.ts');
    await connectWorkstation(code,AbortSignal.timeout(10000));
    queue.setEnabled(true);
    const local=await capturePublicationProcessor();
    try {
      await local.post('/render/pdf','application/json','application/pdf','{"html":"private specimen"}',AbortSignal.timeout(15000));
      return false;
    } catch(error) {
      return error instanceof WorkstationCleanupUnverifiedError;
    } finally {queue.setEnabled(false);}
  },code);
  expect(result).toBe(true);
  expect(reserves).toBe(1);
  expect(documents).toBe(0);
  expect(remotePosts()).toBe(0);
});


test('LCC-09d: corrupt local batch never returns partial artifacts or falls back to another destination', async ({page}) => {
  const {headers,remotePosts}=await setup(page);
  const jobs:string[]=[];
  await page.route(endpoint+'/**',route=>{
    const req=route.request();
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    expect(req.headers().authorization).toBe('Bearer '+code);
    const path=new URL(req.url()).pathname;
    if(path==='/capability')return route.fulfill({headers:{...headers,'X-OMI-Workstation-Pdf-Batch':'1',
      'Access-Control-Expose-Headers':'X-OMI-Workstation-Pdf-Batch'},body:'omi-workstation-pdf/1'});
    jobs.push(path);
    const malformed=batchFixture();
    malformed[malformed.length-1]=0; // second artifact's digest is no longer valid.
    return route.fulfill({headers,contentType:batchMedia,body:malformed});
  });
  const result=await page.evaluate(async ({code,fullPdf,parentDigest})=>{
    const {connectWorkstation,capturePublicationProcessor,selectServerProcessor}=await import('/src/services/publicationProcessor.ts');
    const {sliceRenderedIssuePdfBatch}=await import('/src/services/vivliostylePdfApi.ts');
    await connectWorkstation(code,AbortSignal.timeout(10000));
    const processor=await capturePublicationProcessor();
    const pdf=new Blob([fullPdf],{type:'application/pdf'});
    const ranges=[{firstPage:1,lastPage:1},{firstPage:2,lastPage:2}];
    let bad=false,remote=false;
    try{await sliceRenderedIssuePdfBatch(pdf,ranges,2,parentDigest,processor);}
    catch(error){bad=error instanceof Error&&error.message.includes('digest mismatch');}
    selectServerProcessor();
    const shared=await capturePublicationProcessor();
    try{await shared.post('/slice/pdf-batch','application/pdf','application/octet-stream',pdf);}
    catch(error){remote=error instanceof Error&&error.message.includes('No document was transmitted');}
    return {bad,remote};
  },{code,fullPdf,parentDigest});
  expect(result).toEqual({bad:true,remote:true});
  expect(jobs).toEqual(['/slice/pdf-batch']);
  expect(remotePosts()).toBe(0);
});


test('LCC-09f: exact local artifact reuse sends no second request and is invalidated on re-pairing', async ({page}) => {
  const {headers,remotePosts}=await setup(page);
  const localJobs:string[]=[];
  await page.route(endpoint+'/**',route=>{
    const req=route.request();
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    expect(req.headers().authorization).toBe('Bearer '+code);
    const path=new URL(req.url()).pathname;
    if(path==='/capability')return route.fulfill({headers,body:'omi-workstation-pdf/1'});
    expect(path).toBe('/render/pdf');
    localJobs.push(String(req.postDataJSON().html));
    return route.fulfill({headers:{...headers,'X-OMI-PDF-Renderer':'vivliostyle-cli',
      'X-OMI-PDF-Renderer-Version':'11.0.4'},contentType:'application/pdf',body:fullPdf});
  });
  const result=await page.evaluate(async code=>{
    const {connectWorkstation,capturePublicationProcessor,subscribeRenderReuseInvalidation,clearPublicationProcessorSelection}=await import('/src/services/publicationProcessor.ts');
    const {renderPdfArtifact}=await import('/src/services/vivliostylePdfApi.ts');
    const {bindLocalPdfRenderReuseLifecycle,LocalPdfRenderReuse}=await import('/src/services/localPdfRenderReuse.ts');
    const cache=new LocalPdfRenderReuse();
    const unsubscribe=subscribeRenderReuseInvalidation(cache.clear);
    const stopLifecycle=bindLocalPdfRenderReuseLifecycle(cache);
    const source={};
    const run=async(html:string,enabled=true)=>{
      const processor=await capturePublicationProcessor();
      return cache.render({enabled,source,html,fileName:'test.pdf',processor,assertCurrent(){}},
        ()=>renderPdfArtifact(html,'test.pdf',undefined,processor));
    };
    try{
      await connectWorkstation(code,AbortSignal.timeout(10000));
      const first=await run('<p>A</p>');
      const repeated=await run('<p>A</p>');
      const changed=await run('<p>B</p>');
      await connectWorkstation(code,AbortSignal.timeout(10000));
      const repaired=await run('<p>B</p>');
      const fresh=await run('<p>B</p>',false);
      clearPublicationProcessorSelection();
      await connectWorkstation(code,AbortSignal.timeout(10000));
      const cleared=await run('<p>B</p>');
      window.dispatchEvent(new Event('pagehide'));
      const hidden=await run('<p>B</p>');
      const hiddenAgain=await run('<p>B</p>');
      window.dispatchEvent(new Event('pageshow'));
      const shown=await run('<p>B</p>');
      const shownAgain=await run('<p>B</p>');
      return {hits:[first,repeated,changed,repaired,fresh,cleared,hidden,hiddenAgain,shown,shownAgain].map(item=>item.reused),
        identical:first.artifact.blob===repeated.artifact.blob};
    }finally{unsubscribe();stopLifecycle();}
  },code);
  expect(result).toEqual({hits:[false,true,false,false,false,false,false,false,false,true],identical:true});
  expect(localJobs).toEqual(['<p>A</p>', ...Array(7).fill('<p>B</p>')]);
  expect(remotePosts()).toBe(0);
});
