import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readDataOutput } from '../src/components/code/visualOutput.ts';
import { execute } from '../src/components/code/runtime/execute.ts';
import { boundedModule, canRun, decodeResult, maxOutput, maxSource, type Runnable } from '../src/components/code/runtime/protocol.ts';

async function load(runtime: string) {
  const name = runtime === 'quickjs' ? 'quickjs-wasi/quickjs.wasm' : '@antonz/' + runtime + '-wasi/dist/' + runtime + '.wasm';
  return boundedModule(new Uint8Array(readFileSync(new URL(import.meta.resolve(name)))));
}

async function run(language: Runnable, source: string) {
  const runtime = language === 'sql' ? 'sqlite' : language.endsWith('script') ? 'quickjs' : language;
  return execute({ language, source, module: await load(runtime) });
}

test('only supported source languages are executable and responses are bounded', () => {
  for (const id of ['javascript', 'typescript', 'python', 'sql', 'lua'] as const) assert.ok(canRun(id));
  for (const id of ['text', 'shell', 'powershell', 'html', 'xml'] as const) assert.equal(canRun(id), false);
  assert.equal(decodeResult({ status: 'done', output: 'x'.repeat(maxOutput + 1) }), undefined);
  assert.equal(decodeResult({ status: 'unexpected', output: '' }), undefined);
  assert.equal(decodeResult({ status: 'done', output: {} }), undefined);
  assert.throws(() => boundedModule(new Uint8Array(8)));
});

test('JavaScript and TypeScript run in fresh VMs with only console output exposed', async () => {
  const module = await load('quickjs');
  const js = (source: string) => execute({ language: 'javascript', module, source });
  assert.deepEqual(await js('globalThis.previous = 2; console.log(typeof document, typeof fetch, typeof process, typeof postMessage)'),
    { status: 'done', output: 'undefined undefined undefined undefined\n' });
  assert.deepEqual(await js('console.log(typeof previous)'), { status: 'done', output: 'undefined\n' });
  assert.deepEqual(await execute({ language: 'typescript', module, source: 'const x: number = 6; console.log({ result: x * 7 });' }),
    { status: 'done', output: '{"result":42}\n' });
  const result = await js('throw new Error("local error")');
  assert.equal(result.status, 'failed');
  assert.match(result.output, /local error/);
  assert.match(result.output, /source.js:1/);
  assert.equal((await js('x'.repeat(maxSource + 1))).status, 'failed');
  const limited = await js('console.log("a".repeat(90000))');
  assert.equal(limited.status, 'overflow');
  assert.equal(limited.output.length, maxOutput);
});

test('Python uses the bundled standard library and handles errors without host files', async () => {
  const module = await load('python');
  const py = (source: string) => execute({ language: 'python', module, source });
  assert.deepEqual(await py('import statistics\nprint("Árvíz", statistics.mean([40, 44]))'),
    { status: 'done', output: 'Árvíz 42\n' });
  const error = await py('print("before")\n1/0');
  assert.equal(error.status, 'failed');
  assert.match(error.output, /before[\s\S]*ZeroDivisionError/);
  assert.equal((await py('open("package.json").read()')).status, 'failed');
  assert.equal((await py('print("a" * 80000)')).status, 'overflow');
  assert.equal((await py('bytearray(100 * 1024 * 1024)')).status, 'failed');
});

test('SQL databases are in memory for one job, with no SQLite shell commands', async () => {
  const module = await load('sqlite');
  const sql = (source: string) => execute({ language: 'sql', module, source });
  const first = await sql('-- local\nCREATE TABLE t(x); INSERT INTO t VALUES (21); SELECT x * 2 AS answer FROM t;');
  assert.equal(first.status, 'done');
  assert.match(first.output, /answer[\s\S]*42/);
  const names = await sql(`select 'Alpha, "Beta"' as category, 42 as count;`);
  assert.deepEqual(readDataOutput(names.output, 'sql')?.cells, [['category', 'count'], ['Alpha, "Beta"', '42']]);
  assert.equal((await sql('SELECT * FROM t;')).status, 'failed');
  assert.equal((await sql('.help')).status, 'failed');
});

test('Lua receives its source on stdin and returns UTF-8 output', async () => {
  assert.deepEqual(await run('lua', 'print("összeg", 20 + 22)'), { status: 'done', output: 'összeg\t42\n' });
});

test('Python and JS helpers return editable chart and table data through bounded stdout', async () => {
  const py = await run('python', 'from __future__ import annotations\nimport omi\nomi.chart("line", [["Év", "N"], ["1700", 42]], "Dátum", caption="Minta")');
  assert.equal(py.status, 'done');
  const chart = readDataOutput(py.output, 'python')!;
  assert.equal(chart.chartType, 'line');
  assert.equal(chart.title, 'Dátum');
  assert.equal(chart.caption, 'Minta');
  assert.deepEqual(chart.cells, [['Év', 'N'], ['1700', '42']]);
  const table = await run('python', 'from omi import table\ntable([["A", 3], ["B", 2]], header=False)');
  assert.equal(table.status, 'done');
  assert.equal(readDataOutput(table.output, 'python')?.header, false);
  const js = await run('javascript', 'console.table([{ name: "A", n: 1 }, { n: 2, name: "B" }])');
  assert.deepEqual(readDataOutput(js.output, 'javascript')?.cells, [['name', 'n'], ['A', '1'], ['B', '2']]);
  const ts = await run('typescript', 'const n: number = 4; console.chart("bar", [["X", "Y"], ["A", n]], "Test")');
  assert.equal(readDataOutput(ts.output, 'typescript')?.chartType, 'bar');
});
