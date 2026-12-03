// Operator-only, single synthetic request to the deployed isolated worker.
// No API credentials, manuscript data, service changes or automatic retries.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { performance } from 'node:perf_hooks';

const socketPath = '/run/omi-pdf-worker.sock';
const checks = ['syntax', 'encryption', 'identification', 'output-intent', 'page-boxes', 'font-programs', 'attachments', 'icc-transform', 'color-spaces', 'transparency'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const identity = value => typeof value === 'string' && value.length > 0 && value.length <= 120 && value.trim() === value && Array.from(value).every(character => { const code = character.charCodeAt(0); return code >= 32 && code !== 127; });

function options(args) {
  const values = new Map();
  for (const arg of args) {
    const m = /^--(standard|condition|icc-sha256|expect-full)=(.+)$/.exec(arg);
    if (!m || values.has(m[1])) throw new Error('Invalid or duplicate option.');
    values.set(m[1], m[2]);
  }
  const standard = values.get('standard') ?? 'pdfx-4';
  const condition = values.get('condition') ?? 'fogra51';
  const icc = values.get('icc-sha256');
  const full = values.get('expect-full') ?? 'not-run';
  if (!['pdfx-4', 'pdfx-1a'].includes(standard) || !['fogra51', 'fogra52', 'fogra39', 'printer-cmyk'].includes(condition)
      || !isHash(icc) || !['not-run', 'passed', 'required'].includes(full)) throw new Error('Invalid standard, condition, ICC SHA-256 or expected full validation.');
  return { standard, condition, icc, full };
}

function fixture(config) {
  return Buffer.from(JSON.stringify({
    html: '<!doctype html><html><head><meta charset="utf-8"><style>@page{size:210mm 297mm;bleed:3mm;marks:none;margin:20mm}body{font:12pt sans-serif}</style></head><body><h1>OMI press validation smoke test</h1><p>Synthetic one-page publication. No manuscript data.</p></body></html>',
    settings: {version:1, standard:config.standard, condition:config.condition, intent:'relative', blackPointCompensation:true, preserveBlack:true, overprint:'preserve', bleedMm:3, cropMarks:true, maxInkPercent:300, inks:[]},
  }));
}

function verify(bytes, config) {
  const artifact = JSON.parse(bytes.toString('utf8'));
  const r = artifact.report;
  assert.equal(typeof artifact.pdf, 'string', 'Missing PDF');
  const pdf = Buffer.from(artifact.pdf, 'base64');
  assert.ok(pdf.length > 5 && pdf.length <= 64 * 1024 * 1024 && pdf.toString('ascii', 0, 5) === '%PDF-', 'Invalid PDF');
  assert.equal(pdf.toString('base64'), artifact.pdf, 'Invalid base64');
  assert.equal(r.protocol, 'omi-press-pdf/1');
  assert.equal(r.standard, config.standard);
  assert.equal(r.settings?.condition, config.condition);
  assert.equal(r.structuralChecks, 'passed');
  assert.equal(r.pdfSha256, hash(pdf));
  assert.equal(r.iccSha256, config.icc);
  assert.equal(r.pageCount, 1);
  assert.ok(Number.isInteger(r.embeddedFontCount) && r.embeddedFontCount >= 1);
  const p = r.partialPreflight;
  assert.ok(p, 'Independent partial preflight missing: check deployed worker and press.env');
  assert.equal(p.protocol, 'omi-partial-preflight/1');
  assert.equal(p.scope, 'partial');
  assert.equal(p.status, 'passed');
  assert.equal(p.standard, r.standard);
  assert.equal(p.sha256, r.pdfSha256);
  assert.equal(p.engine, 'pikepdf');
  assert.ok(identity(p.version));
  assert.deepEqual(Object.keys(p.checks).sort(), [...checks].sort());
  for (const key of checks) assert.equal(p.checks[key], 'passed');
  assert.equal(typeof r.independentPdfXValidationRequired, 'boolean', 'Validation policy missing: check worker version');
  if (config.full === 'not-run') {
    assert.equal(r.independentPdfXValidationRequired, false);
    assert.equal(r.independentPdfXValidation, 'not-run');
    assert.equal(r.validator, undefined);
  } else {
    assert.equal(r.independentPdfXValidationRequired, config.full === 'required');
    assert.equal(r.independentPdfXValidation, 'passed');
    assert.ok(identity(r.validator?.name) && identity(r.validator?.version));
    assert.equal(r.validator.standard, r.standard);
    assert.equal(r.validator.sha256, r.pdfSha256);
  }
  return {standard:r.standard, condition:config.condition, pdfSha256:r.pdfSha256, iccSha256:r.iccSha256,
    pageCount:r.pageCount, structuralChecks:r.structuralChecks,
    partialPreflight:{status:p.status, engine:p.engine, version:p.version, checks:p.checks},
    fullValidation:r.independentPdfXValidation, fullValidationRequired:r.independentPdfXValidationRequired,
    ...(r.validator ? {validator:r.validator} : {})};
}

function dispatch(input) {
  return new Promise((resolve, reject) => {
    const req = request({socketPath, path:'/v1/press', method:'POST', headers:{
      'content-type':'application/octet-stream', 'content-length':String(input.length), 'x-omi-pdf-user':'operator-press-validation-smoke',
    }}, response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 96 * 1024 * 1024) req.destroy(new Error('Response limit exceeded'));
        else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('aborted', () => reject(new Error('Worker response aborted')));
      response.on('end', () => {
        if (response.statusCode !== 200) reject(new Error('Worker HTTP '+response.statusCode));
        else resolve(Buffer.concat(chunks, size));
      });
    });
    const timer = setTimeout(() => req.destroy(new Error('Worker deadline exceeded')), 610_000);
    req.once('close', () => clearTimeout(timer));
    req.on('error', reject);
    req.end(input);
  });
}

function selfTest() {
  const pdf = Buffer.from('%PDF-synthetic-only');
  const config = options(['--icc-sha256='+'a'.repeat(64)]);
  const d = hash(pdf);
  const report = {protocol:'omi-press-pdf/1', standard:config.standard, settings:{condition:config.condition},
    structuralChecks:'passed', pdfSha256:d, iccSha256:config.icc, pageCount:1, embeddedFontCount:1,
    partialPreflight:{protocol:'omi-partial-preflight/1', scope:'partial', status:'passed', standard:config.standard,
      sha256:d, engine:'pikepdf', version:'test', checks:Object.fromEntries(checks.map(k=>[k,'passed']))},
    independentPdfXValidation:'not-run', independentPdfXValidationRequired:false};
  const bytes = r => Buffer.from(JSON.stringify({pdf:pdf.toString('base64'), report:r}));
  assert.equal(verify(bytes(report),config).fullValidation,'not-run');
  for (const bad of [{partialPreflight:undefined}, {pdfSha256:'0'.repeat(64)}, {iccSha256:'0'.repeat(64)},
    {independentPdfXValidationRequired:undefined}, {independentPdfXValidation:'passed'},
    {partialPreflight:{...report.partialPreflight,sha256:'0'.repeat(64)}},
    {partialPreflight:{...report.partialPreflight,checks:{...report.partialPreflight.checks,syntax:'failed'}}}])
    assert.throws(()=>verify(bytes({...report,...bad}),config));
  const required = {...config,full:'required'};
  const valid = {...report, independentPdfXValidation:'passed', independentPdfXValidationRequired:true,
    validator:{name:'Synthetic test',version:'1',standard:config.standard,sha256:d}};
  assert.equal(verify(bytes(valid),required).fullValidation,'passed');
  assert.throws(()=>verify(bytes({...valid,validator:{...valid.validator,sha256:'0'.repeat(64)}}),required));
  assert.throws(()=>verify(bytes({...valid,independentPdfXValidationRequired:false}),required));
  assert.throws(()=>verify(bytes(report),required));
  for (const invalid of ['', ' leading', 'trailing ', 'bad\u0000name', 'bad\u001fname', 'bad\u007fname', 'a'.repeat(121)]) assert.equal(identity(invalid), false);
  assert.equal(identity('callas pdfToolbox CLI 1.0'), true);
  assert.throws(()=>options([]));
  assert.throws(()=>options(['--icc-sha256='+config.icc,'--expect-full=anything']));
  console.log('Synthetic evidence self-test passed; no worker contacted.');
}

async function main() {
  if (process.argv.length===3 && process.argv[2]==='--self-test') return selfTest();
  if (process.platform !== 'linux' || process.getuid?.() === 0) throw new Error('Run as an authorized non-root socket client on Linux.');
  const config = options(process.argv.slice(2));
  const start = performance.now();
  const result = verify(await dispatch(fixture(config)),config);
  console.log(JSON.stringify({schema:'omi-live-press-smoke/1', timestamp:new Date().toISOString(),
    elapsedMs:Math.round(performance.now()-start), ...result},null,2));
}
main().catch(error => {
  // Avoid printing assertion actual/expected values, subprocess text or response bodies.
  console.error('Press smoke failed: '+ (error instanceof assert.AssertionError ? 'artifact evidence mismatch' : String(error.message).startsWith('Worker HTTP ') ? error.message : 'configuration, transport or artifact error') +
    '. Inspect the worker stage logs and check the documented options.');
  process.exitCode = 1;
});
