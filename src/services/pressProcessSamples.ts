import { PRESS_PROOF_PLATES, type ImportedPressProof, type ProofSpotPlate } from './pressProofImport.ts';

export type ProcessPlate = typeof PRESS_PROOF_PLATES[number];
export type ProcessSamples = { width: number; height: number; planes: readonly Uint8Array[] };
const MAX_PIXELS = 4_000_000;
const MAX_PNG_BYTES = 16 * 1024 * 1024;
function active(signal?: AbortSignal) { signal?.throwIfAborted(); }
function invalid(): never { throw new Error('Invalid process plate samples.'); }
async function yieldTask(signal?: AbortSignal) {
  await new Promise<void>(resolve => { setTimeout(resolve, 0); });
  active(signal);
}
const crcTable = Uint32Array.from({length:256},(_,index)=>{
  let crc=index;
  for(let bit=0;bit<8;bit++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  return crc>>>0;
});
async function checkChunkCrc(bytes:Uint8Array, view:DataView, offset:number, length:number, signal?:AbortSignal) {
  let crc=0xffffffff;
  const end=offset+8+length;
  for(let start=offset+4;start<end;start+=131072) {
    for(let i=start;i<Math.min(end,start+131072);i++) crc=(crc>>>8)^crcTable[(crc^bytes[i]!)&255]!;
    if(end-start>131072) await yieldTask(signal);
  }
  if(((crc^0xffffffff)>>>0)!==view.getUint32(end)) invalid();
}
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c, pa = Math.abs(p-a), pb = Math.abs(p-b), pc = Math.abs(p-c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Recover raw 8-bit grayscale samples without display color management.
 * PNG inflation is streamed and bounded to exactly the expected scanlines.
 * Only the already hash-checked static proof images are passed here. */
export async function decodeProcessPlate(blob: Blob, width: number, height: number, signal?: AbortSignal): Promise<Uint8Array> {
  active(signal);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width * height > MAX_PIXELS || blob.size < 33 || blob.size > MAX_PNG_BYTES) invalid();
  const buffer = await blob.arrayBuffer();
  active(signal);
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  if ([137,80,78,71,13,10,26,10].some((n,i) => bytes[i] !== n) ||
      view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
      view.getUint32(16) !== width || view.getUint32(20) !== height ||
      bytes[24] !== 8 || bytes[25] !== 0 || bytes[26] || bytes[27] || bytes[28]) invalid();
  await checkChunkCrc(bytes,view,8,13,signal);
  const parts: BlobPart[] = [];
  let offset = 33, chunks = 0, ended = false, idatClosed = false;
  while (offset + 12 <= bytes.length && ++chunks <= 4096) {
    const length = view.getUint32(offset), type = view.getUint32(offset + 4);
    if (length > bytes.length - offset - 12) invalid();
    await checkChunkCrc(bytes,view,offset,length,signal);
    // Reject animation, transparency and unexpected critical chunks.
    if ([0x6163544c,0x6663544c,0x66644154,0x74524e53,0x49484452].includes(type)) invalid();
    if (type === 0x49444154) {
      if(idatClosed) invalid();
      parts.push(buffer.slice(offset+8,offset+8+length));
    }
    else if (type === 0x49454e44) {
      if (length || offset + 12 !== bytes.length) invalid();
      ended = true; break;
    } else if ((bytes[offset+4]! & 32) === 0) invalid();
    if (type !== 0x49444154 && parts.length) idatClosed = true;
    offset += length + 12;
  }
  if (!ended || !parts.length) invalid();
  active(signal);
  const stride = width + 1, expected = stride * height;
  const raw = new Uint8Array(expected);
  const reader = new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let length = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    active(signal);
    while (true) {
      const { done, value } = await reader.read();
      active(signal);
      if (done) break;
      if (value.byteLength > expected-length) invalid();
      raw.set(value,length); length += value.byteLength;
    }
    if (length !== expected) invalid();
  } finally {
    signal?.removeEventListener('abort',abort);
    await reader.cancel().catch(() => {}); reader.releaseLock();
  }
  const pixels = new Uint8Array(width*height);
  let work = 0;
  for (let y=0;y<height;y++) {
    const src = y*stride, dest = y*width, filter = raw[src]!;
    if (filter > 4) invalid();
    for (let x=0;x<width;x++) {
      const left = x ? pixels[dest+x-1]! : 0, up = y ? pixels[dest+x-width]! : 0;
      const corner = x && y ? pixels[dest+x-width-1]! : 0;
      const prediction = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left+up)>>1 : filter === 4 ? paeth(left,up,corner) : 0;
      pixels[dest+x] = (raw[src+x+1]! + prediction) & 255;
    }
    work += width;
    if (work >= 131072) { work=0; await yieldTask(signal); }
  }
  // Proof TIFF/PNG polarity: zero = solid ink; 255 = no ink.
  for (let start=0;start<pixels.length;start+=131072) {
    for(let i=start;i<Math.min(pixels.length,start+131072);i++) pixels[i]=255-pixels[i]!;
    await yieldTask(signal);
  }
  return pixels;
}

export async function loadProcessSamples(proof: ImportedPressProof, signal?: AbortSignal): Promise<ProcessSamples> {
  const planes: Uint8Array[] = [];
  for (const name of PRESS_PROOF_PLATES) {
    const blob = proof.images.get(name);
    if (!blob) invalid();
    planes.push(await decodeProcessPlate(blob,proof.width,proof.height,signal));
  }
  return { width: proof.width, height: proof.height, planes };
}

export function sampleProcessInk(samples: ProcessSamples, x: number, y: number) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= samples.width || y >= samples.height) return null;
  const index = y*samples.width+x;
  const raw = samples.planes.map(plane => plane[index]!);
  return { channels: raw.map(value => value*100/255), tac: raw.reduce((sum,value)=>sum+value,0)*100/255 };
}

/** Illustrative subtractive composite of selected process plates only.
 * Not an ICC transform or simulation of a new overprint/knockout decision. */
export async function composeProcessPlates(samples: ProcessSamples, selected: readonly boolean[], signal?: AbortSignal): Promise<Uint8ClampedArray<ArrayBuffer>> {
  if (selected.length !== 4 || samples.planes.length !== 4 ||
      samples.width*samples.height > MAX_PIXELS || samples.planes.some(p=>p.length !== samples.width*samples.height)) invalid();
  const rgba = new Uint8ClampedArray(samples.width*samples.height*4);
  for (let start=0;start<samples.width*samples.height;start+=65536) {
    active(signal);
    const end=Math.min(samples.width*samples.height,start+65536);
    for(let i=start;i<end;i++) {
      const k=selected[3]?255-samples.planes[3]![i]!:255;
      for(let j=0;j<3;j++) rgba[4*i+j]=Math.round((selected[j]?255-samples.planes[j]![i]!:255)*k/255);
      rgba[4*i+3]=255;
    }
    await yieldTask(signal);
  }
  return rgba;
}
export function proofPixelAt(clientX: number, clientY: number, rect: {left:number;top:number;width:number;height:number}, width: number,height:number) {
  if (![clientX,clientY,rect.left,rect.top,rect.width,rect.height,width,height].every(Number.isFinite) ||
      rect.width <= 0 || rect.height <= 0 || width < 1 || height < 1) return null;
  const x = Math.floor((clientX-rect.left)*width/rect.width), y=Math.floor((clientY-rect.top)*height/rect.height);
  return x>=0 && y>=0 && x<width && y<height ? {x,y}:null;
}


export type SpotSamples = {
  width: number;
  height: number;
  plates: readonly { plate: ProofSpotPlate; ink: Uint8Array | null }[];
};

/** Independent spot evidence. Decode sequentially within the page budget.
 * A failed spot plate remains unknown, not zero coverage; process results
 * remain available independently. */
export async function loadSpotSamples(proof: ImportedPressProof, signal?: AbortSignal): Promise<SpotSamples> {
  const spots = proof.spotPlates ?? [];
  if (spots.length > 8 || proof.width * proof.height > MAX_PIXELS) invalid();
  const plates: SpotSamples['plates'][number][] = [];
  for (const plate of spots) {
    active(signal);
    const blob = proof.images.get(plate.artifact);
    let ink: Uint8Array | null = null;
    if (blob) {
      try { ink = await decodeProcessPlate(blob, proof.width, proof.height, signal); }
      catch { active(signal); }
    }
    plates.push({ plate, ink });
  }
  active(signal);
  return { width: proof.width, height: proof.height, plates };
}

/** No spot values are inferred from alternate colors or the process plates. */
export function sampleSpotInk(samples: SpotSamples, x: number, y: number) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= samples.width || y >= samples.height) return null;
  const index = y * samples.width + x;
  return samples.plates.map(({plate, ink}) => ({
    ...plate, percent: ink && ink.length === samples.width * samples.height ? ink[index]! * 100 / 255 : null,
  }));
}


/** Observed co-coverage of two rendered plates, not an operator-level
 * overprint or knockout diagnosis. A threshold of 1 is one raw 8-bit step. */
export type PlateOverlap = {
  width: number; height: number;
  firstOnly: number; secondOnly: number; both: number; neither: number;
  rgba: Uint8ClampedArray<ArrayBuffer>;
};
export async function inspectPlateOverlap(width: number, height: number,
  first: Uint8Array, second: Uint8Array, minSample: number, signal?: AbortSignal): Promise<PlateOverlap> {
  const size = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      size > MAX_PIXELS || first.length !== size || second.length !== size ||
      !Number.isInteger(minSample) || minSample < 1 || minSample > 255) invalid();
  active(signal);
  const rgba = new Uint8ClampedArray(size * 4);
  let firstOnly = 0, secondOnly = 0, both = 0, neither = 0;
  // Diagnostic palette, deliberately unrelated to actual ink appearance.
  const palette = [[255,255,255],[0,110,180],[220,130,0],[100,45,145]] as const;
  for (let start=0; start<size; start+=65536) {
    active(signal);
    for(let i=start;i<Math.min(size,start+65536);i++) {
      const state = (first[i]! >= minSample ? 1 : 0) + (second[i]! >= minSample ? 2 : 0);
      if (state === 3) both++;
      else if (state === 2) secondOnly++;
      else if (state === 1) firstOnly++;
      else neither++;
      const color = palette[state]!;
      rgba[4*i] = color[0]; rgba[4*i+1] = color[1]; rgba[4*i+2] = color[2]; rgba[4*i+3] = 255;
    }
    await yieldTask(signal);
  }
  return {width,height,firstOnly,secondOnly,both,neither,rgba};
}
