// Run explicitly after building the image. Every sample uses the same Docker
// launcher and time limits as the editor, without exposing an HTTP port.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { importExamples, extendedImports, exampleJob } from './importExamples.mjs';
import { observationExamples, renameExamples, examples, semanticExamples, packageExamples, pinnedSources } from './project-lsp/examples.mjs';
import { container, resolveImage } from './bridge.mjs';

const imageId = await resolveImage(AbortSignal.timeout(5000));

const engines = ['pdflatex', 'xelatex', 'lualatex'];
const servers = JSON.parse(readFileSync(new URL('./servers.json', import.meta.url), 'utf8'));
const probe = await container(Buffer.from('{"action":"probe"}'), AbortSignal.timeout(45000), undefined, imageId);
assert.equal(probe.imageId, imageId);
assert.deepEqual(probe.latex, engines);
assert.equal(probe.latexMeasurements, true);
assert.deepEqual(new Set(probe.servers), new Set(Object.keys(servers)));
const lookedUp = new Set();

// Capture bounded diagnostics only for these fixed smoke fixtures. The editor
// bridge keeps ignoring Docker stderr and rejects malformed replies as before.
async function runFixture(job) {
  let exit, stdout = '', stderr = '';
  function launch(program, args, options) {
    if (!args.includes('run')) return spawn(program, args, options);
    const child = spawn(program, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdout.on('data', chunk => { if (stdout.length < 512) stdout += chunk.toString('utf8', 0, 512 - stdout.length); });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-1024); });
    child.on('close', (code, signal) => { exit = signal ?? code; });
    return child;
  }
  const ms = ['run', 'observe', 'imports'].includes(job.action) ? 30000 : 45000;
  const result = await container(Buffer.from(JSON.stringify(job)), AbortSignal.timeout(ms), launch, imageId);
  const label = job.language + ' ' + job.action;
  assert.equal(result.status, 'done', label + ' ' + JSON.stringify({ status: result.status, exit, stdout, stderr }));
  assert.equal(result.imageId, imageId, label);
  return result;
}

async function check(language, pairs, action = 'run', position = 0, next) {
  const files = pairs.map(([name, source]) => ({ name, source }));
  const result = await runFixture({ action, language, files, position, next, completion: action === 'observe' });
  if (action === 'inspect' || action === 'complete') lookedUp.add(language);
  return result;
}

for (const engine of engines) {
  const measure = 'abc12345'.repeat(4);
  const job = { action: 'latex', engine, measure, files: [
    { name: 'main.tex', source: '\\documentclass{article}\\begin{document}\n\\input{part}\n\\end{document}' },
    { name: 'part.tex', source: 'OMI \\LaTeX{} test\\typeout{OMI' + measure + '-0[\\arabic{page}]OMI}' },
  ] };
  const rendered = await container(Buffer.from(JSON.stringify(job)), AbortSignal.timeout(45000), undefined, imageId);
  assert.equal(rendered.imageId, imageId);
  assert.equal(rendered.status, 'done', engine + ' ' + rendered.output);
  assert.ok(Buffer.from(rendered.pdf, 'base64').subarray(0, 5).equals(Buffer.from('%PDF-')));
  assert.deepEqual(rendered.samples, [[0, '1']]);
  assert.ok(rendered.locations.some(([index]) => index === 1), engine);
  console.log(engine, 'multi-file PDF, log sample and SyncTeX OK');
}

const texSource = '\\documentclass{article}\n\\begin{document}\n\\section{Result}\\label{sec:answer}\n\\ref{sec:answer}\n\\end{document}';
const texInfo = await check('latex', [['main.tex', texSource]], 'inspect', texSource.lastIndexOf('answer') + 1);
assert.ok(texInfo.definitions.some(item => item.index === 0 && item.position.line === 2));

console.log('TexLab definition OK');

const programs = {
  java: [['src/Main.java', 'package demo; public class Main { public static void main(String[] args) { System.out.println(Calc.value()); } }'],
    ['src/Calc.java', 'package demo; class Calc { static int value() { return 42; } }']],
  csharp: [['Main.cs', 'System.Console.WriteLine(Calc.Value());'], ['lib/Calc.cs', 'static class Calc { public static int Value() => 42; }']],
  go: [['cmd/main.go', 'package main\nimport ("fmt"; "studio/calc")\nfunc main(){fmt.Println(calc.Value())}'],
    ['calc/calc.go', 'package calc\nfunc Value() int { return 42 }']],
  php: [['src/main.php', '<?php require __DIR__ . "/calc.php"; echo value(), PHP_EOL;'], ['src/calc.php', '<?php function value(){return 42;}']],
  ruby: [['src/main.rb', 'require_relative "calc"\nputs value'], ['src/calc.rb', 'def value; 42; end']],
  shell: [['src/main.sh', 'source ./calc.sh\necho "$((value+2))"'], ['src/calc.sh', 'value=40']],
  powershell: [['src/main.ps1', '. "$PSScriptRoot/calc.ps1"\nWrite-Output ($value+2)'], ['src/calc.ps1', '$value=40']],
  jsx: [['main.jsx', 'import {renderToStaticMarkup} from "react-dom/server"; import {Value} from "./value"; console.log(renderToStaticMarkup(<Value/>))'],
    ['value.jsx', 'export function Value(){return <>42</>}']],
  tsx: [['main.tsx', 'import {renderToStaticMarkup} from "react-dom/server"; import {Value} from "./value"; console.log(renderToStaticMarkup(<Value n={42}/>))'],
    ['value.tsx', 'export function Value({n}: {n:number}){return <>{n}</>}']],
  c: [['src/main.c', '#include <stdio.h>\n#include "sum.h"\nint main(void){printf("%d\\n",sum(40,2));}'],
    ['src/sum.h', 'int sum(int,int);'], ['src/sum.c', 'int sum(int a,int b){return a+b;}']],
  cpp: [['main.cpp', '#include <iostream>\n#include "sum.hpp"\nint main(){std::cout << sum(40,2) << std::endl;}'],
    ['sum.hpp', 'inline int sum(int x,int y){return x+y;}']],
  rust: [['main.rs', 'mod calc; fn main(){println!("{}",calc::answer());}'], ['calc.rs', 'pub fn answer() -> i32 {42}']],
  julia: [['test.jl', 'include("lib.jl")\nprintln(answer())'], ['lib.jl', 'answer() = 42']],
};
for (const [language, files] of Object.entries(programs)) {
  assert.equal((await check(language, files)).output, '42\n');
  console.log(language, 'multi-file run OK');
}

for (const [language, name, source] of [
  ['go', 'main.go', 'package main\nfunc main(){data := struct{ total int }{}; _ = data.to}'],
  ['tsx', 'main.tsx', 'const data: {total: number} = {total: 42};\ndata.to'],
  ['jsx', 'main.jsx', 'const data = { total: 42 };\ndata.to'],
  ['cpp', 'main.cpp', 'struct Data { int total; };\nint main(){Data data;return data.to;}'],
  ['rust', 'main.rs', 'struct Data { total: i32 }\nfn main(){ let data = Data { total: 42 }; data.to }'],
  ['typescript', 'main.ts', 'const data = { total: 42 };\ndata.to'],
  ['javascript', 'main.js', 'const data = { total: 42 };\ndata.to'],
]) {
  const result = await check(language, [[name, source]], 'complete', source.indexOf('data.to') + 7);
  assert.ok(result.items.some(item => item.insert === 'total'), language);
  console.log(language, 'completion OK');
}
const c = 'int answer(void){return 42;}\nint main(){return answer();}';
const info = await check('c', [['main.c', c]], 'inspect', c.indexOf('answer();') + 1);
assert.ok(info.hover.includes('answer') && info.definitions.length);
console.log('c symbol lookup OK');
for (const language of ['c', 'cpp']) {
  const uses = await check(language, [['lib.h', 'int total(void);'],
    ['main.' + language, '#include "lib.h"\nint main(){return total();}']], 'references', 5);
  assert.deepEqual(uses.references.map(hit => hit.index), [1], language);
}

const shell = 'answer() { echo 42; }\nanswer';
const symbol = await check('shell', [['main.sh', shell]], 'inspect', shell.lastIndexOf('answer') + 1);
assert.ok(symbol.definitions.some(item => item.index === 0 && item.position.line === 0));
console.log('shell symbol lookup OK');

for (const [language, [ext, source, library, name]] of Object.entries(examples)) {
  const files = [['main.' + ext, source], [language === 'python' ? 'calc.py' : 'lib/calc.' + ext, library]];
  const position = source.indexOf(name) + 2;
  const info = await check(language, files, 'inspect', position);
  assert.ok(info.hover.includes(name) && info.definitions.some(d => d.index === 1), language);
  const engine = { java: 'javac', csharp: 'Roslyn', python: 'Pyright' }[language];
  if (engine) assert.ok(info.hover.startsWith(engine + ' · '), info.hover);
  if (language === 'lua') assert.match(info.hover, /inferred number/);
  if (language === 'sql') assert.match(info.hover, /declared INTEGER/);
  const completion = await check(language, files, 'complete', position);
  assert.ok(completion.items.some(item => item.insert === name), language);
  const uses = await check(language, files, 'references', position);
  assert.deepEqual(uses.references.map(hit => hit.index), [0], language);
  if (language !== 'python') {
    const plan = await check(language, files, 'rename', position, language === 'powershell' ? 'Get-Amount' : 'amount');
    assert.deepEqual(plan.edits.map(edit => edit.index), [0, 1], language);
  }
  console.log(language, 'project definition, references and completion OK');
}

assert.deepEqual(lookedUp, new Set(probe.servers), 'Every registered LSP mode needs a functional smoke case');
console.log(lookedUp.size, 'language modes exercised');

for (const [language, ext, source, lib, type, warning] of semanticExamples) {
  const files = [['main.' + ext, source], ['calc.' + ext, lib]];
  const info = await check(language, files, 'inspect', source.lastIndexOf('result') + 2);
  assert.ok(info.hover.endsWith('inferred ' + type), language + ' ' + info.hover);
  assert.ok(info.diagnostics.some(d => d.severity === 2 && d.message.includes(warning)), language + ' ' + warning);
  console.log(language, 'semantic lookup and diagnostic OK');
}

for (const [language, ext, pkg, main, src, symbol, type] of packageExamples) {
  const files = pinnedSources(language, ext, pkg, main, src);
  const info = await check(language, files, 'inspect', main.lastIndexOf(symbol) + 2);
  assert.ok(info.hover.includes(pkg + '@2.0.0') && info.hover.endsWith(' ' + type), info.hover);
  assert.deepEqual(info.definitions.map(d => d.index), [3]);
  console.log(language, 'pinned package lookup OK');
}

for (const [language, ext, source, first, second] of observationExamples) {
  test(language + ' runtime types and completion scope', async () => {
    const result = await check(language, [['main.' + ext, source]], 'observe', source.indexOf('result') + 2);
    assert.deepEqual(result.types, [{ name: first, count: 2 }, { name: second, count: 1 }], language);
    assert.ok(result.hints?.after > result.position && result.hints.until <= source.length, language);
  });
}

for (const [language, files] of renameExamples) {
  test(language + ' cross-file rename', async () => {
    const plan = await check(language, files, 'rename', files[0][1].indexOf('total') + 1, 'amount');
    assert.deepEqual(plan.edits.map(edit => edit.index), files.map((_, i) => i), language);
  });
}

for (const examples of [importExamples, extendedImports]) for (const language of Object.keys(examples)) {
  test(language + (examples === extendedImports ? ' extended' : '') + ' runtime import request', async () => {
    const { job, expected, count } = exampleJob(language, examples);
    const result = await runFixture(job);
    assert.equal(result.truncated, false);
    assert.deepEqual(result.samples, [{ site: 0, value: expected, count }], language);
  });
}
