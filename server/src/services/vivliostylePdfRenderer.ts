import { createPublicationStageDirectory, removePublicationStageDirectory } from '../security/workstationWorkspace.js';
import { lstat, open, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { verifyWorkstationCleanup, workstationCancellationCheckpoint } from '../security/workstationCancellation.js';
import { isAbsolute, join } from 'node:path';

import { buildPdfWorkerEnvironment } from '../security/pdfWorkerEnvironment.js';
import { PdfSubprocessTimeoutError, runPdfSubprocess } from '../security/pdfSubprocess.js';
import { configuredPdfWorkerSocket, dispatchPdfWorkerTask } from '../security/pdfWorkerTransport.js';

export const VIVLIOSTYLE_PDF_RENDERER = 'vivliostyle-cli' as const;
export const VIVLIOSTYLE_PDF_RENDERER_VERSION = '11.0.4' as const;
export const MAX_VIVLIOSTYLE_HTML_BYTES = 48 * 1024 * 1024;
export const MAX_VIVLIOSTYLE_PDF_BYTES = 96 * 1024 * 1024;

function pdfRendererBinary(): string {
  return process.env.VIVLIOSTYLE_BIN || 'vivliostyle';
}

function pdfRendererTimeoutMs(): number {
  const seconds = Number(process.env.VIVLIOSTYLE_TIMEOUT_SECONDS ?? 180);
  if (!Number.isInteger(seconds) || seconds < 15 || seconds > 600) {
    throw new VivliostylePdfError('PDF_RENDERER_UNAVAILABLE', 'Invalid PDF renderer timeout.');
  }
  return seconds * 1000;
}

const RENDERER_PROBE_TIMEOUT_MS = 15_000;
const RENDERER_SHUTDOWN_GRACE_MS = 15_000;

export function pdfRenderWorkerTimeoutMs(): number {
  return RENDERER_PROBE_TIMEOUT_MS + pdfRendererTimeoutMs() + RENDERER_SHUTDOWN_GRACE_MS + 5_000;
}

const MAX_PROCESS_OUTPUT_CHARS = 64 * 1024;
// Browser-enforced defense in depth against unrecognized HTML/CSS resource syntax.
const OFFLINE_PDF_CSP_META =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; font-src data:; media-src data:; style-src \'unsafe-inline\'; connect-src \'none\'; script-src \'none\'; object-src \'none\'; frame-src \'none\'; base-uri \'none\'; form-action \'none\'">';
let rendererVersionPromise: Promise<string> | undefined;

export type VivliostylePdfErrorCode =
  | 'PDF_INPUT_UNSAFE'
  | 'PDF_RENDERER_UNAVAILABLE'
  | 'PDF_RENDER_FAILED';

export class VivliostylePdfError extends Error {
  readonly code: VivliostylePdfErrorCode;

  constructor(code: VivliostylePdfErrorCode, message: string) {
    super(message);
    this.name = 'VivliostylePdfError';
    this.code = code;
  }
}

export interface VivliostyleRenderTiming {
  protocol: 'omi-render-phases/1';
  validationMs: number;
  versionCheckMs: number;
  inputStagingMs: number;
  cliBuildMs: number;
  outputReadMs: number;
  cleanupMs: number;
  totalMs: number;
  versionPromiseReused: boolean;
}

interface LocalRenderOptions {
  canAllocate?: (bytes: number) => boolean;
  recordTiming?: (timing: VivliostyleRenderTiming) => void;
}

export class PdfOutputMemoryUnavailableError extends Error {
  constructor() { super('Local PDF output memory unavailable.'); this.name = 'PdfOutputMemoryUnavailableError'; }
}

export interface VivliostylePdfArtifact {
  bytes: Uint8Array;
  renderer: typeof VIVLIOSTYLE_PDF_RENDERER;
  rendererVersion: typeof VIVLIOSTYLE_PDF_RENDERER_VERSION;
}

/**
 * Render one self-contained, script-free HTML publication to PDF.
 *
 * Vivliostyle CLI is intentionally executed as an external tool instead of
 * being linked into Studio. The server accepts no remote subresources, so a
 * render cannot turn into an SSRF-capable web fetcher. Interactive <a> links
 * are allowed because they become PDF annotations and are not fetched during
 * rendering.
 */
export async function renderVivliostylePdf(
  html: string,
  ownerUserId = 'system',
): Promise<VivliostylePdfArtifact> {
  const inputError = validateVivliostyleHtmlInput(html);
  if (inputError) {
    throw new VivliostylePdfError('PDF_INPUT_UNSAFE', inputError);
  }

  let workerSocket: string | null;
  try { workerSocket = configuredPdfWorkerSocket(); }
  catch { throw new VivliostylePdfError('PDF_RENDERER_UNAVAILABLE', 'Isolated PDF worker is required but not configured.'); }
  if (workerSocket) {
    try {
      const bytes = await dispatchPdfWorkerTask('render', Buffer.from(html, 'utf8'), ownerUserId, workerSocket, pdfRenderWorkerTimeoutMs());
      if (bytes.byteLength < 5 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('Invalid isolated PDF output.');
      return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), renderer: VIVLIOSTYLE_PDF_RENDERER, rendererVersion: VIVLIOSTYLE_PDF_RENDERER_VERSION };
    } catch (error) {
      // A required worker becoming unavailable must fail closed: no fallback to
      // local Chromium/Poppler. Return a stable 503 without exposing socket
      // paths, OS error details or any worker-supplied response body.
      if (isIsolatedWorkerUnavailable(error)) {
        throw new VivliostylePdfError('PDF_RENDERER_UNAVAILABLE', 'Isolated PDF worker is temporarily unavailable.');
      }
      throw new VivliostylePdfError('PDF_RENDER_FAILED', 'Isolated PDF processing failed.');
    }
  }
  return renderVivliostylePdfLocally(html);
}

function isIsolatedWorkerUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as NodeJS.ErrnoException).code;
  return (typeof code === 'string' && [
    'ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EACCES', 'EPERM',
  ].includes(code)) || error.message === 'Isolated PDF worker timed out.';
}

/** Dedicated sandbox worker execution. Never called as an API fallback in production. */
export async function renderVivliostylePdfLocally(html: string, options: LocalRenderOptions = {}): Promise<VivliostylePdfArtifact> {
  const started = performance.now();
  const inputError = validateVivliostyleHtmlInput(html);
  if (inputError) throw new VivliostylePdfError('PDF_INPUT_UNSAFE', inputError);
  const validated = performance.now();
  const versionPromiseReused = rendererVersionPromise !== undefined;
  const rendererVersion = await resolveRendererVersion();
  const versionChecked = performance.now();
  const directory = await createPublicationStageDirectory('omi-vivliostyle-');
  const inputPath = join(directory, 'article.html');
  const outputPath = join(directory, 'article.pdf');

  let artifact: VivliostylePdfArtifact;
  let staged: number, built: number, read: number;
  try {
    await writeOfflinePdfSource(inputPath, html);
    staged = performance.now();

    const args = [
      'build',
      inputPath,
      '--single-doc',
      '--output',
      outputPath,
      '--timeout',
      String(pdfRendererTimeoutMs() / 1000),
      '--log-level',
      'silent',
      '--no-vite-config-file',
    ];
    if (process.env.VIVLIOSTYLE_EXECUTABLE_BROWSER) {
      args.push('--executable-browser', process.env.VIVLIOSTYLE_EXECUTABLE_BROWSER);
    }

    const result = await runCommand(
      args,
      pdfRendererTimeoutMs() + RENDERER_SHUTDOWN_GRACE_MS,
      directory,
    );
    built = performance.now();
    if (result.exitCode !== 0) {
      throw new VivliostylePdfError(
        'PDF_RENDER_FAILED',
        boundedMessage(
          result.stderr || result.stdout || `Vivliostyle exited with code ${result.exitCode}.`,
        ),
      );
    }

    const buffer = await readRenderedPdf(outputPath, options.canAllocate);
    read = performance.now();
    artifact = {
      bytes: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
      renderer: VIVLIOSTYLE_PDF_RENDERER,
      rendererVersion,
    };
  } finally {
    await removePublicationStageDirectory(directory);
  }
  const finished = performance.now();
  const ms = (start: number, end: number) => Math.round(Math.max(0, end - start));
  options.recordTiming?.({
    protocol: 'omi-render-phases/1',
    validationMs: ms(started, validated),
    versionCheckMs: ms(validated, versionChecked),
    inputStagingMs: ms(versionChecked, staged),
    cliBuildMs: ms(staged, built),
    outputReadMs: ms(built, read),
    cleanupMs: ms(read, finished),
    totalMs: ms(started, finished),
    versionPromiseReused,
  });
  return artifact;
}

/** Read the verified-size output into one bounded allocation, not an
 * unbounded readFile after a separate path stat. Local admission may
 * refuse that allocation before the output is read.
 */
export async function readRenderedPdf(path: string, canAllocate?: (bytes: number) => boolean): Promise<Buffer> {
  const invalid = () => new VivliostylePdfError('PDF_RENDER_FAILED', 'Vivliostyle did not produce a valid PDF artifact.');
  const before = await lstat(path).catch(() => undefined);
  if (!before?.isFile() || before.size < 5 || before.size > MAX_VIVLIOSTYLE_PDF_BYTES) throw invalid();
  // Never block opening a FIFO or follow a replaced symlink on Unix.
  const flags = process.platform === 'win32' ? 'r' : constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW;
  const file = await open(path, flags).catch(() => undefined);
  if (!file) throw invalid();
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size !== before.size || info.ino !== before.ino || info.dev !== before.dev) throw invalid();
    workstationCancellationCheckpoint();
    if (canAllocate && !canAllocate(info.size)) throw new PdfOutputMemoryUnavailableError();
    const buffer = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < buffer.length) {
      workstationCancellationCheckpoint();
      const { bytesRead } = await file.read(buffer, offset, Math.min(1024 * 1024, buffer.length - offset), offset);
      if (!bytesRead) throw invalid();
      offset += bytesRead;
    }
    if ((await file.stat()).size !== info.size || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') throw invalid();
    return buffer;
  } finally { await verifyWorkstationCleanup(() => file.close()); }
}

/**
 * Install a restrictive browser CSP before user-controlled resources.
 * Preserve a conventional head, or create one for a headless document.
 */
function offlinePdfPolicyParts(html: string): readonly string[] {
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head && !/<\s*(?:body|img|video|audio|svg)\b/i.test(html.slice(0, head.index))) {
    const offset = head.index + head[0].length;
    return [html.slice(0, offset), OFFLINE_PDF_CSP_META, html.slice(offset)];
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  const offset = doctype?.[0].length ?? 0;
  return [html.slice(0, offset), '<head>' + OFFLINE_PDF_CSP_META + '</head>', html.slice(offset)];
}

export function withOfflinePdfPolicy(html: string): string {
  return offlinePdfPolicyParts(html).join('');
}

/** Avoid materializing another complete protected HTML string and UTF-8
 * buffer for large sources. The exact CSP insertion and UTF-8 bytes stay
 * identical, including surrogate pairs at chunk boundaries.
 */
const HTML_WRITE_CHARS = 256 * 1024;
export async function writeOfflinePdfSource(path: string, html: string): Promise<void> {
  if (html.length <= HTML_WRITE_CHARS) {
    await writeFile(path, withOfflinePdfPolicy(html), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return;
  }
  const file = await open(path, 'wx', 0o600);
  try {
    for (const part of offlinePdfPolicyParts(html)) {
      let offset = 0;
      while (offset < part.length) {
        workstationCancellationCheckpoint();
        let end = Math.min(part.length, offset + HTML_WRITE_CHARS);
        if (end < part.length && part.charCodeAt(end - 1) >= 0xd800 && part.charCodeAt(end - 1) <= 0xdbff &&
            part.charCodeAt(end) >= 0xdc00 && part.charCodeAt(end) <= 0xdfff) end--;
        await file.writeFile(part.slice(offset, end), 'utf8');
        offset = end;
      }
    }
  } finally { await verifyWorkstationCleanup(() => file.close()); }
}

/**
 * Returns an error message when input is unsuitable for the isolated renderer.
 */
export function validateVivliostyleHtmlInput(html: string): string | undefined {
  if (!html.trim()) return 'PDF source HTML must not be empty.';
  if (Buffer.byteLength(html, 'utf8') > MAX_VIVLIOSTYLE_HTML_BYTES) {
    return `PDF source HTML exceeds the ${MAX_VIVLIOSTYLE_HTML_BYTES / 1024 / 1024} MiB limit.`;
  }

  if (/<\s*(?:script|iframe|frame|object|embed|base|form)\b/i.test(html)) {
    return 'PDF source HTML contains an active or navigation-capable element.';
  }
  if (/<\s*link\b/i.test(html)) {
    return 'PDF source HTML must not load external link resources.';
  }
  if (/<\s*meta\b[^>]*http-equiv\s*=\s*(["'])?refresh\1?/i.test(html)) {
    return 'PDF source HTML must not contain refresh navigation.';
  }
  if (/@import\b/i.test(html)) {
    return 'PDF source CSS must not import external stylesheets.';
  }

  // HTML permits unquoted attributes. They must pass the same checks.
  for (const match of html.matchAll(/\b(?:src|poster|data|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/gi)) {
    const value = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!isEmbeddedResource(value)) {
      return `PDF source contains a non-embedded resource: ${safeExcerpt(value)}.`;
    }
  }

  for (const match of html.matchAll(/<\s*(?:image|use)\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/gi)) {
    const value = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!isEmbeddedResource(value)) {
      return `PDF source SVG contains a non-embedded resource: ${safeExcerpt(value)}.`;
    }
  }

  for (const match of html.matchAll(/\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+))/gi)) {
    const candidates = (match[1] ?? match[2] ?? match[3] ?? '')
      .split(',')
      .map((candidate) => candidate.trim().split(/\s+/)[0] ?? '')
      .filter(Boolean);
    if (candidates.some((candidate) => !isEmbeddedResource(candidate))) {
      return 'PDF source contains a non-embedded srcset resource.';
    }
  }

  for (const match of html.matchAll(/url\(\s*(?:(["'])(.*?)\1|([^)]*))\s*\)/gi)) {
    const value = (match[2] ?? match[3] ?? '').trim();
    if (!isEmbeddedResource(value)) {
      return `PDF source CSS contains a non-embedded resource: ${safeExcerpt(value)}.`;
    }
  }

  return undefined;
}

export async function resolveRendererVersion(): Promise<typeof VIVLIOSTYLE_PDF_RENDERER_VERSION> {
  rendererVersionPromise ??= (async () => {
    const result = await runCommand(
      ['--version'],
      RENDERER_PROBE_TIMEOUT_MS,
      process.cwd(),
    );
    if (result.exitCode !== 0) {
      throw new VivliostylePdfError(
        'PDF_RENDERER_UNAVAILABLE',
        boundedMessage(result.stderr || result.stdout || 'Vivliostyle is unavailable.'),
      );
    }
    const match = `${result.stdout}\n${result.stderr}`.match(/\b(\d+\.\d+\.\d+)\b/);
    const version = match?.[1];
    if (version !== VIVLIOSTYLE_PDF_RENDERER_VERSION) {
      throw new VivliostylePdfError(
        'PDF_RENDERER_UNAVAILABLE',
        `Studio requires Vivliostyle CLI ${VIVLIOSTYLE_PDF_RENDERER_VERSION}; found ${version ?? 'an unknown version'}.`,
      );
    }
    return version;
  })();

  try {
    return await rendererVersionPromise as typeof VIVLIOSTYLE_PDF_RENDERER_VERSION;
  } catch (error) {
    rendererVersionPromise = undefined;
    throw error;
  }
}

function isEmbeddedResource(value: string): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized.startsWith('data:') || normalized.startsWith('#');
}

async function runCommand(
  args: readonly string[],
  timeoutMs: number,
  cwd: string,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const entry = process.env.VIVLIOSTYLE_CLI_JS;
  if (entry && !isAbsolute(entry)) throw new VivliostylePdfError('PDF_RENDERER_UNAVAILABLE', 'Use an absolute Vivliostyle CLI entry path.');
  const command = entry ? process.execPath : pdfRendererBinary();
  try {
    return await runPdfSubprocess(command, entry ? [entry, ...args] : args, {
      cwd,
      timeoutMs,
      maxOutputChars: MAX_PROCESS_OUTPUT_CHARS,
      env: buildPdfWorkerEnvironment('vivliostyle'),
    });
  } catch (error) {
    if (error instanceof PdfSubprocessTimeoutError) {
      throw new VivliostylePdfError('PDF_RENDER_FAILED', 'Vivliostyle PDF rendering timed out.');
    }
    const failure = error as NodeJS.ErrnoException;
    throw new VivliostylePdfError(
      failure.code === 'ENOENT' ? 'PDF_RENDERER_UNAVAILABLE' : 'PDF_RENDER_FAILED',
      failure.code === 'ENOENT'
        ? `Vivliostyle executable was not found: ${command}.`
        : boundedMessage(failure.message ?? 'Vivliostyle subprocess failed.'),
    );
  }
}

function boundedMessage(value: string): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.slice(0, 2000) || 'Vivliostyle PDF rendering failed.';
}

function safeExcerpt(value: string): string {
  return value.replace(/[\r\n\t]/g, ' ').slice(0, 120);
}
