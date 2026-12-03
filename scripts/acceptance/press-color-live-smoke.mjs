// Operator-only synthetic acceptance and elapsed-time probe; no manuscript inputs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
import { deflateSync, inflateSync } from 'node:zlib';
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
  let monitor=false;
  for(const arg of args){
    if(arg==='--monitor'&&!monitor){monitor=true;continue;}
    const match=/^--(condition|icc-sha256)=(.+)$/.exec(arg);
    if(!match||m.has(match[1]))throw new Error('Invalid option.');
    m.set(match[1],match[2]);
  }
  const condition=m.get('condition')??'fogra51',icc=m.get('icc-sha256');
  if(!['fogra51','fogra52','fogra39','printer-cmyk'].includes(condition)||!hex(icc))throw new Error('Invalid condition or ICC digest.');
  return {condition,icc,monitor};
}
function fixture(condition){
  return Buffer.from(JSON.stringify({
    html:'<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A5;margin:12mm}body{font:12pt sans-serif}.next{break-before:page}</style></head><body><p>OMI synthetic color probe 1</p><div style="width:60mm;height:30mm;background:#ff0000"></div><p class="next">OMI synthetic color probe 2</p><div style="width:60mm;height:30mm;background:#808080"></div></body></html>',
    settings:{version:1,standard:'pdfx-4',condition,intent:'relative',blackPointCompensation:true,preserveBlack:true,overprint:'preserve',bleedMm:0,cropMarks:false,maxInkPercent:300,inks:[]},
    retainGamutSource:true,sourceGamutPage:1,
  }));
}
function envelope(pdf,icc,page,mode,monitor){
  assert.equal(mode==='monitor-proof',Buffer.isBuffer(monitor));
  if(monitor)assert.ok(monitor.length>=132&&monitor.length<=8*1024*1024&&pdf.length+monitor.length<=32*1024*1024);
  const meta=Buffer.from(JSON.stringify({protocol:'omi-press-proof-request/1',pdfSha256:hash(pdf),iccSha256:icc,page,pageCount:mode==='source-gamut-map'?2000:2,spotCount:0,threshold:mode?0:300,...(mode?{mode}:{}),...(monitor?{monitorIccBytes:monitor.length,monitorIccSha256:hash(monitor)}:{})}));
  const prefix=Buffer.alloc(4);prefix.writeUInt32BE(meta.length);
  return Buffer.concat([prefix,meta,pdf,...(monitor?[monitor]:[])]);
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
function verifyProof(buffer,pdfHash,icc,comparison,monitor){
  let offset=0;
  const block=max=>{
    assert.ok(offset+4<=buffer.length);
    const length=buffer.readUInt32BE(offset);offset+=4;
    assert.ok(length>0&&length<=max&&offset+length<=buffer.length);
    const data=buffer.subarray(offset,offset+length);offset+=length;return data;
  };
  const report=JSON.parse(block(64*1024).toString('utf8'));
  assert.ok(monitor?report.protocol==='omi-monitor-proof/1':comparison?report.protocol==='omi-overprint-comparison/1':['omi-press-proof-pilot/1','omi-press-proof-pilot/2'].includes(report.protocol));
  assert.equal(report.pdfSha256,pdfHash);assert.equal(report.iccSha256,icc);assert.equal(report.page,1);
  assert.equal(report.dpi,96);
  assert.ok(Number.isInteger(report.width)&&report.width>0&&Number.isInteger(report.height)&&report.height>0&&report.width*report.height<=4_000_000);
  if(monitor){
    assert.equal(report.scope,'icc-tagged-monitor-rgb-advisory');
    assert.equal(report.monitorIccSha256,hash(monitor));
    assert.equal(Object.keys(report).length,12);
  }
  const names=monitor?['monitor-absolute.png','monitor-relative.png']:comparison?['original','disabled'].flatMap(prefix=>['cyan','magenta','yellow','black','icc'].map(c=>prefix+'-'+c+'.png')).concat(['overprint-difference.png','overprint-changed-mask.png']):
    ['cyan.png','magenta.png','yellow.png','black.png','process-tac.png','process-over-limit.png','icc-relative.png','icc-absolute.png'];
  assert.deepEqual(Object.keys(report.artifacts).sort(),names.sort());
  for(const name of names){
    const image=block(16*1024*1024);
    assert.equal(hash(image),report.artifacts[name]);
    assert.ok(image.length>=33&&image.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
    assert.equal(image.readUInt32BE(16),report.width);assert.equal(image.readUInt32BE(20),report.height);
    if(monitor)verifyEmbeddedMonitorIcc(image,monitor);
  }
  assert.equal(offset,buffer.length);
  return {protocol:report.protocol,width:report.width,height:report.height,artifacts:names.length};
}
// A synthetic sRGB display profile, not a real user's monitor calibration.
function syntheticMonitor(){
  const profile=execFileSync('/opt/omi-print/preflight/venv/bin/python',['-I','-c',
    'import sys; from PIL import ImageCms; sys.stdout.buffer.write(ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())'],
    {timeout:10_000,maxBuffer:8*1024*1024,env:{PATH:'/usr/bin:/bin',LANG:'C'}});
  assert.ok(profile.length>=132&&profile.readUInt32BE(0)===profile.length);
  assert.equal(profile.toString('ascii',12,20),'mntrRGB ');
  assert.equal(profile.toString('ascii',36,40),'acsp');
  return profile;
}
function verifyEmbeddedMonitorIcc(image,monitor){
  assert.equal(image.readUInt32BE(8),13);assert.equal(image.toString('ascii',12,16),'IHDR');
  assert.equal(image[24],8);assert.equal(image[25],2);
  let profileSeen=false,imageSeen=false,endSeen=false;
  for(let offset=33;offset<image.length;){
    assert.ok(offset+12<=image.length);
    const length=image.readUInt32BE(offset),type=image.toString('ascii',offset+4,offset+8);
    const start=offset+8,end=start+length;
    assert.ok(end+4<=image.length);
    if(['sRGB','gAMA','cHRM','cICP','tRNS','acTL','fcTL','fdAT'].includes(type))throw new Error('Alternative PNG color or animation declaration.');
    if(type==='IDAT')imageSeen=true;
    if(type==='iCCP'){
      assert.ok(!profileSeen&&!imageSeen);
      const data=image.subarray(start,end),zero=data.indexOf(0);
      assert.ok(zero>=1&&zero<=79&&zero+2<data.length&&data[zero+1]===0);
      assert.deepEqual(inflateSync(data.subarray(zero+2),{maxOutputLength:monitor.length}),monitor);
      profileSeen=true;
    }
    offset=end+4;
    if(type==='IEND'){assert.equal(length,0);assert.equal(offset,image.length);endSeen=true;break;}
  }
  assert.ok(profileSeen&&imageSeen&&endSeen);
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
  assert.equal(options(['--icc-sha256='+icc,'--monitor']).monitor,true);
  assert.throws(()=>options(['--icc-sha256='+icc,'--monitor','--monitor']));
  const monitor=Buffer.alloc(152,42),header=Buffer.alloc(33);
  header.set([137,80,78,71,13,10,26,10]);header.writeUInt32BE(13,8);header.write('IHDR',12);header[24]=8;header[25]=2;
  header.writeUInt32BE(2,16);header.writeUInt32BE(1,20);
  const chunk=(type,data)=>{const head=Buffer.alloc(8);head.writeUInt32BE(data.length);head.write(type,4);return Buffer.concat([head,data,Buffer.alloc(4)]);};
  const iccChunk=chunk('iCCP',Buffer.concat([Buffer.from([73,67,67,0,0]),deflateSync(monitor)]));
  const png=Buffer.concat([header,iccChunk,chunk('IDAT',Buffer.from([1])),chunk('IEND',Buffer.alloc(0))]);
  verifyEmbeddedMonitorIcc(png,monitor);
  assert.throws(()=>verifyEmbeddedMonitorIcc(png,Buffer.alloc(152,43)));
  assert.throws(()=>verifyEmbeddedMonitorIcc(Buffer.concat([header,iccChunk,iccChunk,png.subarray(33+iccChunk.length)]),monitor));
  assert.throws(()=>verifyEmbeddedMonitorIcc(png.subarray(0,-1),monitor));
  const request=envelope(source,icc,1,'monitor-proof',monitor),metaLength=request.readUInt32BE(0);
  assert.equal(JSON.parse(request.toString('utf8',4,4+metaLength)).monitorIccSha256,hash(monitor));
  assert.deepEqual(request.subarray(4+metaLength),Buffer.concat([source,monitor]));
  const report={protocol:'omi-monitor-proof/1',scope:'icc-tagged-monitor-rgb-advisory',pdfSha256:hash(source),iccSha256:icc,monitorIccSha256:hash(monitor),page:1,dpi:96,width:2,height:1,ghostscript:'10.05.1',pillowLittleCms:'2.16',artifacts:{'monitor-absolute.png':hash(png),'monitor-relative.png':hash(png)}};
  const wire=parts=>Buffer.concat(parts.flatMap(part=>{const n=Buffer.alloc(4);n.writeUInt32BE(part.length);return [n,part];}));
  const proof=wire([Buffer.from(JSON.stringify(report)),png,png]);
  assert.equal(verifyProof(proof,hash(source),icc,false,monitor).artifacts,2);
  assert.throws(()=>verifyProof(proof.subarray(0,-1),hash(source),icc,false,monitor));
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
  let monitorProof;
  if(config.monitor){
    const monitor=syntheticMonitor();start=performance.now();
    monitorProof=verifyProof(await dispatch('/v1/press-proof',envelope(pdf,config.icc,1,'monitor-proof',monitor),24*1024*1024,110_000),hash(pdf),config.icc,false,monitor);
    timings.monitorProofMs=Math.round(performance.now()-start);
  }
  console.log(JSON.stringify({schema:'omi-live-color-smoke/1',condition:config.condition,iccSha256:config.icc,
    syntheticPages:2,sourceBytes:source.length,pdfBytes:pdf.length,timings,first,second,proof,comparison,...(monitorProof?{monitorProof}:{} )},null,2));
}
main().catch(()=>{console.error('Color smoke failed: configuration, transport or evidence mismatch. Inspect isolated worker logs.');process.exitCode=1;});
