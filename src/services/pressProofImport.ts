/** Import locally generated advisory proof artifacts. Hash binding is
 * consistency evidence, not a signature or proof of renderer provenance. */
export const PRESS_PROOF_PLATES = ['cyan.png', 'magenta.png', 'yellow.png', 'black.png'] as const;
export const PRESS_PROOF_MAPS = ['process-tac.png', 'process-over-limit.png'] as const;
export const PRESS_PROOF_ICC = ['icc-relative.png', 'icc-absolute.png'] as const;
export type SpotImageName = `spot-0${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}.png`;
export interface ProofSpotPlate { name: string; artifact: SpotImageName }
export type ProofImageName = typeof PRESS_PROOF_PLATES[number] | typeof PRESS_PROOF_MAPS[number] | typeof PRESS_PROOF_ICC[number] | SpotImageName;
export interface PressProofBinding {
  pdfSha256: string;
  iccSha256: string;
  pageCount: number;
  spotCount: number;
}
export interface ImportedPressProof {
  page: number;
  width: number;
  height: number;
  dpi: 96;
  processTacMaximumPercent: number;
  processTacThresholdPercent: number;
  pixelsAboveThreshold: number;
  pixelCount: number;
  images: ReadonlyMap<ProofImageName, Blob>;
  rgbProof: 'rendered' | 'not-run-spot-inks';
  spotPlates?: readonly ProofSpotPlate[];
  additionalSeparationCount?: number;
}
interface LocalProofFile extends Blob { readonly name: string }
const MAX_REPORT_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_PIXELS = 4_000_000;
const digestPattern = /^[a-f0-9]{64}$/;
function invalid(): never { throw new Error('Invalid local press proof bundle.'); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function boundedNumber(value: unknown, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) invalid();
  return value;
}
function assertActive(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}
async function digest(bytes: ArrayBuffer): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
}
function checkPng(buffer: ArrayBuffer, width: number, height: number, rgb: boolean) {
  const b = new Uint8Array(buffer);
  if (b.length < 33 || [137,80,78,71,13,10,26,10].some((n,i) => b[i] !== n)) invalid();
  const view = new DataView(buffer);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
      view.getUint32(16) !== width || view.getUint32(20) !== height ||
      b[24] !== 8 || b[25] !== (rgb ? 2 : 0) || b[26] !== 0 || b[27] !== 0 || b[28] !== 0) invalid();
  // Permit static PNGs only; reject animation and appended payloads. Browser
  // decoding still performs full image validation before display.
  let offset = 33, chunks = 0, idat = false;
  while (offset + 12 <= b.length && ++chunks <= 4096) {
    const length = view.getUint32(offset), type = view.getUint32(offset + 4);
    if (length > b.length - offset - 12) invalid();
    if ([0x6163544c, 0x6663544c, 0x66644154, 0x49484452].includes(type)) invalid();
    if (type === 0x49444154) idat = true;
    offset += length + 12;
    if (type === 0x49454e44) { if (length || !idat || offset !== b.length) invalid(); return; }
  }
  invalid();
}
export async function importPressProof(files: readonly LocalProofFile[], binding: PressProofBinding,
  signal?: AbortSignal): Promise<ImportedPressProof> {
  assertActive(signal);
  if (!digestPattern.test(binding.pdfSha256) || !digestPattern.test(binding.iccSha256) ||
      !Number.isInteger(binding.pageCount) || binding.pageCount < 1 ||
      !Number.isInteger(binding.spotCount) || binding.spotCount < 0 ||
      files.length < 7 || files.length > 15 || files.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) invalid();
  const byName = new Map(files.map(file => [file.name, file]));
  if (byName.size !== files.length) invalid();
  const report = byName.get('proof-report.json');
  if (!report || report.size < 1 || report.size > MAX_REPORT_BYTES) invalid();
  const r = record(JSON.parse(await report.text()));
  assertActive(signal);
  if ((r.protocol !== 'omi-press-proof-pilot/1' && r.protocol !== 'omi-press-proof-pilot/2') || r.scope !== 'advisory-rendered-process-plates' ||
      r.pdfSha256 !== binding.pdfSha256 || r.iccSha256 !== binding.iccSha256 || r.dpi !== 96 ||
      r.reportedDocumentSpotCount !== binding.spotCount) invalid();
  const page = boundedNumber(r.page, 1, binding.pageCount, true);
  const width = boundedNumber(r.width, 1, MAX_PIXELS, true), height = boundedNumber(r.height, 1, MAX_PIXELS, true);
  if (width * height > MAX_PIXELS || r.pixelCount !== width * height) invalid();
  const maximum = boundedNumber(r.processTacMaximumPercent, 0, 400);
  const threshold = boundedNumber(r.processTacThresholdPercent, 0, 400);
  const above = boundedNumber(r.pixelsAboveThreshold, 0, width * height, true);
  if ((maximum > threshold) !== (above > 0)) invalid();
  const extra = boundedNumber(r.additionalSeparationCount, 0, 64, true);
  const rgbProof = binding.spotCount || extra ? 'not-run-spot-inks' : 'rendered';
  if (r.rgbProof !== rgbProof) invalid();
  const spots: ProofSpotPlate[] = [];
  if (r.protocol === 'omi-press-proof-pilot/1') {
    if (r.spotPlates !== undefined) invalid();
  } else {
    if (!Array.isArray(r.spotPlates) || r.spotPlates.length > 8 || r.spotPlates.length !== extra) invalid();
    const seen = new Set(['cyan','magenta','yellow','black','all','none']);
    for (const [index, raw] of r.spotPlates.entries()) {
      const spot = record(raw), name = spot.name, artifact = spot.artifact;
      if (Object.keys(spot).length !== 2 || typeof name !== 'string' ||
          !/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/.test(name) ||
          name !== name.trim() || seen.has(name.toLowerCase()) ||
          artifact !== 'spot-0' + (index + 1) + '.png') invalid();
      seen.add(name.toLowerCase());
      spots.push({ name, artifact: artifact as SpotImageName });
    }
  }
  const expected: ProofImageName[] = [...PRESS_PROOF_PLATES, ...PRESS_PROOF_MAPS, ...(rgbProof === 'rendered' ? PRESS_PROOF_ICC : []), ...spots.map(spot => spot.artifact)];
  const artifacts = record(r.artifacts);
  if (files.length !== expected.length + 1 || Object.keys(artifacts).length !== expected.length) invalid();
  const images = new Map<ProofImageName, Blob>();
  for (const name of expected) {
    assertActive(signal);
    const file = byName.get(name), expectedHash = artifacts[name];
    if (!file || file.size < 33 || file.size > MAX_IMAGE_BYTES || typeof expectedHash !== 'string' || !digestPattern.test(expectedHash)) invalid();
    const bytes = await file.arrayBuffer();
    assertActive(signal);
    checkPng(bytes, width, height, name.startsWith('icc-'));
    if (await digest(bytes) !== expectedHash) invalid();
    assertActive(signal);
    // Never use supplied MIME type, paths or filenames as URLs.
    images.set(name, new Blob([bytes], { type: 'image/png' }));
  }
  return { page, width, height, dpi: 96, processTacMaximumPercent: maximum,
    processTacThresholdPercent: threshold, pixelsAboveThreshold: above, pixelCount: width * height, images, rgbProof, spotPlates: spots, additionalSeparationCount: extra };
}


export const MAX_AUTOMATIC_PROOF_BYTES = 24 * 1024 * 1024;
export const MAX_AUTOMATIC_PROOF_PDF_BYTES = 32 * 1024 * 1024;

/** The isolated service returns bounded binary blocks, avoiding base64
 * expansion. The same importer verifies local and server-supplied artifacts. */
export async function decodeAutomaticPressProof(buffer: ArrayBuffer, binding: PressProofBinding,
  page: number, threshold: number, signal?: AbortSignal): Promise<ImportedPressProof> {
  assertActive(signal);
  if (buffer.byteLength > MAX_AUTOMATIC_PROOF_BYTES || buffer.byteLength < 5) invalid();
  const view = new DataView(buffer);
  let offset = 0;
  function block(max: number): ArrayBuffer {
    if (offset + 4 > view.byteLength) invalid();
    const length = view.getUint32(offset);
    offset += 4;
    if (length < 1 || length > max || length > view.byteLength - offset) invalid();
    const data = buffer.slice(offset, offset + length);
    offset += length;
    return data;
  }
  const reportBytes = block(MAX_REPORT_BYTES);
  const report = record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(reportBytes)));
  if (report.page !== page || report.processTacThresholdPercent !== threshold) invalid();
  const names = Object.keys(record(report.artifacts)).sort();
  const allowed: readonly string[] = [...PRESS_PROOF_PLATES, ...PRESS_PROOF_MAPS, ...PRESS_PROOF_ICC];
  if (names.length < 6 || names.length > 14 || names.some(name => !allowed.includes(name) && !/^spot-0[1-8]\.png$/.test(name))) invalid();
  const files = [new File([reportBytes], 'proof-report.json')];
  for (const name of names) {
    assertActive(signal);
    files.push(new File([block(MAX_IMAGE_BYTES)], name, { type: 'image/png' }));
  }
  if (offset !== buffer.byteLength) invalid();
  return importPressProof(files, binding, signal);
}


export const OVERPRINT_CHANNELS = ['cyan','magenta','yellow','black'] as const;
export type OverprintChannel = typeof OVERPRINT_CHANNELS[number];
export type OverprintImageName = `${'original'|'disabled'}-${OverprintChannel|'icc'}.png` |
  'overprint-difference.png' | 'overprint-changed-mask.png';
export const OVERPRINT_IMAGES: readonly OverprintImageName[] = [
  'original-cyan.png','original-magenta.png','original-yellow.png','original-black.png','original-icc.png',
  'disabled-cyan.png','disabled-magenta.png','disabled-yellow.png','disabled-black.png','disabled-icc.png',
  'overprint-difference.png','overprint-changed-mask.png',
];
export interface OverprintPaintRecord {
  path:number[]; kind:'path'|'text'; fill:boolean; stroke:boolean;
  fillOverprint:boolean; strokeOverprint:boolean; mode:0|1;
  fillHull?: [number,number,number,number];
}
export type OverprintPaintTrace = {status:'unavailable'} | {
  status:'scanned'; instructions:number; applications:number;
  activePaints:number; inactivePaints:number; untrackedPaints:number; records:OverprintPaintRecord[];
};
export function parseOverprintPaintTrace(value:unknown): OverprintPaintTrace {
  const t=record(value);
  if(t.status==='unavailable' && Object.keys(t).length===1) return {status:'unavailable'};
  if(t.status!=='scanned' || Object.keys(t).length!==7 || !Array.isArray(t.records) || t.records.length>100) invalid();
  const instructions=boundedNumber(t.instructions,0,100_000,true), applications=boundedNumber(t.applications,0,100_000,true);
  const activePaints=boundedNumber(t.activePaints,0,100_000,true), inactivePaints=boundedNumber(t.inactivePaints,0,100_000,true);
  const untrackedPaints=boundedNumber(t.untrackedPaints,0,100_000,true);
  if(applications+activePaints+inactivePaints+untrackedPaints>instructions || t.records.length!==Math.min(activePaints,100)) invalid();
  const seen=new Set<string>();
  const records:OverprintPaintRecord[]=t.records.map(raw=>{
    const v=record(raw);
    if(Object.keys(v).length!==(v.fillHull===undefined?7:8) || !Array.isArray(v.path) || !v.path.length || v.path.length>13 ||
      (v.kind!=='path'&&v.kind!=='text') || typeof v.fill!=='boolean' || typeof v.stroke!=='boolean' ||
      typeof v.fillOverprint!=='boolean' || typeof v.strokeOverprint!=='boolean' || (v.mode!==0&&v.mode!==1) ||
      !(v.fill&&v.fillOverprint||v.stroke&&v.strokeOverprint)) invalid();
    const path=v.path.map(n=>boundedNumber(n,1,100_000,true));
    const key=path.join('.');
    if(seen.has(key)) invalid();
    seen.add(key);
    let fillHull:OverprintPaintRecord['fillHull'];
    if(v.fillHull!==undefined){
      if(v.kind!=='path'||!v.fill||!v.fillOverprint||v.stroke||!Array.isArray(v.fillHull)||v.fillHull.length!==4) invalid();
      const [x0,y0,x1,y1]=v.fillHull.map(n=>boundedNumber(n,0,1,false));
      if(x0!>=x1!||y0!>=y1!) invalid();
      fillHull=[x0!,y0!,x1!,y1!];
    }
    return {path,kind:v.kind,fill:v.fill,stroke:v.stroke,fillOverprint:v.fillOverprint,strokeOverprint:v.strokeOverprint,mode:v.mode,
      ...(fillHull?{fillHull}:{})};
  });
  return {status:'scanned',instructions,applications,activePaints,inactivePaints,untrackedPaints,records};
}

export interface ImportedOverprintComparison {
  page: number; width: number; height: number; pixelCount: number;
  modifiedGraphicsStates: number; changedPixels: number;
  paintTrace?: OverprintPaintTrace;
  channels: Record<OverprintChannel, {changedPixels:number;maxAbsoluteSampleDelta:number}>;
  images: ReadonlyMap<OverprintImageName,Blob>;
}

/** Local comparison import; never accept an arbitrary path or identify the
 * altered copy as the reviewed PDF. Hash consistency is not authentication. */
export async function importOverprintComparison(files: readonly LocalProofFile[], binding: PressProofBinding,
  signal?: AbortSignal): Promise<ImportedOverprintComparison> {
  assertActive(signal);
  if (!digestPattern.test(binding.pdfSha256) || !digestPattern.test(binding.iccSha256) ||
      !Number.isInteger(binding.pageCount) || binding.pageCount < 1 || binding.spotCount !== 0 ||
      files.length !== OVERPRINT_IMAGES.length + 1 ||
      files.reduce((total,file)=>total+file.size,0) > MAX_AUTOMATIC_PROOF_BYTES) invalid();
  const byName = new Map(files.map(file=>[file.name,file]));
  const report = byName.get('comparison-report.json');
  if (byName.size !== files.length || !report || report.size < 1 || report.size > MAX_REPORT_BYTES) invalid();
  const r = record(JSON.parse(await report.text()));
  assertActive(signal);
  if (r.protocol !== 'omi-overprint-comparison/1' || r.scope !== 'explicit-extgstate-override-process-only' ||
      r.pdfSha256 !== binding.pdfSha256 || r.iccSha256 !== binding.iccSha256 ||
      typeof r.alternatePdfSha256 !== 'string' || !digestPattern.test(r.alternatePdfSha256) || r.dpi !== 96) invalid();
  const page = boundedNumber(r.page,1,binding.pageCount,true);
  const width = boundedNumber(r.width,1,MAX_PIXELS,true), height = boundedNumber(r.height,1,MAX_PIXELS,true);
  const pixelCount = width*height;
  if (pixelCount > MAX_PIXELS || r.pixelCount !== pixelCount) invalid();
  const modifiedGraphicsStates = boundedNumber(r.modifiedGraphicsStates,0,250_000,true);
  const changedPixels = boundedNumber(r.changedPixels,0,pixelCount,true);
  const rawChannels = record(r.channels);
  if (Object.keys(rawChannels).length !== 4) invalid();
  const channels = {} as ImportedOverprintComparison['channels'];
  let sum = 0, maximum = 0;
  for (const channel of OVERPRINT_CHANNELS) {
    const entry = record(rawChannels[channel]);
    if (Object.keys(entry).length !== 2) invalid();
    const count = boundedNumber(entry.changedPixels,0,pixelCount,true);
    const delta = boundedNumber(entry.maxAbsoluteSampleDelta,0,255,true);
    if ((count>0)!==(delta>0)) invalid();
    channels[channel] = {changedPixels:count,maxAbsoluteSampleDelta:delta};
    sum += count; maximum = Math.max(maximum,count);
  }
  if (changedPixels < maximum || changedPixels > sum) invalid();
  const artifacts = record(r.artifacts);
  if (Object.keys(artifacts).length !== OVERPRINT_IMAGES.length) invalid();
  const images = new Map<OverprintImageName,Blob>();
  for (const name of OVERPRINT_IMAGES) {
    assertActive(signal);
    const file = byName.get(name), hash = artifacts[name];
    if (!file || file.size < 33 || file.size > MAX_IMAGE_BYTES || typeof hash !== 'string' || !digestPattern.test(hash)) invalid();
    const bytes = await file.arrayBuffer();
    assertActive(signal);
    checkPng(bytes,width,height,name.endsWith('-icc.png'));
    if (await digest(bytes)!==hash) invalid();
    assertActive(signal);
    images.set(name,new Blob([bytes],{type:'image/png'}));
  }
  const paintTrace=r.paintTrace===undefined?undefined:parseOverprintPaintTrace(r.paintTrace);
  return {page,width,height,pixelCount,modifiedGraphicsStates,changedPixels,channels,images,paintTrace};
}


/** Binary comparison response, distinct from the ordinary proof protocol.
 * Reuse the local importer for all digest, geometry and count checks. */
export async function decodeAutomaticOverprintComparison(buffer: ArrayBuffer, binding: PressProofBinding,
  page: number, signal?: AbortSignal): Promise<ImportedOverprintComparison> {
  assertActive(signal);
  if (buffer.byteLength > MAX_AUTOMATIC_PROOF_BYTES || buffer.byteLength < 5) invalid();
  const view = new DataView(buffer);
  let offset = 0;
  function block(max: number): ArrayBuffer {
    if (offset + 4 > view.byteLength) invalid();
    const length = view.getUint32(offset);
    offset += 4;
    if (length < 1 || length > max || length > view.byteLength - offset) invalid();
    const data = buffer.slice(offset,offset+length);
    offset += length;
    return data;
  }
  const reportBytes = block(MAX_REPORT_BYTES);
  const report = record(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(reportBytes)));
  if (report.protocol !== 'omi-overprint-comparison/1' || report.page !== page) invalid();
  const names = Object.keys(record(report.artifacts)).sort();
  const expected = [...OVERPRINT_IMAGES].sort();
  if (names.length !== expected.length || names.some((name,index)=>name!==expected[index])) invalid();
  const files = [new File([reportBytes],'comparison-report.json')];
  for (const name of expected) {
    assertActive(signal);
    files.push(new File([block(MAX_IMAGE_BYTES)],name,{type:'image/png'}));
  }
  if (offset !== buffer.byteLength) invalid();
  return importOverprintComparison(files,binding,signal);
}


export interface MonitorProfile {
  sha256:string; bytes:Uint8Array<ArrayBuffer>;
}
export async function inspectMonitorProfile(file:Blob,signal?:AbortSignal):Promise<MonitorProfile> {
  assertActive(signal);
  if(file.size<132||file.size>8*1024*1024) invalid();
  const buffer=await file.arrayBuffer();
  assertActive(signal);
  const bytes=new Uint8Array(buffer), view=new DataView(buffer);
  const ascii=(start:number,length:number)=>String.fromCharCode(...bytes.subarray(start,start+length));
  const count=view.getUint32(128), end=132+12*count;
  if(view.getUint32(0)!==bytes.length||ascii(12,8)!=='mntrRGB '||
     !['XYZ ','Lab '].includes(ascii(20,4))||ascii(36,4)!=='acsp'||count<1||count>1024||end>bytes.length) invalid();
  for(let pos=132;pos<end;pos+=12){
    const start=view.getUint32(pos+4),size=view.getUint32(pos+8);
    if(start%4||start<end||size<8||start+size>bytes.length) invalid();
  }
  const sha256=await digest(buffer);
  assertActive(signal);
  return {sha256,bytes};
}

/** Check the embedded PNG profile byte-for-byte, before browser decoding.
 * Structural checks do not certify a monitor or native color management. */
async function checkMonitorPng(buffer:ArrayBuffer,width:number,height:number,profile:MonitorProfile,signal?:AbortSignal){
  checkPng(buffer,width,height,true);
  const b=new Uint8Array(buffer),view=new DataView(buffer);
  let embedded:Uint8Array<ArrayBuffer>|undefined,seenImage=false;
  for(let pos=33;pos+12<=b.length;){
    const n=view.getUint32(pos),type=view.getUint32(pos+4),start=pos+8,end=start+n;
    if(type===0x49444154) seenImage=true;
    // No alternative color declarations or transparency in this pilot.
    if([0x73524742,0x67414d41,0x6348524d,0x63494350,0x744e5349,0x74494e53,0x74524e53].includes(type)) invalid();
    if(type===0x69434350){
      if(embedded||seenImage) invalid();
      const chunk=b.subarray(start,end),zero=chunk.indexOf(0);
      if(zero<1||zero>79||zero+2>=chunk.length||chunk[zero+1]!==0) invalid();
      embedded=chunk.slice(zero+2);
    }
    pos=end+4;
  }
  if(!embedded) invalid();
  const reader=new Blob([embedded]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let offset=0;
  try{
    while(true){
      assertActive(signal);
      const {done,value}=await reader.read();
      if(done)break;
      if(offset+value.length>profile.bytes.length) invalid();
      for(let i=0;i<value.length;i++) if(value[i]!==profile.bytes[offset+i]) invalid();
      offset+=value.length;
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  if(offset!==profile.bytes.length) invalid();
  assertActive(signal);
}
export interface ImportedMonitorProof {
  page:number; width:number; height:number; monitorIccSha256:string;
  images:ReadonlyMap<'relative'|'absolute',Blob>;
}
export async function importMonitorProof(files:readonly LocalProofFile[],profile:MonitorProfile,binding:PressProofBinding,signal?:AbortSignal):Promise<ImportedMonitorProof>{
  assertActive(signal);
  if(binding.spotCount!==0||files.length!==3||!digestPattern.test(binding.pdfSha256)||!digestPattern.test(binding.iccSha256)||
    !Number.isInteger(binding.pageCount)||binding.pageCount<1||files.reduce((sum,f)=>sum+f.size,0)>24*1024*1024) invalid();
  const byName=new Map(files.map(f=>[f.name,f]));
  const manifest=byName.get('monitor-report.json');
  if(byName.size!==3||!manifest||manifest.size<1||manifest.size>MAX_REPORT_BYTES) invalid();
  const r=record(JSON.parse(await manifest.text()));
  assertActive(signal);
  if(Object.keys(r).length!==12||r.protocol!=='omi-monitor-proof/1'||r.scope!=='icc-tagged-monitor-rgb-advisory'||
     r.pdfSha256!==binding.pdfSha256||r.iccSha256!==binding.iccSha256||r.monitorIccSha256!==profile.sha256||
     r.dpi!==96||typeof r.ghostscript!=='string'||!/^10\.\d+\.\d+$/.test(r.ghostscript)||
     typeof r.pillowLittleCms!=='string'||!/^\d+\.\d+(?:\.\d+)?$/.test(r.pillowLittleCms)) invalid();
  const page=boundedNumber(r.page,1,binding.pageCount,true);
  const width=boundedNumber(r.width,1,MAX_PIXELS,true),height=boundedNumber(r.height,1,MAX_PIXELS,true);
  if(width*height>MAX_PIXELS) invalid();
  const artifacts=record(r.artifacts);
  if(Object.keys(artifacts).length!==2) invalid();
  const images=new Map<'relative'|'absolute',Blob>();
  for(const mode of ['relative','absolute'] as const){
    const name='monitor-'+mode+'.png',file=byName.get(name),hash=artifacts[name];
    if(!file||file.size<33||file.size>MAX_IMAGE_BYTES||typeof hash!=='string'||!digestPattern.test(hash)) invalid();
    const buffer=await file.arrayBuffer();
    assertActive(signal);
    if(await digest(buffer)!==hash) invalid();
    await checkMonitorPng(buffer,width,height,profile,signal);
    images.set(mode,new Blob([buffer],{type:'image/png'}));
  }
  return {page,width,height,monitorIccSha256:profile.sha256,images};
}


/** Distinct automatic monitor bundle, with the same checks as local import. */
export async function decodeAutomaticMonitorProof(buffer:ArrayBuffer,profile:MonitorProfile,binding:PressProofBinding,page:number,signal?:AbortSignal):Promise<ImportedMonitorProof>{
  assertActive(signal);
  if(buffer.byteLength<5||buffer.byteLength>MAX_AUTOMATIC_PROOF_BYTES) invalid();
  const view=new DataView(buffer);
  let offset=0;
  function block(max:number):ArrayBuffer{
    if(offset+4>view.byteLength) invalid();
    const length=view.getUint32(offset);offset+=4;
    if(length<1||length>max||length>view.byteLength-offset) invalid();
    const part=buffer.slice(offset,offset+length);offset+=length;return part;
  }
  const manifest=block(MAX_REPORT_BYTES);
  const r=record(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(manifest)));
  if(r.protocol!=='omi-monitor-proof/1'||r.page!==page) invalid();
  const files=[new File([manifest],'monitor-report.json')];
  for(const name of ['monitor-absolute.png','monitor-relative.png']){
    assertActive(signal);
    files.push(new File([block(MAX_IMAGE_BYTES)],name,{type:'image/png'}));
  }
  if(offset!==buffer.byteLength) invalid();
  return importMonitorProof(files,profile,binding,signal);
}
