import { capturePublicationProcessor, type PublicationProcessorSession } from './publicationProcessor';

// Bind only the verified, immutable Blob identities produced by this module.
// Never persist the processing lease or provider credentials with the document.
const pressArtifactProcessors = new WeakMap<Blob, PublicationProcessorSession>();

export function pressArtifactProcessor(pdf: Blob): PublicationProcessorSession {
  const processor = pressArtifactProcessors.get(pdf);
  if (!processor) throw new Error('PRESS_PROCESSOR_UNBOUND');
  processor.assertCurrent();
  return processor;
}
import { createStoreZipBlob } from './simpleZip';
import { getAppliedPublicationTemplate, PUBLICATION_TEMPLATE_EXTENSION } from '../model/publicationTemplates';
import { canonicalPrintSettings, validatePrintProductionSettings, type PrintProductionSettings } from '../model/printProduction';
import { loadPublicationStyle, renderStyleBasedHtml } from './publicationStyleExport';
import { applyPdfInteractionMode } from './exportPdf';
import type { OmiManuscript } from '../types/omi';
import type { OmiPublicationProfile } from '../model/publicationProfile';
import { assessPrinterProfile, buildPrintValidationPdf } from './printValidationReport';
import { buildPrintJobTicket, printJobTicketText } from './printProductionJobTicket';

export async function buildPressHtml(manuscript: OmiManuscript, profile: OmiPublicationProfile, settings: PrintProductionSettings): Promise<string> {
  validatePrintProductionSettings(settings);
  const original = loadPublicationStyle(manuscript);
  const applied = getAppliedPublicationTemplate(manuscript);
  const style = { ...original, page: { ...original.page, bleed: settings.bleedMm, cropMarks: false } };
  // Renderer makes the actual bleed area. The worker adds marks outside it and
  // verifies the final boxes; it never invents a bleed by stretching artwork.
  const source: OmiManuscript = { ...manuscript, extensions: { ...manuscript.extensions,
    [PUBLICATION_TEMPLATE_EXTENSION]: { version: 1, source: 'document-style', id: 'press-format', name: style.name, ...applied, style },
  } };
  return applyPdfInteractionMode(await renderStyleBasedHtml(source, profile, 'print'), 'print', 'publication');
}

export interface PartialProductionMetrics {
  scope: 'observations'; status: 'sampled' | 'incomplete';
  vectorCmykOperatorCount: number; maxExplicitVectorCmykPercent: number | null;
  imagePlacementCount: number; minImageAxisDpi: number | null;
  sampledCmykImageCount: number; maxSampledCmykPercent: number | null;
  unsampledImageCount: number; unsupportedPlacementCount: number;
  overprintStateCount: number; invalidOverprintStateCount: number;
}
export interface SourceImageGamutRecord {
  page:number; reference:number; width:number; height:number;
  sourceProfile:'assumed-srgb'|'embedded-rgb'; sourceIccSha256?:string;
  samples:number; alarms:number;
}
export type SourceImageGamut = {status:'unavailable'} | {
  status:'sampled'; examinedReferences:number; skippedReferences:number; truncated:boolean;
  records:SourceImageGamutRecord[];
};
export type SourceGamutReport = {status:'unavailable'} | {
  protocol:'omi-source-gamut/1'; scope:'unmapped-device-rgb-declarations-assumed-srgb'; status:'scanned';
  sourcePdfSha256:string; iccSha256:string; engineVersion:number; intent:'relative';
  imageGamut?:SourceImageGamut;
  skippedRgbDeclarations:number; colors:{rgb16:[number,number,number];declarations:number;alarm:boolean}[];
};
export type SourceGamutMapReport = {status:'unavailable'} | {
  status:'rendered'; protocol:'omi-source-gamut-map/1'; scope:'preconversion-composite-srgb-raster';
  sourcePdfSha256:string; iccSha256:string; page:number; dpi:36; width:number; height:number;
  pixelCount:number; alarmPixels:number; engineVersion:number; ghostscript:string;
  rgbSha256:string; maskSha256:string;
};
export interface SourceGamutMapPreview {
  report:Extract<SourceGamutMapReport,{status:'rendered'}>;
  rgb:Uint8Array; mask:Uint8Array;
}
export interface PressOutputReport {
  protocol: string; pdfSha256: string; iccSha256: string; standard: string; settings: PrintProductionSettings;
  sourcePdfSha256?:string; sourceGamut?:SourceGamutReport; sourceGamutMap?:SourceGamutMapReport;
  engine: { version: string }; structuralChecks: string; independentPdfXValidation: string;
  independentPdfXValidationRequired?: boolean;
  partialPreflight?: { protocol: 'omi-partial-preflight/1'; scope: 'partial'; standard: string; sha256: string;
    engine: 'pikepdf'; version: string; status: 'passed'; checks: Record<string, 'passed'>; productionMetrics?: PartialProductionMetrics };
  validator?: { name: string; version: string; standard?: string; sha256?: string };
  pages: { trimMm: [number, number]; bleedMm: number; mediaMm?: [number, number] }[];
  embeddedFontCount: number; spotPlates: string[];
}
/** Older workers reported name/version only. Accept that legacy evidence
 * for optional validation; new required-mode evidence must bind both the
 * standard and digest explicitly. Never show a bare 'passed' assertion. */
export function validateSourceGamutEvidence(report: Pick<PressOutputReport,'sourcePdfSha256'|'iccSha256'|'sourceGamut'>):void {
  const g=report.sourceGamut;
  if(g===undefined) return;
  const fail=()=>{throw new Error('Invalid source gamut evidence.');};
  const integer=(n:unknown,min:number,max:number)=>typeof n==='number'&&Number.isInteger(n)&&n>=min&&n<=max;
  if(!g||typeof g!=='object'||Array.isArray(g)) return fail();
  if(g.status==='unavailable') {
    if(Object.keys(g).length!==1) fail();
    return;
  }
  if(g.status!=='scanned'||Object.keys(g).length!==(g.imageGamut===undefined?9:10)||g.protocol!=='omi-source-gamut/1'||
     g.scope!=='unmapped-device-rgb-declarations-assumed-srgb'||g.intent!=='relative'||
     typeof report.sourcePdfSha256!=='string'||!/^[a-f0-9]{64}$/.test(report.sourcePdfSha256)||
     g.sourcePdfSha256!==report.sourcePdfSha256||g.iccSha256!==report.iccSha256||
     !integer(g.engineVersion,2000,9999)||!integer(g.skippedRgbDeclarations,0,2_000_000)||
     !Array.isArray(g.colors)||g.colors.length>256) return fail();
  const seen=new Set<string>();
  let total=g.skippedRgbDeclarations;
  for(const entry of g.colors) {
    if(!entry||typeof entry!=='object'||Object.keys(entry).length!==3||
       !Array.isArray(entry.rgb16)||entry.rgb16.length!==3||!entry.rgb16.every(n=>integer(n,0,65535))||
       !integer(entry.declarations,1,2_000_000)||typeof entry.alarm!=='boolean') return fail();
    const key=entry.rgb16.join(',');
    if(seen.has(key)) return fail();
    seen.add(key); total+=entry.declarations;
  }
  if(total>2_000_000) fail();
  validateSourceImageGamutEvidence(g.imageGamut);
}

export function validateSourceImageGamutEvidence(g:SourceImageGamut|undefined):void {
  if(g===undefined) return;
  const fail=()=>{throw new Error('Invalid image gamut evidence.');};
  const integer=(n:unknown,min:number,max:number)=>typeof n==='number'&&Number.isInteger(n)&&n>=min&&n<=max;
  if(!g||typeof g!=='object'||Array.isArray(g)) return fail();
  if(g.status==='unavailable'){
    if(Object.keys(g).length!==1) fail();
    return;
  }
  if(g.status!=='sampled'||Object.keys(g).length!==5||typeof g.truncated!=='boolean'||
    !integer(g.examinedReferences,0,128)||!integer(g.skippedReferences,0,128)||
    !Array.isArray(g.records)||g.records.length>32||g.examinedReferences!==g.skippedReferences+g.records.length) return fail();
  let last=0,pixels=0;
  for(const entry of g.records){
    if(!entry||typeof entry!=='object'||Object.keys(entry).length!==(entry.sourceIccSha256===undefined?7:8)||
      !integer(entry.page,1,2000)||!integer(entry.reference,last+1,g.examinedReferences)||
      !integer(entry.width,1,8192)||!integer(entry.height,1,8192)||entry.width*entry.height>4_000_000||
      !integer(entry.samples,1,256)||entry.samples!==Math.min(entry.width*entry.height,256)||!integer(entry.alarms,0,entry.samples)||
      !['assumed-srgb','embedded-rgb'].includes(entry.sourceProfile)||
      (entry.sourceProfile==='embedded-rgb' ? typeof entry.sourceIccSha256!=='string'||!/^[a-f0-9]{64}$/.test(entry.sourceIccSha256) :
      entry.sourceIccSha256!==undefined)) return fail();
    last=entry.reference; pixels+=entry.width*entry.height;
  }
  if(pixels>8_000_000) fail();
}

export function validatePressValidatorEvidence(report: PressOutputReport): void {
  validateSourceGamutEvidence(report);
  const required = report.independentPdfXValidationRequired;
  const validator = report.validator;
  const identity = (value: unknown) => typeof value === 'string' && value.length >= 1 && value.length <= 120
    && value === value.trim() && Array.from(value).every(character => {
    const code = character.charCodeAt(0);
    return code >= 32 && code !== 127;
  });
  const partial = report.partialPreflight;
  if (partial !== undefined) {
    const keys = ['syntax', 'encryption', 'identification', 'output-intent', 'page-boxes', 'font-programs', 'attachments'];
    const extended = [...keys, 'icc-transform', 'color-spaces', 'transparency'];
    const expected = partial?.checks && Object.keys(partial.checks).length === extended.length ? extended : keys;
    if (!partial || partial.protocol !== 'omi-partial-preflight/1' || partial.scope !== 'partial'
      || partial.standard !== report.standard || partial.sha256 !== report.pdfSha256 || partial.engine !== 'pikepdf'
      || !identity(partial.version) || partial.status !== 'passed' || !partial.checks
      || Object.keys(partial.checks).length !== expected.length || expected.some(key => partial.checks[key] !== 'passed')) {
      throw new Error('Invalid partial preflight evidence.');
    }
  }
  const m = partial?.productionMetrics;
  if (m !== undefined) {
    const count = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1_000_000;
    const metric = (v: unknown, max: number) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max);
    if (!m || m.scope !== 'observations' || !['sampled', 'incomplete'].includes(m.status)
      || ![m.vectorCmykOperatorCount, m.imagePlacementCount, m.sampledCmykImageCount, m.unsampledImageCount,
        m.unsupportedPlacementCount, m.overprintStateCount, m.invalidOverprintStateCount].every(count)
      || !metric(m.maxExplicitVectorCmykPercent, 400) || !metric(m.maxSampledCmykPercent, 400) || !metric(m.minImageAxisDpi, 1e9)
      || m.invalidOverprintStateCount > m.overprintStateCount
      || (m.vectorCmykOperatorCount === 0) !== (m.maxExplicitVectorCmykPercent === null)
      || (m.imagePlacementCount === 0) !== (m.minImageAxisDpi === null)
      || (m.sampledCmykImageCount === 0) !== (m.maxSampledCmykPercent === null)
      || (m.status === 'sampled' && (m.unsampledImageCount || m.unsupportedPlacementCount))) {
      throw new Error('Invalid production metric evidence.');
    }
  }
  if (required !== undefined && typeof required !== 'boolean') throw new Error('Invalid independent PDF/X validation evidence.');
  if (report.independentPdfXValidation === 'not-run') {
    if (required || validator !== undefined) throw new Error('Invalid independent PDF/X validation evidence.');
    return;
  }
  if (report.independentPdfXValidation !== 'passed' || !validator || !identity(validator.name) || !identity(validator.version)
    || (validator.standard !== undefined && validator.standard !== report.standard)
    || (validator.sha256 !== undefined && validator.sha256 !== report.pdfSha256)
    || (required !== undefined && (validator.standard !== report.standard || validator.sha256 !== report.pdfSha256))) {
    throw new Error('Invalid independent PDF/X validation evidence.');
  }
}
/** The server emits canonical padded base64. Decode into a single output
 * buffer using bounded temporary strings, yielding between large groups.
 * The caller still verifies the complete PDF SHA-256 before showing it. */
export async function decodePressPdfBase64(value: string, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (value.length % 4 !== 0 || value.length > 90 * 1024 * 1024) throw new Error('Invalid press PDF base64.');
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const output = new Uint8Array(value.length / 4 * 3 - padding);
  const chunkSize = 64 * 1024;
  let written = 0;
  for (let offset = 0; offset < value.length; offset += chunkSize) {
    signal?.throwIfAborted();
    const chunk = value.slice(offset, offset + chunkSize);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(chunk) || (offset + chunkSize < value.length && chunk.includes('='))) {
      throw new Error('Invalid press PDF base64.');
    }
    const decoded = atob(chunk);
    for (let index = 0; index < decoded.length; index++) output[written++] = decoded.charCodeAt(index);
    if ((offset + chunkSize) % (4 * 1024 * 1024) === 0 && offset + chunkSize < value.length) {
      await new Promise<void>(resolve => { setTimeout(resolve, 0); });
    }
  }
  signal?.throwIfAborted();
  if (written !== output.byteLength) throw new Error('Invalid press PDF base64 length.');
  return output;
}

export async function decodeSourceGamutMap(report:Pick<PressOutputReport,'sourcePdfSha256'|'iccSha256'|'sourceGamutMap'>, payload:unknown, signal?:AbortSignal, expectedPage=1):Promise<SourceGamutMapPreview|undefined> {
  const m=report.sourceGamutMap;
  const fail=():never=>{throw new Error('Invalid source gamut map evidence.');};
  if(m===undefined) { if(payload!==undefined) fail(); return; }
  if(!m||typeof m!=='object'||Array.isArray(m)) return fail();
  if(m.status==='unavailable'){
    if(payload!==undefined||Object.keys(m).length!==1) fail();
    return;
  }
  const integer=(n:unknown,min:number,max:number)=>typeof n==='number'&&Number.isInteger(n)&&n>=min&&n<=max;
  const digest=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
  if(m.status!=='rendered'||Object.keys(m).length!==15||m.protocol!=='omi-source-gamut-map/1'||
    m.scope!=='preconversion-composite-srgb-raster'||!digest(m.sourcePdfSha256)||!digest(m.iccSha256)||
    m.sourcePdfSha256!==report.sourcePdfSha256||m.iccSha256!==report.iccSha256||!integer(m.page,1,2000)||m.page!==expectedPage||m.dpi!==36||
    !integer(m.width,1,512)||!integer(m.height,1,512)||m.pixelCount!==m.width*m.height||
    !integer(m.alarmPixels,0,m.pixelCount)||!integer(m.engineVersion,2000,9999)||
    typeof m.ghostscript!=='string'||!/^10\.\d+\.\d+$/.test(m.ghostscript)||!digest(m.rgbSha256)||!digest(m.maskSha256)||
    !payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).length!==2) return fail();
  const p=payload as Record<string,unknown>;
  async function decode(encoded:unknown,length:number,hash:string){
    signal?.throwIfAborted();
    if(typeof encoded!=='string'||encoded.length!==4*Math.ceil(length/3)) return fail();
    const raw=atob(encoded);
    if(raw.length!==length||btoa(raw)!==encoded) return fail();
    const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
    const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    signal?.throwIfAborted();
    if(actual!==hash) return fail();
    return bytes;
  }
  const rgb=await decode(p.rgbBase64,m.pixelCount*3,m.rgbSha256);
  const mask=await decode(p.maskBase64,Math.ceil(m.pixelCount/8),m.maskSha256);
  let count=0;
  for(let i=0;i<mask.length*8;i++){
    if(mask[i>>3]! & (128>>(i&7))){
      if(i>=m.pixelCount) fail();
      count++;
    }
  }
  if(count!==m.alarmPixels) fail();
  return {report:m,rgb,mask};
}

export interface RetainedGamutSource {pdf:Blob; sourcePdfSha256:string; iccSha256:string;}
export interface PreparedPressPackage {
  readonly processorKind: PublicationProcessorSession['kind'];
  pdf: Blob; validationPdf: Blob; report: PressOutputReport; sourceGamutMapPreview?:SourceGamutMapPreview; gamutSource?:RetainedGamutSource; jobTicket: ReturnType<typeof buildPrintJobTicket>; rendererVersion: string;
  buildArchive(signal?: AbortSignal): Promise<Blob>;
}
export async function requestPressPackage(html: string, settings: PrintProductionSettings, signal?: AbortSignal, sourceGamutPage=1, retainGamutSource=false): Promise<PreparedPressPackage> {
  validatePrintProductionSettings(settings);
  if(!Number.isInteger(sourceGamutPage)||sourceGamutPage<1||sourceGamutPage>2000) throw new Error('Invalid source gamut page.');
  const processor = await capturePublicationProcessor(signal);
  const response = await processor.post('/render/press', 'application/json', 'application/json',
    JSON.stringify({ html, settings, ...(sourceGamutPage === 1 ? {} : { sourceGamutPage }), ...(retainGamutSource ? { retainGamutSource: true } : {}) }), signal);
  if (!response.ok) {
    if (response.status === 401) {
      await response.body?.cancel().catch(() => {});
      throw new Error('PRESS_SESSION_REQUIRED');
    }
    if (response.status === 503) {
      const failure = await response.json().catch(() => null) as { error?: { code?: string } } | null;
      const code = failure?.error?.code;
      if (typeof code === 'string' && [
        'PRESS_WORKER_INCOMPATIBLE', 'PRESS_WORKER_BUSY', 'PRESS_PROCESSING_FAILED', 'PRESS_WORKER_TIMEOUT',
        'PRESS_VALIDATION_POLICY_FAILED', 'PRESS_SOURCE_RENDER_FAILED', 'PRESS_ICC_FAILED',
        'PRESS_PREPARATION_FAILED', 'PRESS_GHOSTSCRIPT_FAILED', 'PRESS_ARTIFACT_FAILED',
        'PRESS_STRUCTURE_FAILED', 'PRESS_PARTIAL_PREFLIGHT_FAILED', 'PRESS_PDFX_VALIDATION_FAILED',
      ].includes(code)) throw new Error(code);
      throw new Error('PRESS_WORKER_UNAVAILABLE');
    }
    await response.body?.cancel().catch(() => {});
    throw new Error(`PRESS_HTTP_${response.status}`);
  }
  // 64 MiB final PDF + optional 16 MiB source PDF, both base64-encoded,
  // plus the bounded report and raster evidence. Cap even chunked responses.
  const limit = 112 * 1024 * 1024;
  if (!response.body || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
      Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Invalid press response.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let size = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      processor.assertCurrent();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('Press response exceeds limit.');
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  signal?.throwIfAborted();
  processor.assertCurrent();
  const result = JSON.parse(chunks.join('')) as { pdf: string; gamutSourcePdf?:unknown; report: PressOutputReport & {sourceGamutMapPreview?:unknown} };
  if (!result || typeof result.pdf !== 'string' || result.pdf.length > 90 * 1024 * 1024
    || result.report?.protocol !== 'omi-press-pdf/1' || result.report.standard !== settings.standard
    || result.report.structuralChecks !== 'passed' || !['not-run', 'passed'].includes(result.report.independentPdfXValidation)
    || !/^[a-f0-9]{64}$/.test(result.report.iccSha256)
    || !/^10\.\d+\.\d+$/.test(result.report.engine?.version)) throw new Error('Invalid press output report.');
  validatePressValidatorEvidence(result.report);
  validatePrintProductionSettings(result.report.settings);
  if (canonicalPrintSettings(result.report.settings) !== canonicalPrintSettings(settings)) throw new Error('Press settings mismatch.');
  if (!Array.isArray(result.report.pages) || !result.report.pages.length || result.report.pages.length > 2000
    || !result.report.pages.every(page => Array.isArray(page.trimMm) && page.trimMm.length === 2
      && page.trimMm.every(n => Number.isFinite(n) && n > 0) && Number.isFinite(page.bleedMm) && page.bleedMm >= 0
      && (page.mediaMm === undefined || (Array.isArray(page.mediaMm) && page.mediaMm.length === 2 && page.mediaMm.every(n => Number.isFinite(n) && n > 0))))
    || !Number.isInteger(result.report.embeddedFontCount) || result.report.embeddedFontCount < 0
    || !Array.isArray(result.report.spotPlates) || result.report.spotPlates.length > 64
    || !result.report.spotPlates.every(name => typeof name === 'string' && name.length <= 256)) throw new Error('Invalid press output report.');
  const bytes = await decodePressPdfBase64(result.pdf, signal);
  if (new TextDecoder().decode(bytes.subarray(0,5)) !== '%PDF-') throw new Error('Invalid press PDF.');
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2,'0')).join('');
  if (digest !== result.report.pdfSha256) throw new Error('Press PDF digest mismatch.');
  const sourceGamutMapPreview=await decodeSourceGamutMap(result.report,result.report.sourceGamutMapPreview,signal,sourceGamutPage);
  // Raster bytes are temporary review data, never included in the delivery archive.
  delete result.report.sourceGamutMapPreview;
  let gamutSource:RetainedGamutSource|undefined;
  if(retainGamutSource && result.gamutSourcePdf!==undefined){
    const encoded=result.gamutSourcePdf;
    if(typeof encoded!=='string'||encoded.length>4*Math.ceil(16*1024*1024/3)||
       typeof result.report.sourcePdfSha256!=='string'||!/^[a-f0-9]{64}$/.test(result.report.sourcePdfSha256))
      throw new Error('Invalid retained source evidence.');
    const source=await decodePressPdfBase64(encoded,signal);
    if(source.length<5||source.length>16*1024*1024||new TextDecoder().decode(source.subarray(0,5))!=='%PDF-')
      throw new Error('Invalid retained source PDF.');
    const sourceHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',source)),x=>x.toString(16).padStart(2,'0')).join('');
    signal?.throwIfAborted();
    if(sourceHash!==result.report.sourcePdfSha256)throw new Error('Retained source digest mismatch.');
    gamutSource={pdf:new Blob([source],{type:'application/pdf'}),sourcePdfSha256:sourceHash,iccSha256:result.report.iccSha256};
  }
  delete result.gamutSourcePdf;
  const jobTicket = buildPrintJobTicket(settings, digest);
  const pdf = new Blob([bytes], { type: 'application/pdf' });
  // The exact reviewed immutable PDF is retained; no ZIP payload is built
  // until acceptance. Capture the small evidence texts now so finalization
  // cannot substitute a later report or ticket.
  const textEntry = (name: string, value: string) => ({ name, blob: new Blob([value]) });
  const validationPdf = buildPrintValidationPdf(result.report);
  const entries = [{ name: 'publication.pdf', blob: pdf }, { name: 'print-validation.pdf', blob: validationPdf },
    textEntry('printer-checks.json', JSON.stringify({ scope: 'advisory', pdfSha256: digest, profile: settings.preflightProfile ?? null, checks: assessPrinterProfile(settings.preflightProfile, result.report.partialPreflight?.productionMetrics) }, null, 2)),
    textEntry('print-report.json', JSON.stringify(result.report, null, 2)),
    textEntry('print-job.json', JSON.stringify(jobTicket, null, 2)),
    textEntry('print-job.txt', printJobTicketText(jobTicket)),
    textEntry('README.txt', 'OMI press delivery\npublication.pdf: generated PDF/X target.\nprint-report.json: exact settings, ICC/PDF SHA-256 and structural inspection.\nprint-validation.pdf: English advisory summary, not a certificate.\nprinter-checks.json: printer-defined advisory observations.\nprint-job.json and print-job.txt: requested printer/RIP screening setup; not applied to the PDF.\nSee print-report.json for independent PDF/X validation status. Printer approval, image TAC, resolution and trapping checks remain necessary.\n'),
  ];
  signal?.throwIfAborted();
  processor.assertCurrent();
  pressArtifactProcessors.set(pdf, processor);
  if (gamutSource) pressArtifactProcessors.set(gamutSource.pdf, processor);
  return { processorKind: processor.kind, pdf, validationPdf, report: result.report, sourceGamutMapPreview, gamutSource, jobTicket, rendererVersion: result.report.engine.version,
    buildArchive: signal => createStoreZipBlob(entries, signal) };
}
