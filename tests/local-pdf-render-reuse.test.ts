import assert from 'node:assert/strict';
import test from 'node:test';
import { bindLocalPdfRenderReuseLifecycle, LocalPdfRenderReuse, LOCAL_RENDER_REUSE_MAX_PDF_BYTES, LOCAL_RENDER_REUSE_MAX_SOURCE_CHARS,
  LOCAL_RENDER_REUSE_TTL_MS } from '../src/services/localPdfRenderReuse.ts';
import type { PublicationProcessorSession } from '../src/services/publicationProcessor.ts';

const validPdf = () => ({ blob: new Blob(['%PDF-1.7\nSynthetic specimen\n%%EOF\n'], {type:'application/pdf'}),
  renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' });
function local(scope = {}) : PublicationProcessorSession {
  return { kind:'workstation', renderReuseScope:scope, assertCurrent() {},
    async post() { throw new Error('test renderer must not use transport'); } };
}

test('reuse is opt-in and returns the identical completed immutable PDF with copied metadata', async t => {
  const cache = new LocalPdfRenderReuse();
  t.after(cache.clear);
  const input = {enabled:false,source:{},html:'<p>Specimen</p>',fileName:'issue.pdf',
    processor:local(),assertCurrent() {}};
  let renders=0;
  const fresh=async()=>{renders++;return validPdf();};
  await cache.render(input,fresh);
  await cache.render(input,fresh);
  assert.equal(renders,2);
  const enabled={...input,enabled:true};
  const first=await cache.render(enabled,fresh);
  const second=await cache.render(enabled,fresh);
  assert.equal(first.reused,false);
  assert.equal(second.reused,true);
  assert.equal(first.artifact.blob,second.artifact.blob);
  first.artifact.rendererVersion='modified';
  second.artifact.renderer='modified';
  const third=await cache.render(enabled,fresh);
  assert.equal(third.artifact.rendererVersion,'11.0.4');
  assert.equal(third.artifact.renderer,'vivliostyle-cli');
  assert.equal(renders,3);
  cache.clear();
  assert.equal((await cache.render(enabled,fresh)).reused,false);
  assert.equal(renders,4);
});

test('exact source, generated HTML, file name and local pairing must all match', async t => {
  const cache=new LocalPdfRenderReuse();
  t.after(cache.clear);
  const source={},scope={};
  let input={enabled:true,source,html:'<p>A</p>',fileName:'issue.pdf',processor:local(scope),assertCurrent() {}};
  let renders=0;
  const fresh=async()=>{renders++;return validPdf();};
  assert.equal((await cache.render(input,fresh)).reused,false);
  // A new captured lease from the same pairing can reuse.
  input={...input,processor:local(scope)};
  assert.equal((await cache.render(input,fresh)).reused,true);
  for(const changed of [
    {...input,html:'<p>B</p>'},
    {...input,fileName:'other.pdf'},
    {...input,source:{}},
    {...input,processor:local({})},
  ]) {
    assert.equal((await cache.render(changed,fresh)).reused,false);
    assert.equal((await cache.render(changed,fresh)).reused,true);
    await cache.render(input,fresh);
  }
  assert.equal(renders,9);
});

test('expiry is not extended by hits; rollback of the wall clock expires the entry', async t => {
  const cache=new LocalPdfRenderReuse();
  t.after(cache.clear);
  let now=10000;
  t.mock.method(Date,'now',()=>now);
  const input={enabled:true,source:{},html:'<p>A</p>',fileName:'a.pdf',processor:local(),assertCurrent() {}};
  const fresh=async()=>validPdf();
  assert.equal((await cache.render(input,fresh)).reused,false);
  now+=LOCAL_RENDER_REUSE_TTL_MS-1;
  assert.equal((await cache.render(input,fresh)).reused,true);
  now++;
  assert.equal((await cache.render(input,fresh)).reused,false);
  now--;
  assert.equal((await cache.render(input,fresh)).reused,false);
});

test('shared, unidentified, oversized and invalid results are never retained', async t => {
  const cache=new LocalPdfRenderReuse();
  t.after(cache.clear);
  const input={enabled:true,source:{},html:'<p>A</p>',fileName:'a.pdf',processor:local(),assertCurrent() {}};
  const shared: PublicationProcessorSession={...local(),kind:'server'};
  const noScope: PublicationProcessorSession={kind:'workstation',assertCurrent(){},async post(){throw new Error('unexpected');}};
  for(const request of [{...input,processor:shared},{...input,processor:noScope},
    {...input,html:'x'.repeat(LOCAL_RENDER_REUSE_MAX_SOURCE_CHARS+1)},{...input,fileName:'x'.repeat(513)}]) {
    assert.equal((await cache.render(request,async()=>validPdf())).reused,false);
    assert.equal((await cache.render(request,async()=>validPdf())).reused,false);
  }
  const tooLarge=new Blob([new Uint8Array(LOCAL_RENDER_REUSE_MAX_PDF_BYTES+1)]);
  for(const result of [{...validPdf(),blob:tooLarge},{...validPdf(),rendererVersion:'unknown'},
    {...validPdf(),blob:new Blob(['%PDF-incomplete'])},{...validPdf(),blob:new Blob(['not a PDF %%EOF'])}]) {
    assert.equal((await cache.render(input,async()=>result)).reused,false);
    assert.equal((await cache.render(input,async()=>result)).reused,false);
  }
});

test('failed or invalidated renders cannot populate the cache; stale callers cannot receive hits', async t => {
  const cache=new LocalPdfRenderReuse();
  t.after(cache.clear);
  let current=true;
  const input={enabled:true,source:{},html:'<p>A</p>',fileName:'a.pdf',processor:local(),
    assertCurrent(){if(!current)throw new Error('changed');}};
  await assert.rejects(cache.render(input,async()=>{throw new Error('render failed');}),/render failed/);
  assert.equal((await cache.render(input,async()=>validPdf())).reused,false);
  current=false;
  await assert.rejects(cache.render(input,async()=>validPdf()),/changed/);
  current=true;
  cache.clear();
  let resolve!: (value: ReturnType<typeof validPdf>)=>void;
  const delayed=new Promise<ReturnType<typeof validPdf>>(done=>{resolve=done;});
  const pending=cache.render(input,()=>delayed);
  cache.clear();
  resolve(validPdf());
  assert.equal((await pending).reused,false);
  assert.equal((await cache.render(input,async()=>validPdf())).reused,false);
  cache.clear();
  await assert.rejects(cache.render(input,async()=>{current=false;return validPdf();}),/changed/);
  current=true;
  assert.equal((await cache.render(input,async()=>validPdf())).reused,false);
});

test('wall clock correction cannot extend the monotonic reuse lifetime', async t => {
  const cache = new LocalPdfRenderReuse();
  t.after(cache.clear);
  let wall = 1000000;
  let monotonic = 100;
  t.mock.method(Date, 'now', () => wall);
  t.mock.method(performance, 'now', () => monotonic);
  const input = {enabled:true,source:{},html:'<p>A</p>',fileName:'a.pdf',processor:local(),assertCurrent() {}};
  const fresh = async () => validPdf();
  assert.equal((await cache.render(input,fresh)).reused,false);
  monotonic += LOCAL_RENDER_REUSE_TTL_MS - 1;
  wall += 100;
  assert.equal((await cache.render(input,fresh)).reused,true);
  monotonic++;
  assert.equal((await cache.render(input,fresh)).reused,false);
});

test('suspended reuse never retains an export or repopulates after visibility changes', async t => {
  const cache = new LocalPdfRenderReuse();
  t.after(cache.clear);
  const input = {enabled:true,source:{},html:'<p>A</p>',fileName:'a.pdf',processor:local(),assertCurrent() {}};
  const fresh = async () => validPdf();
  assert.equal((await cache.render(input,fresh)).reused,false);
  assert.equal((await cache.render(input,fresh)).reused,true);
  cache.setRetentionAllowed(false);
  assert.equal((await cache.render(input,fresh)).reused,false);
  assert.equal((await cache.render(input,fresh)).reused,false);
  cache.setRetentionAllowed(true);
  assert.equal((await cache.render(input,fresh)).reused,false);
  cache.clear();
  let resolve!: (value: ReturnType<typeof validPdf>)=>void;
  const delayed = new Promise<ReturnType<typeof validPdf>>(done=>{resolve=done;});
  const pending = cache.render(input,()=>delayed);
  cache.setRetentionAllowed(false);
  cache.setRetentionAllowed(true);
  resolve(validPdf());
  assert.equal((await pending).reused,false);
  assert.equal((await cache.render(input,fresh)).reused,false);
  assert.equal((await cache.render(input,fresh)).reused,true);
});

test('pagehide, hidden startup and disposal prevent reuse until a visible presented page returns', async t => {
  const cache = new LocalPdfRenderReuse();
  const doc = Object.assign(new EventTarget(), {visibilityState:'hidden' as DocumentVisibilityState});
  const win = new EventTarget();
  const stop = bindLocalPdfRenderReuseLifecycle(cache, doc, win);
  t.after(stop);
  const input = {enabled:true,source:{},html:'<p>A</p>',fileName:'a.pdf',processor:local(),assertCurrent() {}};
  const run = () => cache.render(input,async()=>validPdf());
  const visibility = (value: DocumentVisibilityState) => {
    doc.visibilityState = value;
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  assert.equal((await run()).reused,false);
  assert.equal((await run()).reused,false);
  visibility('visible');
  assert.equal((await run()).reused,false);
  assert.equal((await run()).reused,true);
  visibility('hidden');
  visibility('visible');
  assert.equal((await run()).reused,false);
  assert.equal((await run()).reused,true);
  win.dispatchEvent(new Event('pagehide'));
  visibility('visible');
  assert.equal((await run()).reused,false);
  assert.equal((await run()).reused,false);
  win.dispatchEvent(new Event('pageshow'));
  assert.equal((await run()).reused,false);
  assert.equal((await run()).reused,true);
  stop();
  win.dispatchEvent(new Event('pageshow'));
  visibility('visible');
  assert.equal((await run()).reused,false);
  assert.equal((await run()).reused,false);
});
