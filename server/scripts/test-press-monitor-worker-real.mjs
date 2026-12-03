// Hosted CI only: real worker, AF_UNIX transport and installed proof helper.
// No production socket, physical monitor, API credentials or manuscript input.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPdfWorkerServer } from '../src/workers/pdfWorkerServer.ts';
import { decodeAutomaticMonitorProof, inspectMonitorProfile } from '../../src/services/pressProofImport.ts';

const python='/opt/omi-print/preflight/venv/bin/python';
const printer='/usr/share/color/icc/ghostscript/default_cmyk.icc';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const maxOutput=24*1024*1024;
const asArrayBuffer=bytes=>Uint8Array.from(bytes).buffer;

function fixture(root){
  execFileSync(python,['-I','-c',`
import pathlib, sys
import pikepdf
from PIL import ImageCms
root=pathlib.Path(sys.argv[1])
icc=pathlib.Path(sys.argv[2]).read_bytes()
with pikepdf.Pdf.new() as pdf:
    page=pdf.add_blank_page(page_size=(144,144))
    page.obj["/Contents"]=pdf.make_stream(b"1 0 0 0 k 0 0 72 144 re f 0 1 1 1 k 72 0 72 144 re f")
    profile=pdf.make_stream(icc)
    profile["/N"]=4
    pdf.Root["/OutputIntents"]=pikepdf.Array([pikepdf.Dictionary({
        "/Type":pikepdf.Name("/OutputIntent"), "/S":pikepdf.Name("/GTS_PDFX"),
        "/OutputConditionIdentifier":"CI synthetic CMYK", "/DestOutputProfile":profile,
    })])
    pdf.save(root/"fixture.pdf")
(root/"monitor.icc").write_bytes(ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())
`,root,printer],{timeout:10_000,maxBuffer:64*1024,env:{PATH:'/usr/bin:/bin',LANG:'C'}});
}

function post(socketPath,input){
  return new Promise((resolve,reject)=>{
    const req=request({socketPath,path:'/v1/press-proof',method:'POST',agent:false,headers:{
      'content-type':'application/octet-stream','content-length':String(input.length),
      'x-omi-pdf-user':'synthetic-ci-monitor','connection':'close',
    }},res=>{
      const chunks=[];let size=0;
      res.on('data',chunk=>{
        size+=chunk.length;
        if(size>maxOutput)req.destroy(new Error('Proof response exceeded budget.'));
        else chunks.push(chunk);
      });
      res.on('error',reject);res.on('aborted',()=>reject(new Error('Proof response aborted.')));
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(chunks,size)}));
    });
    const timer=setTimeout(()=>req.destroy(new Error('Proof deadline exceeded.')),110_000);
    req.once('close',()=>clearTimeout(timer));req.on('error',reject);req.end(input);
  });
}

async function main(){
  assert.equal(process.platform,'linux');
  assert.notEqual(process.getuid(),0,'Proof integration must run unprivileged.');
  const root=await mkdtemp(join(tmpdir(),'omi-ci-proof-'));
  const server=createPdfWorkerServer();
  try{
    const scratch=join(root,'work'),socketPath=join(root,'proof.sock');
    await mkdir(scratch,{mode:0o700});
    fixture(root);
    const [pdf,monitor,printerIcc]=await Promise.all([
      readFile(join(root,'fixture.pdf')),readFile(join(root,'monitor.icc')),readFile(printer),
    ]);
    const profile=await inspectMonitorProfile(new Blob([monitor]));
    const binding={pdfSha256:hash(pdf),iccSha256:hash(printerIcc),pageCount:1,spotCount:0};
    assert.equal(profile.sha256,hash(monitor));
    process.env.TMPDIR=scratch;
    process.env.PRINT_PROOF_ENABLED='true';
    process.env.PRINT_ICC_FOGRA51_SHA256=binding.iccSha256;
    process.env.PRINT_MONITOR_PROOF_ENABLED='false';
    function envelope(attachment=monitor,overrides={}){
      const metadata=Buffer.from(JSON.stringify({
        protocol:'omi-press-proof-request/1',...binding,page:1,threshold:0,mode:'monitor-proof',
        monitorIccBytes:attachment.length,monitorIccSha256:hash(attachment),...overrides,
      }));
      const prefix=Buffer.alloc(4);prefix.writeUInt32BE(metadata.length);
      return Buffer.concat([prefix,metadata,pdf,attachment]);
    }
    const listening=once(server,'listening');server.listen(socketPath);await listening;
    async function rejected(input){
      const result=await post(socketPath,input);
      assert.equal(result.status,422);
      assert.equal(result.headers['cache-control'],'no-store');
      assert.deepEqual(await readdir(scratch),[],'Rejected proof must not retain files.');
    }
    await rejected(envelope()); // independently disabled, before native processing
    process.env.PRINT_MONITOR_PROOF_ENABLED='true';
    await rejected(envelope(monitor,{monitorIccSha256:'0'.repeat(64)}));
    await rejected(envelope(monitor,{iccSha256:'0'.repeat(64)}));
    await rejected(envelope(printerIcc)); // correct hash, wrong ICC profile class; real helper
    await rejected(envelope(monitor,{page:2,pageCount:2})); // actual PDF has only one page
    async function verified(){
      const result=await post(socketPath,envelope());
      assert.equal(result.status,200);
      assert.equal(result.headers['content-type'],'application/octet-stream');
      assert.equal(result.headers['cache-control'],'no-store');
      assert.equal(Number(result.headers['content-length']),result.bytes.length);
      const proof=await decodeAutomaticMonitorProof(asArrayBuffer(result.bytes),profile,binding,1);
      assert.equal(proof.monitorIccSha256,hash(monitor));
      assert.equal(proof.page,1);
      assert.deepEqual([proof.width,proof.height],[192,192]);
      assert.deepEqual([...proof.images.keys()].sort(),['absolute','relative']);
      for(const image of proof.images.values())assert.ok(image.size>33);
      await assert.rejects(decodeAutomaticMonitorProof(asArrayBuffer(result.bytes),profile,{...binding,pdfSha256:'0'.repeat(64)},1));
      await assert.rejects(decodeAutomaticMonitorProof(asArrayBuffer(result.bytes.subarray(0,-1)),profile,binding,1));
      assert.deepEqual(await readdir(scratch),[],'Successful proof must not retain files.');
    }
    await verified();
    await rejected(envelope(printerIcc));
    await verified(); // prove admission state resets even after native failure
    assert.equal(hash(await readFile(join(root,'fixture.pdf'))),binding.pdfSha256);
    assert.equal(hash(await readFile(join(root,'monitor.icc'))),profile.sha256);
    console.log('Real monitor proof worker integration passed (synthetic ICC, two accepted jobs, rejected invalid bindings, cleanup and client decoding).');
  }finally{
    if(server.listening)await new Promise((resolve,reject)=>{
      server.close(error=>error?reject(error):resolve());
    });
    await rm(root,{recursive:true,force:true});
  }
}
await main();
