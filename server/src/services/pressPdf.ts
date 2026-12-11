import { verifyWorkstationCleanup } from '../security/workstationCancellation.js';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { configuredPdfWorkerSocket, dispatchPdfWorkerTask, PRESS_WORKER_TIMEOUT_MS, PressStageError, type PressFailureCode, MAX_PRESS_PROOF_INPUT_BYTES, MAX_PRESS_PROOF_OUTPUT_BYTES } from '../security/pdfWorkerTransport.js';
import { buildPdfWorkerEnvironment } from '../security/pdfWorkerEnvironment.js';
import { PdfSubprocessTimeoutError, runPdfSubprocess } from '../security/pdfSubprocess.js';
import { renderVivliostylePdfLocally, validateVivliostyleHtmlInput, MAX_VIVLIOSTYLE_HTML_BYTES } from './vivliostylePdfRenderer.js';
import { PREPARE_PRESS_PDF, INSPECT_PRESS_PDF, NORMALIZE_PRESS_BOXES } from './pressPdfPython.js';

const inkSchema = z.object({ name: z.string().regex(/^[\p{L}\p{N} ._+-]{1,80}$/u)
  .refine(x => !['All', 'None', 'Cyan', 'Magenta', 'Yellow', 'Black'].includes(x)),
  kind: z.enum(['process', 'spot']), sourceRgb: z.string().regex(/^#[0-9a-f]{6}$/i),
  cmyk: z.tuple([z.number().min(0).max(100), z.number().min(0).max(100), z.number().min(0).max(100), z.number().min(0).max(100)]),
  overprint: z.boolean(),
}).strict();
export const printControlMarksSchema = z.object({
  registrationMarks: z.boolean(), bleedMarks: z.boolean(), colorBars: z.boolean(), grayScale: z.boolean(), pageInformation: z.boolean(),
  offsetMm: z.number().min(.5).max(20), lengthMm: z.number().min(2).max(15), lineWidthPt: z.number().min(.1).max(2),
  foldMarks: z.array(z.object({ axis: z.enum(['vertical','horizontal']), positionMm: z.number().min(.5).max(1200) }).strict()).max(16)
    .refine(folds => new Set(folds.map(fold => `${fold.axis}:${fold.positionMm}`)).size === folds.length),
}).strict();
const amScreenFields = { frequencyLpi: z.number().min(20).max(600), dotShape: z.enum(['round','elliptical','square']),
  angles: z.object({ cyan: z.number().min(0).max(180), magenta: z.number().min(0).max(180),
    yellow: z.number().min(0).max(180), black: z.number().min(0).max(180) }).strict() };
export const printScreeningSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('printer-default') }).strict(),
  z.object({ method: z.literal('am'), ...amScreenFields }).strict(),
  z.object({ method: z.literal('fm'), dotSizeUm: z.number().min(1).max(200) }).strict(),
  z.object({ method: z.literal('hybrid'), ...amScreenFields, dotSizeUm: z.number().min(1).max(200) }).strict(),
]);
export const printSettingsSchema = z.object({
  version: z.literal(1), standard: z.enum(['pdfx-4', 'pdfx-1a']),
  condition: z.enum(['fogra51', 'fogra52', 'fogra39', 'printer-cmyk']),
  intent: z.enum(['relative', 'perceptual', 'absolute', 'saturation']),
  blackPointCompensation: z.boolean(), preserveBlack: z.boolean(), overprint: z.enum(['preserve', 'knockout']),
  bleedMm: z.number().min(0).max(20), cropMarks: z.boolean(), maxInkPercent: z.number().min(100).max(400),
  marks: printControlMarksSchema.optional(),
  screening: printScreeningSchema.optional(),
  preflightProfile: z.object({
    name: z.string().regex(/^[\p{L}\p{N} ._+-]{1,80}$/u),
    maxVectorCmykPercent: z.number().min(0).max(400).nullable(),
    maxSampledCmykPercent: z.number().min(0).max(400).nullable(),
    minImageAxisDpi: z.number().min(1).max(9600).nullable(),
    warnInvalidOverprint: z.boolean(),
  }).strict().optional(),
  inks: z.array(inkSchema).max(32),
}).strict().superRefine((s, ctx) => {
  const names = new Set<string>(), colors = new Set<string>();
  for (const ink of s.inks) {
    if (names.has(ink.name) || colors.has(ink.sourceRgb.toLowerCase())
      || (ink.kind === 'process' && ink.cmyk.reduce((a, b) => a + b, 0) > s.maxInkPercent)
      || (ink.kind === 'process' && ink.overprint && ink.cmyk.every(x => x === 0))) ctx.addIssue({ code: 'custom', message: 'Duplicate, white-overprint or over-limit ink.' });
    names.add(ink.name); colors.add(ink.sourceRgb.toLowerCase());
  }
});
export type PrintSettings = z.infer<typeof printSettingsSchema>;
// This marker describes the loaded press module, independently of the socket server.
export const PRESS_REPORT_CAPABILITY = 'press-report/2';
export const pressRequestSchema = z.object({ html: z.string().min(1).refine(x => Buffer.byteLength(x) <= MAX_VIVLIOSTYLE_HTML_BYTES - 32768),
  settings: printSettingsSchema, sourceGamutPage:z.number().int().min(1).max(2000).optional(), retainGamutSource:z.boolean().optional() }).strict();
const MAX_PRESS_PDF = 64 * 1024 * 1024;
const MAX_REPORT = 2 * 1024 * 1024;
const PRESS_CLEANUP_RESERVE_MS = 15_000;

/** Operator-only setting, never accepted from a manuscript or HTTP request. */
export function pressGhostscriptTimeoutMs(environment: NodeJS.ProcessEnv = process.env): number {
  const seconds = Number(environment.PRINT_GHOSTSCRIPT_TIMEOUT_SECONDS ?? 240);
  if (!Number.isInteger(seconds) || seconds < 120 || seconds > 300) throw new Error('Invalid press Ghostscript timeout.');
  return seconds * 1000;
}

/** Deployment policy only; never controlled by the document or request.
 * Default preserves existing installations. A configured validator always
 * fails closed, even in optional mode. */
export function configuredPressValidator(environment: NodeJS.ProcessEnv = process.env): { required: boolean; executable: string | undefined } {
  const policy = environment.PRINT_PDFX_VALIDATION_POLICY ?? 'optional';
  if (policy !== 'optional' && policy !== 'required') throw new Error('Invalid PDF/X validation policy.');
  const executable = environment.PRINT_PDFX_VALIDATOR_BIN;
  if (executable !== undefined && !isAbsolute(executable)) throw new Error('Validator must be an absolute executable path.');
  if (policy === 'required' && !executable) throw new Error('Independent PDF/X validator is required but not configured.');
  return { required: policy === 'required', executable };
}

/** Operator-controlled executable, not an HTTP/document setting. Keep the
 * isolated Linux worker's existing default; workstations may install the same
 * helper in another directory (including an absolute Windows executable).
 */
export function configuredPressProofExecutable(environment: NodeJS.ProcessEnv = process.env): string {
  const executable = environment.PRINT_PROOF_BIN ?? '/opt/omi-print/preflight/bin/omi-press-proof';
  if (!isAbsolute(executable) || executable.includes('\0')) throw new Error('Press proof must be an absolute executable path.');
  return executable;
}

/** Separate partial preflight: must never satisfy the full ISO validator policy. */
export function configuredPartialPressPreflight(environment: NodeJS.ProcessEnv = process.env): string | undefined {
  const executable = environment.PRINT_PARTIAL_PREFLIGHT_BIN;
  if (executable !== undefined && !isAbsolute(executable)) throw new Error('Partial preflight must be an absolute executable path.');
  if (executable && executable === environment.PRINT_PDFX_VALIDATOR_BIN) throw new Error('Partial preflight and full validator must be separate executables.');
  return executable;
}
const observedCount = z.number().int().min(0).max(1_000_000);
const observedCmyk = z.number().min(0).max(400).nullable();
const productionMetricsSchema = z.object({
  scope: z.literal('observations'), status: z.enum(['sampled', 'incomplete']),
  vectorCmykOperatorCount: observedCount, maxExplicitVectorCmykPercent: observedCmyk,
  imagePlacementCount: observedCount, minImageAxisDpi: z.number().min(0).max(1e9).nullable(),
  sampledCmykImageCount: observedCount, maxSampledCmykPercent: observedCmyk,
  unsampledImageCount: observedCount, unsupportedPlacementCount: observedCount,
  overprintStateCount: observedCount, invalidOverprintStateCount: observedCount,
}).strict().refine(m => m.invalidOverprintStateCount <= m.overprintStateCount
  && (m.vectorCmykOperatorCount === 0) === (m.maxExplicitVectorCmykPercent === null)
  && (m.imagePlacementCount === 0) === (m.minImageAxisDpi === null)
  && (m.sampledCmykImageCount === 0) === (m.maxSampledCmykPercent === null)
  && (m.status === 'incomplete' || (!m.unsampledImageCount && !m.unsupportedPlacementCount)));
const partialCheckNames = ['syntax', 'encryption', 'identification', 'output-intent', 'page-boxes', 'font-programs', 'attachments', 'icc-transform', 'color-spaces', 'transparency'] as const;
const validatorIdentityField = z.string().min(1).max(120)
  .refine(value => value === value.trim() && Array.from(value).every(character => {
    const code = character.charCodeAt(0);
    return code >= 32 && code !== 127;
  }), 'Invalid validator identity.');

class PressSubprocessExitError extends Error {
  constructor(readonly exitCode: number) { super('Press subprocess failed.'); }
}
class PressArtifactSizeError extends Error {
  constructor() { super('Invalid press artifact size.'); }
}
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** The API always dispatches to the existing admission-controlled sandbox, including in development. */
export async function renderPressPdf(html: string, settings: PrintSettings, owner: string, sourceGamutPage?:number, retainGamutSource=false): Promise<Buffer> {
  const parsed = pressRequestSchema.parse({ html, settings, ...(sourceGamutPage===undefined?{}:{sourceGamutPage}), ...(retainGamutSource?{retainGamutSource:true}:{}) });
  if (validateVivliostyleHtmlInput(parsed.html)) throw new Error('Unsafe press source.');
  const socket = configuredPdfWorkerSocket();
  if (!socket) throw new Error('Isolated press worker is required.');
  return dispatchPdfWorkerTask('press', Buffer.from(JSON.stringify(parsed)), owner, socket, PRESS_WORKER_TIMEOUT_MS);
}

export function validatePressIcc(bytes: Buffer, expectedHash: string): string {
  if (!/^[a-f0-9]{64}$/i.test(expectedHash) || bytes.length < 132 || bytes.length > 8 * 1024 * 1024
    || bytes.readUInt32BE(0) !== bytes.length || bytes.toString('ascii', 36, 40) !== 'acsp'
    || bytes.toString('ascii', 12, 16) !== 'prtr' || bytes.toString('ascii', 16, 20) !== 'CMYK') throw new Error('Invalid or unpinned printer ICC profile.');
  const digest = sha256(bytes);
  if (digest !== expectedHash.toLowerCase()) throw new Error('Invalid or unpinned printer ICC profile.');
  return digest;
}

/** Fixed PS names and a local ASCII ICC name: no user-controlled PostScript source. */
export function pressPdfPrefix(s: PrintSettings, title = 'OMI press publication'): string {
  const condition = { fogra51: 'FOGRA51', fogra52: 'FOGRA52', fogra39: 'FOGRA39', 'printer-cmyk': 'Printer CMYK' }[s.condition];
  const encodedTitle = Buffer.from('\uFEFF' + title.slice(0, 500), 'utf16le').swap16().toString('hex');
  return `%!PS\n[ /GTS_PDFXVersion (${s.standard === 'pdfx-4' ? 'PDF/X-4' : 'PDF/X-1:2001'}) ${s.standard === 'pdfx-1a' ? '/GTS_PDFXConformance (PDF/X-1a:2001)' : ''} /Title <${encodedTitle}> /Trapped /False /DOCINFO pdfmark
[/_objdef {omi_icc} /type /stream /OBJ pdfmark
[{omi_icc} << /N 4 >> /PUT pdfmark
[{omi_icc} (output.icc) (r) file /PUT pdfmark
[/_objdef {omi_intent} /type /dict /OBJ pdfmark
[{omi_intent} << /Type /OutputIntent /S /GTS_PDFX /OutputConditionIdentifier (${condition}) /Info (${condition}) ${s.condition === 'printer-cmyk' ? '' : '/RegistryName (http://www.color.org)'} /DestOutputProfile {omi_icc} >> /PUT pdfmark
[{Catalog} << /OutputIntents [{omi_intent}] >> /PUT pdfmark\n`;
}

/** Worker-only conversion. Tests can supply a real rendered fixture without invoking Chromium. */
function pressStageFailure(stage: string, error: unknown): PressStageError {
  if (error instanceof PressStageError) return error;
  if (error instanceof PdfSubprocessTimeoutError) return new PressStageError('PRESS_WORKER_TIMEOUT', error);
  const codes: Record<string, PressFailureCode> = {
    'validation-policy': 'PRESS_VALIDATION_POLICY_FAILED',
    'validate-request': 'PRESS_PREPARATION_FAILED',
    'render-html': 'PRESS_SOURCE_RENDER_FAILED',
    'icc-profile': 'PRESS_ICC_FAILED',
    'prepare-files': 'PRESS_PREPARATION_FAILED',
    'prepare-pdf': 'PRESS_PREPARATION_FAILED',
    'ghostscript-version': 'PRESS_GHOSTSCRIPT_FAILED',
    'ghostscript-conversion': 'PRESS_GHOSTSCRIPT_FAILED',
    'ghostscript-output-size': 'PRESS_ARTIFACT_FAILED',
    'normalize-boxes': 'PRESS_STRUCTURE_FAILED',
    'inspect-pdf': 'PRESS_STRUCTURE_FAILED',
    'partial-preflight': 'PRESS_PARTIAL_PREFLIGHT_FAILED',
    'independent-validation': 'PRESS_PDFX_VALIDATION_FAILED',
    'build-report': 'PRESS_ARTIFACT_FAILED',
  };
  return new PressStageError(codes[stage] ?? 'PRESS_PREPARATION_FAILED', error);
}

const imageGamutRecordSchema = z.object({
  page:z.number().int().min(1).max(2000), reference:z.number().int().min(1).max(128),
  width:z.number().int().min(1).max(8192),height:z.number().int().min(1).max(8192),
  sourceProfile:z.enum(['assumed-srgb','embedded-rgb']),
  sourceIccSha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  samples:z.number().int().min(1).max(256), alarms:z.number().int().min(0).max(256),
}).strict();
const imageGamutSchema = z.discriminatedUnion('status',[
  z.object({status:z.literal('unavailable')}).strict(),
  z.object({status:z.literal('sampled'),examinedReferences:z.number().int().min(0).max(128),
    skippedReferences:z.number().int().min(0).max(128),truncated:z.boolean(),records:z.array(imageGamutRecordSchema).max(32)}).strict(),
]);
const sourceGamutSchema = z.object({
  protocol:z.literal('omi-source-gamut/1'), scope:z.literal('unmapped-device-rgb-declarations-assumed-srgb'),
  status:z.literal('scanned'), sourcePdfSha256:z.string().regex(/^[a-f0-9]{64}$/),
  iccSha256:z.string().regex(/^[a-f0-9]{64}$/), engineVersion:z.number().int().min(2000).max(9999),
  intent:z.literal('relative'), skippedRgbDeclarations:z.number().int().min(0).max(2_000_000),
  imageGamut:imageGamutSchema.optional(),
  colors:z.array(z.object({rgb16:z.tuple([z.number().int().min(0).max(65535),z.number().int().min(0).max(65535),z.number().int().min(0).max(65535)]),
    declarations:z.number().int().min(1).max(2_000_000),alarm:z.boolean()}).strict()).max(256),
}).strict();
export function validateSourceGamutReport(value:unknown, sourceHash:string, iccHash:string) {
  const report=sourceGamutSchema.parse(value);
  if(report.sourcePdfSha256!==sourceHash || report.iccSha256!==iccHash ||
    new Set(report.colors.map(color=>color.rgb16.join(','))).size!==report.colors.length ||
    report.colors.reduce((sum,color)=>sum+color.declarations,report.skippedRgbDeclarations)>2_000_000) throw new Error('Invalid source gamut evidence.');
  const images=report.imageGamut;
  if(images?.status==='sampled'){
    if(images.examinedReferences!==images.skippedReferences+images.records.length ||
      images.records.some((entry,i)=>entry.reference>images.examinedReferences || (i>0 && entry.reference<=images.records[i-1]!.reference) ||
        entry.width*entry.height>4_000_000 || entry.samples!==Math.min(entry.width*entry.height,256) || entry.alarms>entry.samples ||
        (entry.sourceProfile==='embedded-rgb')!==(entry.sourceIccSha256!==undefined)) ||
      images.records.reduce((sum,entry)=>sum+entry.width*entry.height,0)>8_000_000) throw new Error('Invalid image gamut evidence.');
  }
  return report;
}

const sourceGamutMapSchema=z.object({
  report:z.object({
    protocol:z.literal('omi-source-gamut-map/1'),scope:z.literal('preconversion-composite-srgb-raster'),status:z.literal('rendered'),
    sourcePdfSha256:z.string().regex(/^[a-f0-9]{64}$/),iccSha256:z.string().regex(/^[a-f0-9]{64}$/),
    page:z.number().int().min(1).max(2000),dpi:z.literal(36),width:z.number().int().min(1).max(512),height:z.number().int().min(1).max(512),
    pixelCount:z.number().int().min(1).max(262144),alarmPixels:z.number().int().min(0).max(262144),
    engineVersion:z.number().int().min(2000).max(9999),ghostscript:z.string().regex(/^10\.\d+\.\d+$/),
    rgbSha256:z.string().regex(/^[a-f0-9]{64}$/),maskSha256:z.string().regex(/^[a-f0-9]{64}$/),
  }).strict(),
  preview:z.object({rgbBase64:z.string().max(1048576),maskBase64:z.string().max(43692)}).strict(),
}).strict();
export function validateSourceGamutMap(value:unknown,sourceHash:string,iccHash:string,expectedPage=1) {
  const bundle=sourceGamutMapSchema.parse(value);
  const {report:m,preview:p}=bundle;
  if(m.sourcePdfSha256!==sourceHash||m.iccSha256!==iccHash||m.page!==expectedPage||m.pixelCount!==m.width*m.height||m.alarmPixels>m.pixelCount)
    throw new Error('Invalid gamut map binding or geometry.');
  const decode=(encoded:string,length:number,digest:string)=>{
    if(encoded.length!==4*Math.ceil(length/3)) throw new Error('Invalid gamut map size.');
    const bytes=Buffer.from(encoded,'base64');
    if(bytes.length!==length||bytes.toString('base64')!==encoded||sha256(bytes)!==digest)
      throw new Error('Invalid gamut map payload.');
    return bytes;
  };
  decode(p.rgbBase64,m.pixelCount*3,m.rgbSha256);
  const mask=decode(p.maskBase64,Math.ceil(m.pixelCount/8),m.maskSha256);
  let count=0;
  for(let i=0;i<mask.length*8;i++){
    if(mask[i>>3]! & (128>>(i&7))){
      if(i>=m.pixelCount) throw new Error('Invalid gamut map padding.');
      count++;
    }
  }
  if(count!==m.alarmPixels) throw new Error('Invalid gamut map alarm count.');
  return bundle;
}

export async function convertPressPdf(source: Buffer, settings: PrintSettings,
  deadline = Date.now() + PRESS_WORKER_TIMEOUT_MS - PRESS_CLEANUP_RESERVE_MS, sourceGamutPage=1, retainGamutSource=false): Promise<Buffer> {
  let stage = 'validate-request';
  let cleanupDirectory: string | undefined;
  const conversionStarted = Date.now();
  let ghostscriptStarted: number | undefined;
  try {
    const s = printSettingsSchema.parse(settings);
    if(!Number.isInteger(sourceGamutPage)||sourceGamutPage<1||sourceGamutPage>2000) throw new Error('Invalid source gamut page.');
    stage = 'validation-policy';
    const validationPolicy = configuredPressValidator();
    const partialExecutable = configuredPartialPressPreflight();
    stage = 'prepare-pdf';
    if (source.length < 5 || source.length > MAX_PRESS_PDF || source.subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid press PDF source.');
    stage = 'icc-profile';
    const key = s.condition.toUpperCase().replaceAll('-', '_');
    const profilePath = process.env[`PRINT_ICC_${key}`];
    const profileHash = process.env[`PRINT_ICC_${key}_SHA256`];
    if (!profilePath || !isAbsolute(profilePath) || !profileHash) throw new Error('Printer profile is not configured.');
    const icc = await boundedFile(profilePath, 8 * 1024 * 1024);
    const iccSha256 = validatePressIcc(icc, profileHash);
    stage = 'prepare-files';
    const directory = await mkdtemp(join(tmpdir(), 'omi-press-'));
    cleanupDirectory = directory;
    const run = async (command: string, args: string[], timeoutMs = 120_000) => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new PdfSubprocessTimeoutError();
      const started = performance.now();
      const result = await runPdfSubprocess(command, args, { cwd: directory, env: buildPdfWorkerEnvironment('poppler'), timeoutMs: Math.min(timeoutMs, remaining), maxOutputChars: 64 * 1024 });
      if (result.exitCode !== 0) throw new PressSubprocessExitError(result.exitCode);
      console.info(`[press-worker] ${stage} completed elapsedMs=${Math.round(performance.now() - started)}`);
      return result;
    };
    const python = process.env.PRINT_PYTHON_BIN || 'python3';
    const gs = process.env.PRINT_GHOSTSCRIPT_BIN || 'gs';
    await writeFile(join(directory, 'input.pdf'), source, { mode: 0o600 });
    await writeFile(join(directory, 'output.icc'), icc, { mode: 0o600 });
    await writeFile(join(directory, 'settings.json'), JSON.stringify({ ...s, iccSha256 }), { mode: 0o600 });
    stage = 'ghostscript-version';
    const version = (await run(gs, ['--version'], 10_000)).stdout.trim();
    if (!/^10\.(?:0[5-9]|[1-9]\d)\.\d+$/.test(version)) throw new Error('Ghostscript 10.05 or newer in the 10.x series is required.');
    stage = 'prepare-pdf';
    await run(python, ['-I', '-c', PREPARE_PRESS_PDF, 'input.pdf', 'prepared.pdf', 'settings.json', 'mapping.json']);
    const mapping = JSON.parse((await boundedFile(join(directory, 'mapping.json'), MAX_REPORT)).toString());
    // Palette is a private intermediate; only validated diagnostic evidence is returned.
    delete mapping.sourceGamutPalette;
    delete mapping.sourceGamutSkipped;
    await writeFile(join(directory, 'prefix.ps'), pressPdfPrefix(s, mapping.sourceTitle), { mode: 0o600 });
    const intent = { perceptual: 0, relative: 1, saturation: 2, absolute: 3 }[s.intent];
    stage = 'ghostscript-conversion';
    ghostscriptStarted = Date.now();
    const conversion = await run(gs, ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-dNOOUTERSAVE', '-dPDFACompatibilityPolicy=2', '-sDEVICE=pdfwrite',
      `-dPDFX=${s.standard === 'pdfx-4' ? 4 : 1}`, `-dCompatibilityLevel=${s.standard === 'pdfx-4' ? '1.6' : '1.3'}`,
      '-dPDFXSetBleedBoxToMediaBox=false', '-sColorConversionStrategy=CMYK', '-sOutputICCProfile=output.icc',
      `-dRenderIntent=${intent}`, `-dBlackPtComp=${s.blackPointCompensation ? 1 : 0}`,
      '-dPreserveSeparation=true', '-dPreserveOverprintSettings=true', '-dEmbedAllFonts=true', '-dSubsetFonts=true',
      '-dAutoRotatePages=/None', '-dMaxInlineImageSize=0', '-dDownsampleColorImages=false', '-dDownsampleGrayImages=false', '-dDownsampleMonoImages=false',
      '--permit-file-read=output.icc', '-sOutputFile=converted.pdf',
      // Chromium embeds CID fonts. Ghostscript can otherwise replace glyphs and still exit successfully.
      '-c', '/Identity-H /CMap findresource pop /Identity-V /CMap findresource pop', '-f',
      'prefix.ps', 'prepared.pdf'], pressGhostscriptTimeoutMs());
    if (/The following errors were encountered|errors that were repaired or ignored/i.test(conversion.stdout + conversion.stderr)) {
      throw new Error('Ghostscript reported errors while reading the source PDF.');
    }
    stage = 'ghostscript-output-size';
    await checkBoundedFile(join(directory, 'converted.pdf'), MAX_PRESS_PDF);
    stage = 'normalize-boxes';
    await run(python, ['-I', '-c', NORMALIZE_PRESS_BOXES, 'prepared.pdf', 'converted.pdf', 'press.pdf', 'settings.json']);
    const pdf = await boundedFile(join(directory, 'press.pdf'), MAX_PRESS_PDF);
    stage = 'inspect-pdf';
    await run(python, ['-I', '-c', INSPECT_PRESS_PDF, 'press.pdf', 'inspection.json', 'settings.json']);
    const inspection = JSON.parse((await boundedFile(join(directory, 'inspection.json'), MAX_REPORT)).toString());
    for (const [index, ink] of s.inks.entries()) {
      if (ink.kind === 'spot' && mapping.matchedVectorColors[index] > 0 && !inspection.spotPlates.includes(ink.name)) throw new Error('Requested spot plate was lost during conversion.');
    }
    const pdfDigest = sha256(pdf);
    let partialPreflight: object | undefined;
    if (partialExecutable) {
      stage = 'partial-preflight';
      await run(partialExecutable, [s.standard, 'press.pdf', 'partial-preflight.json']);
      const checks = z.object(Object.fromEntries(partialCheckNames.map(name => [name, z.literal('passed')]))).strict();
      partialPreflight = z.object({
        protocol: z.literal('omi-partial-preflight/1'), scope: z.literal('partial'),
        standard: z.literal(s.standard), sha256: z.literal(pdfDigest), engine: z.literal('pikepdf'),
        version: validatorIdentityField, status: z.literal('passed'), checks, productionMetrics: productionMetricsSchema,
      }).strict().parse(JSON.parse((await boundedFile(join(directory, 'partial-preflight.json'), 8192)).toString()));
      if (await hashBoundedPressFile(join(directory, 'press.pdf'), MAX_PRESS_PDF) !== pdfDigest) throw new Error('Partial preflight modified the reviewed PDF.');
    }
    let validator: { name: string; version: string; standard: PrintSettings['standard']; sha256: string } | undefined;
    if (validationPolicy.executable) {
      stage = 'independent-validation';
      await run(validationPolicy.executable, [s.standard, 'press.pdf', 'validation.json']);
      const validation = z.object({ valid: z.literal(true), standard: z.literal(s.standard), sha256: z.literal(pdfDigest),
        name: validatorIdentityField, version: validatorIdentityField }).strict()
        .parse(JSON.parse((await boundedFile(join(directory, 'validation.json'), 8192)).toString()));
      // Preflight must be check-only. Never accept a tool that modifies the
      // file after inspecting it, even if it reports the original digest.
      if (await hashBoundedPressFile(join(directory, 'press.pdf'), MAX_PRESS_PDF) !== pdfDigest) throw new Error('Independent validator modified the reviewed PDF.');
      validator = { name: validation.name, version: validation.version, standard: validation.standard, sha256: validation.sha256 };
    }
    // Optional advisory check; reserve time for report encoding and cleanup.
    const sourcePdfSha256 = sha256(source);
    let sourceGamut: ReturnType<typeof validateSourceGamutReport> | {status:'unavailable'} | undefined;
    if (process.env.PRINT_SOURCE_GAMUT_ENABLED === 'true') {
      sourceGamut = {status:'unavailable'};
      if (deadline - Date.now() > 25_000) {
        try {
          const outcome = await runPdfSubprocess(configuredPressProofExecutable(), [
            'input.pdf','gamut.json','--page','1','--pdf-sha256',sourcePdfSha256,'--icc-sha256',iccSha256,
            '--spot-count','0','--tac-limit','0','--source-gamut',
          ], {cwd:directory,env:buildPdfWorkerEnvironment('poppler'),timeoutMs:15_000,maxOutputChars:8192});
          if(outcome.exitCode===0) sourceGamut=validateSourceGamutReport(
            JSON.parse((await boundedFile(join(directory,'gamut.json'),64*1024)).toString('utf8')),sourcePdfSha256,iccSha256);
        } catch { /* Optional evidence is unavailable, not a successful check. */ }
      }
    }
    let sourceGamutMap: ReturnType<typeof validateSourceGamutMap>['report'] | {status:'unavailable'} | undefined;
    let sourceGamutMapPreview: ReturnType<typeof validateSourceGamutMap>['preview'] | undefined;
    if(process.env.PRINT_SOURCE_GAMUT_MAP_ENABLED==='true'){
      sourceGamutMap={status:'unavailable'};
      if(deadline-Date.now()>25_000){
        try {
          const outcome=await runPdfSubprocess(configuredPressProofExecutable(),[
            'input.pdf','gamut-map.json','--page',String(sourceGamutPage),'--pdf-sha256',sourcePdfSha256,'--icc-sha256',iccSha256,
            '--spot-count','0','--tac-limit','0','--source-gamut-map',
          ],{cwd:directory,env:buildPdfWorkerEnvironment('poppler'),timeoutMs:15_000,maxOutputChars:8192});
          if(outcome.exitCode===0){
            const bundle=validateSourceGamutMap(JSON.parse((await boundedFile(join(directory,'gamut-map.json'),1200*1024)).toString('utf8')),sourcePdfSha256,iccSha256,sourceGamutPage);
            sourceGamutMap=bundle.report;
            sourceGamutMapPreview=bundle.preview;
          }
        } catch { /* Optional evidence remains unavailable. */ }
      }
    }
    stage = 'build-report';
    const report = { protocol: 'omi-press-pdf/1', standard: s.standard, settings: s,
      pdfSha256: pdfDigest, sourcePdfSha256, iccSha256,
      ...(sourceGamut ? { sourceGamut } : {}),
      ...(sourceGamutMap ? { sourceGamutMap } : {}),
      ...(sourceGamutMapPreview ? { sourceGamutMapPreview } : {}),
      engine: { name: 'ghostscript', version }, ...inspection, ...mapping,
      ...(partialPreflight ? { partialPreflight } : {}),
      independentPdfXValidation: validator ? 'passed' : 'not-run',
      independentPdfXValidationRequired: validationPolicy.required, ...(validator ? { validator } : {}),
      limitations: [...(validator ? [] : ['Independent ISO PDF/X validation has not run.']), 'Image TAC, effective image resolution, trapping and artwork bleed coverage require printer preflight.',
        'Ink limit applies to explicit process swatches; ICC image separation follows the installed profile.', 'Screen RGB previews are not contract proofs.'],
    };
    const encodingStarted = performance.now();
    const response = encodePressPdfResponse(pdf, report, retainGamutSource && process.env.PRINT_PROOF_ENABLED==='true' && process.env.PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED==='true' && process.env.PRINT_SOURCE_GAMUT_MAP_ENABLED==='true' ? source : undefined);
    console.info(`[press-worker] build-report completed elapsedMs=${Math.round(performance.now() - encodingStarted)} totalConversionMs=${Date.now() - conversionStarted}`);
    return response;
  } catch (error) {
    // Never log subprocess stdout/stderr, document text, file paths or settings.
    const reason = error instanceof PdfSubprocessTimeoutError ? 'timeout'
      : error instanceof PressSubprocessExitError ? `exit-${error.exitCode}`
      : error instanceof PressArtifactSizeError ? 'artifact-size'
      : 'other';
    const elapsedMs = Date.now() - conversionStarted;
    const ghostscriptElapsedMs = stage === 'ghostscript-conversion' && ghostscriptStarted !== undefined
      ? ` ghostscriptElapsedMs=${Date.now() - ghostscriptStarted}` : '';
    console.warn(`[press-worker] conversion stage failed: ${stage} reason=${reason} elapsedMs=${elapsedMs}${ghostscriptElapsedMs}`);
    throw pressStageFailure(stage, error);
  } finally { if (cleanupDirectory) await verifyWorkstationCleanup(() => rm(cleanupDirectory!, { recursive: true, force: true })); }
}

export async function executePressPdf(input: Buffer): Promise<Buffer> {
  let stage = 'validate-request';
  const deadline = Date.now() + PRESS_WORKER_TIMEOUT_MS - PRESS_CLEANUP_RESERVE_MS;
  try {
    const { html, settings, sourceGamutPage, retainGamutSource } = pressRequestSchema.parse(JSON.parse(input.toString('utf8')));
    stage = 'validation-policy';
    configuredPressValidator();
    configuredPartialPressPreflight();
    stage = 'render-html';
    const renderStarted = performance.now();
    const artifact = await renderVivliostylePdfLocally(html);
    console.info(`[press-worker] render-html completed elapsedMs=${Math.round(performance.now() - renderStarted)}`);
    stage = 'convert-pdf';
    return await convertPressPdf(Buffer.from(artifact.bytes.buffer, artifact.bytes.byteOffset, artifact.bytes.byteLength), settings, deadline, sourceGamutPage, retainGamutSource);
  } catch (error) {
    console.warn(`[press-worker] job stage failed: ${stage}`);
    throw pressStageFailure(stage, error);
  }
}

async function checkBoundedFile(path: string, limit: number): Promise<void> {
  const info = await stat(path);
  if (!info.isFile() || info.size < 1 || info.size > limit) throw new PressArtifactSizeError();
}

async function boundedFile(path: string, limit: number): Promise<Buffer> {
  await checkBoundedFile(path, limit);
  const bytes = await readFile(path);
  if (!bytes.length || bytes.length > limit) throw new PressArtifactSizeError();
  return bytes;
}

/** Keep the existing JSON wire format, but encode directly into one response
 * buffer using bounded temporary base64 strings. Chunk lengths are multiples
 * of three so only the last chunk can contain padding. */
export function encodePressPdfResponse(pdf: Buffer, report: object, source?:Buffer): Buffer {
  if (pdf.length < 1 || pdf.length > MAX_PRESS_PDF) throw new PressArtifactSizeError();
  const reportJson = JSON.stringify(report);
  const suffix = Buffer.from('","report":' + reportJson + '}');
  if (suffix.length > MAX_REPORT * 3) throw new PressArtifactSizeError();
  const prefix = '{"pdf":"';
  const encodedLength = 4 * Math.ceil(pdf.length / 3);
  const sourcePrefix='","gamutSourcePdf":"';
  // Preserve the existing 96 MiB worker response ceiling; omit optional
  // source rather than fail or expand the ordinary press delivery.
  const sourceLength=source&&source.length>=5&&source.length<=16*1024*1024?4*Math.ceil(source.length/3):0;
  const includeSource=!!sourceLength&&prefix.length+encodedLength+sourcePrefix.length+sourceLength+suffix.length<=96*1024*1024;
  const response = Buffer.allocUnsafe(prefix.length + encodedLength + suffix.length + (includeSource?sourcePrefix.length+sourceLength:0));
  let offset = response.write(prefix, 0, 'ascii');
  const chunkSize = 3 * 256 * 1024;
  for (let start = 0; start < pdf.length; start += chunkSize) {
    const encoded = pdf.toString('base64', start, Math.min(pdf.length, start + chunkSize));
    offset += response.write(encoded, offset, 'ascii');
  }
  if (offset !== prefix.length + encodedLength) throw new Error('Invalid press response length.');
  if(includeSource&&source){
    offset+=response.write(sourcePrefix,offset,'ascii');
    for(let start=0;start<source.length;start+=chunkSize) offset+=response.write(source.toString('base64',start,Math.min(source.length,start+chunkSize)),offset,'ascii');
    if(offset!==prefix.length+encodedLength+sourcePrefix.length+sourceLength)throw new Error('Invalid source response length.');
  }
  suffix.copy(response, offset);
  return response;
}

/** Check-only validation must verify the complete file, without keeping a
 * second full copy in memory. Read at most limit + 1 bytes even if it grows
 * after the size check; never accept an empty or truncated stream. */
export async function hashBoundedPressFile(path: string, limit: number): Promise<string> {
  const info = await stat(path);
  if (!info.isFile() || info.size < 1 || info.size > limit) throw new PressArtifactSizeError();
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path, { highWaterMark: 256 * 1024, start: 0, end: limit })) {
    const part = chunk as Buffer;
    bytes += part.byteLength;
    if (bytes > limit) throw new PressArtifactSizeError();
    hash.update(part);
  }
  if (bytes !== info.size) throw new PressArtifactSizeError();
  return hash.digest('hex');
}


/** Binary envelope: u32be metadata length, bounded JSON, exact reviewed PDF.
 * Parsing this envelope does not invoke a PDF parser in the API process. */
const proofMetadataSchema = z.object({
  protocol: z.literal('omi-press-proof-request/1'),
  pdfSha256: z.string().regex(/^[a-f0-9]{64}$/),
  iccSha256: z.string().regex(/^[a-f0-9]{64}$/),
  page: z.number().int().min(1).max(2000),
  pageCount: z.number().int().min(1).max(2000),
  spotCount: z.number().int().min(0).max(64),
  threshold: z.number().finite().min(0).max(400),
  mode: z.enum(['overprint-comparison','monitor-proof','source-gamut-map']).optional(),
  monitorIccBytes:z.number().int().min(132).max(8*1024*1024).optional(),
  monitorIccSha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();
export function decodePressProofRequest(input: unknown) {
  // The HTTP boundary is untrusted at runtime, even when its caller uses
  // TypeScript Buffer types. Reject strings, arrays and array-like objects
  // before accessing length or interpreting the binary framing.
  if (!Buffer.isBuffer(input)) throw new Error('Invalid proof input type.');
  if (input.length < 10 || input.length > MAX_PRESS_PROOF_INPUT_BYTES) throw new Error('Invalid proof input.');
  const length = input.readUInt32BE(0);
  if (!length || length > 4092 || 4 + length + 5 > input.length) throw new Error('Invalid proof metadata.');
  const metadata = proofMetadataSchema.parse(JSON.parse(input.toString('utf8', 4, 4 + length)));
  const monitoring=metadata.mode==='monitor-proof';
  if(monitoring ? metadata.monitorIccBytes===undefined||metadata.monitorIccSha256===undefined||metadata.threshold!==0 :
      metadata.monitorIccBytes!==undefined||metadata.monitorIccSha256!==undefined) throw new Error('Invalid monitor metadata.');
  const profileLength=metadata.monitorIccBytes??0;
  if(input.length-4-length<profileLength+5) throw new Error('Invalid monitor framing.');
  const pdf = input.subarray(4 + length,input.length-profileLength);
  const monitor=monitoring?input.subarray(input.length-profileLength):undefined;
  if(monitor && createHash('sha256').update(monitor).digest('hex')!==metadata.monitorIccSha256) throw new Error('Invalid monitor digest.');
  if (metadata.mode==='source-gamut-map' && (metadata.threshold!==0||metadata.pageCount!==2000||pdf.length>16*1024*1024)) throw new Error('Invalid source map input.');
  if ((metadata.mode !== undefined && metadata.spotCount !== 0) || metadata.page > metadata.pageCount || pdf.length > 32 * 1024 * 1024 ||
      pdf.subarray(0, 5).toString('ascii') !== '%PDF-' ||
      createHash('sha256').update(pdf).digest('hex') !== metadata.pdfSha256) throw new Error('Invalid reviewed PDF binding.');
  return { metadata, pdf, ...(monitor?{monitor}:{}) };
}
const proofPlates = ['cyan.png', 'magenta.png', 'yellow.png', 'black.png', 'process-tac.png', 'process-over-limit.png'];
const proofIccImages = ['icc-relative.png', 'icc-absolute.png'];
const proofReportSchema = z.object({
  protocol: z.enum(['omi-press-proof-pilot/1', 'omi-press-proof-pilot/2']),
  scope: z.literal('advisory-rendered-process-plates'),
  pdfSha256: z.string().regex(/^[a-f0-9]{64}$/),
  iccSha256: z.string().regex(/^[a-f0-9]{64}$/),
  page: z.number().int().min(1).max(2000),
  dpi: z.literal(96),
  width: z.number().int().min(1).max(4_000_000),
  height: z.number().int().min(1).max(4_000_000),
  pixelCount: z.number().int().min(1).max(4_000_000),
  reportedDocumentSpotCount: z.number().int().min(0).max(64),
  additionalSeparationCount: z.number().int().min(0).max(64),
  spotPlates: z.array(z.object({ name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,79}$/), artifact: z.string().regex(/^spot-0[1-8]\.png$/) }).strict()).max(8).optional(),
  rgbProof: z.enum(['rendered', 'not-run-spot-inks']),
  processTacMaximumPercent: z.number().finite().min(0).max(400),
  processTacThresholdPercent: z.number().finite().min(0).max(400),
  pixelsAboveThreshold: z.number().int().min(0).max(4_000_000),
  artifacts: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)),
});

const comparisonChannelSchema = z.object({
  changedPixels: z.number().int().min(0).max(4_000_000),
  maxAbsoluteSampleDelta: z.number().int().min(0).max(255),
}).strict();
const traceCount = z.number().int().min(0).max(100_000);
const paintTraceSchema = z.discriminatedUnion('status', [
  z.object({status:z.literal('unavailable')}).strict(),
  z.object({
    status:z.literal('scanned'), instructions:traceCount, applications:traceCount,
    activePaints:traceCount, inactivePaints:traceCount, untrackedPaints:traceCount,
    records:z.array(z.object({
      path:z.array(z.number().int().min(1).max(100_000)).min(1).max(13),
      kind:z.enum(['path','text']), fill:z.boolean(), stroke:z.boolean(),
      fillOverprint:z.boolean(), strokeOverprint:z.boolean(), mode:z.union([z.literal(0),z.literal(1)]),
      fillHull:z.tuple([z.number().min(0).max(1),z.number().min(0).max(1),z.number().min(0).max(1),z.number().min(0).max(1)]).optional(),
    }).strict()).max(100),
  }).strict(),
]);
const comparisonReportSchema = z.object({
  protocol: z.literal('omi-overprint-comparison/1'),
  scope: z.literal('explicit-extgstate-override-process-only'),
  pdfSha256: z.string().regex(/^[a-f0-9]{64}$/),
  alternatePdfSha256: z.string().regex(/^[a-f0-9]{64}$/),
  iccSha256: z.string().regex(/^[a-f0-9]{64}$/),
  page: z.number().int().min(1).max(2000), dpi: z.literal(96),
  width: z.number().int().min(1).max(4_000_000),
  height: z.number().int().min(1).max(4_000_000),
  pixelCount: z.number().int().min(1).max(4_000_000),
  modifiedGraphicsStates: z.number().int().min(0).max(250_000),
  paintTrace: paintTraceSchema.optional(),
  changedPixels: z.number().int().min(0).max(4_000_000),
  channels: z.object({cyan: comparisonChannelSchema, magenta: comparisonChannelSchema,
    yellow: comparisonChannelSchema, black: comparisonChannelSchema}).strict(),
  artifacts: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)),
});
const comparisonImages = [
  ...['original','disabled'].flatMap(prefix => ['cyan','magenta','yellow','black','icc'].map(channel => prefix + '-' + channel + '.png')),
  'overprint-difference.png','overprint-changed-mask.png',
].sort();

export function validatePressComparisonReport(value: unknown, m: {pdfSha256:string;iccSha256:string;page:number}) {
  const report = comparisonReportSchema.parse(value);
  if (report.pdfSha256 !== m.pdfSha256 || report.iccSha256 !== m.iccSha256 || report.page !== m.page ||
      report.width * report.height !== report.pixelCount || report.changedPixels > report.pixelCount ||
      Object.keys(report.artifacts).sort().join(',') !== comparisonImages.join(',')) throw new Error('Invalid comparison evidence.');
  const trace = report.paintTrace;
  if (trace?.status === 'scanned') {
    if (trace.applications + trace.activePaints + trace.inactivePaints + trace.untrackedPaints > trace.instructions ||
        trace.records.length !== Math.min(trace.activePaints, 100) ||
        trace.records.some(entry => !(entry.fill && entry.fillOverprint || entry.stroke && entry.strokeOverprint) ||
          (entry.fillHull !== undefined && (entry.kind !== 'path' || !entry.fill || !entry.fillOverprint || entry.stroke ||
            entry.fillHull[0] >= entry.fillHull[2] || entry.fillHull[1] >= entry.fillHull[3]))) ||
        new Set(trace.records.map(entry => entry.path.join('.'))).size !== trace.records.length) throw new Error('Invalid paint trace.');
  }
  let sum = 0, maximum = 0;
  for (const entry of Object.values(report.channels)) {
    if (entry.changedPixels > report.pixelCount || (entry.changedPixels > 0) !== (entry.maxAbsoluteSampleDelta > 0)) throw new Error('Invalid channel evidence.');
    sum += entry.changedPixels;
    maximum = Math.max(maximum, entry.changedPixels);
  }
  if (report.changedPixels < maximum || report.changedPixels > sum) throw new Error('Invalid comparison counts.');
  return report;
}

async function encodeProofArtifacts(directory: string, report: {artifacts: Record<string,string>}, expected: readonly string[]): Promise<Buffer> {
  const reportBytes = Buffer.from(JSON.stringify(report));
  const length = (size: number) => { const result = Buffer.alloc(4); result.writeUInt32BE(size); return result; };
  const pieces: Buffer[] = [length(reportBytes.length), reportBytes];
  let size = 4 + reportBytes.length;
  for (const name of expected) {
    const bytes = await boundedFile(join(directory, 'proof', name), 16 * 1024 * 1024);
    if (createHash('sha256').update(bytes).digest('hex') !== report.artifacts[name]) throw new Error('Invalid proof image digest.');
    size += 4 + bytes.length;
    if (size > MAX_PRESS_PROOF_OUTPUT_BYTES) throw new Error('Proof exceeds output limit.');
    pieces.push(length(bytes.length), bytes);
  }
  return Buffer.concat(pieces, size);
}

const monitorImages=['monitor-absolute.png','monitor-relative.png'] as const;
const monitorReportSchema=z.object({
  protocol:z.literal('omi-monitor-proof/1'),scope:z.literal('icc-tagged-monitor-rgb-advisory'),
  pdfSha256:z.string().regex(/^[a-f0-9]{64}$/),iccSha256:z.string().regex(/^[a-f0-9]{64}$/),
  monitorIccSha256:z.string().regex(/^[a-f0-9]{64}$/),page:z.number().int().min(1).max(2000),
  dpi:z.literal(96),width:z.number().int().min(1).max(4_000_000),height:z.number().int().min(1).max(4_000_000),
  ghostscript:z.string().regex(/^10\.\d+\.\d+$/),pillowLittleCms:z.string().regex(/^\d+\.\d+(?:\.\d+)?$/),
  artifacts:z.record(z.string(),z.string().regex(/^[a-f0-9]{64}$/)),
}).strict();
export function validateMonitorProofReport(value:unknown,m:{pdfSha256:string;iccSha256:string;page:number;monitorIccSha256:string}){
  const report=monitorReportSchema.parse(value);
  if(report.pdfSha256!==m.pdfSha256||report.iccSha256!==m.iccSha256||report.monitorIccSha256!==m.monitorIccSha256||
    report.page!==m.page||report.width*report.height>4_000_000||
    Object.keys(report.artifacts).sort().join(',')!==monitorImages.join(','))throw new Error('Invalid monitor proof evidence.');
  return report;
}

let comparisonRunning = false;
let monitorRunning = false;
let gamutMapRunning=false;

/** Optional proof rendering runs inside the existing unprivileged,
 * network-denied worker. No parser or local rendering fallback in the API. */
export async function executePressProof(input: Buffer): Promise<Buffer> {
  if (process.env.PRINT_PROOF_ENABLED !== 'true') throw new Error('Press proof disabled.');
  const { metadata: m, pdf, monitor } = decodePressProofRequest(input);
  const approved = ['FOGRA51', 'FOGRA52', 'FOGRA39', 'PRINTER_CMYK']
    .some(condition => process.env['PRINT_ICC_' + condition + '_SHA256']?.toLowerCase() === m.iccSha256);
  if (!approved) throw new Error('Unapproved proof ICC.');
  const gamutMapping=m.mode==='source-gamut-map';
  if(gamutMapping&&(process.env.PRINT_SOURCE_GAMUT_NAVIGATION_ENABLED!=='true'||process.env.PRINT_SOURCE_GAMUT_MAP_ENABLED!=='true'||gamutMapRunning))throw new Error('Source map unavailable.');
  const comparing = m.mode === 'overprint-comparison';
  if (comparing && (process.env.PRINT_OVERPRINT_COMPARISON_ENABLED !== 'true' || comparisonRunning)) throw new Error('Comparison unavailable.');
  const monitoring=m.mode==='monitor-proof';
  if(monitoring && (process.env.PRINT_MONITOR_PROOF_ENABLED!=='true'||monitorRunning||!monitor))throw new Error('Monitor proof unavailable.');
  if (comparing) comparisonRunning = true;
  if(monitoring) monitorRunning=true;
  if(gamutMapping) gamutMapRunning=true;
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'omi-proof-worker-'));
    await writeFile(join(directory, 'input.pdf'), pdf, { mode: 0o600, flag: 'wx' });
    if(gamutMapping){
      // Resolve only the server-configured, approved profile, never a caller path.
      const condition=['FOGRA51','FOGRA52','FOGRA39','PRINTER_CMYK'].find(key=>process.env['PRINT_ICC_'+key+'_SHA256']?.toLowerCase()===m.iccSha256);
      const path=condition&&process.env['PRINT_ICC_'+condition];
      if(!path||!isAbsolute(path))throw new Error('Source map profile unavailable.');
      const icc=await boundedFile(path,8*1024*1024);
      validatePressIcc(icc,m.iccSha256);
      await writeFile(join(directory,'output.icc'),icc,{mode:0o600,flag:'wx'});
      const outcome=await runPdfSubprocess(configuredPressProofExecutable(),[
        'input.pdf','gamut-map.json','--page',String(m.page),'--pdf-sha256',m.pdfSha256,'--icc-sha256',m.iccSha256,
        '--spot-count','0','--tac-limit','0','--source-gamut-map',
      ],{cwd:directory,env:{...buildPdfWorkerEnvironment('poppler'),TMPDIR:directory},timeoutMs:15_000,maxOutputChars:8192});
      if(outcome.exitCode!==0)throw new Error('Source map renderer failed.');
      const bundle=validateSourceGamutMap(JSON.parse((await boundedFile(join(directory,'gamut-map.json'),1200*1024)).toString('utf8')),m.pdfSha256,m.iccSha256,m.page);
      return Buffer.from(JSON.stringify(bundle));
    }
    if(monitor) await writeFile(join(directory,'monitor.icc'),monitor,{mode:0o600,flag:'wx'});
    // Operator-configured absolute executable and fixed arguments. Only numeric values and
    // validated hex strings cross the command boundary.
    const run = await runPdfSubprocess(configuredPressProofExecutable(), [
      'input.pdf', 'proof', '--page', String(m.page), '--pdf-sha256', m.pdfSha256,
      '--icc-sha256', m.iccSha256, '--spot-count', String(m.spotCount), '--tac-limit', String(m.threshold),
      ...(comparing ? ['--compare-overprint'] : []),
      ...(monitoring?['--monitor-proof','--monitor-icc','monitor.icc','--monitor-icc-sha256',m.monitorIccSha256!]:[]),
    ], { cwd: directory, timeoutMs: 95_000, maxOutputChars: 8192,
      env: { ...buildPdfWorkerEnvironment('poppler'), TMPDIR: directory } });
    if (run.exitCode !== 0) throw new Error('Proof renderer failed.');
    if(monitoring){
      if(!m.monitorIccSha256) throw new Error('Missing monitor proof identity.');
      const report=validateMonitorProofReport(JSON.parse((await boundedFile(join(directory,'proof','monitor-report.json'),64*1024)).toString('utf8')),{pdfSha256:m.pdfSha256,iccSha256:m.iccSha256,page:m.page,monitorIccSha256:m.monitorIccSha256});
      return await encodeProofArtifacts(directory,report,monitorImages);
    }
    if (comparing) {
      const report = validatePressComparisonReport(JSON.parse((await boundedFile(join(directory, 'proof', 'comparison-report.json'), 64 * 1024)).toString('utf8')), m);
      return await encodeProofArtifacts(directory, report, comparisonImages);
    }
    const report = proofReportSchema.parse(JSON.parse((await boundedFile(join(directory, 'proof', 'proof-report.json'), 64 * 1024)).toString('utf8')));
    if (report.pdfSha256 !== m.pdfSha256 || report.iccSha256 !== m.iccSha256 ||
        report.page !== m.page || report.reportedDocumentSpotCount !== m.spotCount ||
        report.processTacThresholdPercent !== m.threshold || report.width * report.height !== report.pixelCount ||
        report.pixelsAboveThreshold > report.pixelCount ||
        (report.processTacMaximumPercent > m.threshold) !== (report.pixelsAboveThreshold > 0) ||
        report.rgbProof !== (m.spotCount || report.additionalSeparationCount ? 'not-run-spot-inks' : 'rendered')) throw new Error('Invalid proof evidence.');
    const spots = report.spotPlates ?? [];
    const reserved = new Set(['cyan','magenta','yellow','black','all','none']);
    const labels = new Set<string>();
    if (report.protocol === 'omi-press-proof-pilot/1' ? report.spotPlates !== undefined :
      report.spotPlates === undefined || spots.length !== report.additionalSeparationCount) throw new Error('Invalid spot evidence.');
    for (const [index, spot] of spots.entries()) {
      const label = spot.name.toLowerCase();
      if (spot.name !== spot.name.trim() || reserved.has(label) || labels.has(label) ||
          spot.artifact !== 'spot-0' + (index + 1) + '.png') throw new Error('Invalid spot identity.');
      labels.add(label);
    }
    const expected = [...proofPlates, ...(report.rgbProof === 'rendered' ? proofIccImages : []), ...spots.map(spot => spot.artifact)].sort();
    if (Object.keys(report.artifacts).sort().join(',') !== expected.join(',')) throw new Error('Invalid proof artifact names.');
    return await encodeProofArtifacts(directory, report, expected);
  } finally {
    try { if (directory) await verifyWorkstationCleanup(() => rm(directory!, { recursive: true, force: true })); }
    finally { if (comparing) comparisonRunning = false; if(monitoring) monitorRunning=false; if(gamutMapping)gamutMapRunning=false; }
  }
}
