import { runPdfSubprocess } from '../security/pdfSubprocess.js';
import { workstationCancellationCheckpoint } from '../security/workstationCancellation.js';
import { buildPdfWorkerEnvironment } from '../security/pdfWorkerEnvironment.js';
import { resolveRendererVersion } from './vivliostylePdfRenderer.js';
import { verifyWorkstationJatsDependencies } from './workstationPublicationValidation.js';
import { configuredWorkstationEpubCheck, WORKSTATION_EPUBCHECK_VERSION } from './epubCheckExecutor.js';

export type DependencyStatus = 'detected' | 'missing-or-incompatible' | 'not-checked';
export interface WorkstationCapabilities {
  protocol: 'omi-workstation-capabilities/1';
  platform: 'linux' | 'win32' | 'darwin' | 'other';
  runtime: 'node24' | 'unsupported';
  operations: {
    renderPdf: DependencyStatus;
    inspectPdf: DependencyStatus;
    slicePdf: DependencyStatus;
    importPdf: DependencyStatus;
    validateJats: DependencyStatus;
    validateEpub: DependencyStatus;
    pressPdf: DependencyStatus;
    pressProof: DependencyStatus;
  };
}

async function probe(command: string, args: string[], pattern: RegExp): Promise<boolean> {
  const result = await runPdfSubprocess(command, args, {
    cwd: process.cwd(), env: buildPdfWorkerEnvironment('poppler'),
    timeoutMs: 8_000, maxOutputChars: 4096,
  });
  return result.exitCode === 0 && pattern.test(result.stdout + '\n' + result.stderr);
}

export interface WorkstationProbes {
  qpdf(): Promise<boolean>;
  qpdfJson(): Promise<boolean>;
  poppler(): Promise<boolean>;
  renderer(): Promise<boolean>;
  jats(): Promise<boolean>;
  epub(): Promise<boolean>;
}

const defaultProbes: WorkstationProbes = {
  qpdf: () => probe('qpdf', ['--version'], /\bqpdf version \d+\.\d+/i),
  qpdfJson: () => probe('qpdf', ['--empty', '--json=2', '--json-key=qpdf', '--json-object=trailer'], /"jsonversion"\s*:\s*2\b/),
  poppler: () => probe('pdftotext', ['-v'], /\bpdftotext version \d+\.\d+/i),
  async renderer() { await resolveRendererVersion(); return true; },
  async jats() { await verifyWorkstationJatsDependencies(); return true; },
  async epub() {
    const {java, jar} = configuredWorkstationEpubCheck();
    const version = WORKSTATION_EPUBCHECK_VERSION.replaceAll('.', '\\.');
    return probe(java, ['-Xmx128m', '-jar', jar, '--version'], new RegExp('(?:^|\\s)' + version + '(?:\\s|$)', 'm'));
  },
};

async function detected(check: () => Promise<boolean>): Promise<boolean> {
  workstationCancellationCheckpoint();
  let result: boolean;
  try { result = await check(); } catch { result = false; }
  // An aborted check must not turn into a missing-dependency report or
  // start another probe. Non-cancelled tool failures retain old behavior.
  workstationCancellationCheckpoint();
  return result;
}
const state = (ok: boolean): DependencyStatus => ok ? 'detected' : 'missing-or-incompatible';

/**
 * Content-free, explicitly requested prerequisites check. Never a claim that
 * an operation will succeed or that the output satisfies a publication standard.
 * In particular, CLI version checks cannot verify Chromium, fonts or ICC.
 * No environment values, paths or arbitrary subprocess output leave the agent.
 */
export async function collectWorkstationCapabilities(probes: WorkstationProbes = defaultProbes): Promise<WorkstationCapabilities> {
  // This is a user workstation, not a build server. Avoid starting
  // several external runtime probes at once.
  const qpdf = await detected(probes.qpdf);
  const qpdfJson = qpdf && await detected(probes.qpdfJson);
  const poppler = await detected(probes.poppler);
  const renderer = await detected(probes.renderer);
  const jats = await detected(probes.jats);
  const epub = await detected(probes.epub);
  const platform = process.platform;
  return {
    protocol: 'omi-workstation-capabilities/1',
    platform: platform === 'linux' || platform === 'win32' || platform === 'darwin' ? platform : 'other',
    runtime: /^24\./.test(process.versions.node) ? 'node24' : 'unsupported',
    operations: {
      renderPdf: state(renderer),
      inspectPdf: state(qpdf && poppler),
      slicePdf: state(qpdfJson),
      importPdf: state(qpdf && poppler),
      validateJats: state(jats),
      validateEpub: state(epub),
      // A real press acceptance probe requires exact profiles, helper versions,
      // and the requested output standard. Do not infer this from a pairing.
      pressPdf: 'not-checked',
      pressProof: 'not-checked',
    },
  };
}
