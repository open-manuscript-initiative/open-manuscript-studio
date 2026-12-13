import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/verify-pdf-environment.mjs', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const pretty = data => JSON.stringify(data, null, 2) + '\n';
const pdf = '%PDF-1.7\nSynthetic private content\n%%EOF\n';
const selected = { family: 'Árvíz', versions: [65536, 65537] };
const icc = { version: '4.3.0', sha256: hash('press') };
const renderer = { renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' };
const declaration = JSON.stringify({
  protocol: 'omi-pdf-environment/1', ...renderer,
  fonts: [{ family: 'Unused', versions: [1] }, selected],
  iccProfiles: [{ condition: 'fogra52', ...icc }, { condition: 'fogra51', ...icc }],
}) + '\n';

// Generate independent JSON fixtures, including internally rehashed inconsistencies.
function fixture({ artifact = pdf, changeBuild, changeReceipt, transformBuild } = {}) {
  const identity = {
    model: 'omi-publication-build', version: '0.1.0',
    manuscript: { id: 'ms', revisionId: 'rev', stateDigest: {
      algorithm: 'sha256', value: hash('state').toUpperCase(), canonicalization: 'omi-manuscript-state-json-v1',
    } },
    profile: { id: 'profile', version: '1', digest: {
      algorithm: 'sha256', value: hash('profile'), canonicalization: 'omi-publication-profile-json-v1',
    } },
    output: { format: 'pdf-print', mediaType: 'application/pdf', fileName: 'private.pdf',
      byteLength: Buffer.byteLength(artifact), digest: { algorithm: 'sha256', value: hash(artifact) } },
    rendererInput: { mediaType: 'text/html;charset=utf-8', byteLength: 4, digest: { algorithm: 'sha256', value: hash('html') } },
    generator: { application: 'open-manuscript-studio', applicationVersion: '1.0.0', ...renderer },
  };
  changeBuild?.(identity);
  const keys = new Set();
  JSON.stringify(identity, (key, value) => { keys.add(key); return value; });
  const id = 'urn:omi:publication-build:sha256:' + hash(JSON.stringify(identity, [...keys].sort()));
  const build = { ...identity, id, createdAt: '2026-01-02T03:04:05.000Z' };
  const buildBytes = transformBuild ? transformBuild(pretty(build)) : pretty(build);
  const receipt = {
    protocol: 'omi-pdf-environment-receipt/1', provider: 'institutional', view: 'publication',
    buildId: id, buildSha256: hash(buildBytes), requestSha256: hash('request'),
    rendererInputSha256: hash('html'), pdfSha256: hash(artifact), ...renderer,
    declarationSha256: hash(declaration), fonts: [structuredClone(selected)], missingFamilies: 0,
    incomplete: false, substitutionAccepted: false, reference: 'none',
    printPreset: { standard: 'pdfx-4', condition: 'fogra51', icc: { ...icc } }, iccApplied: false,
  };
  changeReceipt?.(receipt);
  return [artifact, buildBytes, pretty({ ...receipt, receiptSha256: hash(JSON.stringify(receipt)) }), declaration];
}

function verifier(t) {
  const dir = mkdtempSync(join(tmpdir(), 'private-operator-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function write(files) {
    return files.map((bytes, i) => {
      const path = join(dir, 'private ' + i);
      writeFileSync(path, bytes);
      return path;
    });
  }
  function run(paths) {
    const result = spawnSync(process.execPath, [script, ...paths], { encoding: 'utf8', timeout: 10_000 });
    assert.ifError(result.error);
    return result;
  }
  function reject(paths) {
    const result = run(paths);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'PDF environment verification failed. Check the original files and their digests.\n');
  }
  function accept(files, matched) {
    const result = run(write(files));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout, 'PDF, build and environment receipt agree.\n' +
      (matched ? 'Archived provider declaration matches.\n' : 'Provider declaration not checked.\n'));
  }
  return { dir, run, write, reject, accept };
}

test('checks print and interactive downloads and distinguishes an optional archived declaration', t => {
  const { run, accept } = verifier(t);
  assert.equal(run([]).status, 2);
  assert.match(run(['--help']).stdout, /PROVIDER_DECLARATION_JSON/);
  accept(fixture(), true);
  accept(fixture({ changeBuild: build => { build.output.format = 'pdf-interactive'; },
    changeReceipt: data => { data.provider = 'personal'; data.view = 'editorial'; } }).slice(0, 3), false);
  accept(fixture({ changeReceipt: data => { data.printPreset = { standard: 'pdfx-4', condition: 'fogra39', icc: null }; } }), true);
});

test('legacy approval cannot be retroactively associated with a provider declaration', t => {
  const { accept, reject, write } = verifier(t);
  const files = fixture({ changeReceipt: data => {
    data.declarationSha256 = null;
    data.fonts = [];
    data.missingFamilies = null;
    data.substitutionAccepted = true;
    data.printPreset.icc = null;
  } });
  accept(files.slice(0, 3), false);
  reject(write(files));
});

test('rejects altered bytes of each file, malformed PDFs and inconsistent build identities', t => {
  const { reject, write } = verifier(t);
  const files = fixture();
  const replacements = [pdf.replace('private', 'renamed'), files[1].replace('2026', '2027'),
    files[2].replace('publication"', 'editorial"'), declaration.trimEnd()];
  replacements.forEach((value, i) => reject(write(files.with(i, value))));
  for (const artifact of ['wrong header\n%%EOF', '%PDF-1.7\nunfinished']) reject(write(fixture({ artifact })));
  for (const changeBuild of [
    build => { build.output.byteLength++; }, build => { build.output.format = 'html'; },
    build => { build.generator.rendererVersion = '11.0.5'; }, build => { build.rendererInput.digest.value = hash('edited'); },
  ]) reject(write(fixture({ changeBuild })));
  for (const transformBuild of [
    raw => raw.replace('"ms"', '"changed"'),
    raw => raw.replace('"ms"', '"private", "id": "ms"'),
    raw => raw.replace('"ms"', '['.repeat(8000) + '1' + ']'.repeat(8000)),
  ]) reject(write(fixture({ transformBuild })));
});

test('compares the receipt subset with the archived fonts and selected ICC condition', t => {
  const { reject, write } = verifier(t);
  for (const changeReceipt of [
    data => { data.fonts[0].versions[1]++; }, data => { data.fonts[0].family = 'Absent'; },
    data => { data.printPreset.icc.sha256 = hash('different'); }, data => { data.printPreset.icc = null; },
  ]) reject(write(fixture({ changeReceipt })));
});

test('rejects oversized, missing and non-regular inputs without exposing paths or JSON', t => {
  const { dir, write, reject } = verifier(t);
  const paths = write(fixture());
  reject(paths.with(0, dir));
  reject(paths.with(1, join(dir, 'private missing.json')));
  if (process.platform !== 'win32') {
    const link = join(dir, 'private-link');
    symlinkSync(paths[0], link);
    reject(paths.with(0, link));
  }
  for (const [i, size] of [32 * 1024 * 1024, 65536, 131072, 65536].entries()) {
    truncateSync(paths[i], size + 1);
    reject(paths);
    write(fixture());
  }
});

test('checks exact personal and institutional input bytes and UTF-8 HTML with or without a declaration', t => {
  const { run, write, reject } = verifier(t);
  const html = '<p>Árvíz "📖"\n</p>';
  const request = JSON.stringify({ html, fileName: 'manuscript.pdf' });
  for (const provider of ['personal', 'institutional']) {
    const files = fixture({
      changeBuild(build) {
        build.rendererInput.byteLength = Buffer.byteLength(html);
        build.rendererInput.digest.value = hash(html);
      },
      changeReceipt(receipt) {
        Object.assign(receipt, { provider, requestSha256: hash(request), rendererInputSha256: hash(html) });
      },
    });
    const paths = write([...files, request]);
    for (const count of [3, 4]) {
      const result = run([...paths.slice(0, count), '--input', paths[4]]);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Archived request and renderer HTML match/);
      assert.ok(!result.stdout.includes('Árvíz'));
    }
    assert.equal(run([...paths.slice(0, 3), '--input']).status, 2);
    assert.equal(run([...paths.slice(0, 3), '--input', paths[4], '--input', paths[4]]).status, 2);
    writeFileSync(paths[4], request + '\n');
    reject([...paths.slice(0, 4), '--input', paths[4]]);
    truncateSync(paths[4], 16 * 1024 * 1024 + 1);
    reject([...paths.slice(0, 3), '--input', paths[4]]);
  }
});

test('rejects rehashed requests with inconsistent HTML, byte counts or wire format without leaking input', t => {
  const { reject, write } = verifier(t);
  for (const [request, length = 4] of [
    ['{"html":"edit","fileName":"manuscript.pdf"}'],
    ['{"html":"html","fileName":"manuscript.pdf"}', 5],
    ['{"html":"html","fileName":"private.pdf"}'],
    ['{"html":"private","html":"html","fileName":"manuscript.pdf"}'],
    ['{"fileName":"manuscript.pdf","html":"html"}'],
    ['{"html":"html","fileName":"manuscript.pdf","extra":"private"}'],
    ['{"html":"html","fileName":"manuscript.pdf"}\n'],
    [Buffer.from([0xff])],
  ]) {
    const files = fixture({
      changeBuild: build => { build.rendererInput.byteLength = length; },
      changeReceipt: data => { data.requestSha256 = hash(request); },
    });
    const paths = write([...files, request]);
    reject([...paths.slice(0, 4), '--input', paths[4]]);
  }
});
