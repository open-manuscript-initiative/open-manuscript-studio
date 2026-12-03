import { isTauri } from '@tauri-apps/api/core';
import { getStudioApiBaseUrl } from './studioServer';
import { decodeSourceGamutMap, type RetainedGamutSource, type SourceGamutMapReport } from './printProductionExport';
import { decodeAutomaticPressProof, decodeAutomaticOverprintComparison, decodeAutomaticMonitorProof, type MonitorProfile, MAX_AUTOMATIC_PROOF_BYTES, MAX_AUTOMATIC_PROOF_PDF_BYTES, type PressProofBinding } from './pressProofImport';

async function requestProofBytes(pdf: Blob, binding: PressProofBinding,
  page: number, threshold: number, signal: AbortSignal, comparing: boolean, monitor?:MonitorProfile, sourceMap=false) {
  if (pdf.size < 5 || pdf.size > MAX_AUTOMATIC_PROOF_PDF_BYTES ||
      !Number.isInteger(page) || page < 1 || page > binding.pageCount ||
      !Number.isFinite(threshold) || threshold < 0 || threshold > 400 || ((comparing||monitor) && binding.spotCount !== 0) ||
      (monitor && (comparing||monitor.bytes.length<132||monitor.bytes.length>8*1024*1024||pdf.size+monitor.bytes.length>MAX_AUTOMATIC_PROOF_PDF_BYTES))) throw new Error('INVALID_PRESS_PROOF_REQUEST');
  signal.throwIfAborted();
  const metadata = new TextEncoder().encode(JSON.stringify({ protocol: 'omi-press-proof-request/1',
    ...binding, page, threshold, ...(sourceMap?{mode:'source-gamut-map'}:monitor?{mode:'monitor-proof',monitorIccBytes:monitor.bytes.length,monitorIccSha256:monitor.sha256}:comparing ? {mode:'overprint-comparison'} : {}) }));
  if (metadata.byteLength > 4092) throw new Error('INVALID_PRESS_PROOF_REQUEST');
  const prefix = new ArrayBuffer(4);
  new DataView(prefix).setUint32(0, metadata.byteLength);
  const headers = new Headers({ 'Content-Type': 'application/octet-stream', Accept: 'application/octet-stream' });
  if (isTauri()) {
    headers.set('X-OMI-Native-Client', '1');
    const token = globalThis.localStorage?.getItem('omi_native_session_token');
    if (token) headers.set('Authorization', 'Bearer ' + token);
  }
  const response = await fetch(getStudioApiBaseUrl() + '/api/publication/render/press-proof', {
    method: 'POST', credentials: 'include', headers, signal, body: new Blob([prefix, metadata, pdf,...(monitor?[monitor.bytes]:[])]),
  });
  if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('application/octet-stream')) {
    if (response.status === 401) throw new Error('PRESS_SESSION_REQUIRED');
    // Do not display arbitrary remote error messages.
    throw new Error('PRESS_PROOF_UNAVAILABLE');
  }
  const maxResponse=sourceMap?1200*1024:MAX_AUTOMATIC_PROOF_BYTES;
  const length = Number(response.headers.get('content-length'));
  if (length > maxResponse) {
    await response.body.cancel(); throw new Error('INVALID_PRESS_PROOF_RESPONSE');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponse) throw new Error('INVALID_PRESS_PROOF_RESPONSE');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes.buffer;
}


export async function requestAutomaticPressProof(pdf:Blob,binding:PressProofBinding,page:number,threshold:number,signal:AbortSignal) {
  return decodeAutomaticPressProof(await requestProofBytes(pdf,binding,page,threshold,signal,false),binding,page,threshold,signal);
}

export async function requestAutomaticOverprintComparison(pdf:Blob,binding:PressProofBinding,page:number,signal:AbortSignal) {
  // TAC threshold is unused in the comparison report: no implicit printer limit.
  return decodeAutomaticOverprintComparison(await requestProofBytes(pdf,binding,page,0,signal,true),binding,page,signal);
}


export async function requestAutomaticMonitorProof(pdf:Blob,binding:PressProofBinding,page:number,profile:MonitorProfile,signal:AbortSignal){
  return decodeAutomaticMonitorProof(await requestProofBytes(pdf,binding,page,0,signal,false,profile),profile,binding,page,signal);
}


export async function requestSourceGamutPage(source:RetainedGamutSource,page:number,signal:AbortSignal){
  if(source.pdf.size>16*1024*1024||!Number.isInteger(page)||page<1||page>2000)throw new Error('Invalid source page.');
  // The actual source page count is checked by the isolated PDF parser.
  // pageCount here is only the bounded request ceiling, not a document count.
  const bytes=await requestProofBytes(source.pdf,{pdfSha256:source.sourcePdfSha256,iccSha256:source.iccSha256,pageCount:2000,spotCount:0},page,0,signal,false,undefined,true);
  const bundle=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as {report?:SourceGamutMapReport;preview?:unknown};
  if(!bundle||typeof bundle!=='object'||Object.keys(bundle).length!==2||bundle.report?.status!=='rendered')throw new Error('Invalid source map.');
  const result=await decodeSourceGamutMap({sourcePdfSha256:source.sourcePdfSha256,iccSha256:source.iccSha256,sourceGamutMap:bundle.report},bundle.preview,signal,page);
  if(!result)throw new Error('Unavailable source map.');
  return result;
}
