import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { inspectMonitorProfile, importMonitorProof, decodeAutomaticMonitorProof, parseOverprintPaintTrace, importOverprintComparison, decodeAutomaticOverprintComparison, OVERPRINT_IMAGES, importPressProof, decodeAutomaticPressProof, PRESS_PROOF_PLATES, PRESS_PROOF_MAPS, PRESS_PROOF_ICC } from '../src/services/pressProofImport.ts';

const binding = { pdfSha256: 'a'.repeat(64), iccSha256: 'b'.repeat(64), pageCount: 2, spotCount: 0 };
async function fixture(spots = 0) {
  // Synthetic structural PNG headers and chunk boundaries; the browser is
  // responsible for decoding pixels. Real PNGs are tested by the Python pilot.
  const files: File[] = [], artifacts: Record<string,string> = {};
  for (const name of [...PRESS_PROOF_PLATES, ...PRESS_PROOF_MAPS, ...(spots ? [] : PRESS_PROOF_ICC)]) {
    const bytes = new Uint8Array(58), view = new DataView(bytes.buffer);
    bytes.set([137,80,78,71,13,10,26,10]);
    view.setUint32(8,13); view.setUint32(12,0x49484452); view.setUint32(16,2); view.setUint32(20,1);
    bytes[24] = 8; bytes[25] = name.startsWith('icc-') ? 2 : 0;
    view.setUint32(33,1); view.setUint32(37,0x49444154); view.setUint32(46,0); view.setUint32(50,0x49454e44);
    artifacts[name] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), v => v.toString(16).padStart(2,'0')).join('');
    files.push(new File([bytes],name,{type:'image/png'}));
  }
  const report = { protocol:'omi-press-proof-pilot/1', scope:'advisory-rendered-process-plates',
    pdfSha256:binding.pdfSha256, iccSha256:binding.iccSha256, page:2, dpi:96, width:2, height:1, pixelCount:2,
    reportedDocumentSpotCount:spots, additionalSeparationCount:0, rgbProof:spots?'not-run-spot-inks':'rendered',
    processTacMaximumPercent:300, processTacThresholdPercent:250, pixelsAboveThreshold:1, artifacts };
  return { files, report, pack: (overrides = {}) => [...files, new File([JSON.stringify({...report,...overrides})],'proof-report.json')] };
}

test('proof import binds images and page to reviewed PDF and ICC report', async () => {
  const f = await fixture();
  const result = await importPressProof(f.pack(),binding);
  assert.equal(result.page,2);
  assert.equal(result.images.size,8);
  assert.equal(result.images.get('cyan.png')?.type,'image/png');
  assert.equal(result.processTacMaximumPercent,300);
  await assert.rejects(importPressProof(f.pack(),{...binding,pdfSha256:'c'.repeat(64)}));
  await assert.rejects(importPressProof(f.pack(),{...binding,iccSha256:'c'.repeat(64)}));
  await assert.rejects(importPressProof(f.pack({page:3}),binding));
  await assert.rejects(importPressProof(f.pack({width:4_000_000,height:2}),binding));
  await assert.rejects(importPressProof(f.pack({pixelsAboveThreshold:0}),binding));
  await assert.rejects(importPressProof(f.pack().slice(1),binding));
  const corrupt = f.pack();
  const altered = new Uint8Array(await corrupt[0]!.arrayBuffer()); altered[41] = 99;
  corrupt[0] = new File([altered],corrupt[0]!.name);
  await assert.rejects(importPressProof(corrupt,binding));
  const duplicate = f.pack(); duplicate[1] = duplicate[0]!;
  await assert.rejects(importPressProof(duplicate,binding));
});
test('spot declaration prevents CMYK-only ICC view and cancellation rejects results', async () => {
  const f = await fixture(1);
  const result = await importPressProof(f.pack(),{...binding,spotCount:1});
  assert.equal(result.images.size,6);
  assert.equal(result.images.has('icc-relative.png'),false);
  await assert.rejects(importPressProof(f.pack({rgbProof:'rendered'}),{...binding,spotCount:1}));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(importPressProof(f.pack(),{...binding,spotCount:1},controller.signal),{name:'AbortError'});
});


test('server binary proof binds requested page and threshold and rejects truncated or appended blocks', async () => {
  const f = await fixture();
  const report = new TextEncoder().encode(JSON.stringify(f.report));
  const parts: Uint8Array[] = [report];
  for (const name of Object.keys(f.report.artifacts).sort()) {
    parts.push(new Uint8Array(await f.files.find(file => file.name === name)!.arrayBuffer()));
  }
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength + 4, 0));
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const part of parts) {
    view.setUint32(offset, part.byteLength); offset += 4;
    bytes.set(part, offset); offset += part.byteLength;
  }
  const result = await decodeAutomaticPressProof(bytes.buffer, binding, 2, 250);
  assert.equal(result.images.size, 8);
  assert.equal(result.page, 2);
  await assert.rejects(decodeAutomaticPressProof(bytes.buffer, binding, 1, 250));
  await assert.rejects(decodeAutomaticPressProof(bytes.buffer, binding, 2, 300));
  await assert.rejects(decodeAutomaticPressProof(bytes.buffer.slice(0, -1), binding, 2, 250));
  const appended = new Uint8Array(bytes.length + 1); appended.set(bytes);
  await assert.rejects(decodeAutomaticPressProof(appended.buffer, binding, 2, 250));
});


test('v2 spot artifacts are independently hash-bound and use fixed ordered names', async () => {
  const f = await fixture(1);
  const bytes = await f.files.find(file => file.name === 'cyan.png')!.arrayBuffer();
  const spot = new File([bytes], 'spot-01.png', {type:'image/png'});
  const report = { ...f.report, protocol:'omi-press-proof-pilot/2',
    additionalSeparationCount:1, spotPlates:[{name:'OMI Red',artifact:'spot-01.png'}],
    artifacts:{...f.report.artifacts, 'spot-01.png':f.report.artifacts['cyan.png']} };
  const pack = (overrides = {}) => [...f.files,spot,new File([JSON.stringify({...report,...overrides})],'proof-report.json')];
  const b = {...binding,spotCount:1};
  const result = await importPressProof(pack(),b);
  assert.deepEqual(result.spotPlates,[{name:'OMI Red',artifact:'spot-01.png'}]);
  assert.equal(result.images.size,7);
  assert.equal(result.images.has('icc-relative.png'),false);
  for (const changes of [
    {spotPlates:[]}, {spotPlates:[{name:'../Red',artifact:'spot-01.png'}]},
    {spotPlates:[{name:'Cyan',artifact:'spot-01.png'}]},
    {spotPlates:[{name:'Red',artifact:'../spot-01.png'}]},
    {spotPlates:[{name:'Red',artifact:'spot-02.png'}]},
    {protocol:'omi-press-proof-pilot/1'}, {additionalSeparationCount:2},
  ]) await assert.rejects(importPressProof(pack(changes),b));
  await assert.rejects(importPressProof(pack({artifacts:{...report.artifacts,'spot-01.png':'0'.repeat(64)}}),b));
  const parts=[new TextEncoder().encode(JSON.stringify(report))];
  for(const name of Object.keys(report.artifacts).sort()) {
    const file=[...f.files,spot].find(item=>item.name===name)!;
    parts.push(new Uint8Array(await file.arrayBuffer()));
  }
  const body=new Uint8Array(parts.reduce((sum,part)=>sum+4+part.byteLength,0)), view=new DataView(body.buffer);
  let offset=0;
  for(const part of parts){view.setUint32(offset,part.byteLength);offset+=4;body.set(part,offset);offset+=part.byteLength;}
  assert.deepEqual((await decodeAutomaticPressProof(body.buffer,b,2,250)).spotPlates,result.spotPlates);
});


test('overprint comparison accepts exactly the bound process-only artifacts and consistent counts',async()=>{
  const f=await fixture(), files:File[]=[], artifacts:Record<string,string>={};
  for(const name of OVERPRINT_IMAGES){
    const from=name.endsWith('-icc.png')?'icc-relative.png':'cyan.png';
    const bytes=await f.files.find(file=>file.name===from)!.arrayBuffer();
    files.push(new File([bytes],name,{type:'image/png'})); artifacts[name]=f.report.artifacts[from]!;
  }
  const empty={changedPixels:0,maxAbsoluteSampleDelta:0};
  const report={protocol:'omi-overprint-comparison/1',scope:'explicit-extgstate-override-process-only',
    pdfSha256:binding.pdfSha256,iccSha256:binding.iccSha256,alternatePdfSha256:'c'.repeat(64),
    page:2,dpi:96,width:2,height:1,pixelCount:2,modifiedGraphicsStates:1,changedPixels:1,
    channels:{cyan:{changedPixels:1,maxAbsoluteSampleDelta:255},magenta:empty,yellow:empty,black:empty},artifacts};
  const pack=(overrides={})=>[...files,new File([JSON.stringify({...report,...overrides})],'comparison-report.json')];
  const result=await importOverprintComparison(pack(),binding);
  assert.equal(result.images.size,12); assert.equal(result.page,2); assert.equal(result.changedPixels,1);
  assert.equal(result.channels.cyan.maxAbsoluteSampleDelta,255);
  const parts=[new TextEncoder().encode(JSON.stringify(report))];
  for(const name of [...OVERPRINT_IMAGES].sort()){
    parts.push(new Uint8Array(await files.find(file=>file.name===name)!.arrayBuffer()));
  }
  const bytes=new Uint8Array(parts.reduce((sum,part)=>sum+4+part.byteLength,0)), view=new DataView(bytes.buffer);
  let offset=0;
  for(const part of parts){view.setUint32(offset,part.byteLength);offset+=4;bytes.set(part,offset);offset+=part.byteLength;}
  assert.equal((await decodeAutomaticOverprintComparison(bytes.buffer,binding,2)).changedPixels,1);
  await assert.rejects(decodeAutomaticOverprintComparison(bytes.buffer,binding,1));
  await assert.rejects(decodeAutomaticOverprintComparison(bytes.buffer.slice(0,-1),binding,2));
  const appended=new Uint8Array(bytes.length+1);appended.set(bytes);
  await assert.rejects(decodeAutomaticOverprintComparison(appended.buffer,binding,2));
  await assert.rejects(decodeAutomaticPressProof(bytes.buffer,binding,2,250));
  for(const changes of [{pdfSha256:'d'.repeat(64)},{iccSha256:'d'.repeat(64)},{page:3},{changedPixels:0},
    {changedPixels:2},{alternatePdfSha256:'invalid'},{width:4_000_001},{channels:{...report.channels,cyan:{changedPixels:1,maxAbsoluteSampleDelta:0}}},
    {artifacts:{...artifacts,'original-cyan.png':'0'.repeat(64)}}]){
    await assert.rejects(importOverprintComparison(pack(changes),binding));
  }
  await assert.rejects(importOverprintComparison(pack(),{...binding,spotCount:1}));
  await assert.rejects(importOverprintComparison(pack().slice(1),binding));
  const controller=new AbortController(); controller.abort();
  await assert.rejects(importOverprintComparison(pack(),binding,controller.signal),{name:'AbortError'});
});


test('paint trace rejects impossible state, duplicate paths and out-of-budget evidence',()=>{
  const entry={path:[3,2],kind:'path',fill:true,stroke:false,fillOverprint:true,strokeOverprint:false,mode:1};
  const trace={status:'scanned',instructions:10,applications:1,activePaints:1,inactivePaints:1,untrackedPaints:0,records:[entry]};
  assert.deepEqual(parseOverprintPaintTrace(trace),trace);
  const located={...entry,fillHull:[0.1,0.2,0.4,0.5]};
  assert.deepEqual(parseOverprintPaintTrace({...trace,records:[located]}),{...trace,records:[located]});
  for(const bad of [{...located,fillHull:[0.4,0.2,0.1,0.5]},{...located,fillHull:[0,0,1.1,1]},
    {...located,kind:'text'},{...located,stroke:true},{...located,fillHull:[0,0,1]},{...located,fillHull:null}]){
    assert.throws(()=>parseOverprintPaintTrace({...trace,records:[bad]}));
  }
  assert.deepEqual(parseOverprintPaintTrace({status:'unavailable'}),{status:'unavailable'});
  for(const changes of [{activePaints:0},{instructions:1},{records:[{...entry,fillOverprint:false}]},
    {records:[{...entry,path:[0]}]},{records:[{...entry,path:Array(14).fill(1)}]},
    {records:[{...entry,mode:2}]},{records:[entry,entry],activePaints:2},{records:[{...entry,text:'private'}]}]){
    assert.throws(()=>parseOverprintPaintTrace({...trace,...changes}));
  }
});


test('monitor proof checks profile structure, identity, embedded bytes and reviewed page',async()=>{
  // Structural fixture only. Real color transforms are exercised in Python.
  const bytes=Buffer.alloc(152);
  bytes.writeUInt32BE(bytes.length,0);bytes.write('mntrRGB ',12,'ascii');bytes.write('XYZ ',20,'ascii');
  bytes.write('acsp',36,'ascii');bytes.writeUInt32BE(1,128);bytes.write('wtpt',132,'ascii');
  bytes.writeUInt32BE(144,136);bytes.writeUInt32BE(8,140);bytes.write('XYZ ',144,'ascii');
  const profile=await inspectMonitorProfile(new Blob([bytes]));
  const hash=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
  assert.equal(profile.sha256,hash(bytes));
  for(const [offset,value] of [[12,'prtr'],[16,'CMYK'],[36,'xxxx']] as const){
    const bad=Buffer.from(bytes);bad.write(value,offset,'ascii');
    await assert.rejects(inspectMonitorProfile(new Blob([bad])));
  }
  const badExtent=Buffer.from(bytes);badExtent.writeUInt32BE(9999,140);
  await assert.rejects(inspectMonitorProfile(new Blob([badExtent])));
  function chunk(type:string,data:Buffer){
    const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length);out.write(type,4,'ascii');data.copy(out,8);
    return out;
  }
  function png(embedded:Buffer,include=true){
    const header=Buffer.alloc(13);header.writeUInt32BE(2);header.writeUInt32BE(1,4);header[8]=8;header[9]=2;
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),
      ...(include?[chunk('iCCP',Buffer.concat([Buffer.from('ICC\0\0'),deflateSync(embedded)]))]:[]),
      chunk('IDAT',deflateSync(Buffer.from([0,255,0,0,127,127,127]))),chunk('IEND',Buffer.alloc(0))]);
  }
  function pack(image:Buffer,overrides={}){
    const artifacts={'monitor-relative.png':hash(image),'monitor-absolute.png':hash(image)};
    const report={protocol:'omi-monitor-proof/1',scope:'icc-tagged-monitor-rgb-advisory',pdfSha256:binding.pdfSha256,
      iccSha256:binding.iccSha256,monitorIccSha256:profile.sha256,page:2,dpi:96,width:2,height:1,
      ghostscript:'10.05.1',pillowLittleCms:'2.16',artifacts,...overrides};
    return [new File([image],'monitor-relative.png'),new File([image],'monitor-absolute.png'),
      new File([JSON.stringify(report)],'monitor-report.json')];
  }
  const image=png(bytes);
  const proof=await importMonitorProof(pack(image),profile,binding);
  assert.equal(proof.page,2);assert.equal(proof.images.size,2);
  const files=pack(image);
  const parts=await Promise.all([files[2]!,files[1]!,files[0]!].map(async file=>Buffer.from(await file.arrayBuffer())));
  const response=Buffer.concat(parts.flatMap(part=>{const prefix=Buffer.alloc(4);prefix.writeUInt32BE(part.length);return [prefix,part];}));
  const envelope=Uint8Array.from(response).buffer;
  assert.equal((await decodeAutomaticMonitorProof(envelope,profile,binding,2)).images.size,2);
  await assert.rejects(decodeAutomaticMonitorProof(envelope,profile,binding,1));
  await assert.rejects(decodeAutomaticMonitorProof(envelope.slice(0,-1),profile,binding,2));
  await assert.rejects(decodeAutomaticMonitorProof(Uint8Array.from(Buffer.concat([response,Buffer.from([0])])).buffer,profile,binding,2));
  await assert.rejects(decodeAutomaticPressProof(envelope,binding,2,0));
  await assert.rejects(importMonitorProof(pack(image,{page:3}),profile,binding));
  await assert.rejects(importMonitorProof(pack(image,{monitorIccSha256:'c'.repeat(64)}),profile,binding));
  await assert.rejects(importMonitorProof(pack(image),profile,{...binding,spotCount:1}));
  await assert.rejects(importMonitorProof(pack(png(bytes,false)),profile,binding));
  const other=Buffer.from(bytes);other[150]=1;
  await assert.rejects(importMonitorProof(pack(png(other)),profile,binding));
  await assert.rejects(importMonitorProof(pack(png(Buffer.concat([bytes,Buffer.alloc(1000)]))),profile,binding));
  const controller=new AbortController();controller.abort();
  await assert.rejects(importMonitorProof(pack(image),profile,binding,controller.signal),{name:'AbortError'});
});


test('stored monitor preference is revalidated and does not trust a stored digest',async()=>{
  const {decodeStoredMonitorProfile}=await import('../src/services/localMonitorProfile.ts');
  const bytes=new Uint8Array(152),view=new DataView(bytes.buffer);
  view.setUint32(0,bytes.length);bytes.set(new TextEncoder().encode('mntrRGB XYZ '),12);
  bytes.set(new TextEncoder().encode('acsp'),36);view.setUint32(128,1);
  bytes.set(new TextEncoder().encode('wtpt'),132);view.setUint32(136,144);view.setUint32(140,8);
  bytes.set(new TextEncoder().encode('XYZ '),144);
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const item={version:1,sha256,bytes:bytes.buffer};
  const restored=await decodeStoredMonitorProfile(item);
  assert.equal(restored?.sha256,sha256);assert.deepEqual(restored?.bytes,bytes);
  assert.equal(await decodeStoredMonitorProfile(undefined),null);
  for(const bad of [null,{...item,version:2},{...item,sha256:'0'.repeat(64)},
    {...item,bytes:new ArrayBuffer(131)},{...item,bytes:bytes},{...item,filename:'private.icc'}]){
    await assert.rejects(decodeStoredMonitorProfile(bad));
  }
  bytes[151]=1;
  await assert.rejects(decodeStoredMonitorProfile(item));
  const controller=new AbortController();controller.abort();
  await assert.rejects(decodeStoredMonitorProfile(undefined,controller.signal),{name:'AbortError'});
});
