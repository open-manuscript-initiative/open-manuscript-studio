import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { inspectPlateOverlap, composeProcessPlates, decodeProcessPlate, loadProcessSamples, loadSpotSamples, proofPixelAt, sampleProcessInk, sampleSpotInk } from '../src/services/pressProcessSamples.ts';
import { PRESS_PROOF_PLATES, type ImportedPressProof, type ProofImageName } from '../src/services/pressProofImport.ts';

function chunk(name:string, data:Uint8Array) {
  const block=Buffer.alloc(12+data.length);
  block.writeUInt32BE(data.length); block.write(name,4,'ascii'); block.set(data,8);
  let crc=0xffffffff;
  for(const byte of block.subarray(4,8+data.length)) {
    crc^=byte;
    for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  block.writeUInt32BE((crc^0xffffffff)>>>0,8+data.length);
  return block;
}
function png(width:number,height:number,rows:Uint8Array,extra:Buffer[] = []) {
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height,4); header[8]=8;
  const compressed=deflateSync(rows), mid=Math.floor(compressed.length/2);
  return new Blob([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),...extra,
    chunk('IDAT',compressed.subarray(0,mid)),chunk('IDAT',compressed.subarray(mid)),chunk('IEND',Buffer.alloc(0))],{type:'image/png'});
}

test('raw grayscale samples recover every PNG filter without display gamma or polarity changes',async()=>{
  // Original rows [10,20,30], [40,50,60], [70,80,90],
  // [100,110,120], [130,140,150] encoded with filters 0–4.
  const raw=Uint8Array.from([0,10,20,30,1,40,10,10,2,30,30,30,3,65,20,20,4,30,10,10]);
  assert.deepEqual([...await decodeProcessPlate(png(3,5,raw),3,5)],
    [245,235,225,215,205,195,185,175,165,155,145,135,125,115,105]);
});
test('rejects invalid dimensions, transparency, filter, short and excess inflation, cancellation',async()=>{
  const valid=png(2,1,Uint8Array.from([0,0,255]));
  await assert.rejects(decodeProcessPlate(valid,1,2));
  const corrupt = new Uint8Array(await valid.arrayBuffer()); corrupt[29] = corrupt[29]! ^ 1;
  await assert.rejects(decodeProcessPlate(new Blob([corrupt]),2,1));
  await assert.rejects(decodeProcessPlate(png(2,1,Uint8Array.from([0,0,255]),[chunk('IDAT',Buffer.alloc(0)),chunk('tEXt',Buffer.from('x\x00y'))]),2,1));
  await assert.rejects(decodeProcessPlate(valid,4_000_001,1));
  await assert.rejects(decodeProcessPlate(png(2,1,Uint8Array.from([5,0,255])),2,1));
  await assert.rejects(decodeProcessPlate(png(2,1,Uint8Array.from([0,0])),2,1));
  await assert.rejects(decodeProcessPlate(png(2,1,Uint8Array.from([0,0,255,1])),2,1));
  await assert.rejects(decodeProcessPlate(png(2,1,Uint8Array.from([0,0,255]),[chunk('tRNS',Buffer.from([0,0]))]),2,1));
  const controller=new AbortController(); controller.abort();
  await assert.rejects(decodeProcessPlate(valid,2,1,controller.signal),{name:'AbortError'});
});
test('all ink channels and total remain independent of selected composite plates',async()=>{
  const images=new Map(PRESS_PROOF_PLATES.map((name,i)=>[name,png(2,1,Uint8Array.from([0,i===0?0:255,i===0?255:0]))]));
  const proof:ImportedPressProof={page:1,width:2,height:1,dpi:96,processTacMaximumPercent:300,processTacThresholdPercent:250,pixelsAboveThreshold:1,pixelCount:2,images,rgbProof:'rendered'};
  const samples=await loadProcessSamples(proof);
  assert.deepEqual(sampleProcessInk(samples,0,0),{channels:[100,0,0,0],tac:100});
  assert.deepEqual(sampleProcessInk(samples,1,0),{channels:[0,100,100,100],tac:300});
  assert.equal(sampleProcessInk(samples,2,0),null);
  assert.equal(sampleProcessInk(samples,.5,0),null);
  assert.deepEqual([...await composeProcessPlates(samples,[true,true,true,true])],[0,255,255,255,0,0,0,255]);
  assert.deepEqual([...await composeProcessPlates(samples,[true,false,false,false])],[0,255,255,255,255,255,255,255]);
  assert.deepEqual([...await composeProcessPlates(samples,[false,false,false,false])],[255,255,255,255,255,255,255,255]);
  assert.equal(sampleProcessInk(samples,1,0)?.tac,300);
  const controller=new AbortController(); controller.abort();
  await assert.rejects(composeProcessPlates(samples,[true,true,true,true],controller.signal),{name:'AbortError'});
});
test('coordinate mapping respects actual raster position at arbitrary display zoom',()=>{
  const rect={left:40,top:50,width:300,height:200};
  assert.deepEqual(proofPixelAt(40,50,rect,3,2),{x:0,y:0});
  assert.deepEqual(proofPixelAt(339,249,rect,3,2),{x:2,y:1});
  assert.equal(proofPixelAt(340,50,rect,3,2),null);
  assert.equal(proofPixelAt(39,50,rect,3,2),null);
  assert.equal(proofPixelAt(40,50,{...rect,width:0},3,2),null);
});


test('named spot readings are independent of CMYK and missing or corrupt evidence stays unknown',async()=>{
  const images=new Map<ProofImageName,Blob>(PRESS_PROOF_PLATES.map((name,i)=>[name,png(2,1,Uint8Array.from([0,i===0?0:255,i===0?255:0]))]));
  images.set('spot-01.png',png(2,1,Uint8Array.from([0,255,0])));
  images.set('spot-02.png',png(2,1,Uint8Array.from([0,127,255])));
  images.set('spot-03.png',new Blob(['not a PNG']));
  const proof:ImportedPressProof={page:1,width:2,height:1,dpi:96,processTacMaximumPercent:300,processTacThresholdPercent:250,pixelsAboveThreshold:1,pixelCount:2,images,rgbProof:'not-run-spot-inks',
    additionalSeparationCount:4,spotPlates:[{name:'Red',artifact:'spot-01.png'},{name:'Blue',artifact:'spot-02.png'},
      {name:'Corrupt',artifact:'spot-03.png'},{name:'Unavailable',artifact:'spot-04.png'}]};
  const process=await loadProcessSamples(proof), spots=await loadSpotSamples(proof);
  assert.deepEqual(sampleSpotInk(spots,0,0)?.map(p=>p.percent),[0,128*100/255,null,null]);
  assert.deepEqual(sampleSpotInk(spots,1,0)?.map(p=>p.percent),[100,0,null,null]);
  assert.equal(sampleProcessInk(process,1,0)?.tac,300);
  await composeProcessPlates(process,[false,false,false,false]);
  assert.equal(sampleSpotInk(spots,1,0)?.[0]?.percent,100);
  assert.equal(sampleSpotInk(spots,2,0),null);
  const controller=new AbortController(); controller.abort();
  await assert.rejects(loadSpotSamples(proof,controller.signal),{name:'AbortError'});
});


test('overlap classifies two independent plates at the exact raw threshold',async()=>{
  const a=Uint8Array.of(255,0,128,0,1,13), b=Uint8Array.of(0,255,255,0,1,12);
  const low=await inspectPlateOverlap(3,2,a,b,1);
  assert.deepEqual([low.firstOnly,low.secondOnly,low.both,low.neither],[1,1,3,1]);
  assert.deepEqual([...low.rgba.slice(0,16)],[0,110,180,255,220,130,0,255,100,45,145,255,255,255,255,255]);
  const higher=await inspectPlateOverlap(3,2,a,b,13);
  assert.deepEqual([higher.firstOnly,higher.secondOnly,higher.both,higher.neither],[2,1,1,2]);
  const swapped=await inspectPlateOverlap(3,2,b,a,13);
  assert.deepEqual([swapped.firstOnly,swapped.secondOnly,swapped.both,swapped.neither],[1,2,1,2]);
  await assert.rejects(inspectPlateOverlap(3,2,a,b,0));
  await assert.rejects(inspectPlateOverlap(3,2,a,b,256));
  await assert.rejects(inspectPlateOverlap(3,2,a,b.subarray(0,5),1));
  await assert.rejects(inspectPlateOverlap(4_000_001,1,a,b,1));
  const controller=new AbortController(); controller.abort();
  await assert.rejects(inspectPlateOverlap(3,2,a,b,1,controller.signal),{name:'AbortError'});
});
