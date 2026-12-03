// Operator-only synthetic acceptance and elapsed-time probe; no manuscript inputs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { performance } from 'node:perf_hooks';
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function decode(s,max,digest){
  assert.ok(typeof s==='string'&&s.length<=4*Math.ceil(max/3));
  const b=Buffer.from(s,'base64');
  assert.ok(b.length>0&&b.length<=max&&b.toString('base64')===s);
  assert.equal(hash(b),digest);
  return b;
}
function mapEvidence(bundle,sourceHash,icc,page){
  const m=bundle.report,p=bundle.preview;
  assert.equal(m.protocol,'omi-source-gamut-map/1');
  assert.equal(m.scope,'preconversion-composite-srgb-raster');
  assert.equal(m.status,'rendered');
  assert.equal(m.sourcePdfSha256,sourceHash);
  assert.equal(m.iccSha256,icc);assert.equal(m.page,page);assert.equal(m.dpi,36);
  assert.ok(Number.isInteger(m.width)&&m.width>=1&&m.width<=512&&Number.isInteger(m.height)&&m.height>=1&&m.height<=512);
  assert.equal(m.pixelCount,m.width*m.height);
  assert.ok(hex(m.rgbSha256)&&hex(m.maskSha256));
  const rgb=decode(p.rgbBase64,m.pixelCount*3,m.rgbSha256),mask=decode(p.maskBase64,Math.ceil(m.pixelCount/8),m.maskSha256);
  assert.equal(rgb.length,m.pixelCount*3);assert.equal(mask.length,Math.ceil(m.pixelCount/8));
  let alarms=0;
  for(let i=0;i<mask.length*8;i++)if(mask[i>>3]&(128>>(i&7))){assert.ok(i<m.pixelCount);alarms++;}
  assert.equal(m.alarmPixels,alarms);
  return {page,width:m.width,height:m.height,alarmPixels:alarms,pixelCount:m.pixelCount,rgbSha256:m.rgbSha256};
}
function options(args){
  const m=new Map();
  for(const arg of args){
    const match=/^--(condition|icc-sha256)=(.+)$/.exec(arg);
    if(!match||m.has(match[1]))throw new Error('Invalid option.');
    m.set(match[1],match[2]);
  }
  const condition=m.get('condition')??'fogra51',icc=m.get('icc-sha256');
  if(!['fogra51','fogra52','fogra39','printer-cmyk'].includes(condition)||!hex(icc))throw new Error('Invalid condition or ICC digest.');
  return {condition,icc};
}
function fixture(condition){
  return Buffer.from(JSON.stringify({
    html:'<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A5;margin:12mm}body{font:12pt sans-serif}.next{break-before:page}</style></head><body><p>OMI synthetic color probe 1</p><div style="width:60mm;height:30mm;background:#ff0000"></div><p class="next">OMI synthetic color probe 2</p><div style="width:60mm;height:30mm;background:#808080"></div></body></html>',
    settings:{version:1,standard:'pdfx-4',condition,intent:'relative',blackPointCompensation:true,preserveBlack:true,overprint:'preserve',bleedMm:0,cropMarks:false,maxInkPercent:300,inks:[]},
    retainGamutSource:true,sourceGamutPage:1,
  }));
}
function envelope(pdf,icc,page,mode){
  const meta=Buffer.from(JSON.stringify({protocol:'omi-press-proof-request/1',pdfSha256:hash(pdf),iccSha256:icc,page,pageCount:mode==='source-gamut-map'?2000:2,spotCount:0,threshold:mode?0:300,...(mode?{mode}:{})}));
  const prefix=Buffer.alloc(4);prefix.writeUInt32BE(meta.length);
  return Buffer.concat([prefix,meta,pdf]);
}
function dispatch(path,input,limit,timeout){
  return new Promise((resolve,reject)=>{
    const req=request({socketPath:'/run/omi-pdf-worker.sock',path,method:'POST',headers:{
      'content-type':'application/octet-stream','content-length':String(input.length),'x-omi-pdf-user':'operator-press-color-smoke',
    }},res=>{
      const chunks=[];let size=0;
      res.on('data',chunk=>{size+=chunk.length;if(size>limit)req.destroy(new Error('Response limit exceeded'));else chunks.push(chunk);});
      res.on('error',reject);res.on('aborted',()=>reject(new Error('Response aborted')));
      res.on('end',()=>res.statusCode===200?resolve(Buffer.concat(chunks,size)):reject(new Error('Worker HTTP '+res.statusCode)));
    });
    const timer=setTimeout(()=>req.destroy(new Error('Deadline exceeded')),timeout);
    req.once('close',()=>clearTimeout(timer));req.on('error',reject);req.end(input);
  });
}
function verifyProof(buffer,pdfHash,icc,comparison){
  let offset=0;
  const block=max=>{
    assert.ok(offset+4<=buffer.length);
    const length=buffer.readUInt32BE(offset);offset+=4;
    assert.ok(length>0&&length<=max&&offset+length<=buffer.length);
    const data=buffer.subarray(offset,offset+length);offset+=length;return data;
  };
  const report=JSON.parse(block(64*1024).toString('utf8'));
  assert.ok(comparison?report.protocol==='omi-overprint-comparison/1':['omi-press-proof-pilot/1','omi-press-proof-pilot/2'].includes(report.protocol));
  assert.equal(report.pdfSha256,pdfHash);assert.equal(report.iccSha256,icc);assert.equal(report.page,1);
  assert.equal(report.dpi,96);
  assert.ok(Number.isInteger(report.width)&&report.width>0&&Number.isInteger(report.height)&&report.height>0&&report.width*report.height<=4_000_000);
  const names=comparison?['original','disabled'].flatMap(prefix=>['cyan','magenta','yellow','black','icc'].map(c=>prefix+'-'+c+'.png')).concat(['overprint-difference.png','overprint-changed-mask.png']):
    ['cyan.png','magenta.png','yellow.png','black.png','process-tac.png','process-over-limit.png','icc-relative.png','icc-absolute.png'];
  assert.deepEqual(Object.keys(report.artifacts).sort(),names.sort());
  for(const name of names){
    const image=block(16*1024*1024);
    assert.equal(hash(image),report.artifacts[name]);
    assert.ok(image.length>=33&&image.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
    assert.equal(image.readUInt32BE(16),report.width);assert.equal(image.readUInt32BE(20),report.height);
  }
  assert.equal(offset,buffer.length);
  return {protocol:report.protocol,width:report.width,height:report.height,artifacts:names.length};
}
function selfTest(){
  const source=Buffer.from('%PDF-source'),icc='a'.repeat(64),rgb=Buffer.from([255,0,0,128,128,128]),mask=Buffer.from([128]);
  const bundle={report:{protocol:'omi-source-gamut-map/1',scope:'preconversion-composite-srgb-raster',status:'rendered',
    sourcePdfSha256:hash(source),iccSha256:icc,page:2,dpi:36,width:2,height:1,pixelCount:2,alarmPixels:1,rgbSha256:hash(rgb),maskSha256:hash(mask)},
    preview:{rgbBase64:rgb.toString('base64'),maskBase64:mask.toString('base64')}};
  assert.equal(mapEvidence(bundle,hash(source),icc,2).alarmPixels,1);
  assert.throws(()=>mapEvidence(bundle,hash(source),icc,1));
  assert.throws(()=>mapEvidence({...bundle,report:{...bundle.report,alarmPixels:2}},hash(source),icc,2));
  assert.throws(()=>mapEvidence({...bundle,preview:{...bundle.preview,maskBase64:'AA=='}},hash(source),icc,2));
  const framed=envelope(source,icc,2,'source-gamut-map'),n=framed.readUInt32BE(0);
  assert.equal(JSON.parse(framed.toString('utf8',4,4+n)).page,2);assert.deepEqual(framed.subarray(4+n),source);
  assert.throws(()=>options([]));
  console.log('Color smoke evidence self-test passed; no worker contacted.');
}
async function main(){
  if(process.argv.length===3&&process.argv[2]==='--self-test')return selfTest();
  if(process.platform!=='linux'||process.getuid?.()===0)throw new Error('Authorized non-root socket client required.');
  const config=options(process.argv.slice(2)),timings={};
  let start=performance.now();
  const artifact=JSON.parse((await dispatch('/v1/press',fixture(config.condition),96*1024*1024,610_000)).toString('utf8'));
  timings.prepareMs=Math.round(performance.now()-start);
  const r=artifact.report;
  assert.equal(r.protocol,'omi-press-pdf/1');assert.equal(r.structuralChecks,'passed');assert.equal(r.iccSha256,config.icc);
  assert.equal(r.pageCount,2);assert.deepEqual(r.spotPlates,[]);
  const pdf=decode(artifact.pdf,32*1024*1024,r.pdfSha256),source=decode(artifact.gamutSourcePdf,16*1024*1024,r.sourcePdfSha256);
  assert.equal(pdf.toString('ascii',0,5),'%PDF-');assert.equal(source.toString('ascii',0,5),'%PDF-');
  const first=mapEvidence({report:r.sourceGamutMap,preview:r.sourceGamutMapPreview},hash(source),config.icc,1);
  start=performance.now();
  const second=mapEvidence(JSON.parse((await dispatch('/v1/press-proof',envelope(source,config.icc,2,'source-gamut-map'),1200*1024,30_000)).toString('utf8')),hash(source),config.icc,2);
  timings.sourcePageMs=Math.round(performance.now()-start);
  assert.notEqual(first.rgbSha256,second.rgbSha256);
  start=performance.now();
  const proof=verifyProof(await dispatch('/v1/press-proof',envelope(pdf,config.icc,1),24*1024*1024,110_000),hash(pdf),config.icc,false);
  timings.proofMs=Math.round(performance.now()-start);
  start=performance.now();
  const comparison=verifyProof(await dispatch('/v1/press-proof',envelope(pdf,config.icc,1,'overprint-comparison'),24*1024*1024,110_000),hash(pdf),config.icc,true);
  timings.comparisonMs=Math.round(performance.now()-start);
  console.log(JSON.stringify({schema:'omi-live-color-smoke/1',condition:config.condition,iccSha256:config.icc,
    syntheticPages:2,sourceBytes:source.length,pdfBytes:pdf.length,timings,first,second,proof,comparison},null,2));
}
main().catch(()=>{console.error('Color smoke failed: configuration, transport or evidence mismatch. Inspect isolated worker logs.');process.exitCode=1;});
