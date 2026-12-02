// Opt-in synthetic press benchmark. Run from server/:
// node --import tsx scripts/benchmark-press-worker.mjs --pages=8,48,120 --repetitions=3 --concurrency=1,2 --output=../benchmark-results/press-worker-candidate.json
// node scripts/benchmark-press-worker.mjs --self-test
// Requires the same Ghostscript, pypdf, Vivliostyle and Chromium as press smoke.
// PRINT_TEST_ICC may point at a test CMYK ICC (default: Ghostscript default_cmyk).
// Existing PRINT_ICC_PRINTER_CMYK and its pinned SHA256 take precedence.
// Run only on a dedicated test host as an unprivileged user, never in production.
// The private temporary socket exercises real admission/transport/render/conversion;
// it does not reproduce the systemd sandbox, API proxy, or browser preview.
// Compare reports on the same host, dependency versions, ICC, parameters and policy.
// No timing threshold is enforced; correctness failures produce a nonzero exit.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const settings = {
  version: 1, standard: 'pdfx-4', condition: 'printer-cmyk', intent: 'relative',
  blackPointCompensation: true, preserveBlack: true, overprint: 'preserve',
  bleedMm: 3, cropMarks: true, maxInkPercent: 300,
  inks: [{ name: 'OMI Red', kind: 'spot', sourceRgb: '#ff0000', cmyk: [0, 100, 100, 0], overprint: true }],
};

function fixture(pages) {
  const sections = Array.from({ length: pages }, (_, i) =>
    '<section><h1>Print benchmark ' + (i + 1) + '</h1><p>Synthetic scholarly publication fixture.</p><p class="spot">Spot ink specimen.</p></section>');
  return '<!doctype html><html><head><meta charset="utf-8"><style>@page{size:210mm 297mm;bleed:3mm;marks:none;margin:20mm}body{font:12pt sans-serif}section+section{break-before:page}.spot{color:#ff0000}</style></head><body>' + sections.join('') + '</body></html>';
}

function options(argv) {
  const args = new Map();
  for (const arg of argv) {
    const match = /^--(pages|repetitions|concurrency|output)=(.+)$/.exec(arg);
    if (!match || args.has(match[1])) throw new Error('Invalid or duplicate benchmark option.');
    args.set(match[1], match[2]);
  }
  const integers = (key, fallback, min, max) => {
    const raw = args.get(key) ?? fallback;
    if (!/^\d+(,\d+)*$/.test(raw)) throw new Error('Invalid numeric option: ' + key);
    const values = raw.split(',').map(Number);
    if (new Set(values).size !== values.length || values.some(n => !Number.isSafeInteger(n) || n < min || n > max))
      throw new Error('Numeric option outside benchmark limits: ' + key);
    return values;
  };
  const repeats = integers('repetitions', '3', 1, 10);
  if (repeats.length !== 1) throw new Error('Specify one repetition count.');
  const result = {
    pages: integers('pages', '8,48,120', 1, 200),
    concurrency: integers('concurrency', '1,2', 1, 2),
    repetitions: repeats[0],
    output: resolve(args.get('output') ?? '../benchmark-results/press-worker.json'),
  };
  const jobs = result.pages.length * result.repetitions * result.concurrency.reduce((a, b) => a + b, 0);
  if (jobs > 90) throw new Error('Benchmark limited to 90 jobs per invocation.');
  return result;
}

function summary(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = p => sorted[Math.ceil(sorted.length * p) - 1];
  return { count: values.length, median: at(0.5), p95: at(0.95), max: sorted.at(-1) };
}

function verify(bytes, pages, icc) {
  const artifact = JSON.parse(bytes.toString('utf8'));
  const { report } = artifact;
  assert.equal(typeof artifact.pdf, 'string');
  const pdf = Buffer.from(artifact.pdf, 'base64');
  assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.equal(report.protocol, 'omi-press-pdf/1');
  assert.equal(report.standard, settings.standard);
  assert.equal(report.structuralChecks, 'passed');
  assert.equal(report.pdfSha256, digest(pdf));
  assert.equal(report.iccSha256, icc);
  assert.equal(report.pageCount, pages);
  assert.equal(report.pages.length, pages);
  assert.ok(report.embeddedFontCount >= 1);
  assert.deepEqual(report.spotPlates, ['OMI Red']);
  for (const page of report.pages) {
    assert.ok(Math.abs(page.trimMm[0] - 210) < 0.1);
    assert.ok(Math.abs(page.trimMm[1] - 297) < 0.1);
    assert.ok(Math.abs(page.bleedMm - 3) < 0.1);
  }
  assert.ok(['passed', 'not-run'].includes(report.independentPdfXValidation));
  if (report.independentPdfXValidationRequired) assert.equal(report.independentPdfXValidation, 'passed');
  return {
    outputBytes: pdf.length, responseBytes: bytes.length, pdfSha256: report.pdfSha256,
    independentValidation: report.independentPdfXValidation, engine: report.engine,
  };
}

function selfTest() {
  assert.equal((fixture(8).match(/<section>/g) ?? []).length, 8);
  assert.deepEqual(summary([5, 1, 4, 2, 3]), { count: 5, median: 3, p95: 5, max: 5 });
  assert.equal(summary([]), null);
  assert.deepEqual(options(['--pages=8,48', '--concurrency=2']).pages, [8, 48]);
  for (const invalid of ['--pages=0', '--concurrency=3', '--pages=8,8', '--repetitions=1,2', '--unknown=1'])
    assert.throws(() => options([invalid]));
  const pdf = Buffer.from('%PDF-test-only');
  const icc = 'a'.repeat(64);
  const report = { protocol: 'omi-press-pdf/1', standard: 'pdfx-4', structuralChecks: 'passed',
    pdfSha256: digest(pdf), iccSha256: icc, pageCount: 1, pages: [{ trimMm: [210, 297], bleedMm: 3 }],
    embeddedFontCount: 1, spotPlates: ['OMI Red'], independentPdfXValidation: 'not-run' };
  const encode = r => Buffer.from(JSON.stringify({ pdf: pdf.toString('base64'), report: r }));
  assert.equal(verify(encode(report), 1, icc).outputBytes, pdf.length);
  assert.throws(() => verify(encode(report), 2, icc));
  assert.throws(() => verify(encode({ ...report, pdfSha256: '0'.repeat(64) }), 1, icc));
  assert.throws(() => verify(encode({ ...report, independentPdfXValidationRequired: true }), 1, icc));
  console.log('Press benchmark helper self-test passed (no real PDF conversion).');
}

async function main() {
  const config = options(process.argv.slice(2));
  if (process.platform !== 'linux' || process.getuid?.() === 0 || process.env.NODE_ENV === 'production')
    throw new Error('Use an unprivileged Linux test host, not production.');
  const { createPdfWorkerServer } = await import('../src/workers/pdfWorkerServer.ts');
  const { dispatchPdfWorkerTask, PRESS_WORKER_TIMEOUT_MS, PdfWorkerHttpError } = await import('../src/security/pdfWorkerTransport.ts');
  const { validatePressIcc } = await import('../src/services/pressPdf.ts');
  if (!process.env.PRINT_ICC_PRINTER_CMYK && !process.env.PRINT_ICC_PRINTER_CMYK_SHA256) {
    process.env.PRINT_ICC_PRINTER_CMYK = process.env.PRINT_TEST_ICC || '/usr/share/color/icc/ghostscript/default_cmyk.icc';
    process.env.PRINT_ICC_PRINTER_CMYK_SHA256 = digest(await readFile(process.env.PRINT_ICC_PRINTER_CMYK));
  }
  const icc = validatePressIcc(await readFile(process.env.PRINT_ICC_PRINTER_CMYK), process.env.PRINT_ICC_PRINTER_CMYK_SHA256);
  const report = {
    schema: 'omi-press-worker-benchmark/1', timestamp: new Date().toISOString(),
    revision: /^[a-f0-9]{40}$/i.test(process.env.OMI_BENCHMARK_REVISION ?? '') ? process.env.OMI_BENCHMARK_REVISION : null,
    environment: { node: process.version, os: platform(), kernel: release(), cpu: cpus()[0]?.model, logicalCpus: cpus().length, ramBytes: totalmem() },
    fixture: 'synthetic-a4-spot-v1', iccSha256: icc, settings,
    config: { pages: config.pages, repetitions: config.repetitions, concurrency: config.concurrency },
    validationPolicy: process.env.PRINT_PDFX_VALIDATION_POLICY ?? 'optional',
    samples: [], summaries: [],
  };
  await mkdir(dirname(config.output), { recursive: true });
  // Reserve the report before expensive processing; never overwrite a baseline.
  await writeFile(config.output, JSON.stringify(report, null, 2), { flag: 'wx', mode: 0o600 });
  const dir = await mkdtemp(join(tmpdir(), 'omi-bench-'));
  const socket = join(dir, 'worker.sock');
  const server = createPdfWorkerServer();
  try {
    server.listen(socket);
    await once(server, 'listening');
    for (const pages of config.pages) {
      const input = Buffer.from(JSON.stringify({ html: fixture(pages), settings }));
      for (const concurrency of config.concurrency) {
        const batchSamples = [];
        for (let repetition = 1; repetition <= config.repetitions; repetition++) {
          const start = performance.now();
          const before = process.memoryUsage();
          const peak = { rss: before.rss, heapUsed: before.heapUsed, external: before.external };
          const sampleMemory = () => {
            const now = process.memoryUsage();
            for (const key of Object.keys(peak)) peak[key] = Math.max(peak[key], now[key]);
          };
          const timer = setInterval(sampleMemory, 100);
          let jobs;
          try {
            jobs = await Promise.all(Array.from({ length: concurrency }, async (_, index) => {
              const begin = performance.now();
              try {
                const bytes = await dispatchPdfWorkerTask('press', input, 'benchmark-' + index, socket, PRESS_WORKER_TIMEOUT_MS + 10_000);
                const elapsedMs = performance.now() - begin;
                sampleMemory();
                return { ok: true, elapsedMs, ...verify(bytes, pages, icc) };
              } catch (error) {
                return { ok: false, elapsedMs: performance.now() - begin,
                  failure: error instanceof PdfWorkerHttpError ? 'http-' + error.status
                    : error instanceof assert.AssertionError ? 'artifact-verification' : 'transport-or-artifact' };
              }
            }));
          } finally {
            clearInterval(timer);
            sampleMemory();
          }
          const sample = { pages, concurrency, repetition, inputBytes: input.length, batchElapsedMs: performance.now() - start,
            nodeMemoryBefore: { rss: before.rss, heapUsed: before.heapUsed, external: before.external },
            nodeMemorySampledPeak: peak, jobs };
          batchSamples.push(sample);
          report.samples.push(sample);
          await writeFile(config.output, JSON.stringify(report, null, 2));
          console.log('Press benchmark:', pages, 'pages, concurrency', concurrency, 'batch', repetition, jobs.map(job => job.ok ? 'ok' : job.failure).join(', '));
        }
        const jobs = batchSamples.flatMap(sample => sample.jobs);
        const successful = jobs.filter(job => job.ok);
        report.summaries.push({ pages, concurrency, successful: successful.length, failed: jobs.length - successful.length,
          requestLatencyMs: summary(successful.map(job => job.elapsedMs)),
          batchElapsedMs: summary(batchSamples.map(sample => sample.batchElapsedMs)),
          sampledNodePeakRssBytes: Math.max(...batchSamples.map(sample => sample.nodeMemorySampledPeak.rss)),
          throughputSuccessfulJobsPerMinute: successful.length * 60_000 / batchSamples.reduce((sum, sample) => sum + sample.batchElapsedMs, 0) });
        await writeFile(config.output, JSON.stringify(report, null, 2));
      }
    }
    report.complete = true;
    report.passed = report.samples.every(sample => sample.jobs.every(job => job.ok));
    if (!report.passed) process.exitCode = 1;
  } finally {
    try {
      if (server.listening) await new Promise((ok, reject) => {
        server.close(error => error ? reject(error) : ok());
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
      await writeFile(config.output, JSON.stringify(report, null, 2));
    }
  }
  // Sampled RSS covers the Node client and worker together; not browser, Python,
  // Ghostscript child processes, or OS cgroup peak. Stage timings remain in logs.
  console.log('Press benchmark report:', config.output);
}

if (process.argv.length === 3 && process.argv[2] === '--self-test') selfTest();
else main().catch(() => { console.error('Press benchmark setup or execution failed; inspect test host configuration and fixed worker stage logs.'); process.exitCode = 1; });
