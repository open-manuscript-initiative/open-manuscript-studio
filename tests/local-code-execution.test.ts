import { plotSource } from '../src/components/code/plotSource.ts';
import { combineLines } from '../src/components/code/checks/lineCoverage.ts';
import { addVersion, compareVersions, readVersions, versionLimit } from '../src/components/code/fileVersions.ts';
import { readProfiles } from '../src/components/code/localTools.ts';
import { decodePoint, shouldPause, lineLimits, matchesStop, settings, type Point } from '../src/components/code/runtime/debugFrames.ts';
import { languageForFile } from '../src/model/codeFiles.ts';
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
  const runtime = language === 'r' ? 'python' : language === 'sql' ? 'sqlite' : language.endsWith('script') ? 'quickjs' : language;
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

async function runProject(...pairs: [string, string][]) {
  const project = pairs.map(([name, source]) => ({ name, source, language: languageForFile(name) }));
  const { language, source } = project[0]!;
  assert.ok(canRun(language));
  const module = await load(language === 'r' ? 'python' : language === 'sql' ? 'sqlite' : language.endsWith('script') ? 'quickjs' : language);
  return execute({ language, source, module, project });
}

test('project uses only the transitive closure, resolves aliases once, strips types and loads JSON', async () => {
  const result = await runProject(
    ['main.ts', 'import type {T} from "./absent"; import {x} from "./left"; import {y} from "./right.js"; console.log(await Promise.resolve(x+y))'],
    ['left.ts', 'export {value as x} from "./data";'],
    ['right.js', 'export {value as y} from "./data.ts";'],
    ['data.ts', 'import cfg from "./numbers.json"; console.log("loaded"); export const value:number = cfg.half;'],
    ['numbers.json', '{"half":21}'], ['unused.ts', 'throw Error("must not execute")']);
  assert.equal(result.status, 'done', result.output);
  assert.equal(result.output, 'loaded\n42\n');
  assert.deepEqual(result.inputs, ['./data', './data.ts', './left', './numbers.json', './right.js']);
  assert.deepEqual(decodeResult(result), result);
  assert.equal(decodeResult({ ...result, inputs: ['x'.repeat(513)] }), undefined);
  assert.equal(decodeResult({ ...result, status: 'failed' }), undefined);
});

test('CommonJS is confined to the guest with fresh caches on every run', async () => {
  for (const n of [42, 3]) {
    const result = await runProject(['main.js', 'const a = require("./a"); print(a === require("./a.js"), a.x, typeof fetch, typeof process)'],
      ['a.js', 'module.exports = {x:' + n + '};']);
    assert.equal(result.output, 'true ' + n + ' undefined undefined\n');
  }
});

test('module errors and rejected promises never produce a successful result', async () => {
  for (const [source, helper, reason] of [
    ['import { missing } from "./a";', 'export const x = 1;', /missing/],
    ['import "./a";', 'throw new Error("broken module");', /broken module/],
    ['import "./a";', 'await Promise.reject(new Error("broken async"));', /broken async/],
    ['import "./a";', 'import "./main";', /Circular dependency/],
    ['import "../a";', '', /missing or external/],
    ['import "https://example.invalid/a.js";', '', /missing or external/],
    ['require("node:fs");', '', /missing or external/],
    ['import "./a";', 'console.log(typeof document); Promise.reject("oops");', /rejection/],
  ] as const) {
    const result = await runProject(['main.js', source], ['a.js', helper]);
    assert.equal(result.status, 'failed', source + result.output);
    assert.match(result.output, reason);
    assert.equal(result.inputs, undefined);
  }
  assert.match((await runProject(['main.ts', 'import "./x";'], ['x.ts', ''], ['x.js', ''])).output, /ambiguous/);
  assert.match((await runProject(['main.ts', 'import "./x";'], ['x.ts', 'a'.repeat(maxSource + 1)])).output, /oversized/);
});

test('Python local and relative imports share a cache and support the bundled chart helpers', async () => {
  const result = await runProject(['main.py', 'import calc\nfrom .calc import values\nfrom omi import chart\nassert calc.values is values\nchart("bar",values)'],
    ['calc.py', 'from .sample import x\nimport statistics\nvalues=[["N","X"],["A",statistics.mean(x)]]'],
    ['sample.py', 'x=[40,44]'], ['unused.py', 'raise ValueError()']);
  assert.equal(result.status, 'done', result.output);
  assert.equal(readDataOutput(result.output, 'python')!.cells[1]![1], '42');
  const error = await runProject(['main.py', 'import helper'], ['helper.py', 'open("package.json").read()']);
  assert.equal(error.status, 'failed');
  assert.match(error.output, /helper.py/);
});

test('Lua preloads only referenced modules and reports the failing module by name', async () => {
  const result = await runProject(['main.lua', 'local value = require "calc"; print(value)'], ['calc.lua', 'return require("value") .. " kész"'],
    ['value.lua', 'return "Árvíz"'], ['unused.lua', 'error("bad")']);
  assert.equal(result.output, 'Árvíz kész\n');
  const failed = await runProject(['main.lua', 'require("calc")'], ['calc.lua', 'error("bad")']);
  assert.equal(failed.status, 'failed');
  assert.match(failed.output, /calc.lua/);
});

test('SQLite includes execute once in order in a fresh database and abort on failed setup', async () => {
  const main: [string, string] = ['main.sql', '-- omi:include data.sql\n-- omi:include schema.sql\nSELECT x FROM numbers;'];
  const result = await runProject(main, ['data.sql', '-- omi:include schema.sql\nINSERT INTO numbers VALUES(42);'],
    ['schema.sql', 'CREATE TABLE numbers(x);'], ['unused.sql', 'DELETE FROM numbers;']);
  assert.equal(result.status, 'done', result.output);
  assert.deepEqual(readDataOutput(result.output, 'sql')?.cells, [['x'], ['42']]);
  assert.equal((await runProject(['main.sql', 'SELECT x FROM numbers;'])).status, 'failed');
  for (const bad of ['.help', 'not sql;', '-- omi:include main.sql\nSELECT 1;']) {
    const failed = await runProject(['main.sql', '-- omi:include setup.sql\nSELECT 42;'], ['setup.sql', bad]);
    assert.equal(failed.status, 'failed');
    assert.doesNotMatch(failed.output, /\n42/);
  }
});

test('local cycle errors report the closing line and omit the entry path leading to the cycle', async () => {
  const result = await runProject(['main.js', 'import "./init";'], ['init.js', 'import "./a";'],
    ['a.js', 'import "./b";'], ['b.js', '// closes the loop\nrequire("./a");']);
  assert.equal(result.status, 'failed');
  assert.match(result.output, /b\.js:2 — Circular dependency: a\.js → b\.js → a\.js/);
  const self = await runProject(['main.js', 'require("./main");']);
  assert.match(self.output, /main\.js:1 — Circular dependency: main\.js → main\.js/);
});

test('nested import keys are scoped to the importer for ESM, CommonJS and SQL', async () => {
  for (const common of [false, true]) {
    const result = await runProject(['app/main.js', common ?
      'console.log(require("../left/a") + require("../right/b"))' :
      'import a from "../left/a"; import b from "../right/b"; console.log(a+b)'],
    ['left/a.js', common ? 'module.exports = require("./n.json")' : 'export {default} from "./n.json"'],
    ['right/b.js', common ? 'module.exports = require("./n.json")' : 'export {default} from "./n.json"'],
    ['left/n.json', '20'], ['right/n.json', '22']);
    assert.equal(result.output, '42\n');
    assert.deepEqual(result.inputs, ['./left/a', './left/n.json', './right/b', './right/n.json']);
  }
  const sql = await runProject(['app/main.sql', '-- omi:include ../db/setup.sql\nSELECT * FROM n;'],
    ['db/setup.sql', 'CREATE TABLE n(value); INSERT INTO n VALUES (42);']);
  assert.match(sql.output, /42/);
  assert.equal((await runProject(['app/main.js', 'import "../../bad.js"'], ['bad.js', ''])).status, 'failed');
});

test('Python virtual packages and Lua requires resolve relative to the importing module', async () => {
  const py = await runProject(['app/main.py', 'from lib.maths.calc import total\nprint(total)'],
    ['lib/maths/calc.py', 'from .nums import n\nfrom ..other import m\ntotal = n + m'],
    ['lib/maths/nums.py', 'n = 40'], ['lib/other.py', 'm = 2']);
  assert.equal(py.output, '42\n');
  const lua = await runProject(['app/main.lua', 'print(require("../lib/add") + 1)'],
    ['lib/add.lua', 'return require("./num") + 1'], ['lib/num.lua', 'return 40']);
  assert.equal(lua.output, '42\n');
});

test('package imports follow the exact local version including its relative dependencies', async () => {
  const pinned = (version: string) => runProject(['main.ts', 'import {n} from "stats"; console.log(n);'],
    ['omi.lock.json', JSON.stringify({ packages: { stats: version } })],
    ['vendor/stats/1.0.0/index.js', 'export {n} from "./data";'],
    ['vendor/stats/1.0.0/data.js', 'export const n = 42;'],
    ['vendor/stats/2.0.0/index.ts', 'export const n: number = 24;']);
  const first = await pinned('1.0.0');
  assert.equal(first.output, '42\n');
  assert.deepEqual(first.inputs, ['./omi.lock.json', './vendor/stats/1.0.0/data', 'stats']);
  assert.equal((await pinned('2.0.0')).output, '24\n');
  for (const version of ['latest', '^1.0.0', '3.0.0']) assert.equal((await pinned(version)).status, 'failed');
});

test('debug snapshots reflect local values before the statement in four isolated guests', async () => {
  for (const [name, source, runtime] of [
    ['main.py', 'x = 42\nprint(x)', 'python'],
    ['main.lua', 'local x = 42\nprint(x)', 'lua'],
    ['main.ts', 'const x: number = 42;\nconsole.log(x);', 'quickjs'],
    ['main.js', 'let x = 42\nconsole.log(x)', 'quickjs'],
  ] as const) {
    const language = languageForFile(name);
    assert.ok(canRun(language));
    const result = await execute({ language, source, trace: true, module: await load(runtime), project: [{ name, source, language }] });
    assert.equal(result.status, 'done', result.output);
    assert.match(result.output, /@omi:2:.*x = 42/, name + result.output);
  }
});

test('live callbacks suspend inside nested functions and resume the original invocation', async () => {
  const { liveScript } = await import('../src/components/code/runtime/liveScript.ts');
  for (const [name, source, runtime] of [
    ['main.js', 'function add(n){\n n += 2;\n return n;\n}\nconsole.log(add(40))', 'js'],
    ['main.ts', 'function add(n: number){\n n += 2;\n return n;\n}\nconsole.log(add(await Promise.resolve(40)))', 'js'],
    ['main.py', 'def add(n):\n n += 2\n return n\nprint(add(40))', 'python'],
    ['main.lua', 'local function add(n)\n n = n + 2\n return n\nend\nprint(add(40))', 'lua'],
  ] as const) {
    if (runtime !== 'js' && !('Suspending' in WebAssembly)) continue;
    const language = languageForFile(name);
    assert.ok(canRun(language));
    const module = runtime === 'js' ? await WebAssembly.compile(new Uint8Array(readFileSync(
      new URL(import.meta.resolve('@jitl/quickjs-wasmfile-release-asyncify/wasm'))))) : await load(runtime);
    const paused = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const rows: Point[] = [];
    const limits = new Map([[name, source.split('\n').length]]);
    const execution = (runtime === 'js' ? liveScript : execute)({
      module, language, source, trace: true, project: [{ name, language, source }],
    }, row => {
      const point = decodePoint(row, limits);
      assert.ok(point, row);
      rows.push(point);
      if (point.stack[0].line === 2) { paused.resolve(); return gate.promise; }
    });
    await Promise.race([paused.promise, execution.then(result => assert.fail(result.output))]);
    assert.equal(new Map(rows.at(-1)!.locals).get('n'), 40);
    assert.equal(rows.at(-1)!.stack[1].line, source.split('\n').length);
    gate.resolve();
    const result = await execution;
    assert.equal(result.output, '42\n');
    assert.equal(new Map(rows.find(p => p.stack[0].line === 3)!.locals).get('n'), 42);
  }
});

test('conditional stops compare typed scalars without evaluating expressions and reject malformed frames', () => {
  const limits = new Map([['lib.py', 2]]);
  const point: Point = { stack: [{ name: 'add', file: 'lib.py', line: 2 }],
    locals: [['x', 2], ['enabled', true], ['label', 'árvíz'], ['nothing', null]] };
  const config = (condition: string) => settings('app.py', new Set(), 'x, label',
    [{ file: 'lib.py', line: 2, condition }], limits);
  for (const text of ['x<=2', 'x > 1', 'x!=1', 'enabled == True', 'label == "árvíz"', 'nothing == None', '']) {
    assert.ok(matchesStop(point, config(text)!.stops), text);
  }
  for (const text of ['x == "2"', 'x > 2', 'missing != 2', 'enabled == 1']) {
    assert.equal(matchesStop(point, config(text)!.stops), false, text);
  }
  for (const text of ['x.y == 1', 'x = 2', 'x == run()', 'x == {}', 'x >= false', 'x == 1 || true', 'x == 1e500']) {
    assert.equal(config(text), undefined, text);
  }
  assert.equal(matchesStop(point, [{ file: 'main.py', line: 2 }]), false);
  for (const invalid of [{ stack: [] }, { stack: Array(33).fill(point.stack[0]) }, { locals: [['x', {}]] },
    { stack: [{ name: 'add', file: 'other', line: 1 }] }, { stack: [{ name: 'add', file: 'lib.py', line: 3 }] }]) {
    assert.equal(decodePoint('@omi:' + JSON.stringify({ ...point, ...invalid }), limits), undefined);
  }
});

test('cross-file live hooks keep module and caller lines, including CommonJS and quoted variables', async () => {
  const { liveScript } = await import('../src/components/code/runtime/liveScript.ts');
  for (const [name, source, lib, body] of [
    ['main.js', 'const inc = require("./calc");\nconsole.log(inc(41))', 'calc.js', 'module.exports = function inc(x){\n const label="A\\nB";\n return x+1;\n}'],
    ['main.ts', 'import {inc,Amount} from "./calc";\nconsole.log(inc(41 as Amount))', 'calc.ts', 'export type Amount = number; export function inc(x:Amount){\n const label="A\\nB";\n return x+1;\n}'],
    ['main.py', 'from calc import inc\nprint(inc(41))', 'calc.py', 'def inc(x):\n label="A\\nB"\n return x+1'],
    ['main.lua', 'local inc=require("calc")\nprint(inc(41))', 'calc.lua', 'local function inc(x)\n local label="A\\nB"\n return x+1\nend\nreturn inc'],
  ] as const) {
    const language = languageForFile(name);
    assert.ok(canRun(language));
    const js = language.endsWith('script');
    if (!js && !('Suspending' in WebAssembly)) continue;
    const module = js ? await WebAssembly.compile(new Uint8Array(readFileSync(
      new URL(import.meta.resolve('@jitl/quickjs-wasmfile-release-asyncify/wasm'))))) : await load(language);
    const files = [{ language, name, source }, { language, name: lib, source: body }];
    const limits = lineLimits(files);
    const frames: Point[] = [];
    const result = await (js ? liveScript : execute)({ language, module, source, project: files, trace: true, priority: ['label'] },
      async row => {
        const point = decodePoint(row, limits);
        assert.ok(point, row);
        if (matchesStop(point, [{ file: lib, line: 3, condition: { key: 'x', op: '==', value: 41 } }])) frames.push(point);
      });
    assert.equal(result.output, '42\n');
    assert.equal(frames.length, 1, name);
    assert.deepEqual(frames[0].stack.map(f => [f.file, f.line]), [[lib, 3], [name, 2]]);
    assert.equal(new Map(frames[0].locals).get('label'), 'A\nB');
  }
});

test('stepping respects depth, exact cursor location and nested conditional stops', () => {
  const caller = { file: 'main.py', name: 'main', line: 3 };
  const fn = { file: 'calc.py', name: 'recurse', line: 3 };
  const inner: Point = { stack: [fn, fn, caller], locals: [['x', 2]] };
  const same: Point = { stack: [fn, caller], locals: [] };
  const outer: Point = { stack: [caller], locals: [] };
  assert.ok(shouldPause(inner, [], 'into', 2));
  assert.equal(shouldPause(inner, [], 'over', 2), false);
  assert.ok(shouldPause(same, [], 'over', 2));
  assert.equal(shouldPause(same, [], 'out', 2), false);
  assert.ok(shouldPause(outer, [], 'out', 2));
  assert.equal(shouldPause(inner, [], caller, 2), false);
  assert.ok(shouldPause(outer, [], caller, 2));
  const stop = { ...fn, condition: { key: 'x', op: '==', value: 2 } };
  for (const mode of ['over', 'out', 'continue', caller] as const) {
    assert.ok(shouldPause(inner, [stop], mode, 2));
    assert.equal(shouldPause({ ...inner, locals: [] }, [stop], mode, 2), false);
  }
});

test('line coverage measures branch bodies across local modules without changing expected output', async () => {
  for (const [language, name, source, helper, body] of [
    ['javascript', 'main.js', 'import { f } from "./lib.js";\nconsole.log(f(2));', 'lib.js', 'export function f(x) {\n  if (x > 0) {\n    return 42;\n  }\n  return 0;\n}'],
    ['typescript', 'main.ts', 'import { f } from "./lib.ts";\nconsole.log(f(2));', 'lib.ts', 'export function f(x: number) {\n  if (x > 0) {\n    return 42;\n  }\n  return 0;\n}'],
    ['python', 'main.py', 'from lib import f\nprint(f(2))', 'lib.py', 'def f(x):\n    if x > 0:\n        return 42\n    # skipped\n    return 0'],
    ['lua', 'main.lua', 'local f = require("lib")\nprint(f(2))', 'lib.lua', 'return function(x)\n  if x > 0 then\n    return 42\n  end\n  return 0\nend'],
  ] as const) {
    const module = await load(language.endsWith('script') ? 'quickjs' : language);
    const result = await execute({ language, source, module, coverage: true, project: [
      { name, language, source }, { name: helper, language, source: body },
    ] });
    assert.equal(result.output, '42\n', language + ': ' + JSON.stringify(result));
    assert.equal(result.status, 'done');
    const lines = result.coverage?.find(r => r.name === helper)?.lines;
    assert.ok(lines?.includes(3) && lines.includes(-5) && !lines.includes(-4), language + ': ' + JSON.stringify(result));
  }
});

test('profile data is bounded and stays data in preloaded Python and Lua input', async () => {
  const profile = { title: 'Sample', language: 'python', entry: '1', args: ['"; print(99)', 'ár víz'], stdin: 'ab\ncd', interactive: false };
  assert.deepEqual(readProfiles(JSON.stringify([profile])), [profile]);
  for (const change of [{ interactive: 1 }, { stdin: '\0' }, { args: ['x\ny'] }, { args: Array(65).fill('a') }]) {
    assert.throws(() => readProfiles(JSON.stringify([{ ...profile, ...change }])));
  }
  for (const [language, name, source] of [
    ['python', 'start.py', 'import sys\nprint(sys.argv[1]); print(sys.argv[2]); print(input()); print(input()); print(len(sys.stdin.read()))'],
    ['lua', 'start.lua', 'print(arg[1]); print(arg[2]); print(io.read()); print(io.read()); print(#io.read("*a"))'],
  ] as const) {
    const result = await execute({ language, module: await load(language), source, config: profile, project: [{ language, name, source }] });
    assert.equal(result.output, '"; print(99)\nár víz\nab\ncd\n0\n');
    assert.equal(result.status, 'done');
  }
});

test('coverage unions lines by source name, reports unsupported results and rejects invalid payloads', () => {
  const files = ['a.js', 'b.js'].map(name => ({ name, source: 'a\nb', language: 'javascript' as const }));
  const totals = combineLines(files, [
    [{ name: 'b.js', lines: [1, -2] }],
    [{ name: 'a.js', lines: [-1] }, { name: 'b.js', lines: [1, 2] }], undefined,
  ]);
  assert.equal(totals.count, 3);
  assert.equal(totals.reached, 2);
  assert.equal(totals.partial, true);
  assert.deepEqual(totals.modules[0], { index: 1, name: 'b.js', lines: [[1, true], [2, true]] });
  for (const lines of [[0], [1.5], [Infinity], Array(12001).fill(1)]) {
    assert.equal(decodeResult({ status: 'done', output: '', coverage: [{ name: 'a.js', lines }] }), undefined);
  }
});

test('saved versions deduplicate, bound storage, reject corrupt records and compare lines at their original offsets', () => {
  const versions = Array.from({ length: 10 }, (_, n) => ({ source: String(n), time: 20 - n }));
  const next = addVersion(versions, 'x', 21)!;
  assert.equal(next.length, 10);
  assert.equal(next[9]!.source, '8');
  assert.equal(addVersion(next, 'x', 22)!.length, 10);
  assert.equal(addVersion([], 'é'.repeat(versionLimit), 23), undefined);
  assert.deepEqual(readVersions(JSON.stringify(next)), next);
  assert.throws(() => readVersions('[{"time":1,"source":42}]'));
  assert.deepEqual(compareVersions('a\nb\nc', 'a\nd\ne\nc').changes, [
    { line: 2, added: false, text: 'b' }, { line: 2, added: true, text: 'd' }, { line: 3, added: true, text: 'e' },
  ]);
  assert.ok(compareVersions('0\n'.repeat(800), '1\n'.repeat(800)).shortened);
});

test('Python pinned modules resolve relative imports, reject missing versions and prevent shadowing', async () => {
  const pinned = (version: string, ...extra: [string, string][]) => runProject(
    ['main.py', 'from stats.calc import add\nprint(add(2))'],
    ['omi.lock.json', JSON.stringify({ python: { stats: version } })],
    ['vendor/python/stats/1.0.0/stats/calc.py', 'from .base import n\ndef add(a): return n+a'],
    ['vendor/python/stats/1.0.0/stats/base.py', 'n = 40'],
    ['vendor/python/stats/2.0.0/stats/calc.py', 'def add(a): return 22+a'], ...extra);
  const result = await pinned('1.0.0');
  assert.equal(result.output, '42\n');
  assert.deepEqual(result.inputs, ['omi.lock.json', 'stats/base.py', 'stats/calc.py']);
  assert.equal((await pinned('2.0.0')).output, '24\n');
  for (const version of ['latest', '3.0.0']) assert.equal((await pinned(version)).status, 'failed');
  assert.equal((await pinned('1.0.0', ['stats/calc.py', 'def add(a): return -1'])).status, 'failed');
});

test('live snapshots bound complex locals, skip getters and identify cycles in each runtime', async () => {
  const { liveScript } = await import('../src/components/code/runtime/liveScript.ts');
  for (const [name, source, runtime] of [
    ['main.js', 'let count=0;\nconst data={rows:[42],get test(){count++;return 2}};\ndata.self=data;\nconsole.log(count);', 'js'],
    ['main.py', 'data={"rows":[42]}\ndata["self"]=data\nprint(0)', 'python'],
    ['main.lua', 'local data = {rows={42}}\ndata.self=data\nprint(0)', 'lua'],
  ] as const) {
    if (runtime !== 'js' && !('Suspending' in WebAssembly)) continue;
    const language = languageForFile(name);
    assert.ok(canRun(language));
    const module = runtime === 'js' ? await WebAssembly.compile(new Uint8Array(readFileSync(
      new URL(import.meta.resolve('@jitl/quickjs-wasmfile-release-asyncify/wasm'))))) : await load(runtime);
    const rows: Point[] = [];
    const limits = new Map([[name, source.split('\n').length]]);
    const result = await (runtime === 'js' ? liveScript : execute)({
      module, language, source, trace: true, priority: ['data', 'árvíztűrő_tükörfúrógép'], project: [{ name, language, source }],
    }, row => {
      const point = decodePoint(row, limits);
      assert.ok(point, row);
      rows.push(point);
      return undefined;
    });
    assert.equal(result.output, '0\n');
    const data = rows.map(r => new Map(r.objects).get('data')).find(t => t?.items.some(([k]) => k === 'self'));
    assert.ok(data, JSON.stringify(rows));
    assert.match(JSON.stringify(data.items), /42/);
    assert.match(JSON.stringify(data.items), /cycle/);
    if (runtime === 'js') assert.match(JSON.stringify(data.items), /accessor/);
  }
});

test('live object payload validation enforces depth, width and total budgets before rendering', () => {
  const limits = new Map([['main.py', 1]]);
  const read = (objects: unknown[]) => decodePoint('@omi:' + JSON.stringify({
    stack: [{ name: 'main', file: 'main.py', line: 1 }], locals: [], objects,
  }), limits);
  const wrap = (value: unknown, count = 1) => ({ kind: 'list', items: Array.from({ length: count }, (_, i) => [String(i), value]) });
  assert.ok(read([['x', wrap(wrap(wrap(1)))]]));
  assert.equal(read([['x', wrap(wrap(wrap(wrap(wrap(1)))))]]), undefined);
  assert.equal(read([['x', wrap(0, 9)]]), undefined);
  assert.equal(read([['x', wrap(wrap(1, 8), 6)]]), undefined);
  assert.equal(read([['x', { kind: 'unknown', items: [] }]]), undefined);
  assert.equal(read(Array(13).fill(['x', wrap(1)])), undefined);
});

test('Python reads declared JSON data in dependencies and returns only consumed inputs', async () => {
  const result = await runProject(['main.py', 'from lib import n\nprint(n)'],
    ['lib.py', 'import omi\nn=int(omi.data("data/a.csv.json")[1][0])+omi.data("omi.params.json")["inc"]'],
    ['data/a.csv.json', '[["x"],["41"]]'], ['omi.params.json', '{"inc":1}'], ['data/b.json', 'null']);
  assert.equal(result.output, '42\n');
  assert.deepEqual(result.inputs, ['data/a.csv.json', 'lib.py', 'omi.params.json', 'omi.py']);
  for (const path of ['missing.json', '../outside.json', 'other.py']) {
    assert.equal((await runProject(['main.py', 'import omi\nprint(omi.data("' + path + '"))'], ['other.py', 'pass'])).status, 'failed');
  }
});

test('Python cell replay retains state without mixing earlier standard output into the cell', async () => {
  const source = 'print(1)\nx=41\n# %% Second\nprint(x+1)';
  const result = await execute({ language: 'python', module: await load('python'), source, cellStart: 2,
    project: [{ name: 'main.py', language: 'python', source }] });
  assert.equal(result.output, '42\n');
});

test('snapshot expressions observe nested values and arithmetic without evaluating arbitrary code', async () => {
  const { watchValue, formatLog } = await import('../src/components/code/runtime/watch.ts');
  const point: Point = { stack: [{ name: 'main', file: 'a', line: 2 }], locals: [['n', 3]],
    objects: [['obj', { kind: 'dict', items: [['v', { kind: 'list', items: [['0', 4]] }]] }]] };
  assert.equal(watchValue('(obj["v"][0] + n) * -2', point)?.value, -14);
  assert.equal(formatLog('n={n}, result={obj.v[0]+2*n}', point), 'n=3, result=10');
  assert.equal(watchValue('obj.constructor', point)?.value, undefined);
  assert.equal(watchValue('n / 0', point)?.value, undefined);
  for (const expr of ['x()', 'n++', 'x[bad()]', 'n=1', 'a +', 'x'.repeat(129)]) assert.equal(watchValue(expr, point), undefined);
  const config = settings('a', new Set(), 'foo bar, obj.v[0] + n', [{ file: 'a', line: 2, log: '{n}', condition: 'n >= 2' }], new Map([['a', 2]]));
  assert.deepEqual(config?.watches, ['foo', 'bar', 'obj.v[0] + n']);
  assert.equal(matchesStop(point, config!.stops), false);
  assert.equal(decodePoint('@omi:' + JSON.stringify({ ...point, exception: 'x'.repeat(97) }), new Map([['a', 2]])), undefined);
});

test('recorded engine versions match the shipped runtime packages', async () => {
  const { runtimeName } = await import('../src/model/runRecord.ts');
  const { dependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const [language, pkg] of Object.entries({ python: '@antonz/python-wasi', sql: '@antonz/sqlite-wasi',
    lua: '@antonz/lua-wasi', javascript: 'quickjs-wasi', typescript: 'sucrase' })) {
    assert.ok(runtimeName(language)?.includes(pkg.split('/').pop() + ' ' + dependencies[pkg]));
  }
});

test('R statistics run inside WASI using local source files, numeric vectors and data frames', async () => {
  const result = await runProject(['main.r', 'source("helper.r")\nprint(mean(values))\nprint(sd(1:3))\ncat(sum(values[values>1]),"\\n",sep="")'],
    ['helper.r', 'values <- c(1,2,3)']);
  assert.equal(result.output, '[1] 2\n[1] 1\n5\n');
  assert.deepEqual(result.inputs, ['helper.r']);
  const data = await run('r', 'v <- 1:3\nx <- data.frame(category=c("A","B","C"), value=v^2)\nwrite.csv(x, row.names=FALSE)');
  assert.equal(data.output, 'category,value\nA,1\nB,4\nC,9\n');
  for (const script of ['source("../secret.r")','system("date")','1:99999999','a <- [1','library(stats)']) {
    assert.equal((await run('r', script)).status, 'failed');
  }
});

test('opt-in elapsed, linear memory and function totals stay separate from program output', async () => {
  for (const [file, source] of [
    ['main.py', 'def inc(n):\n    return n+1\nprint(inc(inc(40)))'],
    ['main.js', 'function inc(n){return n+1;} console.log(inc(inc(40)))'],
    ['main.ts', 'const inc = (n:number) => (n+1); console.log(inc(inc(40)))'],
    ['main.lua', 'local function inc(n) return n+1 end\nprint(inc(inc(40)))'],
    ['main.sql', 'SELECT 42 AS n;'],
  ] as const) {
    const language = languageForFile(file);
    assert.ok(canRun(language));
    const module = await load(language === 'sql' ? 'sqlite' : language.endsWith('script') ? 'quickjs' : language);
    const result = await execute({ language, source, module, measure: true });
    assert.equal(result.status, 'done', file + result.output);
    assert.equal(result.output.trim(), language === 'sql' ? 'n\n42' : '42');
    const stats = decodeResult(result)?.measurements;
    assert.ok(stats && stats.ms >= 0 && stats.bytes > 0, JSON.stringify(result));
    if (language !== 'sql') assert.equal(stats.functions.find(row => row.name === 'inc')?.calls, 2, JSON.stringify(stats));
  }
  assert.equal(decodeResult({ status: 'done', output: '', measurements: { bytes: -1 } }), undefined);
});

test('R reads imported project tables by column and records JSON inputs', async () => {
  const result = await runProject(['main.R', 'd <- omi.data("data/n.csv.json")\np <- omi.data("omi.params.json")\nprint(sum(as.numeric(d$value))*p$k)'],
    ['data/n.csv.json', '[["value"],["8"],["13"]]'], ['omi.params.json', '{"k":2}']);
  assert.equal(result.output, '[1] 42\n');
  assert.deepEqual(result.inputs, ['data/n.csv.json', 'omi.params.json']);
});

test('plot helpers accept literal arguments in all three runtimes and emit one editable plot', async () => {
  const functionPlot = { expressions: ['sqrt(x)', 'cos(π*x)'], xMin: -2, xMax: 2, yMin: -3, yMax: 3, xLabel: 't', yLabel: 'f(t)' };
  const title = 'A "line"\\test\nÁbra';
  for (const lang of ['python', 'javascript', 'typescript'] as const) {
    const source = plotSource({ kind: 'chart', chartType: 'line', cells: [], functionPlot, title }, lang === 'python');
    const result = await run(lang, source);
    assert.equal(result.status, 'done', result.output);
    const data = readDataOutput(result.output, lang)!;
    assert.deepEqual(data.functionPlot, functionPlot);
    assert.equal(data.title, title);
    assert.deepEqual(data.cells[201], ['0', '0', '1']);
  }
  const single = await run('python', 'import omi\nomi.plot("x^2")');
  assert.deepEqual(readDataOutput(single.output, 'python')?.functionPlot, { expressions: ['x^2'], xMin: -5, xMax: 5 });
});

test('R replay and live steps retain original lines, sourced functions and local variables', async () => {
  const module = await load('python');
  const source = 'source("helper.R")\nx <- 2\nz <- inc(x)\nprint(z)';
  const project = [{ name: 'main.R', language: 'r' as const, source },
    { name: 'helper.R', language: 'r' as const, source: 'inc <- function(n) {\n v <- n + 1\n return(v)\n}' }];
  const job = { language: 'r' as const, module, source, project, trace: true };
  const replay = await execute(job);
  assert.equal(replay.status, 'done');
  assert.match(replay.output, /@omi:4:.*z = 3/);
  if (!('Suspending' in WebAssembly)) return;
  const points: Point[] = [];
  const limits = lineLimits(project);
  const result = await execute(job, async row => {
    const point = decodePoint(row, limits);
    assert.ok(point);
    points.push(point);
  });
  assert.equal(result.output, '[1] 3\n');
  const step = points.find(p => p.stack[0]?.name === 'inc' && p.stack[0].line === 3);
  assert.deepEqual(step?.stack.map(frame => [frame.file, frame.line]), [['helper.R', 3], ['main.R', 3]]);
  assert.equal(new Map(step?.locals).get('v'), 3);
});

test('SQLite explains only the final query against disposable project setup', async () => {
  const module = await load('sqlite');
  const source = "-- omi:include db.sql\n-- ;\nWITH q AS (SELECT * FROM t) SELECT * FROM q WHERE label='private;row';";
  const project = [{ name: 'main.sql', language: 'sql' as const, source },
    { name: 'db.sql', language: 'sql' as const, source: "CREATE TABLE t(label TEXT); CREATE INDEX ix ON t(label); INSERT INTO t VALUES('private;row');" }];
  const result = await execute({ language: 'sql', module, source, project, explain: true });
  assert.equal(result.status, 'done');
  assert.match(result.output, /SEARCH.*INDEX ix/i);
  assert.doesNotMatch(result.output, /private;row/);
  for (const invalid of ['DELETE FROM t;', 'SELECT 1; SELECT 2;', 'SELECT * FROM t;',
    'CREATE TABLE t(x); INSERT INTO t VALUES (1) RETURNING x; SELECT * FROM t;']) {
    assert.equal((await execute({ language: 'sql', module, source: invalid, explain: true })).status, 'failed');
  }
});

const toolImage = 'sha256:' + 'a'.repeat(64);

test('local tools pair without source and transmit only selected buffers to loopback', async t => {
  const { connectTools, runTools, sources } = await import('../src/components/code/runtime/toolchain.ts');
  const key = 'a'.repeat(64);
  const calls: unknown[] = [];
  const { signal } = new AbortController();
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://127.0.0.1:39761/v1');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + key);
    const job = JSON.parse(String(init.body));
    calls.push(job);
    return Response.json(job.action === 'probe'
      ? { version: 1, imageId: toolImage, servers: ['cpp'], compilers: ['c', 'cpp', 'rust', 'julia'] }
      : { status: 'done', imageId: toolImage, output: '42', inputs: ['not-sent.cpp'] });
  });
  await assert.rejects(connectTools('bad', signal));
  const pairing = await connectTools(key, signal);
  const java = [{ name: 'Main.java', language: 'java' as const, source: 'class Main {}' }];
  assert.deepEqual(await runTools({ pairing, files: java, lsp: false }, 'java', signal), { status: 'unavailable' });
  assert.deepEqual(calls, [{ action: 'probe' }]);
  const main = { name: 'main.cpp', language: 'cpp' as const, source: 'int main(){}', id: 'secret' };
  const sibling = { ...main, name: 'sum.hpp', source: 'int sum();' };
  const files = [main, sibling];
  assert.equal(sources([main, main]), undefined);
  assert.equal(sources([{ ...main, name: '../main.cpp' }]), undefined);
  const tools = { pairing, files, lsp: false };
  assert.deepEqual(await runTools(tools, 'rust', signal), { status: 'unavailable' });
  assert.deepEqual(await runTools(tools, 'cpp', signal), { status: 'done', imageId: toolImage, output: '42', inputs: ['sum.hpp'] });
  assert.deepEqual(calls, [{ action: 'probe' }, { action: 'run', language: 'cpp',
    files: [{ name: main.name, source: main.source }, { name: sibling.name, source: sibling.source }] }]);
});

test('pairing refuses old bridges and rejects results from another image', async t => {
  const { connectTools, runTools } = await import('../src/components/code/runtime/toolchain.ts');
  const signal = new AbortController().signal;
  const key = 'f'.repeat(64);
  const profile = { version: 1, servers: ['c'], compilers: ['c'] };
  let reply: object = profile;
  t.mock.method(globalThis, 'fetch', async () => Response.json(reply));
  await assert.rejects(connectTools(key, signal), /Incompatible/);
  reply = { ...profile, imageId: toolImage };
  const pairing = await connectTools(key, signal);
  const tools = { pairing, files: [{ name: 'main.c', language: 'c' as const, source: 'int main(){}' }], lsp: false };
  for (const imageId of [undefined, 'sha256:' + 'b'.repeat(64), 'omi-code-tools:1']) {
    reply = { status: 'done', output: '42', imageId };
    await assert.rejects(runTools(tools, 'c', signal), /identity changed/);
  }
  reply = { status: 'timeout' };
  assert.deepEqual(await runTools(tools, 'c', signal), { status: 'timeout' });
});

test('LSP navigation rejects unknown files, out-of-range positions and split surrogate pairs', async t => {
  const { inspectTools, completeTools, lspOffset } = await import('../src/components/code/runtime/toolchain.ts');
  const files = ['main.c', 'sum.h'].map(name => ({ name, source: '😀\nabc', language: 'c' as const }));
  const tools = { files, lsp: true, pairing: { key: 'b'.repeat(64), imageId: toolImage, servers: ['c'], compilers: ['c'] } };
  const { signal } = new AbortController();
  const position = { line: 1, character: 2 };
  assert.equal(lspOffset(files[0]!.source, { line: 0, character: 1 }), undefined);
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    status: 'done', imageId: toolImage, hover: 'int sum', definitions: [{ index: 1, position }, { index: 9, position }],
    diagnostics: [{ position: { line: 0, character: 3 }, message: 'invalid' }, { position, message: 'warning' }],
    items: [{ label: 'sum', detail: 'int', insert: 'sum' }, { label: 'bad', detail: '', insert: 'a\nb' }],
  }));
  await assert.rejects(inspectTools(tools, 7, signal));
  assert.deepEqual(await inspectTools(tools, 5, signal), { hover: 'int sum', links: [
    { label: 'sum.h', index: 1, line: 2, offset: 5 }, { label: 'warning', index: 0, line: 2, offset: 5 },
  ] });
  assert.deepEqual((await completeTools(tools, 5, signal)).map(o => o.apply), ['sum']);
});

test('local language choices match the guest and preserve selected inputs in the run record', async t => {
  const { guest } = await import('../scripts/code-tools/guest.mjs');
  const { compiledLanguages, runTools, connectTools } = await import('../src/components/code/runtime/toolchain.ts');
  const { runRecord, runtimeMatches, validRun } = await import('../src/model/runRecord.ts');
  const { signal } = new AbortController();
  const probe = await guest({ action: 'probe' });
  assert.deepEqual(new Set(compiledLanguages), new Set(probe.compilers));
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const job = JSON.parse(String(init.body));
    if (job.action === 'probe') return Response.json({ ...probe, imageId: toolImage });
    requests.push(job.language);
    return Response.json({ status: 'done', imageId: toolImage, output: '42' });
  });
  const pairing = await connectTools('a'.repeat(64), signal);
  for (const name of ['Main.java', 'Main.cs', 'main.go', 'main.php', 'main.rb', 'main.sh', 'main.ps1', 'main.jsx', 'main.tsx']) {
    const language = languageForFile(name);
    assert.ok(!canRun(language));
    const files = [{ name, source: 'example', language }, { name: 'data.json', source: '[42]', language: 'json' as const }];
    const result = await runTools({ files, pairing, lsp: false }, language, signal);
    assert.equal(result.status, 'done');
    assert.deepEqual(result.inputs, ['data.json']);
    const record = runRecord(language, name, 'a'.repeat(64), result.inputs, files, 'imageId' in result ? result.imageId : undefined);
    assert.ok(validRun(record));
    assert.ok(runtimeMatches(language, record.runtime));
    assert.ok(record.runtime.endsWith(toolImage));
    const legacy = runRecord(language, name, 'a'.repeat(64), result.inputs, files);
    assert.ok(validRun(legacy));
    assert.ok(!runtimeMatches(language, legacy.runtime));
    assert.match(record.runtime, /^omi-code-tools:1/);
    assert.deepEqual(record.inputs.map(input => input.path), ['data.json']);
  }
  assert.deepEqual(requests, ['java', 'csharp', 'go', 'php', 'ruby', 'shell', 'powershell', 'jsx', 'tsx']);
});

test('all runnable modes have an LSP and a custom server can replace a bundled project server', async t => {
  const { guest } = await import('../scripts/code-tools/guest.mjs');
  const { connectTools, compiledLanguages } = await import('../src/components/code/runtime/toolchain.ts');
  const { runnable } = await import('../src/components/code/runtime/protocol.ts');
  const { lspPrefix } = await import('../src/components/code/checks/complete.ts');
  const probe = await guest({ action: 'probe' });
  assert.deepEqual(new Set(probe.servers), new Set([...runnable, ...compiledLanguages, 'latex']));
  const signal = new AbortController().signal;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...probe, imageId: toolImage }));
  const pair = () => connectTools('f'.repeat(64), signal);
  assert.equal((await pair()).projectServers?.length, 10);
  assert.ok((await pair()).typeServers?.includes('r'));
  assert.equal((await pair()).typePackages, true);
  probe.typePackages = 'enabled';
  await assert.rejects(pair(), /Incompatible/);
  delete probe.typePackages;
  assert.equal((await pair()).typePackages, false);
  const types = probe.typeServers;
  probe.typeServers = ['cpp'];
  await assert.rejects(pair(), /Incompatible/);
  probe.typeServers = types.filter((id: string) => id !== 'java');
  probe.projectServers = probe.projectServers.filter((id: string) => id !== 'java');
  assert.ok(!(await pair()).projectServers?.includes('java'));
  probe.projectServers = ['unknown'];
  await assert.rejects(pair(), /Incompatible/);
  for (const [language, input, prefix] of [
    ['powershell', 'echo Get-To', 'Get-To'], ['r', 'x$total.val', 'total.val'], ['ruby', 'obj.done?', 'done?'],
    ['julia', 'Lib.change!', 'change!'], ['java', 'Calc.tot', 'tot'], ['php', 'echo $arg', '$arg'],
  ] as const) assert.equal(lspPrefix(language).exec(input)?.[0], prefix);
});

test('type-only lock entries keep JS and Python package selection independent', async () => {
  const { packagePins } = await import('../src/model/projectPackages.ts');
  const { typePackages } = await import('../scripts/code-tools/project-lsp/packages.mjs');
  const types = { r: { stats: '2.0.0' } };
  const lock = { language: 'json', name: 'omi.lock.json', source: JSON.stringify({ types }) };
  assert.equal(packagePins([lock])?.size, 0);
  assert.equal(packagePins([lock], true)?.size, 0);
  lock.source = JSON.stringify({ types, python: { stats: '1.0.0' }, packages: { stats: '3.0.0' } });
  assert.equal(packagePins([lock])?.get('stats')?.version, '3.0.0');
  assert.equal(packagePins([lock], true)?.get('stats')?.version, '1.0.0');
  const libs = [{ name: 'vendor/r/stats/1.0.0/old.R', source: '' }, { name: 'vendor/r/stats/2.0.0/new.R', source: '' }];
  const active = typePackages('r', [lock, ...libs]);
  assert.deepEqual([...active.libraries.keys()], [libs[1]!.name]);
  assert.deepEqual(active.inactive, ['stats@1.0.0']);
  assert.deepEqual(typePackages('r', [lock]).missing, ['stats@2.0.0']);
  assert.ok(typePackages('r', [lock, lock, ...libs]).invalid);
});

test('runtime measurements require explicit support and validate the sample against the cursor', async t => {
  const { connectTools, observeTools } = await import('../src/components/code/runtime/toolchain.ts');
  const files = [{ name: 'main.lua', language: 'lua' as const, source: '-- 😀\nlocal result = read()' }];
  const position = files[0]!.source.indexOf('result');
  const pairing = { key: 'f'.repeat(64), imageId: toolImage, servers: ['lua'], compilers: [], projectServers: ['lua'], typeServers: ['lua'] };
  const tools = { files, lsp: true, pairing };
  const signal = new AbortController().signal;
  const calls: object[] = [];
  const types = [{ name: 'string', count: 2 }];
  const reply = { status: 'done', name: 'result', position, types, truncated: false };
  let data: object = reply;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return Response.json({ ...data, imageId: toolImage });
  });
  await assert.rejects(observeTools(tools, position, signal));
  assert.deepEqual(calls, []);
  const connected = { ...tools, pairing: { ...pairing, observationServers: ['lua'] } };
  assert.deepEqual(await observeTools(connected, position, signal), {
    status: 'done', name: 'result', line: 2, types, truncated: false,
  });
  assert.deepEqual(calls, [{ action: 'observe', language: 'lua', completion: true, files: [{ name: 'main.lua', source: files[0]!.source }], position }]);
  for (const bad of [{ name: 'wrong' }, { position: -1 }, { types: [...types, ...types] },
    { types: [{ name: 'int\nother', count: 1 }] }, { types: [{ name: 'int', count: 257 }] }]) {
    data = { ...reply, ...bad };
    await assert.rejects(observeTools(connected, position, signal));
  }
  const hints = { after: files[0]!.source.length, until: files[0]!.source.length, members: ['title'] };
  for (const invalid of [{ after: 0 }, { until: hints.until + 1 }, { members: ['do()'] }, { members: ['a.b'] },
    { members: Array(49).fill('title') }]) {
    data = { ...reply, hints: { ...hints, ...invalid } };
    await assert.rejects(observeTools(connected, position, signal));
  }
  data = { ...reply, hints, truncated: true };
  assert.ok(!('hint' in await observeTools(connected, position, signal)));
  data = { version: 1, ...pairing, observationServers: ['java'] };
  await assert.rejects(connectTools(pairing.key, signal));
  data = { version: 1, ...pairing };
  assert.deepEqual((await connectTools(pairing.key, signal)).observationServers, []);
});

test('automatic suggestions use observed types in seven languages without contacting a bridge', async t => {
  const { EditorState } = await import('@codemirror/state');
  const { CompletionContext } = await import('@codemirror/autocomplete');
  const { syntax } = await import('../src/components/code/codeLanguages.ts');
  const { runtimeHints, runtimeCompletion, setRuntimeHint } = await import('../src/components/code/checks/runtimeCompletion.ts');
  const network = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected request'); });
  for (const [language, source, name, types, members, suffix, expected] of [
    ['php', '<?php $book = load();', '$book', ['Book'], ['title'], '\n$book?->ti', 'title'],
    ['php', '<?php $book = load();', '$book', ['string'], [], '\nstrl', 'strlen($book)'],
    ['powershell', '$result = Get-Date', '$result', ['DateTime'], [], '\n$RESULT.Da', 'DayOfWeek'],
    ['ruby', 'item = load()', 'item', ['String'], [], '\nitem.up', 'upcase'],
    ['ruby', 'item = load()', 'item', ['String', 'Integer'], [], '\nitem.to_', 'to_s'],
    ['julia', 'record = f()', 'record', ['Book'], ['title'], '\nrecord.ti', 'title'],
    ['julia', 'record = f()', 'record', ['Array'], [], '\nlen', 'length(record)'],
    ['lua', 'local row = read()', 'row', ['string'], [], '\nrow:up', 'upper'],
    ['lua', 'local row = read()', 'row', ['table'], ['title'], '\nrow.ti', 'title'],
    ['r', 'row <- read()', 'row', ['data.frame'], ['title'], '\nrow$ti', 'title'],
    ['r', 'row <- read()', 'row', ['data.frame'], [], '\nnro', 'nrow(row)'],
    ['sql', 'SELECT title AS result', 'result', ['TEXT'], [], ' ORDER BY up', 'upper(result)'],
  ] as const) {
    const hint = { name, types: [...types], members: [...members], after: source.length, until: source.length };
    let state = EditorState.create({ doc: source, extensions: [runtimeHints, syntax(language)] });
    state = state.update({ effects: setRuntimeHint.of(hint) }).state;
    for (const ch of suffix) state = state.update({ changes: { from: state.doc.length, insert: ch } }).state;
    const context = new CompletionContext(state, state.doc.length, false);
    const result = runtimeCompletion(context, language, 'Runtime');
    const item = result?.options.find(option => option.label === expected);
    assert.ok(item, language + ' ' + suffix + ' ' + JSON.stringify(result));
    assert.equal(item.apply, expected);
    assert.equal(item.detail, 'Runtime · ' + name + ' · ' + types.join(' | '));
    assert.ok(source.length <= result!.from);
  }
  assert.equal(network.mock.callCount(), 0);
});

test('runtime completion respects scope, reassignments, comments, unions and invalidation', async () => {
  const { EditorState } = await import('@codemirror/state');
  const { CompletionContext } = await import('@codemirror/autocomplete');
  const { syntax } = await import('../src/components/code/codeLanguages.ts');
  const { runtimeHints, runtimeCompletion, setRuntimeHint } = await import('../src/components/code/checks/runtimeCompletion.ts');
  const source = 'item = load()';
  const hint = { name: 'item', types: ['String'], members: [], after: source.length, until: source.length };
  const initial = EditorState.create({ doc: source, extensions: [runtimeHints, syntax('ruby')] });
  const start = initial.update({ effects: setRuntimeHint.of(hint) }).state;
  const suggest = (state: typeof start, suffix: string) => {
    const next = state.update({ changes: { from: state.doc.length, insert: suffix } }).state;
    return runtimeCompletion(new CompletionContext(next, next.doc.length, false), 'ruby', 'Runtime');
  };
  assert.ok(suggest(start, '\nitem.up'));
  for (const text of ['.other\nitem.up', '\n# item.up', '\n"item.up', '\nother.up', '\nother.item.up',
    '\nitem = 42\nitem.up', '\ndef f(item)\nitem.up', '\nend\nitem.up']) assert.equal(suggest(start, text), null, text);
  const union = start.update({ effects: setRuntimeHint.of({ ...hint, types: ['Integer', 'String'] }) }).state;
  assert.equal(suggest(union, '\nitem.up'), null);
  const edit = start.update({ changes: { from: 7, to: 11, insert: 'new' } }).state;
  assert.equal(suggest(edit, '\nitem.up'), null);
  assert.equal(suggest(start.update({ effects: setRuntimeHint.of(undefined) }).state, '\nitem.up'), null);
  const outside = EditorState.create({ doc: source + '\nend\n', extensions: runtimeHints })
    .update({ effects: setRuntimeHint.of(hint) }).state;
  assert.equal(suggest(outside, 'item.up'), null);
});

test('runtime completion checks whole variable names and language-specific casing on writes', async () => {
  const { EditorState } = await import('@codemirror/state');
  const { CompletionContext } = await import('@codemirror/autocomplete');
  const { runtimeHints, runtimeCompletion, setRuntimeHint } = await import('../src/components/code/checks/runtimeCompletion.ts');
  for (const [language, source, receiver, shadow, other] of [
    ['php', '<?php $item = read();', '$item->', '$item ??= read();', '$ITEM = 1;'],
    ['powershell', '$item = Get-Date', '$ITEM.', '$ItEm += 1', '$items = 1'],
    ['ruby', 'item = load()', 'item.', 'item ||= 1', 'other_item = 1'],
    ['lua', 'item = read()', 'item.', 'other, item = pair()', 'item2 = 1'],
  ] as const) {
    const name = receiver.startsWith('$') ? '$item' : 'item';
    const hint = { name, types: ['Record'], members: ['title'], after: source.length, until: source.length };
    const start = EditorState.create({ doc: source, extensions: runtimeHints })
      .update({ effects: setRuntimeHint.of(hint) }).state;
    const suggest = (line: string) => {
      const insert = '\n' + line + '\n' + receiver + 'ti';
      const state = start.update({ changes: { from: start.doc.length, insert } }).state;
      return runtimeCompletion(new CompletionContext(state, state.doc.length, false), language, 'Runtime');
    };
    assert.equal(suggest(other)?.options[0]?.label, 'title', language);
    assert.equal(suggest(shadow), null, language);
  }
});

test('local references require a new pairing and use only bounded, verified ranges and buffer previews', async t => {
  const { connectTools, referenceTools } = await import('../src/components/code/runtime/toolchain.ts');
  const files = ['main.c', 'other.c'].map(name => ({ name, source: '😀\nabc();', language: 'c' as const }));
  const pairing = { key: 'a'.repeat(64), imageId: toolImage, servers: ['c'], compilers: ['c'], references: false };
  const tools = { pairing, files, lsp: false };
  const { signal } = new AbortController();
  const hit = { index: 1, position: { line: 1, character: 0 }, end: { line: 1, character: 3 }, preview: 'spoof' };
  let reply: object = { status: 'done', truncated: true, references: [
    hit, hit, { ...hit, index: 0 }, { ...hit, index: 2 }, { ...hit, index: -1 }, { ...hit, end: hit.position },
    { ...hit, end: { line: 1, character: 22 } }, { ...hit, position: { line: 0, character: 1 } },
    { ...hit, position: hit.end, end: hit.position }, { ...hit, position: { line: 0, character: 0 } },
  ] };
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ ...reply, imageId: toolImage }));
  assert.equal(await referenceTools(tools, 3, signal), undefined);
  assert.equal(fetch.mock.callCount(), 0);
  pairing.references = true;
  const result = await referenceTools(tools, 3, signal);
  assert.deepEqual(result, { truncated: true, hits: [0, 1].map(index => ({
    index, offset: 3, end: 6, line: 2, column: 1, preview: 'abc();',
  })) });
  reply = { status: 'unsupported' };
  assert.equal(await referenceTools(tools, 3, signal), undefined);
  reply = { status: 'done', references: Array(129).fill(hit), truncated: false };
  await assert.rejects(referenceTools(tools, 3, signal));
  reply = { version: 1, servers: [], compilers: [], references: 'false' };
  await assert.rejects(connectTools(pairing.key, signal));
});

test('paired rename verifies every range and remaps only selected project members', async t => {
  const { connectTools, renameTools } = await import('../src/components/code/runtime/toolchain.ts');
  const project = ['main.c', 'notes.c', 'lib.h'].map(name => ({ name, source: 'int sum();', language: 'c' as const }));
  const files = [project[0]!, project[2]!];
  const pairing = { key: 'a'.repeat(64), imageId: toolImage, servers: ['c'], compilers: ['c'], renameServers: [] as string[] };
  const tools = { pairing, files, lsp: false };
  const { signal } = new AbortController();
  const hit = { index: 0, from: 4, to: 7 }, other = { ...hit, index: 1 };
  let reply: object = { status: 'done', edits: [other, { ...hit, after: 'injected' }] };
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ ...reply, imageId: toolImage }));
  const preview = (next = 'amount') => renameTools(tools, project, 5, next, signal);
  assert.equal(await preview(), null);
  pairing.renameServers = ['c'];
  assert.equal(await preview('bad name'), null);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(await preview(), { edits: [{ ...hit, after: 'amount' }, { ...other, index: 2, after: 'amount' }] });
  for (const edits of [[hit, hit], [other], [hit, { ...other, to: 10 }], [hit, { ...other, index: 2 }],
    [hit, { ...other, from: 5 }], [hit, { ...other, to: 99 }], Array(129).fill(hit)]) {
    reply = { status: 'done', edits };
    assert.equal(await preview(), null);
  }
  reply = { status: 'done', edits: [hit], truncated: true };
  assert.equal(await preview(), null);
  reply = { version: 1, ...pairing, renameServers: ['rust'] };
  await assert.rejects(connectTools(pairing.key, signal));
});

test('project alias suggestions execute against the selected R, Lua and SQL dependencies', async () => {
  const { codeActions } = await import('../src/components/code/checks/codeActions.ts');
  const { editedSource } = await import('../src/components/code/checks/actionProtocol.ts');
  for (const [entry, draft, library, body, replacement] of [
    ['app.r', 'source("calc.r")\ninc <- increase\nprint(increase(41))', 'calc.r', 'increase <- function(x) x+1', 'inc(41)'],
    ['app.lua', 'local ops=require("./calc.lua")\nprint(increase(41))', 'calc.lua', 'return { increase = function(x) return x+1 end }', 'ops.increase(41)'],
    ['app.sql', '-- omi:include ./calc.sql\nSELECT increase.id FROM increase AS i;', 'calc.sql', 'CREATE TABLE increase(id INTEGER); INSERT INTO increase VALUES(42);', 'i.id'],
  ] as const) {
    const files = [{ name: entry, language: languageForFile(entry), source: draft },
      { name: library, language: languageForFile(library), source: body }];
    const from = draft.indexOf(entry.endsWith('sql') ? 'increase.id' : 'increase(41)');
    const plan = codeActions({ files, action: 'quick', from, to: from }).find(p => p.title.includes('→'));
    assert.ok(plan, entry);
    const source = editedSource(draft, plan.edits);
    assert.ok(source.includes(replacement), source);
    const result = await runProject([entry, source], [library, body]);
    assert.equal(result.status, 'done', result.output);
    assert.match(result.output, /42/);
    assert.deepEqual(result.inputs, [library]);
  }
});

test('runtime import ranges, counts and selected file matches cover all 19 modes', async t => {
  const { guest } = await import('../scripts/code-tools/guest.mjs');
  const { importExamples, exampleJob } = await import('../scripts/code-tools/importExamples.mjs');
  const { connectTools, observeImports, compiledLanguages } = await import('../src/components/code/runtime/toolchain.ts');
  const { runnable } = await import('../src/components/code/runtime/protocol.ts');
  const probe = await guest({ action: 'probe' });
  assert.deepEqual(new Set(probe.importLanguages), new Set([...runnable, ...compiledLanguages]));
  assert.deepEqual(new Set(probe.importLanguages), new Set(Object.keys(importExamples)));
  const signal = new AbortController().signal;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (body.action === 'probe') return Response.json({ ...probe, imageId: toolImage });
    const { job, expected } = exampleJob(body.language);
    assert.deepEqual(body, job, body.language);
    return Response.json({ status: 'done', imageId: toolImage, samples: [{ site: 0, value: expected, count: 2 }], truncated: false });
  });
  const pairing = await connectTools('a'.repeat(64), signal);
  for (const language of probe.importLanguages) {
    const { job, expected } = exampleJob(language);
    const files = job.files.map(file => ({ ...file, language: languageForFile(file.name) }));
    const result = await observeImports({ files, pairing, lsp: false }, signal);
    assert.equal(result.status, 'done', language);
    assert.deepEqual(result.rows[0].targets, files.length > 1 ? [1] : [], language);
    assert.equal(result.rows[0].value, expected);
    assert.equal(result.rows[0].count, 2);
    assert.equal(result.rows[0].from, job.sites[0].from);
  }
});

test('runtime imports skip compile-time directives, check caller identity and reject malformed samples', async t => {
  const { connectTools, observeImports } = await import('../src/components/code/runtime/toolchain.ts');
  const { runtimeSites, readImports } = await import('../src/components/code/runtime/importSamples.ts');
  const files = [{ name: 'main.js', language: 'javascript' as const, source: '// 🌍\nimport(getName());\nimport("./fixed.js");' }];
  const plan = runtimeSites(files[0]);
  assert.deepEqual(plan.sites, [{ from: 13, to: 22 }]);
  assert.deepEqual(runtimeSites({ name: 'a.rs', language: 'rust', source: 'include!(env!("FILE"));' }).sites, []);
  assert.deepEqual(runtimeSites({ name: 'a.c', language: 'c', source: '#include HEADER\n' }).sites, []);
  const row = { site: 0, value: './calc.js', count: 1 };
  const good = { status: 'failed', truncated: false, samples: [row] };
  assert.equal(readImports(files, plan, good).rows[0].line, 2);
  for (const samples of [[row, row], [{ ...row, site: -1 }], [{ ...row, site: 1 }], [{ ...row, value: '/tmp/p' }],
    [{ ...row, value: 'a\nb' }], [{ ...row, value: 'https://example.test/x' }], [{ ...row, count: 257 }], [{ ...row, count: 0 }]]) {
    assert.throws(() => readImports(files, plan, { ...good, samples }));
  }
  const signal = new AbortController().signal;
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json({ ...good, imageId: 'sha256:' + '3'.repeat(64) });
  });
  const tools = { files, lsp: false, pairing: { key: 'a'.repeat(64), servers: [], compilers: [], imageId: toolImage } };
  assert.equal((await observeImports(tools, signal)).status, 'unavailable');
  assert.equal(calls, 0);
  tools.pairing.importLanguages = ['javascript'];
  await assert.rejects(observeImports(tools, signal));
  await assert.rejects(connectTools(tools.pairing.key, signal));
});

test('runtime import guest records only executed branches and never returns program output', async () => {
  const { guest } = await import('../scripts/code-tools/guest.mjs');
  const { runtimeSites } = await import('../src/components/code/runtime/importSamples.ts');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  async function trace(source: string, invalid = false) {
    const root = mkdtempSync(join(tmpdir(), 'omi-import-'));
    const file = { source, name: 'main.sql', language: 'sql' as const };
    const { sites } = runtimeSites(file);
    try {
      return await guest({ action: 'imports', language: file.language, files: [file],
        sites: invalid ? [...sites, ...sites] : sites }, root);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
  const sql = "SELECT 'private'; ATTACH lower('CALC.DB') AS lib; SELECT 1;";
  assert.deepEqual(await trace(sql), { status: 'done', samples: [{ site: 0, value: 'calc.db', count: 1 }], truncated: false });
  assert.deepEqual(await trace(sql, true), { status: 'unsupported' });
  assert.deepEqual(await trace("SELECT CASE WHEN 0 THEN load_extension(lower('NO')) ELSE 1 END;"),
    { status: 'done', samples: [], truncated: false });
  assert.deepEqual(await trace("SELECT load_extension(lower('MISSING'));"),
    { status: 'failed', samples: [{ site: 0, value: 'missing', count: 1 }], truncated: false });
});

test('runtime import instrumentation evaluates once, counts repeated paths and bounds results', async () => {
  const { guest } = await import('../scripts/code-tools/guest.mjs');
  const { runtimeSites } = await import('../src/components/code/runtime/importSamples.ts');
  const { mkdtempSync, rmSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  async function trace(source: string) {
    const root = mkdtempSync(join(tmpdir(), 'omi-script-'));
    const file = { source, name: 'main.ts', language: 'typescript' as const };
    const { sites } = runtimeSites(file);
    try {
      const result = await guest({ action: 'imports', language: file.language, files: [file,
        { name: 'a.ts', source: 'export const a = 1;' }, { name: 'b.ts', source: 'export const b = 2;' }], sites }, root);
      assert.equal(readFileSync(join(root, 'a.ts'), 'utf8'), 'export const a = 1;');
      return result;
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
  assert.deepEqual(await trace('let i = 0;\nconst paths: string[] = ["./a.ts", "./b.ts", "./a.ts"];\n' +
    'for (let n = 0; n < 3; n++) await import(paths[i++]);\nif (i !== 3) throw Error();'), {
    status: 'done', truncated: false, samples: [{ site: 0, value: './a.ts', count: 2 }, { site: 0, value: './b.ts', count: 1 }],
  });
  assert.deepEqual(await trace('const name = "./missing.ts"; await import(name);'),
    { status: 'failed', truncated: false, samples: [{ site: 0, value: './missing.ts', count: 1 }] });
  assert.deepEqual(await trace('const name = "./a.ts"; for(let i=0;i<257;i++) await import(name);'),
    { status: 'done', truncated: true, samples: [{ site: 0, value: './a.ts', count: 256 }] });
});

test('extended import forms isolate only the loader argument in eight modes', async () => {
  const { extendedImports, exampleJob } = await import('../scripts/code-tools/importExamples.mjs');
  const { runtimeSites } = await import('../src/components/code/runtime/importSamples.ts');
  for (const language of Object.keys(extendedImports)) {
    const { job } = exampleJob(language, extendedImports);
    assert.deepEqual(runtimeSites({ ...job.files[0], language }), { sites: job.sites, truncated: false }, language);
  }
  for (const [language, source, argument] of [
    ['go', 'package main\nimport alt "plugin"\nfunc f(){alt.Open(getPath())}', 'getPath()'],
    ['powershell', 'Import-Module -Force -Name (Join-Path $folder $mod) -PassThru', '(Join-Path $folder $mod)'],
    ['powershell', '. $file -Verbose # text', '$file'],
    ['csharp', 'System.Type.GetType(throwOnError: true, typeName: names[i]);', 'names[i]'],
    ['r', 'sys.source(envir = target, file = paths[i, 2])', 'paths[i, 2]'],
    ['ruby', 'require build_path(n) unless skip', 'build_path(n)'],
    ['ruby', 'require_relative(path) if ok', 'path'],
    ['php', '<?php $v = require_once($paths[$i]);', '$paths[$i]'],
    ['julia', 'Base.include(mapper, Main, paths[1],)', 'paths[1]'],
  ] as const) {
    const { sites } = runtimeSites({ name: 'main', language, source });
    assert.deepEqual(sites.map(s => source.slice(s.from, s.to)), [argument], source);
  }
});

test('runtime import detection skips unrelated names, macros and raw Rust pointers', async () => {
  const { runtimeSites } = await import('../src/components/code/runtime/importSamples.ts');
  for (const [language, source] of [
    ['go', 'package main\nimport plugin "os"\nfunc f(){plugin.Open(name)}'],
    ['go', 'package main\nimport plug "plugin"\nfunc f(){plug := object; plug.Open(name)}'],
    ['go', 'package main\nimport "os"\nfunc f(){os.Open(name)}'],
    ['ruby', 'def load(x)\nend\nobj.load(path)\nrequire "json"\nload = 1'],
    ['rust', 'extern "C"{fn dlmopen(ns:isize,ptr:*const u8,flags:i32);}\nunsafe{dlmopen(0,ptr,1);}'],
    ['powershell', '# Import-Module $path\nImport-Module -Verbose'],
    ['r', 'source(local = TRUE)'],
    ['php', '<?php // include($path)\n$s = "require $file";'],
  ] as const) {
    assert.deepEqual(runtimeSites({ name: 'main', language, source }).sites, [], source);
  }
});

test('LaTeX jobs require the advertised engine and validate the PDF, image and SyncTeX indexes', async t => {
  const { buildLatex, connectTools, readLatexResult } = await import('../src/components/code/runtime/toolchain.ts');
  const files = [{ language: 'latex' as const, name: 'study.tex', source: 'one\ntwo' }];
  const signal = new AbortController().signal;
  const result = { status: 'done', pdf: btoa('%PDF-1.6\n%%EOF'), output: '', locations: [[0, 2, 1]] };
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const job = JSON.parse(String(init?.body));
    if (job.action === 'probe') return Response.json({ version: 1, imageId: toolImage, servers: ['latex'],
      compilers: [], latex: ['pdflatex'] });
    assert.equal(job.action, 'latex');
    assert.equal(job.engine, 'pdflatex');
    assert.deepEqual(job.files, [{ name: 'study.tex', source: 'one\ntwo' }]);
    requests++;
    return Response.json({ ...result, imageId: requests === 1 ? toolImage : 'sha256:' + '4'.repeat(64) });
  });
  const pairing = await connectTools('b'.repeat(64), signal);
  const tools = { pairing, files, lsp: false };
  await assert.rejects(buildLatex(tools, 'lualatex', signal));
  assert.equal(requests, 0);
  assert.equal(await (await buildLatex(tools, 'pdflatex', signal)).pdf?.text(), atob(result.pdf));
  await assert.rejects(buildLatex(tools, 'pdflatex', signal), /identity/);
  for (const invalid of [{ pdf: btoa('invalid') }, { locations: [[2, 1, 1]] }, { locations: [[0, 42, 1]] },
    { locations: [[0, 1, -1]] }, { output: 'x'.repeat(8193) }]) {
    assert.throws(() => readLatexResult({ ...result, ...invalid }, files));
  }
});

test('LaTeX measurements require a current guest capability and only accept site-bound text', async t => {
  const { connectTools, measureLatex } = await import('../src/components/code/runtime/toolchain.ts');
  const signal = new AbortController().signal;
  const files = [{ name: 'x.tex', source: 'Value \\result' }];
  const sites = [{ name: 'x.tex', from: 6, call: '\\result' }];
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const job = JSON.parse(String(init?.body));
    if (job.action === 'probe') return Response.json({ version: 1, imageId: toolImage, servers: [], compilers: [],
      latexMeasurements: true, latex: ['pdflatex'] });
    requests++;
    assert.equal(job.action, 'latex');
    assert.match(job.measure, /^[a-f0-9]{32}$/);
    assert.deepEqual(job.figures, [{ name: 'dir/notes.txt', data: 'QQ==' }]);
    assert.ok(job.files[0].source.includes('\\pdfliteral direct {/OMI' + job.measure));
    const { tagged, latexPdf } = await import('./fixtures/latexPdf.ts');
    return Response.json({ imageId: toolImage, status: 'done', pdf: btoa(latexPdf(tagged(job.measure, 'OK', requests - 1))),
      output: '', locations: [], samples: [[0, 'untrusted log']] });
  });
  const pairing = await connectTools('a'.repeat(64), signal);
  const assets = [{ name: 'dir/notes.txt', data: 'QQ==' }];
  await assert.rejects(() => measureLatex({ ...pairing, latexMeasurements: false }, 'pdflatex', files, assets, sites, signal));
  assert.equal(requests, 0);
  assert.deepEqual((await measureLatex(pairing, 'pdflatex', files, assets, sites, signal)).observations,
    [{ name: 'x.tex', from: 6, call: '\\result', value: 'OK' }]);
  await assert.rejects(() => measureLatex(pairing, 'pdflatex', files, assets, sites, signal));
});

test('workspace requests require the new capability and validate selected diagnostic locations', async t => {
  const { connectTools, workspaceTools, diagnoseTools } = await import('../src/components/code/runtime/toolchain.ts');
  const signal = new AbortController().signal;
  const files = [{ name: 'main.py', source: 'x = 1', language: 'python' as const },
    { name: 'helper.py', source: 'bad(', language: 'python' as const }];
  let enabled = false, calls = 0, wrongImage = false, wrongIndex = false;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const job = JSON.parse(String(init?.body));
    if (job.action === 'probe') return Response.json({ version: 1, imageId: toolImage, servers: ['python'],
      compilers: [], workspaceTools: enabled });
    calls++;
    assert.deepEqual(job.files, files.map(({ name, source }) => ({ name, source })));
    if (job.action === 'diagnose') return Response.json({ imageId: toolImage, status: 'done',
      reports: [{ index: wrongIndex ? 9 : 1, received: true, truncated: false,
        diagnostics: [{ position: { line: 0, character: 3 }, message: 'Unexpected syntax' }] }] });
    return Response.json({ imageId: wrongImage ? 'sha256:' + 'b'.repeat(64) : toolImage, status: 'done', output: '42' });
  });
  const old = { pairing: await connectTools('a'.repeat(64), signal), files, lsp: false };
  await assert.rejects(() => workspaceTools(old, { action: 'terminal', command: 'echo 42', packages: false }, signal));
  await assert.rejects(() => diagnoseTools(old, signal));
  assert.equal(calls, 0);
  enabled = true;
  const tools = { ...old, pairing: await connectTools('a'.repeat(64), signal) };
  assert.equal((await workspaceTools(tools, { action: 'terminal', command: 'echo 42', packages: false }, signal)).output, '42');
  const rows = await diagnoseTools(tools, signal);
  assert.deepEqual(rows[0]?.findings, [{ offset: 3, line: 1, message: 'Unexpected syntax' }]);
  wrongIndex = true;
  await assert.rejects(() => diagnoseTools(tools, signal), /Invalid diagnostics/);
  wrongImage = true;
  await assert.rejects(() => workspaceTools(tools, { action: 'packages' }, signal), /identity/);
});

test('remote workspace pairing requires explicit matching SSH transport and disables publication runtimes', async t => {
  const { connectTools, workspaceTools, runTools } = await import('../src/components/code/runtime/toolchain.ts');
  const signal = new AbortController().signal;
  let transport: string | undefined = 'ssh-tunnel';
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const job = JSON.parse(String(init?.body));
    if (job.action === 'probe') return Response.json({ version: 1, imageId: toolImage, servers: ['cpp'], compilers: ['cpp'],
      latex: ['pdflatex'], workspaceTools: true, extensionTools: true, notebookTools: true, transport });
    calls++;
    assert.equal(job.action, 'extension');
    return Response.json({ imageId: toolImage, status: 'done', output: '42' });
  });
  await assert.rejects(() => connectTools('a'.repeat(64), signal), /transport mismatch/);
  const pairing = await connectTools('a'.repeat(64), signal, 'ssh-tunnel');
  assert.equal(pairing.remote, true);
  assert.deepEqual(pairing.compilers, []);
  assert.equal(pairing.latex, undefined);
  const tools = { pairing, files: [{ name: 'main.cpp', language: 'cpp' as const, source: 'int main(){}' }], lsp: false };
  assert.equal((await runTools(tools, 'cpp', signal)).status, 'unavailable');
  assert.equal(calls, 0);
  assert.equal((await workspaceTools(tools, { action: 'extension', extension: 'demo', task: 'run' }, signal)).output, '42');
  transport = undefined;
  await assert.rejects(() => connectTools('a'.repeat(64), signal, 'ssh-tunnel'), /transport mismatch/);
});

import { testDocumentation, reviewLink, readDocumentation, documentationFile, releaseSnapshot } from '../src/components/code/documentation.ts';
import type { SourceUnit } from '../src/editor/codeDocument.ts';

test('documented code examples run in the real isolated guest against project modules and certify the same release snapshot', async () => {
  const files: SourceUnit[] = [
    { id: 'a', name: 'add.js', language: 'javascript', source: 'export function add(a, b) { return a + b; }' },
    { id: 'b', name: 'README.md', language: 'markdown', source: '# Add\n```javascript omi-test\nimport { add } from "./add.js";\nconsole.log(add(20, 22));\n```\n```omi-output\n42\n```\n<!--\n```javascript omi-test\nthrow Error("hidden comment");\n```\n-->\n' },
  ];
  const manifest = reviewLink(files, readDocumentation(files), { doc: 'README.md', source: 'add.js', symbol: '["function","add"]' });
  files.push({ id: 'c', name: documentationFile, language: 'json', source: JSON.stringify(manifest) });
  const module = await load('quickjs');
  const evidence = await testDocumentation(files, new AbortController().signal, project => {
    assert.equal(project[0]!.language, 'javascript');
    return execute({ language: 'javascript', source: project[0]!.source, project, module });
  });
  assert.deepEqual(evidence.rows.map(row => row.status), ['pass']);
  assert.ok(releaseSnapshot(files, manifest, '1.2.3', evidence).some(entry => entry.name === 'omi-release.json'));
});

test('API member probes see generated names in real WASM guests without copying stdout, values or invoking JS getters', async () => {
  const { memberProbe, observedMembers } = await import('../src/components/code/apiMembers.ts');
  for(const [language,source,expected] of [
    ['javascript','const Api = {}; Object.defineProperty(Api,"x"+2,{get(){throw Error("do not call")}});console.log("SECRET")','Api.x2:accessor'],
    ['typescript','class Api { ["get"+42]() {return "SECRET"} }','Api.prototype.get42:function'],
    ['python','class Api: pass\nsetattr(Api, "calc"+str(2), lambda: "SECRET")\nprint("SECRET")','Api.calc2:function'],
    ['lua','local Api = {}; Api["add"..2] = function() return "SECRET" end; print("SECRET")','Api.add2:function'],
  ] as const) {
    const entry={language,source,name:'demo.'+language};
    const probe=memberProbe(entry,source.indexOf('Api')+1);
    const project=[{...entry,source:probe.source}];
    const module=await load(language==='python'?'python':language==='lua'?'lua':'quickjs');
    const outcome=await execute({language,source:probe.source,project,module});
    assert.equal(outcome.status,'done',language+' '+outcome.output);
    assert.deepEqual(observedMembers(probe,outcome),[expected]);
    assert.throws(()=>observedMembers(probe,{status:'done',output:probe.marker+':bad:untrusted data\n'+probe.marker+':end'}));
    assert.throws(()=>observedMembers(probe,{status:'failed',output:outcome.output}));
    assert.throws(()=>observedMembers(probe,{status:'done',output:''}));
    assert.equal(entry.source,source);
  }
  assert.throws(()=>memberProbe({language:'javascript',source:'obj.field',name:'test.js'},5));
});

test('API inspection keeps tools local, routes all language servers and separates execution, hover and observed imports', async t=>{
  const { inspectApi }=await import('../src/components/code/apiInspection.ts');
  const servers=Object.keys(JSON.parse(readFileSync('scripts/code-tools/servers.json','utf8')));
  const {importLanguages}=await import('../scripts/code-tools/importNames.mjs');
  const {packageLanguages}=await import('../scripts/code-tools/project-lsp/packages.mjs');
  const pairing={key:'b'.repeat(64),imageId:toolImage,servers,compilers:[],importLanguages,observationServers:packageLanguages};
  const calls:string[]=[];
  const {signal}=new AbortController();
  t.mock.method(globalThis,'fetch',async (url:string, init:RequestInit)=>{
    assert.equal(url,'http://127.0.0.1:39761/v1');
    const job=JSON.parse(String(init.body));
    calls.push(job.action);
    assert.ok(job.files.every(f=>Object.keys(f).sort().join(',')==='name,source'));
    const base={status:'done',imageId:toolImage};
    if(job.action==='observe') return Response.json({...base,name:'value',position:0,types:[{name:'Number',count:2}],truncated:false});
    if(job.action==='imports') return Response.json({...base,samples:[{site:0,value:'./lib',count:1}],truncated:false});
    return Response.json({...base,hover:'value: int',definitions:[{index:1,position:{line:0,character:2}},{index:9,position:{line:0,character:0}}]});
  });
  const units=(language:string)=>['main.js','lib.js'].map(name=>({name,id:'private',language,source:'value = import(path)'}));
  for (const language of servers) {
    const rows=await inspectApi(units(language),'server',[0],signal,pairing);
    assert.match(rows.join('\n'),/LSP → lib.js:1:3/);
    assert.match(rows.join('\n'),/value: int/);
    assert.doesNotMatch(rows.join('\n'),/private|bbbbbbbb/);
  }
  assert.equal(servers.length,20);
  assert.deepEqual(calls,servers.map(()=>'inspect'));
  for(const lang of packageLanguages) assert.match((await inspectApi(units(lang),'types',[1],signal,pairing)).join(' '),/observed value → Number × 2/);
  assert.match((await inspectApi(units('javascript'),'imports',[1],signal,pairing)).join(' '),/observed import · .\/lib × 1 → lib.js/);
  const old=calls.length;
  await assert.rejects(inspectApi(units('python'),'server',[0],signal,{...pairing,remote:true}));
  await assert.rejects(inspectApi(units('python'),'types',[0],signal,pairing));
  await assert.rejects(inspectApi(units('javascript'),'imports',[0],AbortSignal.abort(),pairing));
  await assert.rejects(inspectApi(units('typescript'),'server',Array(65).fill(0),signal,pairing));
  assert.equal(calls.length,old);
});

test('API member inspection rejects language keywords before execution and previews the same name as the probe', async () => {
  const { memberTarget, memberProbe } = await import('../src/components/code/apiMembers.ts');
  for (const [language, source] of [
    ['javascript', 'const Api = {};'],
    ['typescript', 'class Api {}'],
    ['python', 'class Api: pass'],
    ['lua', 'local Api = {}'],
  ] as const) {
    const entry = { language, source, name: 'main' };
    assert.equal(memberTarget(entry, 0), undefined);
    assert.throws(() => memberProbe(entry, 0), /Select a module-level name/);
    const offset = source.indexOf('Api') + 1;
    assert.equal(memberTarget(entry, offset), 'Api');
    assert.equal(memberProbe(entry, offset).name, memberTarget(entry, offset));
    assert.equal(memberTarget({ ...entry, source: 'obj.field' }, 5), undefined);
    assert.equal(memberTarget({ ...entry, source: 'x'.repeat(97) }, 50), undefined);
  }
});

test('interactive terminal gates local pairing and checks session, sequence and image on each reply', async t => {
  const { connectTools, openTerminal } = await import('../src/components/code/runtime/toolchain.ts');
  const controller = new AbortController();
  const session = 'e'.repeat(64), key = 'f'.repeat(64), size = { cols: 90, rows: 35 };
  const main = { name: 'index.py', source: 'print(42)', language: 'python' as const, id: 'private' };
  let opens = 0, closes = 0, enabled = false, remote = false;
  let override: object = {};
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://127.0.0.1:39761/v1');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + key);
    const job = JSON.parse(String(init.body));
    if (job.action === 'probe') return Response.json({ version: 1, imageId: toolImage, servers: [], compilers: [],
      workspaceTools: true, interactiveTerminal: enabled, ...(remote && { transport: 'ssh-tunnel' }) });
    assert.equal(job.action, 'pty');
    assert.equal(job.imageId, toolImage);
    if (job.operation === 'open') {
      opens++;
      assert.deepEqual(job.files, [{ name: main.name, source: main.source }]);
      return Response.json({ imageId: toolImage, session, status: 'running' });
    }
    assert.equal(job.files, undefined);
    assert.equal(job.session, session);
    if (job.operation === 'close') {
      closes++;
      assert.equal(init.keepalive, true);
      return Response.json({ status: 'closed', imageId: toolImage });
    }
    assert.equal(job.data, 'Aw==');
    return Response.json({ imageId: toolImage, session, status: 'running', sequence: job.sequence, data: 'w6E=', ...override });
  });
  const pair = async () => ({ files: [main], lsp: false,
    pairing: await connectTools(key, controller.signal, remote ? 'ssh-tunnel' : 'local') });
  await assert.rejects(openTerminal(await pair(), size, controller.signal));
  remote = enabled = true;
  await assert.rejects(openTerminal(await pair(), size, controller.signal));
  remote = false;
  const tools = await pair();
  await assert.rejects(openTerminal({ ...tools, files: [{ ...main, source: '% OMI-ARCHIVE/1' }] }, size, controller.signal));
  assert.equal(opens, 0);
  const exchange = await openTerminal(tools, size, controller.signal);
  const send = () => exchange(new Uint8Array([3]), size);
  assert.equal(new TextDecoder().decode((await send()).output), 'á');
  for (override of [{ session: 'a'.repeat(64) }, { sequence: 0 }, { data: '?bad' }, { imageId: 'sha256:' + 'd'.repeat(64) }])
    await assert.rejects(send());
  controller.abort();
  await assert.rejects(send());
  assert.equal(closes, 1);
});

test('Python debugger checks local capability, launch-only files, state identity, frames and teardown', async t => {
  const { connectTools } = await import('../src/components/code/runtime/toolchain.ts');
  const { openPython } = await import('../src/components/code/runtime/pythonDebugger.ts');
  const key = 'b'.repeat(64), session = 'a'.repeat(64), signal = new AbortController().signal;
  const files = [{ language: 'python' as const, name: 'main.py', source: 'x = 1', id: 'private' }];
  const state = { status: 'stopped', stop: 1, reason: 'entry', output: '', truncated: false, breakpoints: [],
    frames: [{ file: 'main.py', line: 1, name: 'main' }], selected: 0, scopes: [], variables: [], reference: 0 };
  let enabled = false, remote = false, opens = 0, closes = 0, override: object = {};
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const job = JSON.parse(String(init.body));
    if (job.action === 'probe') return Response.json({ version: 1, imageId: toolImage, servers: [], compilers: [],
      workspaceTools: true, interactivePython: enabled, ...(remote && { transport: 'ssh-tunnel' }) });
    assert.equal(job.action, 'dap');
    if (job.operation === 'open') {
      opens++;
      assert.deepEqual(job.files, [{ name: 'main.py', source: 'x = 1' }]);
      return Response.json({ imageId: toolImage, session, sequence: 0, state });
    }
    assert.equal(job.files, undefined);
    assert.equal(job.session, session);
    if (job.operation === 'close') {
      closes++;
      assert.equal(init.keepalive, true);
      return Response.json({ imageId: toolImage, status: 'closed' });
    }
    assert.equal(job.stop, 1);
    return Response.json({ imageId: toolImage, session, sequence: job.sequence, state, ...override });
  });
  const pair = async () => ({ files, lsp: false, pairing: await connectTools(key, signal, remote ? 'ssh-tunnel' : 'local') });
  await assert.rejects(openPython(await pair(), [], signal));
  remote = enabled = true;
  await assert.rejects(openPython(await pair(), [], signal));
  remote = false;
  assert.equal(opens, 0);
  const tools = await pair(), controller = new AbortController();
  const live = await openPython(tools, [], controller.signal);
  assert.deepEqual(await live.send({ op: 'poll' }, 1), state);
  controller.abort();
  await assert.rejects(live.send({ op: 'next' }, 1));
  for (override of [{ session: 'b'.repeat(64) }, { sequence: 0 }, { imageId: 'sha256:' + 'e'.repeat(64) },
    { state: { ...state, frames: [{ file: '../other.py', line: 1, name: 'x' }] } }, { state: { ...state, stop: 0 } },
    { state: { ...state, variables: [{ name: 'x', type: 'str', value: 'x'.repeat(513), ref: 0 }] } }]) {
    const client = await openPython(tools, [], signal);
    await assert.rejects(client.send({ op: 'poll' }, 1));
  }
  assert.equal(closes, opens);
});

test('interactive debugging covers every runtime and requires an exact local capability', async () => {
  const { debugModes, debugFile } = await import('../scripts/code-tools/debug-modes.mjs');
  const { runnable } = await import('../src/components/code/runtime/protocol.ts');
  const { compiledLanguages } = await import('../src/components/code/runtime/toolchain.ts');
  const { supportsDebugger } = await import('../src/components/code/runtime/pythonDebugger.ts');
  const { languages } = await import('../src/model/codeFiles.ts');
  assert.deepEqual(new Set(debugModes), new Set([...runnable, ...compiledLanguages]));
  for (const language of debugModes) {
    const name = 'main.' + languages[language][0];
    const files = [{ language, name, source: 'x' }];
    const pairing = { interactivePython: true, interactiveLanguages: debugModes };
    assert.ok(supportsDebugger({ pairing, files }));
    assert.ok(!supportsDebugger({ pairing: { ...pairing, remote: true }, files }));
    assert.ok(!supportsDebugger({ pairing: {}, files }));
    assert.ok(!debugFile(language, 'main.txt', true));
  }
  assert.ok(debugFile('tsx', 'lib/math.ts'));
  assert.ok(!debugFile('tsx', 'lib/math.ts', true));
});

test('terminal transfer validates both versions, private recovery wrappers and byte limits', async () => {
  const { terminalFiles, fingerprint } = await import('../src/components/code/runtime/terminalFiles.ts');
  const name = 'lib/α.py', source = 'print("árvíz")';
  const calls = [];
  let reply = { status: 'ok', digest: fingerprint(source), data: Buffer.from(source).toString('base64') };
  const sync = terminalFiles(async job => { calls.push(job); return reply; }, [{ name, source: 'old' }]);
  assert.deepEqual(await sync.read(name), { source, digest: reply.digest });
  assert.equal(sync.baseline.get(name), fingerprint('old'));
  await sync.write(name, source, fingerprint('old'));
  assert.deepEqual(calls, [{ op: 'read', name }, { op: 'write', name, expected: fingerprint('old'), source }]);
  assert.equal(sync.baseline.get(name), reply.digest);
  await assert.rejects(sync.read('../outside'));
  await assert.rejects(sync.write(name, 'á'.repeat(131073), null));
  await assert.rejects(sync.write(name, '% OMI-ARCHIVE/1', null));
  assert.equal(calls.length, 2);
  for (const text of ['% OMI-ARCHIVE/1', 'foo\0', '% OMI-PACKAGE']) {
    reply = { status: 'ok', digest: fingerprint(text), data: Buffer.from(text).toString('base64') };
    await assert.rejects(sync.read(name));
  }
  reply = { status: 'ok', digest: fingerprint('wrong'), data: 'eA==' };
  await assert.rejects(sync.read(name));
  reply = { status: 'conflict' };
  await assert.rejects(sync.write(name, 'changed', null));
  assert.equal(sync.baseline.get(name), fingerprint(source));
});

test('terminal merge proposals preserve independent edits and require every overlapping choice', async () => {
  const { terminalFiles, validTerminalText } = await import('../src/components/code/runtime/terminalFiles.ts');
  const { assembled } = await import('../src/integrations/github/threeWay.ts');
  const name = 'src/a.py', source = 'one\nmiddle\nend\n';
  const sync = terminalFiles(async () => assert.fail('preview must not contact the guest'), [{ name, source }]);
  const ours = 'ours\nmiddle\nend\n', theirs = 'one\r\nmiddle\r\ntheirs\r\n';
  assert.equal(sync.compare(name, source, theirs).conflict, false);
  assert.equal(sync.compare(name, source, source.replaceAll('\n', '\r\n')).equal, true);
  const review = sync.compare(name, ours, theirs);
  assert.ok(review.conflict && review.plan);
  assert.equal(assembled(review.plan, new Map()), 'ours\nmiddle\ntheirs\n');
  const plan = sync.compare(name, 'a\nmiddle\nb\n', 'c\nmiddle\nd\n').plan!;
  const conflicts = plan.parts.filter(p => typeof p !== 'string');
  assert.equal(conflicts.length, 2);
  assert.equal(conflicts[0]!.ancestor, 'one\n');
  const choices = new Map([[conflicts[0]!, 'combined']]);
  assert.equal(assembled(plan, choices), undefined);
  choices.set(conflicts[1]!, '');
  assert.equal(assembled(plan, choices), 'combined\nmiddle\n');
  for (const invalid of ['\0', '% OMI-ARCHIVE/1', 'é'.repeat(maxSource / 2 + 1)]) {
    assert.equal(validTerminalText(name, invalid), false);
    assert.equal(sync.compare(name, invalid, theirs).plan, undefined);
  }
  assert.equal(sync.compare(name, undefined, theirs).plan, undefined);
  assert.equal(sync.compare(name, ours, undefined).plan, undefined);
  assert.equal(sync.compare('unknown.py', ours, theirs).plan, undefined);
  sync.remember(name, theirs);
  assert.equal(sync.compare(name, ours, theirs).conflict, false);
  for (let i = 0; i < 256; i++) sync.remember('file' + i + '.py', 'pass');
  assert.equal(sync.baseline.size, 256);
  const evicted = sync.compare(name, ours, theirs);
  assert.ok(evicted.conflict && !evicted.plan);
});

test('interactive watches compare consecutive stops without mixing locals, callers or child variables', async () => {
  const { inspectionHistory, watchedValue } = await import('../src/components/code/runtime/debugInspection.ts');
  const inspect = inspectionHistory();
  const pause = (stop: number, value: string, type = 'number') => ({
    status: 'stopped' as const, stop, reason: 'step', selected: 0, output: '', truncated: false, breakpoints: [],
    frames: [{ file: 'sum.py', name: 'sum', line: stop }, { file: 'main.py', name: 'main', line: 5 }],
    scopes: [{ ref: 1, name: 'Locals' }], reference: 1, variables: [{ name: 'x', ref: 0, value, type }],
  });
  const first = pause(1, '40');
  assert.equal(watchedValue('x + 2', inspect(first)).current, '42');
  const child = inspect({ ...pause(1, '99'), reference: 22 });
  assert.equal(watchedValue('x', child).current, '40');
  assert.equal(watchedValue('x', child).previous, undefined);
  const second = inspect(pause(2, '42', 'int'));
  assert.deepEqual(watchedValue('x + 2', second), { previous: '42', current: '44', changed: true });
  assert.equal(watchedValue('x', inspect({ ...pause(2, '11'), selected: 1 })).previous, undefined);
  assert.equal(watchedValue('x', inspect(pause(2, '42', 'int'))).previous, '40');
  assert.equal(watchedValue('y', second).current, undefined);
  assert.equal(watchedValue('x / 0', second).current, undefined);
  assert.equal(watchedValue('x + 1', inspect(pause(3, '42', 'str'))).current, undefined);
  assert.equal(watchedValue('x * 2', inspect(pause(4, '9007199254740993', 'int'))).current, undefined);
  assert.equal(watchedValue('x', inspect(pause(6, '7'))).previous, undefined);
  const local = { ...pause(7, '8', 'float'), scopes: [{ ref: 1, name: 'Local variables', local: true }] };
  assert.equal(watchedValue('x', inspect(local)).previous, '7');
  assert.equal(watchedValue('x', inspectionHistory()(first)).previous, undefined);
});

test('interactive watches reject executable expressions and debugger keys respect SQL capabilities', async () => {
  const { watchList, toggleWatch, debugShortcut } = await import('../src/components/code/runtime/debugInspection.ts');
  assert.deepEqual(watchList('α, $x, α, (α - 0.5) * 2'), ['α', '$x', '(α - 0.5) * 2']);
  for (const input of ['x()', 'obj.x', 'arr[0]', 'x = 0', 'y +', 'x'.repeat(513),
    Array.from({ length: 13 }, (_, i) => 'x' + i).join(',')]) assert.equal(watchList(input), undefined);
  assert.equal(toggleWatch(['x', 'y'], 'x'), 'y');
  assert.equal(toggleWatch([], 'x'), 'x');
  assert.equal(toggleWatch(['x'], 'x()'), undefined);
  assert.equal(debugShortcut('F5', false, true), 'continue');
  assert.equal(debugShortcut('F5', true, true), 'stop');
  assert.equal(debugShortcut('F10', false, true), 'next');
  for (const shift of [true, false]) {
    assert.equal(debugShortcut('F11', shift, true), undefined);
    assert.equal(debugShortcut('F11', shift, false), shift ? 'stepOut' : 'stepIn');
  }
});

test('terminal change review separates one-sided entries and conflicts without reading new files', async () => {
  const { terminalFiles, fingerprint } = await import('../src/components/code/runtime/terminalFiles.ts');
  const { scanChanges } = await import('../src/components/code/runtime/terminalChanges.ts');
  const files = ['in', 'out', 'same', 'conflict', 'missing', 'private'].map(id => ({
    id, name: id + '.py', source: 'original\n',
  }));
  const reads: string[] = [];
  const remote = new Map([['in.py', 'incoming'], ['out.py', 'original\r\n'], ['same.py', 'original\r\n'],
    ['conflict.py', 'guest'], ['private.py', '% OMI-ARCHIVE/1'], ['new.py', 'new']]);
  let truncated = false;
  const sync = terminalFiles(async job => {
    const { op, name } = job as { op: string; name: string };
    if (op === 'list') return { status: 'ok', names: [...remote.keys()], truncated };
    assert.equal(op, 'read');
    reads.push(name);
    const text = remote.get(name)!;
    return { status: 'ok', digest: fingerprint(text), data: Buffer.from(text).toString('base64') };
  }, files);
  files[1]!.source = files[3]!.source = 'draft';
  const review = await scanChanges(sync, files, () => {});
  assert.equal(review.same, 1);
  assert.deepEqual(review.changes.map(c => [c.name, c.kind]), [
    ['in.py', 'incoming'], ['out.py', 'outgoing'], ['conflict.py', 'diverged'], ['private.py', 'unavailable'],
    ['new.py', 'terminalOnly'], ['missing.py', 'projectOnly'],
  ]);
  assert.deepEqual(reads, ['in.py', 'out.py', 'same.py', 'conflict.py', 'private.py']);
  assert.equal(sync.baseline.get('in.py'), fingerprint('original\n'));
  truncated = true;
  assert.equal((await scanChanges(sync, files, () => {})).changes.at(-1)?.kind, 'unavailable');
  reads.length = 0;
  await assert.rejects(scanChanges(sync, files, () => { throw Error('Cancelled'); }), /Cancelled/);
  assert.equal(reads.length, 0);
});

test('terminal diff keeps independent line numbers and three lines beside each fold', async () => {
  const { terminalDiff } = await import('../src/components/code/terminalLineDiff.ts');
  const shared = Array.from({ length: 10 }, (_, n) => 'row ' + n + '\n').join('');
  const before = shared + 'delete\n' + shared + 'old\n' + shared;
  const after = shared + shared + 'new\nmore\n' + shared;
  const diff = terminalDiff(before, after)!;
  assert.deepEqual([diff.changes, diff.removed, diff.added], [2, 2, 2]);
  assert.deepEqual(diff.parts.filter(p => p.kind === 'change'), [
    { kind: 'change', index: 0, left: 10, right: 10, leftCount: 1, rightCount: 0 },
    { kind: 'change', index: 1, left: 21, right: 20, leftCount: 1, rightCount: 2 },
  ]);
  assert.deepEqual(diff.parts.filter(p => p.kind === 'fold').map(p => p.leftCount), [7, 4, 7]);
  for (const part of diff.parts.filter(p => p.kind !== 'change')) {
    assert.deepEqual(diff.left.slice(part.left, part.left + part.leftCount),
      diff.right.slice(part.right, part.right + part.rightCount));
  }
  assert.equal(diff.parts.map(p => diff.left.slice(p.left, p.left + p.leftCount).join('')).join(''), before);
  assert.equal(diff.parts.map(p => diff.right.slice(p.right, p.right + p.rightCount).join('')).join(''), after);
});

test('terminal diff distinguishes empty files, whitespace and final newlines without counting CRLF as edits', async () => {
  const { terminalDiff } = await import('../src/components/code/terminalLineDiff.ts');
  const counts = (a: string, b: string) => {
    const diff = terminalDiff(a, b)!;
    return [diff.changes, diff.removed, diff.added];
  };
  assert.deepEqual(counts('', ''), [0, 0, 0]);
  assert.deepEqual(counts('', '\n'), [1, 0, 1]);
  assert.deepEqual(counts('x\n', ''), [1, 1, 0]);
  assert.deepEqual(counts('x\n', 'x'), [1, 1, 1]);
  assert.deepEqual(counts('x\r\n\t\r', 'x\n\t\n'), [0, 0, 0]);
  assert.deepEqual(counts('x\ny\n', 'x\n \ny\n'), [1, 0, 1]);
  assert.deepEqual(counts('constructor', '__proto__'), [1, 1, 1]);
  assert.deepEqual(counts('a\nb\nc\n', 'x\nb\nz\n'), [2, 2, 2]);
});

test('terminal diff bounds repetitive comparisons and rendered changes while folding large shared regions', async () => {
  const { terminalDiff } = await import('../src/components/code/terminalLineDiff.ts');
  const large = 'x\n'.repeat(50000);
  const sparse = terminalDiff(large + 'a\n' + large, large + 'b\n' + large)!;
  assert.deepEqual(sparse.parts.map(p => p.kind), ['fold', 'context', 'change', 'context', 'fold']);
  assert.equal(sparse.parts[2].left, 50000);
  assert.equal(terminalDiff(large, 'b\n'.repeat(50000)), undefined);
  assert.equal(terminalDiff('', 'x\n'.repeat(1001)), undefined);
  assert.equal(terminalDiff('a\nx\n'.repeat(151), 'b\nx\n'.repeat(151)), undefined);
});

async function mergeFixture(count = 2) {
  const { terminalFiles, fingerprint } = await import('../src/components/code/runtime/terminalFiles.ts');
  const { scanChanges, mergeDrafts, previewMerges } = await import('../src/components/code/runtime/terminalChanges.ts');
  const base = 'head\nmiddle\ntail\n';
  const files = Array.from({ length: count }, (_, i) => ({ id: String(i), name: i + '.py', source: base }));
  const copies = new Map(files.map(({ name }) => [name, 'guest\nmiddle\ntail\n']));
  copies.set('unknown.py', 'unrelated');
  const sync = terminalFiles(async job => {
    const { op, name } = job as { op: string; name: string };
    if (op === 'list') return { status: 'ok', names: [...copies.keys()], truncated: false };
    assert.equal(op, 'read');
    const source = copies.get(name)!;
    return { status: 'ok', digest: fingerprint(source), data: Buffer.from(source).toString('base64') };
  }, files);
  files.push({ id: 'unknown', name: 'unknown.py', source: 'local' });
  for (const file of files) file.source = 'draft\nmiddle\ntail\n';
  files[0]!.source = 'head\nmiddle\nlocal\n';
  const scan = () => scanChanges(sync, files, () => {});
  const { changes } = await scan();
  assert.deepEqual(changes.at(-1), { name: 'unknown.py', kind: 'diverged' });
  const selected = changes.filter(row => 'plan' in row).map(row => {
    const answers: import('../src/integrations/github/threeWay.ts').Answers = new Map();
    for (const part of row.plan.parts) if (typeof part !== 'string') answers.set(part, 'manual');
    return { row, answers };
  });
  assert.equal(selected.length, count);
  const writes: unknown[] = [];
  const target = () => ({ files, pullMany(edits: unknown[]) { writes.push(edits); return true; } });
  return { files, sync, copies, scan, selected, target, writes, mergeDrafts, previewMerges, fingerprint };
}

test('batch merges combine automatic and manual results in one editor update and keep the reviewed terminal as base', async () => {
  const { files, sync, copies, scan, selected, target, writes, mergeDrafts, previewMerges, fingerprint } = await mergeFixture();
  assert.equal(selected[0]!.answers.size, 0);
  assert.equal(selected[1]!.answers.size, 1);
  assert.equal(previewMerges(selected).ready, true);
  const pending = mergeDrafts(sync, selected, target);
  selected[1]!.answers.clear(); // never read mutable answers again after approval
  await pending;
  assert.deepEqual(writes, [[
    { id: '0', before: files[0]!.source, after: 'guest\nmiddle\nlocal\n' },
    { id: '1', before: files[1]!.source, after: 'manual\nmiddle\ntail\n' },
  ]]);
  for (const { row } of selected) assert.equal(sync.baseline.get(row.name), fingerprint(copies.get(row.name)!));
  files[0]!.source = 'guest\nmiddle\nlocal\n';
  files[1]!.source = 'manual\nmiddle\ntail\n';
  assert.deepEqual((await scan()).changes.map(c => c.kind), ['outgoing', 'outgoing', 'diverged']);
});

test('batch merges reject incomplete, private, oversized and duplicate selections without advancing the base', async () => {
  const { sync, selected, target, writes, mergeDrafts, previewMerges } = await mergeFixture();
  const original = new Map(sync.baseline);
  const { answers } = selected[1]!;
  const part = [...answers.keys()][0]!;
  await assert.rejects(mergeDrafts(sync, [], target));
  await assert.rejects(mergeDrafts(sync, [...selected, selected[1]!], target), /Invalid selection/);
  answers.clear();
  await assert.rejects(mergeDrafts(sync, selected, target), /Incomplete/);
  for (const text of ['% OMI-ARCHIVE/1', 'nul\0', 'é'.repeat(maxSource / 2)]) {
    answers.set(part, text);
    assert.equal(previewMerges(selected).ready, false);
    await assert.rejects(mergeDrafts(sync, selected, target), /invalid merge/);
  }
  assert.deepEqual(sync.baseline, original);
  assert.deepEqual(writes, []);
});

test('batch merge rejects aggregate output above 4 MiB even when each result fits', async () => {
  const { sync, selected, target, writes, mergeDrafts, previewMerges } = await mergeFixture(18);
  for (const { answers } of selected) for (const part of answers.keys()) answers.set(part, 'x'.repeat(maxSource - 20));
  const review = previewMerges(selected);
  assert.ok(review.previews.every(item => item.valid));
  assert.equal(review.oversized, true);
  await assert.rejects(mergeDrafts(sync, selected, target));
  assert.deepEqual(writes, []);
});

test('batch merges recheck raw versions, draft identity, paths, workspace and common ancestor before committing', async () => {
  const { sync, selected, files, copies, target, writes, mergeDrafts } = await mergeFixture();
  const original = new Map(sync.baseline);
  const file = files[1]!;
  const remote = copies.get(file.name)!;
  copies.set(file.name, remote.replaceAll('\n', '\r\n'));
  await assert.rejects(mergeDrafts(sync, selected, target), /Stale terminal/);
  copies.set(file.name, remote);
  for (const other of [[...files, file], [files[0]!], [files[0]!, { ...file, id: 'replacement' }]]) {
    await assert.rejects(mergeDrafts(sync, selected, () => ({ ...target(), files: other })));
  }
  const old = file.source;
  const pending = mergeDrafts(sync, selected, target);
  file.source = 'edited while checking';
  await assert.rejects(pending, /Stale draft/);
  file.source = old;
  await assert.rejects(mergeDrafts(sync, selected, () => { throw Error('Closed'); }));
  await assert.rejects(mergeDrafts(sync, selected, () => ({ files, pullMany: () => false })), /Stale workspace/);
  assert.deepEqual(sync.baseline, original);
  sync.remember(file.name, 'new base');
  await assert.rejects(mergeDrafts(sync, selected, target), /Stale draft/);
  assert.equal(sync.baseline.get('0.py'), original.get('0.py'));
  assert.deepEqual(writes, []);
});

test('batch merge binds choices to each conflict and distinguishes blank output from a missing file', async () => {
  const { files, sync, copies, scan, target, writes, mergeDrafts } = await mergeFixture();
  const file = files[1]!;
  file.source = 'draft\nmiddle\nlocal';
  copies.set(file.name, 'guest\nmiddle\nremote');
  const review = await scan();
  const row = review.changes.find(change => change.name === file.name)!;
  assert.ok('plan' in row);
  const conflicts = row.plan.parts.filter(part => typeof part !== 'string');
  assert.equal(conflicts.length, 2);
  const answers = new Map([[conflicts[0]!, 'chosen']]);
  await assert.rejects(mergeDrafts(sync, [{ row, answers }], target), /Incomplete/);
  answers.set(conflicts[1]!, '');
  await mergeDrafts(sync, [{ row, answers }], target);
  assert.deepEqual(writes, [[{ id: file.id, before: file.source, after: 'chosen\nmiddle\n' }]]);
  sync.remember(file.name, 'base');
  file.source = 'local';
  copies.set(file.name, 'guest');
  const next = (await scan()).changes.find(change => change.name === file.name)!;
  assert.ok('plan' in next);
  await assert.rejects(mergeDrafts(sync, [{ row: next, answers }], target), /Incomplete/);
  const conflict = next.plan.parts[0]!;
  assert.ok(typeof conflict !== 'string');
  await mergeDrafts(sync, [{ row: next, answers: new Map([[conflict, '']]) }], target);
  assert.deepEqual(writes[1], [{ id: file.id, before: file.source, after: '' }]);
  assert.equal(copies.get(file.name), 'guest');
});

test('keeping project lines acknowledges the guest without creating an empty undo step', async () => {
  const { sync, selected, target, writes, mergeDrafts, fingerprint } = await mergeFixture();
  const item = selected[1]!;
  for (const part of item.answers.keys()) item.answers.set(part, part.ours);
  await mergeDrafts(sync, [item], target);
  assert.deepEqual(writes, []);
  assert.equal(sync.baseline.get(item.row.name), fingerprint(item.row.text));
});

test('batch draft pulls reject stale versions, ambiguous paths and closed projects before any write', async () => {
  const { terminalFiles, fingerprint } = await import('../src/components/code/runtime/terminalFiles.ts');
  const { scanChanges, pullIncoming } = await import('../src/components/code/runtime/terminalChanges.ts');
  const files = ['a.py', 'b.py'].map(name => ({ id: name, name, source: 'old' }));
  const copies = new Map([['a.py', 'a\r\n'], ['b.py', '']]);
  const sync = terminalFiles(async job => {
    const { op, name } = job as { op: string; name: string };
    if (op === 'list') return { status: 'ok', names: [...copies.keys()], truncated: false };
    const source = copies.get(name)!;
    return { status: 'ok', digest: fingerprint(source), data: Buffer.from(source).toString('base64') };
  }, files);
  const review = await scanChanges(sync, files, () => {});
  const rows = review.changes.filter(change => change.kind === 'incoming');
  assert.equal(rows.length, 2);
  const writes: unknown[] = [];
  const target = () => ({ files, pullMany(edits: unknown[]) { writes.push(edits); return true; } });
  copies.set('b.py', 'changed');
  await assert.rejects(pullIncoming(sync, rows, target), /Stale terminal/);
  copies.set('b.py', '');
  for (const other of [[files[0]!, { ...files[1]!, source: 'edited' }], [...files, files[1]!], [files[0]!]]) {
    await assert.rejects(pullIncoming(sync, rows, () => ({ ...target(), files: other })));
  }
  await assert.rejects(pullIncoming(sync, [...rows, rows[1]!], target));
  await assert.rejects(pullIncoming(sync, rows, () => { throw Error('Closed'); }));
  await assert.rejects(pullIncoming(sync, rows, () => ({ files, pullMany: () => false })));
  assert.equal(sync.baseline.get('a.py'), fingerprint('old'));
  assert.deepEqual(writes, []);
  await pullIncoming(sync, rows, target);
  assert.deepEqual(writes, [[{ id: 'a.py', before: 'old', after: 'a\n' }, { id: 'b.py', before: 'old', after: '' }]]);
  assert.equal(sync.baseline.get('a.py'), fingerprint('a\n'));
  assert.equal(sync.baseline.get('b.py'), fingerprint(''));
});

test('interactive rule plans bind file IDs, deduplicate locations and keep expressions local', async () => {
  const { planBreakpoints, evaluateRules } = await import('../src/components/code/runtime/debugRules.ts');
  const { newSession } = await import('../src/components/code/checks/breakpoints.ts');
  const files = [{ id: 'a', name: 'lib.py' }, { id: 'b', name: 'main.py' }];
  const limits = new Map(files.map(f => [f.name, 5]));
  const row = { id: 'a', line: 2, condition: 'x >= 42' };
  const markers = { ...newSession(), rows: [row, { ...row, condition: '', log: 'n={x + 1}' },
    { ...row, id: 'other', condition: 'invalid()' }] };
  const plan = planBreakpoints(files, limits, markers)!;
  assert.deepEqual(plan.points, [{ file: 'lib.py', line: 2 }]);
  for (const patch of [{ line: 9 }, { condition: 'doSomething()' }, { log: '{run()}' }, { log: '{a.b}' }])
    assert.equal(planBreakpoints(files, limits, { ...markers, rows: [{ ...row, ...patch }] }), undefined);
  const state = {
    status: 'stopped' as const, reason: 'breakpoint', stop: 1, output: '', truncated: false,
    selected: 0, frames: [{ file: 'lib.py', line: 3, name: 'f' }], scopes: [{ ref: 1, name: 'Locals' }],
    reference: 1, variables: [{ name: 'x', type: 'int', value: '40', ref: 0 }],
    breakpoints: [{ file: 'lib.py', line: 2, actual: 3, verified: true }],
  };
  const hit = evaluateRules(plan, state);
  assert.equal(hit.resume, true);
  assert.deepEqual(hit.logs, ['lib.py:3 · n=41']);
  const actual = (value: string, type = 'int') => ({ ...state, variables: [{ ...state.variables[0]!, value, type }] });
  assert.equal(evaluateRules(plan, actual('42')).resume, false);
  for (const changed of [{ reason: 'pause' }, { reason: 'step' }, { selected: 1 }, { breakpoints: [] },
    { frames: [{ file: 'main.py', line: 3, name: 'f' }] }, { reference: 8 }, { variables: [] }])
    assert.equal(evaluateRules(plan, { ...state, ...changed }).resume, false);
  assert.equal(evaluateRules(plan, actual('large', 'str')).unknown, true);
  const ordinary = planBreakpoints(files, limits, { ...markers, lines: new Map([['a', '2']]) })!;
  assert.equal(evaluateRules(ordinary, state).resume, false);
  for (const [condition, type, value] of [['x == False', 'bool', 'True'], ['x == "hello"', 'str', "'world'"]]) {
    const typed = planBreakpoints(files, limits, { ...markers, rows: [{ ...row, condition }] })!;
    assert.equal(evaluateRules(typed, actual(value, type)).resume, true);
  }
});

test('logpoints preserve explicit steps, cap automatic resumes and compare only visible stops', async () => {
  const { ruleSession } = await import('../src/components/code/runtime/debugRules.ts');
  const { inspectionHistory, watchedValue } = await import('../src/components/code/runtime/debugInspection.ts');
  const decide = ruleSession(), inspect = inspectionHistory();
  const loc = { file: 'main.cpp', line: 3 };
  const plan = { points: [loc], rules: [{ ...loc, log: 'log {x}' }] };
  const frame = (stop: number) => ({
    status: 'stopped' as const, reason: 'breakpoint', stop, output: '', truncated: false,
    selected: 0, frames: [{ ...loc, name: 'main' }], scopes: [{ ref: 1, name: 'Locals' }],
    reference: 1, variables: [{ name: 'x', type: 'number', value: String(stop), ref: 0 }],
    breakpoints: [{ ...loc, actual: 3, verified: true }],
  });
  assert.equal(decide(plan, frame(1), false).resume, false);
  inspect(frame(1));
  assert.equal(decide(plan, frame(1), true).logs.length, 1);
  for (let stop = 2; stop <= 101; stop++) assert.equal(decide(plan, frame(stop), true).resume, true);
  const boundary = decide(plan, frame(102), true);
  assert.equal(boundary.resume, false);
  assert.equal(boundary.notice, 'resumeLimit');
  assert.equal(boundary.logs.length, 100);
  assert.equal(boundary.hidden, 100);
  assert.equal(watchedValue('x', inspect(frame(102), boundary.hidden)).previous, '1');
  assert.equal(decide(plan, frame(103), true).resume, true);
});

test('outgoing batch checks every draft and raw guest digest before writing and reports interrupted transfers', async () => {
  const { terminalFiles, fingerprint } = await import('../src/components/code/runtime/terminalFiles.ts');
  const { scanChanges, pushOutgoing } = await import('../src/components/code/runtime/terminalChanges.ts');
  async function prepare() {
    const files = ['a.py', 'b.py', 'c.py'].map(name => ({ name, id: name, source: 'old\n' }));
    const copies = new Map(files.map(f => [f.name, 'old\r\n']));
    const writes: string[] = [];
    let loseAck = '';
    const sync = terminalFiles(async job => {
      const { op, name, source, expected } = job as Record<string, string>;
      if (op === 'list') return { status: 'ok', names: [...copies.keys()], truncated: false };
      const raw = copies.get(name)!;
      if (op === 'read') return { status: 'ok', data: Buffer.from(raw).toString('base64'), digest: fingerprint(raw) };
      assert.equal(op, 'write');
      writes.push(name);
      if (expected !== fingerprint(raw)) return { status: 'conflict' };
      copies.set(name, source);
      if (name === loseAck) throw Error('Disconnected');
      return { status: 'ok', digest: fingerprint(source) };
    }, files);
    const drafts = files.map(f => ({ ...f, source: 'new ' + f.name }));
    const target = () => ({ files: drafts, pullMany: () => assert.fail('Unexpected editor write') });
    const review = await scanChanges(sync, drafts, () => {});
    const rows = review.changes.filter(c => c.kind === 'outgoing');
    assert.equal(rows.length, 3);
    return { writes, copies, drafts, sync, rows, target, lose: (name: string) => { loseAck = name; },
      send: (progress = (_i: number) => {}) => pushOutgoing(sync, rows, target, progress) };
  }
  const clean = await prepare();
  assert.deepEqual((await clean.send()).map(r => r.status), ['sent', 'sent', 'sent']);
  assert.deepEqual(clean.writes, ['a.py', 'b.py', 'c.py']);
  assert.equal(clean.sync.baseline.get('b.py'), fingerprint('new b.py'));
  const stale = await prepare();
  stale.copies.set('c.py', 'old\n');
  await assert.rejects(stale.send(), /Stale terminal/);
  stale.copies.set('c.py', 'old\r\n');
  stale.drafts[2] = { ...stale.drafts[2]!, source: 'edited during review' };
  await assert.rejects(stale.send(), /Stale draft/);
  await assert.rejects(pushOutgoing(stale.sync, [...stale.rows, stale.rows[0]!], stale.target, () => {}));
  assert.deepEqual(stale.writes, []);

  const changed = await prepare();
  const result = await changed.send(i => { if (i === 1) changed.copies.set('b.py', 'interleaved'); });
  assert.deepEqual(result.map(r => r.status), ['sent', 'unconfirmed', 'unsent']);
  assert.equal(changed.copies.get('b.py'), 'interleaved');
  assert.equal(changed.copies.get('c.py'), 'old\r\n');
  const lost = await prepare();
  lost.lose('b.py');
  assert.deepEqual((await lost.send()).map(r => r.status), ['sent', 'unconfirmed', 'unsent']);
  assert.deepEqual(lost.writes, ['a.py', 'b.py']);
  assert.equal(lost.sync.baseline.get('b.py'), fingerprint('old\n'));
  const cancelled = await prepare();
  assert.deepEqual((await cancelled.send(i => { if (i === 1) throw Error('Cancelled'); })).map(r => r.status),
    ['sent', 'unsent', 'unsent']);
  assert.deepEqual(cancelled.writes, ['a.py']);
});

test('breakpoint intervals count visits once per file and line before applying conditions and logpoints', async () => {
  const { hitCounter } = await import('../src/components/code/runtime/debugFrames.ts');
  const { ruleSession, planBreakpoints } = await import('../src/components/code/runtime/debugRules.ts');
  const files = [{ id: 'a', name: 'a.py' }, { id: 'b', name: 'b.py' }];
  const limits = new Map(files.map(f => [f.name, 4]));
  const row = { id: 'a', line: 2, condition: 'x == 3', every: 3 };
  const make = (every: number) => planBreakpoints(files, limits, { lines: new Map(), watch: '', rows: [
    { ...row, every }, { ...row, every: 2, log: 'n={x}', condition: '' },
  ] });
  for (const n of [0, -1, 1.5, 1000001, NaN]) assert.equal(make(n), undefined);
  const plan = make(3)!;
  assert.deepEqual(plan.points, [{ file: 'a.py', line: 2 }]);
  const visits = hitCounter();
  assert.equal(visits(plan.rules).length, 0);
  assert.equal(visits(plan.rules.map(rule => ({ ...rule, file: 'b.py' }))).length, 0);
  assert.deepEqual(visits(plan.rules), [plan.rules[1]]);
  assert.deepEqual(visits(plan.rules), [plan.rules[0]]);

  const filter = ruleSession();
  const state = (stop: number) => ({
    status: 'stopped' as const, reason: 'breakpoint', stop, output: '', truncated: false,
    selected: 0, frames: [{ file: 'a.py', line: 3, name: 'f' }], scopes: [{ ref: 1, name: 'Locals' }],
    reference: 1, variables: [{ name: 'x', type: 'int', value: String(stop), ref: 0 }],
    breakpoints: [{ file: 'a.py', line: 2, actual: 3, verified: true }],
  });
  assert.equal(filter(plan, state(1), true).resume, true);
  assert.equal(filter(plan, state(2), true).resume, true);
  assert.deepEqual(filter(plan, state(2), true).logs, ['a.py:3 · n=2']);
  assert.equal(filter(plan, state(3), true).resume, false);
  assert.equal(filter(plan, state(6), true).resume, true);
  const ordinary = { ...plan, rules: [...plan.rules, { file: 'a.py', line: 2 }] };
  assert.equal(filter(ordinary, state(7), true).resume, false);
});

test('cursor requests fail closed on relocation or capacity, retain earlier breakpoints and restore on user pause', async () => {
  const { cursorSession } = await import('../src/components/code/runtime/debugCursor.ts');
  const original = { file: 'main.py', line: 2 }, target = { file: 'lib.py', line: 8 };
  const verified = (p: typeof target) => ({ ...p, actual: p.line, verified: true });
  const initial = {
    status: 'stopped' as const, stop: 3, reason: 'breakpoint', output: 'old', truncated: false, selected: 0,
    reference: 0, scopes: [], variables: [], frames: [{ ...original, name: 'main' }], breakpoints: [verified(original)],
  };
  for (const mode of ['relocated', 'unverified', 'lost', 'pause', 'hit', 'other', 'closed']) {
    const actions: string[] = [];
    const cursor = cursorSession(async (command, stop) => {
      if (command.op === 'breakpoints') {
        actions.push('set ' + command.points.length);
        const breakpoints = command.points.map(verified);
        if (breakpoints.length === 2) {
          if (mode === 'relocated') breakpoints[1]!.actual++;
          if (mode === 'unverified') breakpoints[1]!.verified = false;
          if (mode === 'lost') breakpoints[0]!.verified = false;
        }
        return { ...initial, output: 'ack', stop, breakpoints };
      }
      assert.equal(command.op, 'continue');
      actions.push('run');
      return { ...initial, status: 'running', output: 'out' };
    });
    const launch = await cursor.begin(initial, [original], target);
    if (['relocated', 'unverified', 'lost'].includes(mode)) {
      assert.equal(launch.rejected, true);
      assert.equal(cursor.target, undefined);
      assert.deepEqual(actions, ['set 2', 'set 1']);
      continue;
    }
    assert.equal(launch.rejected, false);
    assert.equal(launch.state.output, 'ackout');
    assert.equal(cursor.target, target);
    const stopped = { ...initial, output: 'next', stop: 4, reason: mode === 'pause' ? 'pause' : 'breakpoint',
      frames: [{ ...(mode === 'hit' ? target : original), name: 'f' }] };
    assert.equal(cursor.reached(stopped), mode === 'hit');
    const restored = await cursor.finish(mode === 'closed' ? { ...stopped, status: 'closed' } : stopped);
    assert.equal(cursor.target, undefined);
    assert.deepEqual(actions, mode === 'closed' ? ['set 2', 'run'] : ['set 2', 'run', 'set 1']);
    assert.equal(restored.stop, 4);
    assert.deepEqual(restored.breakpoints, initial.breakpoints);
  }
  const maxed = cursorSession(async () => assert.fail('No room for another stop'));
  const full = Array.from({ length: 128 }, (_, i) => ({ file: 'main.py', line: i + 1 }));
  assert.equal((await maxed.begin(initial, full, target)).rejected, true);
  const reused = cursorSession(async command => { assert.equal(command.op, 'continue'); return initial; });
  assert.equal((await reused.begin(initial, [original], original)).rejected, false);
  assert.equal(reused.reached(initial), true);
  await reused.finish(initial);
});

test('terminal watch requests only shared paths, classifies both directions and leaves the common versions untouched', async () => {
  const { terminalFiles, fingerprint } = await import('../src/components/code/runtime/terminalFiles.ts');
  const { watchedChanges } = await import('../src/components/code/runtime/terminalChanges.ts');
  const paths = ['clean', 'pulled', 'pushed', 'both', 'blocked', 'gone', 'deleted', 'same'];
  const files = paths.map(name => ({ name, source: 'old\n' }));
  const common = fingerprint('old\n'), edited = fingerprint('new\n');
  const calls: object[] = [];
  const sync = terminalFiles(async job => {
    calls.push(job);
    return { status: 'ok', names: ['clean', 'pulled', 'pushed', 'both', 'same', 'new', 'shared'], truncated: true,
      versions: [common, edited, common, edited, 'blocked', null, null, edited] };
  }, files, true);
  const observed = (await sync.watch!.poll())!;
  const drafts = [...paths.filter(n => n !== 'deleted'), 'shared', 'unknown'].map(name => ({ id: name, name,
    source: name === 'both' ? 'local' : ['same', 'pushed'].includes(name) ? 'new\n' : 'old\r\n' }));
  const result = watchedChanges(sync, drafts, observed);
  assert.deepEqual(result.differences.map(d => [d.name, d.kind]), [
    ['pulled', 'incoming'], ['pushed', 'outgoing'], ['both', 'diverged'], ['blocked', 'unavailable'],
    ['gone', 'projectOnly'], ['new', 'terminalOnly'], ['shared', 'untracked'], ['unknown', 'unavailable'],
  ]);
  assert.equal(result.truncated, true);
  assert.deepEqual(calls, [{ op: 'versions', names: paths }]);
  assert.deepEqual([...sync.baseline], paths.map(name => [name, common]));
  assert.equal(terminalFiles(async () => assert.fail(), files).watch, undefined);
});

test('terminal watch rejects malformed replies and yields to manual transfers even after a failed poll', async () => {
  const { terminalFiles } = await import('../src/components/code/runtime/terminalFiles.ts');
  const file = { name: 'file.txt', source: 'saved' };
  const ok = { status: 'ok', names: [file.name], truncated: false, versions: [null] };
  for (const fields of [{ versions: [] }, { versions: ['invalid'] }, { versions: [1] }, { names: ['../other'] },
    { names: ['é', 'e\u0301'] }, { truncated: 1 }]) {
    const sync = terminalFiles(async () => ({ ...ok, ...fields }), [file], true);
    await assert.rejects(sync.watch!.poll());
  }
  const reply = Promise.withResolvers<never>();
  const calls: object[] = [];
  const sync = terminalFiles(async job => {
    calls.push(job);
    return calls.length === 1 ? reply.promise : ok;
  }, [file], true);
  const watch = sync.watch!;
  const poll = assert.rejects(watch.poll(), /interrupted/);
  assert.equal(await watch.poll(), undefined);
  const review = watch.review(async () => {
    assert.equal(await watch.poll(), undefined);
    await sync.list();
  });
  assert.equal(calls.length, 1);
  reply.reject(Error('interrupted'));
  await Promise.all([poll, review]);
  assert.deepEqual(calls, [{ op: 'versions', names: [file.name] }, { op: 'list' }]);
  assert.equal((await watch.poll())!.digests.get(file.name), null);
});

test('stop history is bounded, deduplicated and compares only consecutive visible stops in the same call path', async () => {
  const { stopRecorder, recordedInspection, prependStop } = await import('../src/components/code/runtime/debugHistory.ts');
  const { watchedValue } = await import('../src/components/code/runtime/debugInspection.ts');
  const record = stopRecorder();
  const pause = (stop: number, value: string, caller = 'main') => ({
    status: 'stopped' as const, stop, reason: 'step', selected: 0, output: 'ignored', truncated: false, breakpoints: [],
    frames: [{ file: 'sum.py', name: 'sum', line: stop }, { file: 'main.py', name: caller, line: 5 }],
    scopes: [{ ref: 1, name: 'Locals' }], reference: 1, variables: [{ name: 'x', ref: 0, value, type: 'number' }],
  });
  const state = pause(1, '40');
  const first = record(state, 0)!;
  state.frames[0].line = 50;
  state.variables[0].value = '999';
  assert.equal(first.point.stack[0].line, 1);
  assert.doesNotMatch(JSON.stringify(first), /ref|ignored|999/);
  assert.equal(record(state, 0), undefined);
  assert.equal(record({ ...state, selected: 1 }, 0), undefined);
  const next = record(pause(4, '42'), 2)!;
  assert.deepEqual(watchedValue('x + 2', recordedInspection(next, first)), { current: '44', previous: '42', changed: true });
  assert.equal(recordedInspection(next).previous, undefined);
  const other = record(pause(5, '43', 'different'), 0)!;
  assert.equal(recordedInspection(other, next).previous, undefined);
  const gap = record(pause(7, '44', 'different'), 0)!;
  assert.equal(recordedInspection(gap, other).previous, undefined);
  const foreign = record({ ...pause(8, 'secret'), reference: 2 }, 0)!;
  assert.deepEqual(foreign.point.locals, []);
  assert.equal(recordedInspection(foreign).current, undefined);
  let entries = [foreign];
  for (let stop = 9; stop <= 50; stop++) entries = prependStop(entries, record(pause(stop, '42'), 0)!);
  assert.equal(entries.length, 30);
  assert.equal(entries[0].stop, 50);
  assert.equal(entries.at(-1)!.stop, 21);
  assert.equal(record(pause(50, 'changed'), 0), undefined);
  assert.ok(stopRecorder()(pause(1, '40'), 0));
});
