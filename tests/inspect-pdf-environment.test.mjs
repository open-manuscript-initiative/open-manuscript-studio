import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parsePdfEnvironment } from '../src/services/pdfEnvironmentProtocol.ts';

const script = fileURLToPath(new URL('../scripts/inspect-pdf-environment.mjs', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const denied = 'PDF environment check failed. Verify the renderer, selected font families and pinned printer profiles.\n';

// Use the compiled renderer probe and press validator. Only the installed
// executables, font inventory and profile files are test fixtures.
function worker(t) {
  const dir = mkdtempSync(join(tmpdir(), 'private-operator-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function executable(name, code) {
    writeFileSync(join(dir, name), '#!/usr/bin/env node\n' +
      'if (process.env.PRIVATE_OPERATOR_TOKEN) process.exit(1);\n' + code, { mode: 0o700 });
  }
  executable('vivliostyle', "if (process.argv[2] !== '--version') process.exit(1); console.log('CLI 11.0.4');");
  function run(args, settings = {}) {
    const result = spawnSync(process.execPath, [script, ...args], {
      env: { PATH: dir + delimiter + process.env.PATH, PRIVATE_OPERATOR_TOKEN: 'secret', ...settings },
      encoding: 'utf8', timeout: 20_000,
    });
    assert.ifError(result.error);
    return result;
  }
  function reject(args, settings) {
    const result = run(args, settings);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, denied);
  }
  return { dir, executable, run, reject };
}

test('requires explicit selection and never defaults to a machine-wide font list', t => {
  const { executable, run } = worker(t);
  executable('fc-list', 'process.exit(1);');
  assert.match(run(['--help']).stdout, /--no-fonts/);
  for (const args of [[], ['--no-fonts', 'Arial'], ['A'.repeat(129)], Array(129).fill('Arial')]) {
    const result = run(args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
  }
  const result = run(['--no-fonts']);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {
    protocol: 'omi-pdf-environment/1', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4', fonts: [], iccProfiles: [],
  });
});

test('emits only exact approved names, sorted distinct revisions and a compact UTF-8 manifest', t => {
  const { executable, run, reject } = worker(t);
  const list = 'Unrelated\t12\nÁrvíz\t100\nÁrvíz\t2\nÁrvíz\t2\nÁrvíz\t\nGeorgia\t65536\nGeorgia Pro\t999\n';
  executable('fc-list', `
    if (process.argv.length !== 3 || !process.argv[2].startsWith('--format=')) process.exit(1);
    console.error('private diagnostic');
    process.stdout.write(${JSON.stringify(list)});
  `);
  const result = run(['Georgia', 'Árvíz']);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  const data = parsePdfEnvironment(Buffer.from(result.stdout));
  assert.deepEqual(data.fonts, [{ family: 'Georgia', versions: [65536] }, { family: 'Árvíz', versions: [0, 2, 100] }]);
  assert.equal(result.stdout, JSON.stringify(data) + '\n');
  for (const names of [['Georgia', 'Missing'], ['georgia'], ['Georgia', 'Georgia']]) reject(names);
});

test('wrong renderer, truncated or malformed inventory and excess revisions fail without diagnostics', t => {
  const { executable, reject } = worker(t);
  for (const row of ['Georgia\t-1\n', 'Georgia\t4294967296\n', 'Georgia\t123',
    Array.from({ length: 33 }, (_, i) => 'Georgia\t' + i + '\n').join('')]) {
    executable('fc-list', 'process.stdout.write(' + JSON.stringify(row) + ');');
    reject(['Georgia']);
  }
  executable('fc-list', "process.stdout.write('Georgia\\t1\\n'.repeat(250000));");
  reject(['Georgia']);
  executable('vivliostyle', "console.error('/private/renderer 11.0.5');");
  reject(['--no-fonts']);
});

function printerProfile() {
  const bytes = Buffer.alloc(132);
  bytes.writeUInt32BE(bytes.length);
  bytes.writeUInt16BE(0x0431, 8);
  bytes.write('prtrCMYK', 12);
  bytes.write('acsp', 36);
  return bytes;
}

test('configured printer profiles expose their condition, header revision and verified digest only', t => {
  const { dir, run } = worker(t);
  const path = join(dir, 'private profile.icc');
  const bytes = printerProfile();
  writeFileSync(path, bytes);
  const result = run(['--no-fonts'], { PRINT_ICC_PRINTER_CMYK: path, PRINT_ICC_PRINTER_CMYK_SHA256: hash(bytes).toUpperCase() });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  const data = parsePdfEnvironment(Buffer.from(result.stdout));
  assert.deepEqual(data.iccProfiles, [{ condition: 'printer-cmyk', version: '4.3.1', sha256: hash(bytes) }]);
});

test('partial, unreadable, mismatched, invalid or oversized ICC settings stop the entire export', t => {
  const { dir, reject } = worker(t);
  const path = join(dir, 'private profile.icc');
  const valid = printerProfile();
  const settings = { PRINT_ICC_FOGRA51: path, PRINT_ICC_FOGRA51_SHA256: hash(valid) };
  const args = ['--no-fonts'];
  reject(args, settings);
  writeFileSync(path, valid);
  reject(args, { PRINT_ICC_FOGRA51: path });
  reject(args, { PRINT_ICC_FOGRA51_SHA256: hash(valid) });
  reject(args, { ...settings, PRINT_ICC_FOGRA51_SHA256: '0'.repeat(64) });
  for (const [offset, value] of [[12, 'mntr'], [16, 'RGB '], [36, 'bad!'], [8, '\x03'], [9, '\x1a'], [11, '\x01']]) {
    const invalid = printerProfile();
    invalid.write(value, offset, 'latin1');
    writeFileSync(path, invalid);
    reject(args, { ...settings, PRINT_ICC_FOGRA51_SHA256: hash(invalid) });
  }
  truncateSync(path, 8 * 1024 * 1024 + 1);
  reject(args, settings);
});
