/** Real renderer exercise. No mocked PDF headers or fabricated successful rows. */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { chromium, type Browser } from '@playwright/test';
import { generatePdfVectorFixture } from '../generate-pdf-vector-fixture.ts';
import { resolvePublicationProfile } from '../../src/model/publicationProfile.ts';
import { buildSelectedPdfSource } from '../../src/services/exportPdf.ts';
import { buildPressHtml } from '../../src/services/printProductionExport.ts';
import { renderVivliostylePdfLocally } from '../../server/src/services/vivliostylePdfRenderer.ts';
import { executePressPdf } from '../../server/src/services/pressPdf.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const command = promisify(execFile);
const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
type Status = 'pass' | 'fail' | 'unverified';
type RecordValue = Record<string, unknown>;
type Route = { id: string; status: Status; [key: string]: unknown };
const { values } = parseArgs({ options: {
  output: { type: 'string', default: 'test-results/pdf-vector-fidelity' },
  routes: { type: 'string', default: 'browser,local,press' },
  'include-pdfx1a': { type: 'boolean', default: false },
  strict: { type: 'boolean', default: false },
  help: { type: 'boolean', default: false },
}, strict: true });
if (values.help) {
  console.log(`Usage: node --experimental-transform-types --import ./tests/register-ts-extension-loader.mjs scripts/pdf-vector-fidelity/run.ts
  --output DIR             Evidence directory (default test-results/pdf-vector-fidelity)
  --routes browser,local,press
  --include-pdfx1a          Also measure the explicitly flattening legacy press target
  --strict                 Fail on any unverified requested vector/geometry check

Browser: Playwright Chromium, or PDF_VECTOR_BROWSER_EXECUTABLE.
Local: Studio's actual renderVivliostylePdfLocally; VIVLIOSTYLE_BIN / VIVLIOSTYLE_CLI_JS,
       VIVLIOSTYLE_EXECUTABLE_BROWSER supported as in the workstation.
Press: actual buildPressHtml + executePressPdf; configure PRINT_ICC_PRINTER_CMYK and
       PRINT_ICC_PRINTER_CMYK_SHA256. No implicit profile, renderer or server fallback.
Python: PDF_VECTOR_PYTHON (default python3); pypdf, NumPy and PyPNG required; Poppler for pixels.
The JSON retains missing dependencies as unverified, even without --strict.
Only synthetic fixture data is processed; no Studio account or remote provider is used.`);
  process.exit(0);
}
const requested = values.routes!.split(',');
if (!requested.length || new Set(requested).size !== requested.length || requested.some(route => !['browser', 'local', 'press'].includes(route))) {
  throw new Error('Use a unique, comma-separated list of browser,local,press.');
}
const output = resolve(root, values.output!);
const fixtureDirectory = resolve(root, 'tests/fixtures/pdf-vector-fidelity');
if (output === fixtureDirectory || output.startsWith(fixtureDirectory + '/')) throw new Error('Evidence must not overwrite the source fixture.');
const python = process.env.PDF_VECTOR_PYTHON || 'python3';
const settings = {
  version: 1 as const, standard: 'pdfx-4' as const, condition: 'printer-cmyk' as const,
  intent: 'relative' as const, blackPointCompensation: true, preserveBlack: true,
  overprint: 'preserve' as const, bleedMm: 0, cropMarks: false, maxInkPercent: 300, inks: [],
};
// Do not label a local worktree or a source archive as a verified release commit.
async function sourceIdentity() {
  try {
    const { stdout } = await command('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root });
    const sha = stdout.trim();
    const changes = await command('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: root });
    if (/^[0-9a-f]{40}$/.test(sha)) {
      return { head: sha, clean: changes.stdout.length === 0, candidate_sha: changes.stdout ? null : sha };
    }
  } catch { /* Offline archives can still be measured without a commit assertion. */ }
  return { head: null, clean: null, candidate_sha: null };
}
const source = await sourceIdentity();
const evidence: RecordValue = {
  protocol: 'omi-pdf-vector-fidelity/1', status: 'unverified', started_at: new Date().toISOString(),
  source, classification: 'supplemental', release_gate: false,
  guide: 'docs/image-editing.hu.md', routes: [] as Route[],
  requested_press_settings: settings,
  scope: {
    browser: 'Headless Chromium print compositor on the real buildPdfArtifactDocument source; system print dialog not exercised.',
    local: 'Actual Studio workstation renderer function and pinned Vivliostyle CLI; native OS application packaging/IPC not exercised.',
    press: 'Actual Studio press HTML builder, Vivliostyle renderer, Ghostscript conversion and structural inspection with the explicitly configured CMYK profile.',
  },
  not_verified: [
    'Firefox, Safari and operating-system print dialogs',
    'Installed Windows/macOS/Android native application integration',
    'Independent ISO PDF/X conformance and a production printer/RIP',
    'FOGRA51/FOGRA52/FOGRA39 colour accuracy and a calibrated contract proof',
    'All fonts, complex scripts, all SVG filters and arbitrary third-party artwork',
  ],
};
const routes = evidence.routes as Route[];
const routeSpecifications = requested.flatMap(requestedRoute => (requestedRoute === 'press' && values['include-pdfx1a']
  ? ['pdfx-4', 'pdfx-1a'] as const : ['pdfx-4'] as const).map(standard => {
    const route: Route = { id: requestedRoute === 'press' ? 'press-' + standard : requestedRoute,
      status: 'unverified', render_status: 'unverified', reason: 'Requested route has not completed in this run.' };
    routes.push(route);
    return { requestedRoute, standard, route };
  }));
let completed = false;
function reason(error: unknown): string { return (error instanceof Error ? error.message : String(error)).slice(0, 3000); }
function combine(statuses: Status[]): Status {
  return statuses.includes('fail') ? 'fail' : !statuses.length || statuses.some(status => status !== 'pass') ? 'unverified' : 'pass';
}
async function runPython(args: string[], reportPath: string): Promise<RecordValue> {
  await rm(reportPath, { force: true });
  try { await command(python, args, { cwd: root, timeout: 180_000, maxBuffer: 8 * 1024 * 1024 }); }
  catch (error) {
    // A nonzero inspector exit often accompanies useful failing evidence.
    try { return JSON.parse(await readFile(reportPath, 'utf8')); }
    catch { return { status: 'unverified', reason: reason(error), cases: [] }; }
  }
  try { return JSON.parse(await readFile(reportPath, 'utf8')); }
  catch (error) { return { status: 'unverified', reason: reason(error), cases: [] }; }
}
async function inspect(route: Route, pdf: string, colourManaged: boolean) {
  const objectsPath = resolve(output, route.id + '.objects.json');
  const visualPath = resolve(output, route.id + '.visual.json');
  const manifestPath = resolve(fixtureDirectory, 'manifest.json');
  let objects = await runPython([resolve(root, 'scripts/pdf-vector-fidelity/inspect_pdf.py'), pdf,
    '--manifest', manifestPath, '--output', objectsPath], objectsPath);
  let visual = await runPython([resolve(root, 'scripts/pdf-vector-fidelity/check_visual.py'), pdf,
    '--manifest', manifestPath, '--references', resolve(output, 'references'), '--output', visualPath,
    ...(colourManaged ? ['--colour-managed'] : [])], visualPath);
  route.pdf = pdf;
  route.pdf_sha256 = digest(await readFile(pdf));
  const expectedCases = (JSON.parse(await readFile(manifestPath, 'utf8')).cases as { id: string }[]).map(item => item.id);
  const caseIdentity = (report: RecordValue) => Array.isArray(report.cases) &&
    JSON.stringify(report.cases.map((item: RecordValue) => item.id)) === JSON.stringify(expectedCases);
  const statusValid = (report: RecordValue) => ['pass', 'fail', 'unverified'].includes(String(report.status));
  if (!statusValid(objects) || objects.schema !== 'omi.pdf-vector-fidelity.inspection/v1' ||
      (objects.input as RecordValue | undefined)?.sha256 !== route.pdf_sha256 || !caseIdentity(objects)) {
    objects = { status: 'unverified', reason: 'Object evidence is missing or does not bind this PDF and all fixture cases.', raw: objects };
  }
  if (!statusValid(visual) || visual.protocol !== 'omi-pdf-vector-visual/1' || visual.pdf_sha256 !== route.pdf_sha256 ||
      (!caseIdentity(visual) && visual.status !== 'fail')) {
    visual = { status: 'unverified', reason: 'Visual evidence is missing or does not bind this PDF and all fixture cases.', raw: visual };
  }
  route.objects = objects;
  route.visual = visual;
  // Press colour appearance remains unverified in its separate evidence. It
  // cannot masquerade as proof of ICC fidelity just because vectors survived.
  route.vector_geometry_status = combine([objects.status as Status ?? 'unverified',
    colourManaged ? (visual.status === 'fail' ? 'fail' : visual.geometry_status as Status ?? 'unverified')
      : visual.status as Status ?? 'unverified']);
  route.status = combine([route.vector_geometry_status as Status, visual.status as Status ?? 'unverified']);
}
async function ready(page: import('@playwright/test').Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(image => image.decode()));
  });
}
async function saveSummary() {
  evidence.phase = completed ? 'complete' : 'running';
  if (completed) evidence.finished_at = new Date().toISOString();
  evidence.status = combine(routes.map(route => route.status));
  evidence.vector_geometry_status = combine(routes.map(route => (route.vector_geometry_status as Status | undefined) ?? route.status));
  await writeFile(resolve(output, 'report.json'), json(evidence));
  const lines = ['# PDF vector fidelity evidence', '', `Started: ${evidence.started_at}`, '',
    'Supplemental diagnostic; not E02 approval or PDF/X certification.',
    'Tested revision: ' + (source.candidate_sha ?? 'unverified (modified or unavailable checkout)'), '',
    '| Route | Vector and geometry | Full measured appearance |', '| --- | --- | --- |',
    ...routes.map(route => `| ${route.id} | ${route.vector_geometry_status ?? route.status} | ${(route.visual as RecordValue | undefined)?.status ?? 'unverified'} |`), '',
    'The JSON contains case-level object references, decoded drawing operators, pixel probes, file hashes and the exact renderer scope.', '',
    '## Not verified', '', ...(evidence.not_verified as string[]).map(item => '- ' + item), '',
    'Missing evidence is never a successful check. These tests are not independent PDF/X certification.', ''];
  await writeFile(resolve(output, 'README.md'), lines.join('\n'));
}

await mkdir(output, { recursive: true });
// Every run owns fresh baselines. A failed browser launch must never silently
// reuse a previous SVG screenshot or an old successful route JSON.
await rm(resolve(output, 'references'), { recursive: true, force: true });
for (const id of ['browser', 'local', 'press-pdfx-4', 'press-pdfx-1a']) {
  for (const suffix of ['.pdf', '.objects.json', '.visual.json', '.press-report.json']) await rm(resolve(output, id + suffix), { force: true });
  await rm(resolve(output, id + '.visual-pages'), { recursive: true, force: true });
}
for (const id of ['browser', 'local', 'press']) await rm(resolve(output, id + '.source.html'), { force: true });
await saveSummary();
let browser: Browser | undefined;
try {
  try {
    evidence.git_head = (await command('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
    evidence.git_dirty = Boolean((await command('git', ['status', '--porcelain'], { cwd: root })).stdout.trim());
  } catch { evidence.git_head = 'unverified'; }
  evidence.node_version = process.version;
  const fixture = await generatePdfVectorFixture(fixtureDirectory);
  evidence.manifest_sha256 = digest(await readFile(resolve(fixtureDirectory, 'manifest.json')));
  evidence.manuscript_sha256 = digest(await readFile(resolve(fixtureDirectory, 'manuscript.omi.json')));
  const profile = resolvePublicationProfile(fixture.manuscript);
  const sourceResults: Record<string, string | Error> = { browser: fixture.html };
  for (const [name, build] of [
    ['local', () => buildSelectedPdfSource(fixture.manuscript, profile, 'print', 'publication')],
    ['press', () => buildPressHtml(fixture.manuscript, profile, settings)],
  ] as const) {
    try { sourceResults[name] = await build(); }
    catch (error) { sourceResults[name] = error instanceof Error ? error : new Error(String(error)); }
  }
  for (const [name, source] of Object.entries(sourceResults)) {
    if (typeof source === 'string') await writeFile(resolve(output, name + '.source.html'), source);
  }
  const executablePath = process.env.PDF_VECTOR_BROWSER_EXECUTABLE;
  try {
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    evidence.browser_version = browser.version();
    // Keep an explicitly configured local engine. Otherwise exercise exactly
    // the same browser build for both print paths and record that decision.
    if (!process.env.VIVLIOSTYLE_EXECUTABLE_BROWSER) process.env.VIVLIOSTYLE_EXECUTABLE_BROWSER = executablePath || chromium.executablePath();
    evidence.local_browser_executable = process.env.VIVLIOSTYLE_EXECUTABLE_BROWSER;
    const referenceDirectory = resolve(output, 'references');
    await mkdir(referenceDirectory, { recursive: true });
    const page = await browser.newPage({ viewport: { width: 600, height: 720 }, deviceScaleFactor: 1 });
    await page.route(/https?:\/\//, route => route.abort());
    for (const item of fixture.manifest.cases) {
      const svg = await readFile(resolve(fixtureDirectory, item.svg));
      if (digest(svg) !== item.sha256) throw new Error('Fixture SVG SHA-256 mismatch: ' + item.id);
      await page.setContent('<!doctype html><style>html,body{margin:0;background:white}img{display:block;width:600px;height:720px}</style>' +
        '<img alt="Reference SVG" src="data:image/svg+xml;base64,' + svg.toString('base64') + '">');
      await ready(page);
      await page.locator('img').screenshot({ path: resolve(referenceDirectory, item.id + '.png') });
    }
    await page.close();
  } catch (error) { evidence.browser_unavailable = reason(error); }
  for (const { requestedRoute, standard, route } of routeSpecifications) {
      const { id } = route;
      delete route.reason;
      const pdf = resolve(output, id + '.pdf');
      await rm(pdf, { force: true });
      try {
        const source = sourceResults[requestedRoute];
        if (typeof source !== 'string') throw source ?? new Error('Source generation did not run.');
        route.source_sha256 = digest(source);
        if (requestedRoute === 'browser') {
          if (!browser) throw new Error(String(evidence.browser_unavailable || 'Chromium is unavailable.'));
          const page = await browser.newPage();
          try {
            await page.route(/https?:\/\//, request => request.abort());
            await page.emulateMedia({ media: 'print' });
            await page.setContent(source, { waitUntil: 'load' });
            await ready(page);
            await page.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false });
          } finally { await page.close(); }
          route.renderer = 'Chromium print compositor';
          route.renderer_version = evidence.browser_version;
        } else if (requestedRoute === 'local') {
          const artifact = await renderVivliostylePdfLocally(source);
          await writeFile(pdf, artifact.bytes);
          route.renderer = artifact.renderer;
          route.renderer_version = artifact.rendererVersion;
        } else {
          if (!process.env.PRINT_ICC_PRINTER_CMYK || !process.env.PRINT_ICC_PRINTER_CMYK_SHA256) {
            throw new Error('The required explicit PRINT_ICC_PRINTER_CMYK profile and SHA-256 pin are not configured.');
          }
          const response = JSON.parse((await executePressPdf(Buffer.from(JSON.stringify({ html: source, settings: { ...settings, standard } })))).toString());
          await writeFile(pdf, Buffer.from(response.pdf, 'base64'));
          await writeFile(resolve(output, id + '.press-report.json'), json(response.report));
          route.press_report = response.report;
          route.standard = standard;
          route.renderer = 'Studio press pipeline: Vivliostyle + Ghostscript';
          route.engine = response.report.engine;
          route.icc_sha256 = response.report.iccSha256;
        }
        route.render_status = 'pass';
        await inspect(route, pdf, requestedRoute === 'press');
        console.log(id + ': objects=' + (route.objects as RecordValue).status + ', pixels=' + (route.visual as RecordValue).status);
      } catch (error) {
        route.reason = reason(error);
        console.log(id + ': unverified (' + route.reason + ')');
      }
      await saveSummary();
  }
  completed = true;
} catch (error) {
  evidence.setup_error = reason(error);
  for (const route of routes) if (route.render_status !== 'pass') route.reason = reason(error);
} finally {
  await browser?.close();
  await saveSummary();
}
console.log('Evidence: ' + resolve(output, 'report.json'));
if (evidence.vector_geometry_status === 'fail' || (values.strict && evidence.vector_geometry_status !== 'pass')) process.exitCode = 1;
