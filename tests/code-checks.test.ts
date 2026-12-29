import { latexSymbols, latexIssues } from '../src/components/code/latex/language.ts';
import { formatBlocks } from '../src/components/code/checks/formatBlocks.ts';
import { canFormat } from '../src/components/code/checks/format.ts';
import { canFix } from '../src/components/code/checks/editingModes.ts';
import { webSymbols } from '../src/components/code/checks/webSymbols.ts';
import { readWebOptions, readSymbols } from '../src/components/code/checks/symbols.ts';
import { callHelp } from '../src/components/code/checks/callHelp.ts';
import { neighbourhood, projectGuide } from '../src/components/code/checks/projectGuide.ts';
import { codeActions } from '../src/components/code/checks/codeActions.ts';
import { editedSource, readActions } from '../src/components/code/checks/actionProtocol.ts';
import { baseOf, matchesBase, readBackup } from '../src/components/code/draftStorage.ts';
import { outline } from '../src/components/code/checks/outline.ts';
import { choices, emptyTrail, lineOffset, mapTrail, readOutline, remember } from '../src/components/code/navigation.ts';
import { ChangeSet, Text } from '@codemirror/state';
import { newSession, forgetFile, remapLines, toggleLine } from '../src/components/code/checks/breakpoints.ts';
import { pythonSymbols } from '../src/components/code/checks/pythonSymbols.ts';
import { mapBookmarks, toggleBookmark, orderedBookmarks } from '../src/components/code/bookmarks.ts';
import { dataSymbols } from '../src/components/code/checks/dataSymbols.ts';
import { changedTests, affectedTests, firstDifference, readCases, matchesOutput, testLocation } from '../src/components/code/checks/projectCases.ts';
import { dependencyImpact } from '../src/components/code/checks/dependencyImpact.ts';
import { cyclePath } from '../src/components/code/checks/cyclePath.ts';
import { repairOptions } from '../src/components/code/checks/referenceEdit.ts';
import { planRun } from '../src/components/code/runtime/plan.ts';
import { planRename } from '../src/components/code/checks/rename.ts';
import { readRename } from '../src/model/codeRename.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeProject } from '../src/components/code/checks/analyzeProject.ts';
import { missingSourceName, fileIndex, fileLimit, readProject, withinBudget, type ProjectFile } from '../src/components/code/checks/project.ts';
import { languageForFile } from '../src/model/codeFiles.ts';
import { analyze } from '../src/components/code/checks/analyze.ts';
import { readdirSync, readFileSync } from 'node:fs';
import { createTypeCheck } from '../src/components/code/checks/typeCheck.ts';
import { combineReports, checkLimit, issueLimit, readReport, severity, supportsSyntax, syntaxLanguages, type SyntaxLanguage } from '../src/components/code/checks/protocol.ts';
import { runnable } from '../src/components/code/runtime/protocol.ts';

const examples: Record<SyntaxLanguage, [string, string]> = {
  javascript: ['let a = 1;', 'const x = ;'],
  typescript: ['const n: number = 1;', 'const n: = 3;'],
  jsx: ['const a = <p/>', 'const a = <p></b>'],
  tsx: ['const a: JSX.Element = <p/>', 'const a = <a>'],
  json: ['{"x": true}', '{"x":1,}'],
  r: ['n <- 1:3\nprint(mean(n))', 'print(mean(1:3)'],
  lua: ['print(12)', 'if a then print(1)'],
  sql: ['SELECT 1; SELECT 2;', 'SELECT FROM t'],
  python: ['def f():\n    return 42', 'if x\n    pass'],
  cpp: ['int main() { return 0; }', 'int n = ;'],
  go: ['package main\nfunc main(){println(42)}', 'func main( {'],
  xml: ['<a></a>', '<a>'],
  yaml: ['key: [one, two]', 'key: [one, two'],
  html: ['<div></div>', '<div></span>'],
  latex: ['\\begin{document}\\section{A}\\end{document}', '\\begin{itemize}\\end{enumerate}'],
  css: ['.a { color: red; }', '.a { color: red;'],
  php: ['<?php echo 2;', '$a = ;'],
  java: ['class Main {}', 'class A { int n = ; }'],
  rust: ['fn main() {}', 'fn main( {'],
  c: ['int main(void) {return 0;}', 'void main( ;'],
};

for (const language of syntaxLanguages) {
  test('local grammar accepts valid and marks broken ' + language, () => {
    const [valid, source] = examples[language];
    assert.deepEqual(analyze({ language, source: valid }), { issues: [], truncated: false });
    const result = analyze({ language, source });
    assert.ok(result.issues.some(item => severity(item.rule) === 'error'));
    assert.deepEqual(readReport(result, source.length), result);
  });
}

test('all local execution languages have syntax checks without evaluation or database access', () => {
  for (const language of runnable) assert.equal(supportsSyntax(language), true);
  assert.deepEqual(analyze({ language: 'javascript', source: 'throw new Error("never run")' }).issues, []);
  assert.deepEqual(analyze({ language: 'sql', source: 'SELECT * FROM not_created;' }).issues, []);
  assert.equal(analyze({ language: 'javascript', source: 'const x = 1; const x = 2;' }).issues[0]?.rule, 'redeclared');
  assert.equal(analyze({ language: 'python', source: 'if x:\npass' }).issues[0]?.rule, 'indent');
  assert.equal(analyze({ language: 'lua', source: 'if ok then\nprint(1)' }).issues[0]?.rule, 'end');
  assert.equal(analyze({ language: 'xml', source: '<a><b></a>' }).issues[0]?.rule, 'tag');
});

test('UTF-16 offsets match the editor across lines, Unicode and missing tokens at EOF', () => {
  const sql = "SELECT 'é🏁';\nSELECT FROM t";
  const issue = analyze({ language: 'sql', source: sql }).issues[0]!;
  assert.equal(sql.slice(issue.from, issue.to), 'FROM');
  const js = 'const text = "Á🏁";\nconst z = ;';
  const pos = js.lastIndexOf(';');
  assert.deepEqual(analyze({ language: 'javascript', source: js }).issues, [{ rule: 'expression', from: pos, to: pos + 1 }]);
  const python = 'print("x"';
  assert.deepEqual(analyze({ language: 'python', source: python }).issues,
    [{ rule: 'closing', from: python.length, to: python.length }]);
});

test('duplicate JSON keys account for escapes and scope, and are separate from syntax errors', () => {
  const source = '{"a": 1, "other": {"a": 2}, "\\u0061": 3}';
  const { issues } = analyze({ language: 'json', source });
  assert.equal(issues.length, 1);
  assert.equal(issues[0]!.rule, 'duplicateKey');
  assert.equal(severity(issues[0]!.rule), 'warning');
  assert.equal(source.slice(issues[0]!.from, issues[0]!.to), '"\\u0061"');
  assert.ok(analyze({ language: 'json', source: '{"x":"\\q"}' }).issues.length);
});

test('basic checks warn on conflict markers and invisible direction controls, never claim unsupported grammars', () => {
  assert.equal(supportsSyntax('julia'), false);
  assert.deepEqual(analyze({ language: 'julia', source: '<<<<<<< branch\nx <- "\u202e"\n>>>>>>> main' }).issues.map(i => i.rule),
    ['conflict', 'direction', 'conflict']);
  assert.deepEqual(analyze({ language: 'text', source: '<<<<<<< example' }).issues, []);
  assert.deepEqual(analyze({ language: 'json', source: '  \n' }).issues, []);
});

test('limits are explicit and a malformed worker response cannot paint outside the current document', () => {
  const code = 'debugger;\n'.repeat(issueLimit + 1);
  const result = analyze({ language: 'javascript', source: code });
  assert.equal(result.issues.length, issueLimit);
  assert.equal(result.truncated, true);
  assert.throws(() => analyze({ language: 'python', source: 'é'.repeat(checkLimit / 2 + 1) }), RangeError);
  for (const entry of [{ from: -1, to: 0 }, { from: 0, to: 11 }, { from: 3, to: 2 }, { from: 1.5, to: 5 },
    { from: 0, to: 1, rule: 'unknown' }]) {
    assert.equal(readReport({ truncated: false, issues: [{ rule: 'syntax', ...entry }] }, 10), undefined);
  }
  assert.equal(readReport({}, 10), undefined);
  assert.equal(readReport(null, 10), undefined);
});

test('logic warnings examine nested expressions without matching comments, strings or intentional tests', () => {
  const language = 'typescript';
  const source = 'function f(x: number) { if (x = 0) { return x / 0; console.log(x) } }';
  const result = analyze({ source, language });
  assert.deepEqual(result.issues.map(i => i.rule), ['assignment', 'divideZero', 'unreachable']);
  assert.ok(result.issues.every(i => severity(i.rule) === 'warning'));
  assert.equal(source.slice(result.issues[0]!.from, result.issues[0]!.to), 'x = 0');
  assert.equal(source.slice(result.issues[1]!.from, result.issues[1]!.to), '0');
  for (const source of ['if (x === 0) f()', 'if ((x = read())) f()', '// x / 0\nconst s = "if (x = 1)";',
    'function f(x: number) { if (x) return 1; return 2; }', 'while ((row = next())) { print(row) }']) {
    assert.deepEqual(analyze({ source, language }).issues, []);
  }
});

test('Python distinguishes zero divisors from strings, comments and other branches', () => {
  const language = 'python';
  const source = 'def f(x):\n    if x:\n        return x // 0\n        # note\n        print(x)\n    return 2';
  assert.deepEqual(analyze({ language, source }).issues.map(i => i.rule), ['divideZero', 'unreachable']);
  for (const source of ['# 2 / 0\nprint("x / 0")', 's = "%d" % 0', 'x = 1 / 0.1',
    'def f(x):\n    if x:\n        return 2\n    return 1']) {
    assert.deepEqual(analyze({ source, language }).issues, []);
  }
});

const lib = new URL('.', import.meta.resolve('typescript'));
const typeCheck = createTypeCheck(Object.fromEntries(readdirSync(lib)
  .filter(name => /^lib\.(es5|es201|es202[012]|decorators).*\.d\.ts$/.test(name))
  .map(name => [name, readFileSync(new URL(name, lib), 'utf8')])));

test('the compiler checks assignment, argument, property, return, null and unknown name errors', () => {
  for (const [source, expected] of [
    ['const count: number = "twelve";', 'typeMismatch'],
    ['function f(s: string) {} f(1);', 'typeMismatch'],
    ['const a = [1]; a.missing();', 'property'],
    ['function f(x: number) {} f();', 'arguments'],
    ['function f(): string {return 1}', 'typeMismatch'],
    ['function f(x: number | null) {return x.toFixed()}', 'nullish'],
    ['console.log(undeclaredFixture)', 'unknownName'],
  ]) {
    const report = typeCheck({ source, language: 'typescript' });
    assert.equal(report.issues[0]?.rule, expected, source);
    assert.deepEqual(readReport(report, source.length, true), report);
    assert.equal(readReport(report, source.length), undefined);
  }
});

test('type checks see the local runtime and standard library but no previous file, network or disk', () => {
  const language = 'typescript';
  for (const source of [
    'const sum = [2,3].reduce((a,b) => a+b); console.log(sum.toFixed());',
    'const data = new Map<string,number>(); console.table(Array.from(data.entries()));',
    'async function test() { const n = await Promise.resolve(1); print(n); }',
    'console.debug(42); console.chart("bar", [["Year", "Count"], [1720, 3]], "Records");',
    'declare global { interface Array<T> { special(): void } } [1].special();',
  ]) assert.deepEqual(typeCheck({ language, source }).issues, [], source);
  assert.equal(typeCheck({ language, source: '[1].special();' }).issues[0]?.rule, 'property');
  for (const path of ['https://example.invalid/x', './sibling', 'node:fs']) {
    const report = typeCheck({ language, source: 'import { x } from "' + path + '"; x();' });
    assert.equal(report.issues[0]?.rule, 'external');
    assert.equal(severity(report.issues[0]!.rule), 'warning');
  }
  assert.throws(() => typeCheck({ language: 'python', source: 'print(1)' }));
  assert.throws(() => typeCheck({ language, source: 'é'.repeat(checkLimit) }));
});

test('TSX and JSDoc checks are local and compiler messages and results stay bounded', () => {
  assert.deepEqual(typeCheck({ language: 'tsx', source: 'const x:JSX.Element = <p>Text</p>' }).issues, []);
  assert.equal(typeCheck({ language: 'tsx', source: 'const n: number = "x"; const p = <div>{n}</div>' }).issues[0]?.code, 2322);
  assert.equal(typeCheck({ language: 'javascript', source: '/** @type {number} */\nlet x="no";' }).issues[0]?.code, 2322);
  const source = Array.from({ length: 60 }, (_, i) => 'const n' + i + ':number = "oops";').join('\n');
  const report = typeCheck({ language: 'typescript', source });
  assert.equal(report.issues.length, issueLimit);
  assert.equal(report.truncated, true);
  const combined = combineReports(analyze({ language: 'typescript', source: 'debugger;' }), report);
  assert.equal(combined.issues[0]?.rule, 'debugger');
  assert.equal(combined.issues.length, issueLimit);
  assert.equal(combined.truncated, true);
  for (const invalid of [{ code: -1 }, { detail: 'x'.repeat(321) }, { rule: 'syntax' }, { to: source.length + 1 }]) {
    assert.equal(readReport({ truncated: false, issues: [{ ...report.issues[0], ...invalid }] }, source.length, true), undefined);
  }
});

function project(...pairs: [string, string][]) {
  const files: ProjectFile[] = pairs.map(([name, source]) => ({ name, source, language: languageForFile(name) }));
  return { files, typed: true, js: false };
}

test('project finds mixed language errors including unrelated files and resolves both direct and transitive contracts', () => {
  const input = project(['view.tsx', 'import {sum} from "./api.js"; const p = <div>{sum("a")}</div>'],
    ['api.ts', 'export {sum} from "./math.ts"'], ['math.ts', 'export function sum(x: number) { return x }'],
    ['config.json', '{"year":1700}'], ['report.ts', 'import data from "./config.json"; console.log(data.years)'],
    ['broken.sql', 'SELECT FROM census'], ['memo.txt', '<<<<<<< HEAD']);
  const parsed = analyzeProject(input);
  assert.deepEqual(parsed.map(r => r.links), [[1], [2], [], [], [3], [], []]);
  assert.equal(parsed[5]!.issues[0]?.rule, 'sqlColumns');
  assert.equal(parsed[6]!.issues[0]?.rule, 'conflict');
  const reports = typeCheck.project(input);
  assert.equal(reports[0]!.issues[0]?.code, 2345);
  assert.equal(reports[4]!.issues[0]?.rule, 'property');
  assert.ok(readProject(reports, input.files, true));
  input.files[2]!.source = 'export function sum(x: string) { return x }';
  assert.deepEqual(typeCheck.project(input)[0]!.issues, []);
  input.files[2]!.source = 'export const value = 2;';
  const issue = typeCheck.project(input)[1]!.issues[0]!;
  assert.equal(issue.code, 2305);
  assert.match(issue.detail!, /math/);
});

test('project distinguishes missing imports, external modules and ambiguous names without arbitrary fallback', () => {
  const input = project(['a.js', 'import "./calc"; import "./x"; import "../secret"; import "outside";'],
    ['calc.ts', 'export {}'], ['calc.js', 'export {}'], ['x.js', ''], ['x.js', '']);
  const reports = analyzeProject(input);
  assert.deepEqual(reports[0]!.issues.map(i => i.rule), ['ambiguous', 'ambiguous', 'missing', 'outside']);
  assert.deepEqual(reports[0]!.links, []);
  assert.equal(reports[3]!.issues[0]?.rule, 'duplicateFile');
  assert.equal(reports[4]!.issues[0]?.rule, 'duplicateFile');
  assert.deepEqual(fileIndex(input.files).script('./calc.ts'), [1]);
  assert.deepEqual(fileIndex(input.files).script('https://example.invalid/calc.js'), []);
  assert.deepEqual(fileIndex(input.files).script('./../calc.js'), []);
  assert.deepEqual(fileIndex(input.files).script('calc'), []);
});

test('project checks exports with JS type checks off and does not leak declarations between projects', () => {
  const input = project(['main.js', 'import {wrong} from "./other"; /** note */\n/** @type {number} */\nlet n="no";'],
    ['other.js', 'export const value = 1;']);
  const result = typeCheck.project(input);
  assert.deepEqual(result[0]!.issues.map(i => i.code), [2305]);
  input.js = true;
  assert.deepEqual(typeCheck.project(input)[0]!.issues.map(i => i.code), [2305, 2322]);
  assert.deepEqual(analyzeProject(project(['main.js', input.files[0]!.source]))[0]!.issues.map(i => i.rule), ['missing']);
  assert.equal(typeCheck({ language: 'typescript', source: 'import {value} from "./other"' }).issues[0]!.rule, 'external');
});

test('cycles are reported only on participating edges including imports, re-exports, require and self imports', () => {
  const input = project(['a.ts', 'export * from "./b"; import "./leaf";'], ['b.ts', 'import("./c");'],
    ['c.js', 'require("./a")'], ['leaf.js', 'const s = "require(\'./ghost\')"; // import "./missing"'],
    ['d.ts', 'import "./d";']);
  assert.deepEqual(analyzeProject(input).map(r => r.issues.map(i => i.rule)), [['cycle'], ['cycle'], ['cycle'], [], ['cycle']]);
});

test('Python and Lua import analysis respects aliases, comments, relative modules and literal arguments', () => {
  const input = project(['main.py', 'import data as d, util\nfrom . import absent\n# import ghost\ns="import ghost"'],
    ['data.py', 'from main import x'], ['util.py', 'pass'],
    ['a.lua', 'local v=require("b")\n-- require "ghost"'], ['b.lua', 'require "a"']);
  const reports = analyzeProject(input);
  assert.deepEqual(reports.map(r => r.links), [[1, 2], [0], [], [4], [3]]);
  assert.deepEqual(reports[0]!.issues.map(i => i.rule), ['cycle', 'missing']);
  assert.deepEqual(reports[3]!.issues.map(i => i.rule), ['cycle']);
});

test('project follows static HTML assets, CSS imports, C includes, Rust modules and PHP requires', () => {
  const input = project(['page.html', '<script src="./app.js?v=2"></script><link href="theme.css" rel="stylesheet">'],
    ['app.js', ''], ['theme.css', '@import "base.css";'], ['base.css', ''],
    ['main.c', '#include "common.h"\n'], ['common.h', ''], ['lib.rs', 'mod data;'], ['data.rs', ''],
    ['a.php', 'require_once "b.php";'], ['b.php', '']);
  assert.deepEqual(analyzeProject(input).map(r => r.links), [[1, 2], [], [3], [], [5], [], [7], [], [9], []]);
});

test('project budgets, partial checks and worker output validation never silently lose files', () => {
  const input = project(['large.ts', 'é'.repeat(checkLimit)], ['file.json', '{"a":1,"a":2}']);
  const results = analyzeProject(input);
  assert.equal(results[0]!.status, 'limit');
  assert.equal(results[1]!.issues[0]!.rule, 'duplicateKey');
  assert.deepEqual(readProject(results, input.files, false), results);
  assert.equal(readProject(results.slice(1), input.files, false), undefined);
  results[1]!.links.push(2);
  assert.equal(readProject(results, input.files, false), undefined);
  assert.equal(withinBudget(Array(fileLimit + 1).fill(input.files[1])), false);
  assert.equal(withinBudget(Array(10).fill(input.files[0])), false);
});

test('research scripts and LaTeX track literal sources and skip commented or computed paths', () => {
  const input = project(['main.R', 'source("base.R") # source("ignore.R")\nsource(paste("a", "b"))'],
    ['base.R', ''], ['main.jl', 'include("x.jl")'], ['x.jl', ''],
    ['main.tex', '\\input{intro} % \\include{other.tex}'], ['intro.tex', ''],
    ['main.rb', 'require_relative "utils"'], ['utils.rb', ''],
    ['main.sh', '. ./env.sh\necho "source missing.sh"'], ['env.sh', ''],
    ['main.ps1', '. "./tools.ps1"'], ['tools.ps1', '']);
  const reports = analyzeProject(input);
  assert.deepEqual(reports.map(r => r.links), [[1], [], [3], [], [5], [], [7], [], [9], [], [11], []]);
  assert.deepEqual(reports.flatMap(r => r.issues), []);
});

test('file suggestions use the missing local reference and a compatible project extension', () => {
  for (const [file, source, expected] of [
    ['main.js', 'import "./calc"', 'calc.js'],
    ['main.ts', "import { x } from './árvíz'", 'árvíz.ts'],
    ['main.js', 'const data = require("./data.json")', 'data.json'],
    ['main.ts', 'import "./calc.js"', 'calc.js'],
    ['main.lua', 'return require("./calc")', 'calc.lua'],
    ['main.py', 'from .calc import x', 'calc.py'],
    ['main.py', 'from . import adatok', 'adatok.py'],
    ['main.sql', '-- omi:include ./data set.sql\nSELECT 1;', 'data set.sql'],
  ] as const) {
    const input = project([file, source]);
    const issues = analyzeProject(input)[0]!.issues;
    assert.deepEqual(issues.map(issue => missingSourceName(input.files[0]!, issue)), [expected], source);
  }
});

test('missing file actions exclude packages, paths, ambiguous modules and unsafe or incompatible names', () => {
  for (const [file, source] of [
    ['main.ts', 'import "./a"; import "outside"; import "../secret"; import "./dir/file";'],
    ['main.js', 'import "https://example.invalid/x"; import "./wrong.py"; import "./bad?.js"'],
    ['main.py', 'import statistics'],
    ['main.lua', 'require("package")'],
    ['main.sql', '-- omi:include ../setup.sql\n-- omi:include data.csv\nSELECT 1'],
    ['main.ts', 'import "./' + 'x'.repeat(256) + '"'],
  ]) {
    const input = project([file!, source!], ['a.js', ''], ['a.ts', '']);
    const issues = analyzeProject(input)[0]!.issues;
    assert.ok(issues.length);
    for (const issue of issues) assert.equal(missingSourceName(input.files[0]!, issue), undefined);
  }
});

test('rename follows aliases and type-only imports without touching comments or ordinary strings', () => {
  const input = project(['total.ts', 'export const x = 1;'],
    ['consumer.ts', 'import type {X} from "./calc"; export {x} from "./calc.js"; const s = "./calc"; // import "./calc"'],
    ['node.js', "const a = require('./calc.ts'); import('./calc');"]);
  const report = planRename(input.files, 'calc.ts');
  assert.ok(Array.isArray(report));
  assert.deepEqual(report.map(edit => edit.after), ['"./total"', '"./total.js"', "'./total.ts'", "'./total'"]);
  assert.deepEqual(readRename(report, input.files), report);
  const first = report[0]!;
  for (const bad of [[first, first], [...report].reverse(), [{ ...first, before: 'stale' }],
    [{ ...first, after: '\n' }], [{ ...first, to: 9999 }], [{ ...first, index: -1 }]]) {
    assert.equal(readRename(bad, input.files), undefined);
  }
});

test('rename avoids ambiguous shortcuts and refuses collisions, captured requests and incomplete scans', () => {
  const changed = planRename(project(['new.ts', ''], ['new.js', ''], ['main.ts', 'import "./old";']).files, 'old.ts');
  assert.ok(Array.isArray(changed));
  assert.equal(changed[0]!.after, '"./new.ts"');
  for (const input of [
    project(['new.ts', ''], ['new.ts', '']),
    project(['new.ts', ''], ['old.ts', '']),
    project(['new.ts', ''], ['main.js', 'require("./new")']),
    project(['new.ts', ''], ['main.js', 'require("./old")'], ['old.js', '']),
    project(['new.ts', ''], ['main.js', 'require("./new")'], ['new.js', '']),
  ]) assert.equal(planRename(input.files, 'old.ts'), 'conflict');
  assert.equal(planRename(project(['x.ts', ''], ['main.ts', 'import {']).files, 'a.ts'), 'incomplete');
  assert.equal(planRename(project(['x.ts', ''], ['main.ts', 'import "./a";'.repeat(513)]).files, 'a.ts'), 'incomplete');
  assert.equal(planRename(project(['sub/x.ts', '']).files, 'a.ts'), 'unsupported');
  assert.equal(planRename(project(['a.js', '']).files, 'a.ts'), 'unsupported');
});

test('rename preserves Python bindings, existing aliases, SQL directives, Lua and HTML suffixes', () => {
  for (const [file, previous, importer, source, expected] of [
    ['totals.py', 'calc.py', 'main.py', 'import calc\nimport calc as c\nfrom .calc import n\nfrom . import calc',
      ['totals as calc', 'totals', 'totals', 'totals as calc']],
    ['total.lua', 'calc.lua', 'main.lua', 'require "calc"; require("./calc.lua")', ['"total"', '"./total.lua"']],
    ['schema.sql', 'init.sql', 'main.sql', '-- omi:include ./init.sql\nSELECT 1;', ['./schema.sql']],
    ['total.js', 'calc.js', 'view.html', '<script src="./calc.js?v=3"></script>', ['"./total.js?v=3"']],
    ['chart.css', 'old.css', 'view.css', '@import "old.css";', ['"chart.css"']],
  ] as const) {
    const report = planRename(project([file, ''], [importer, source]).files, previous);
    assert.ok(Array.isArray(report), String(report) + ' ' + file);
    assert.deepEqual(report.map(edit => edit.after), expected);
  }
  for (const name of ['some-name.py', 'class.py']) {
    assert.equal(planRename(project([name, ''], ['main.py', 'import calc']).files, 'calc.py'), 'unsupported');
  }
  assert.equal(planRename(project(['totals.py', ''], ['main.py', 'import calc.extra']).files, 'calc.py'), 'unsupported');
});

test('draft repairs use one literal and resolve the selected target in both checks and local runs', () => {
  for (const [main, source, name, expected] of [
    ['main.ts', "import {n} from './clac.js'; // './clac.js'", 'calc.ts', "import {n} from './calc.js'; // './clac.js'"],
    ['main.js', 'require("./stats.json")', 'data.json', 'require("./data.json")'],
    ['main.py', 'from . import clac\nprint(clac.n)', 'calc.py', 'from . import calc as clac\nprint(clac.n)'],
    ['main.py', 'from . import clac as c', 'calc.py', 'from . import calc as c'],
    ['main.py', 'from .clac import n', 'calc.py', 'from .calc import n'],
    ['main.lua', 'return require("./clac")', 'calc.lua', 'return require("./calc")'],
    ['main.lua', 'return require("./clac")', 'calc.lua.lua', 'return require("./calc.lua.lua")'],
    ['main.sql', '-- omi:include ./dat.sql\nSELECT 1;', 'data set.sql', '-- omi:include ./data set.sql\nSELECT 1;'],
  ] as const) {
    const input = project([main, source], [name, name.endsWith('.json') ? '{}' : '']);
    const reports = readProject(analyzeProject(input), input.files, false)!;
    const issue = reports[0]!.issues[0]!;
    const choices = repairOptions(input.files, reports)(issue);
    assert.equal(choices.length, 1, source);
    const { before, after } = choices[0]!;
    assert.equal(before, source.slice(issue.from, issue.to));
    input.files[0]!.source = source.slice(0, issue.from) + after + source.slice(issue.to);
    assert.equal(input.files[0]!.source, expected);
    assert.deepEqual(analyzeProject(input)[0]!.links, [1]);
    assert.deepEqual(planRun(input.files).modules.map(module => module.name), [name]);
  }
});

test('ambiguous refs are limited to actual matches and require an explicit filename', () => {
  const { files } = project(['main.js', 'import "./calc"'], ['calc.js', ''], ['calc.ts', ''], ['other.js', '']);
  const reports = analyzeProject({ files, js: false, typed: false });
  assert.deepEqual(repairOptions(files, reports)(reports[0]!.issues[0]!).map(option => option.after),
    ['"./calc.js"', '"./calc.ts"']);
});

test('draft repairs exclude external modules, paths, incompatible files, duplicates and transitive cycles', () => {
  const input = project(['main.ts', 'import "./missing"; import "../secret"; import "./sub/x"; import "outside";'],
    ['duplicate.ts', ''], ['duplicate.ts', ''], ['next.js', 'require("./main")'], ['cycle.ts', 'import "./next"'],
    ['other.py', ''], ['bad?.ts', ''], ['ok.js', '']);
  const reports = analyzeProject(input);
  const options = repairOptions(input.files, reports);
  assert.deepEqual(reports[0]!.issues.map(item => options(item).map(option => option.name)), [['ok.js'], [], [], []]);
  for (const other of [
    project(['main.py', 'from .broken.child import x'], ['helper.py', '']),
    project(['main.py', 'from .. import absent'], ['helper.py', '']),
    project(['main.py', 'from ..other import value'], ['helper.py', '']),
    project(['main.py', 'from . import missing'], ['class.py', ''], ['not-valid.py', '']),
    project(['main.py', 'import statistics'], ['helper.py', '']),
    project(['main.js', 'import "./data.json"'], ['data.js', '']),
    project(['main.lua', 'require("package")'], ['helper.lua', '']),
  ]) {
    const analysis = analyzeProject(other);
    assert.deepEqual(analysis[0]!.issues.flatMap(repairOptions(other.files, analysis)), []);
  }
  assert.equal(readReport({ issues: [{ from: 0, to: 1, rule: 'missing', pythonBinding: 'invalid' }], truncated: false }, 1), undefined);
});

test('cycle paths start at the selected import and take the shortest return path in source order', () => {
  const input = project(['a.js', 'import "./leaf"; import "./b"; import "./c";'],
    ['b.js', 'require("./long"); require("./d"); require("./c"); require("./d.js");'],
    ['c.js', 'import "./a";'], ['d.js', '/* 🧪 */ export * from "./a.js";'],
    ['long.js', 'import "./d";'], ['leaf.js', ''], ['self.js', 'require("./self");']);
  const reports = readProject(analyzeProject(input), input.files, false)!;
  const [b, c] = reports[0]!.issues;
  const path = cyclePath(reports, 0, b!);
  assert.deepEqual(path.map(({ source, target }) => [source, target]), [[0, 1], [1, 3], [3, 0]]);
  assert.deepEqual(path.map(s => input.files[s.source]!.source.slice(s.from, s.to)), ['"./b"', '"./d"', '"./a.js"']);
  assert.deepEqual(cyclePath(reports, 0, c!).map(step => step.target), [2, 0]);
  assert.deepEqual(cyclePath(reports, 0, reports[0]!.locations[0]!), []);
  assert.deepEqual(cyclePath(reports, 0, { from: 0, to: 0 }), []);
  assert.deepEqual(cyclePath(reports, 6, reports[6]!.issues[0]!).map(step => step.target), [6]);
});

test('a cycle can traverse a truncated diagnostic list and never relies on invalid worker offsets', () => {
  const input = project(['a.js', 'import "./b"'], ['b.js', 'import "./absent";'.repeat(issueLimit) + 'import "./a";']);
  const reports = analyzeProject(input);
  assert.ok(reports[1]!.truncated);
  assert.equal(reports[1]!.issues.some(i => i.rule === 'cycle'), false);
  assert.deepEqual(cyclePath(reports, 0, reports[0]!.issues[0]!).map(s => s.target), [1, 0]);
  const first = reports[0]!;
  for (const locations of [undefined, [], [null], [{ from: -1, to: 2 }], [{ from: 4, to: 4 }],
    [{ from: 1, to: 1.5 }], [{ from: 1, to: 1000 }]]) {
    assert.equal(readProject([{ ...first, locations }, reports[1]], input.files, false), undefined);
  }
  assert.equal(readProject([{ ...first, links: [1, 1], locations: [...first.locations, ...first.locations] },
    reports[1]], input.files, false), undefined);
});

test('cycle repair preserves Python binding and skips every source reaching the open file', () => {
  const input = project(['a.py', 'import b\nprint(b.n)'], ['b.py', 'import c'], ['c.py', 'import a'],
    ['other.py', 'import b'], ['leaf.py', 'n = 42']);
  const reports = readProject(analyzeProject(input), input.files, false)!;
  const choices = repairOptions(input.files, reports)(reports[0]!.issues[0]!);
  assert.deepEqual(choices, [{ name: 'leaf.py', before: 'b', after: 'leaf as b' }]);
  input.files[0]!.source = 'import ' + choices[0]!.after + '\nprint(b.n)';
  assert.deepEqual(analyzeProject(input).flatMap(report => report.issues), []);
  assert.deepEqual(planRun(input.files).modules.map(module => module.name), ['leaf.py']);
});

test('cycle navigation covers the full file budget and deduplicates repeated imports', () => {
  const sources = Array.from({ length: fileLimit }, (_, i): [string, string] => {
    const next = './unit' + ((i + 1) % fileLimit);
    return ['unit' + i + '.js', 'import "' + next + '"; require("' + next + '.js");'];
  });
  const input = project(...sources);
  const reports = readProject(analyzeProject(input), input.files, false)!;
  const path = cyclePath(reports, 0, reports[0]!.issues[0]!);
  assert.equal(path.length, fileLimit);
  assert.equal(path.at(-1)!.target, 0);
  assert.ok(path.every((step, i) => step.source === i && step.from === 7));
});

test('impact counts diamond importers once, prefers direct dependencies and preserves the exact path', () => {
  const input = project(['values.json', '{}'],
    ['one.ts', 'import "./values.json"; import "./values.json";'],
    ['two.ts', 'import "./values.json";'],
    ['both.ts', '// entry\nimport "./one"; import "./two";'],
    ['shortcut.ts', 'import "./both"; import "./values.json";'],
    ['unused.ts', 'const sample = "values.json";']);
  const reports = readProject(analyzeProject(input), input.files, false)!;
  const impact = dependencyImpact(reports);
  assert.deepEqual(impact.direct, [1, 2, 4]);
  assert.deepEqual(impact.indirect, [3]);
  assert.deepEqual(impact.path(4).map(s => s.target), [0]);
  assert.deepEqual(impact.path(3).map(s => input.files[s.source]!.source.slice(s.from, s.to)),
    ['"./one"', '"./values.json"']);
  assert.deepEqual(impact.path(5), []);
  assert.deepEqual(impact.path(0), []);
  assert.deepEqual(impact.path(-1), []);
});

test('impact keeps a cycle finite and excludes the open file, ambiguous and unresolved references', () => {
  const input = project(['a.js', 'import "./a.js"; import "./b";'],
    ['b.js', 'import "./a.js"; import "./c";'], ['c.js', 'import "./b";'],
    ['a.ts', ''], ['ambiguous.js', 'require("./a")'], ['external.js', 'require("a.js")']);
  const impact = dependencyImpact(analyzeProject(input));
  assert.deepEqual(impact.direct, [1]);
  assert.deepEqual(impact.indirect, [2]);
  assert.equal(impact.dependsOnDraft(0), false);
  assert.equal(impact.dependsOnDraft(2), true);
  assert.deepEqual(impact.path(2).map(s => s.target), [1, 0]);
  assert.deepEqual(impact.path(4), []);
  assert.deepEqual(impact.path(5), []);
});

test('impact follows a full project of SQL includes and recomputes when a draft is renamed', () => {
  const sources = Array.from({ length: fileLimit }, (_, i): [string, string] => [
    'unit' + i + '.sql', (i ? '-- omi:include unit' + (i - 1) + '.sql\n' : '') + 'SELECT 1;',
  ]);
  const input = project(...sources);
  const impact = dependencyImpact(analyzeProject(input));
  assert.deepEqual(impact.direct, [1]);
  assert.equal(impact.indirect.length, fileLimit - 2);
  assert.equal(impact.path(fileLimit - 1).length, fileLimit - 1);
  input.files[0]!.name = 'renamed.sql';
  const after = dependencyImpact(analyzeProject(input));
  assert.deepEqual(after.direct, []);
  assert.deepEqual(after.indirect, []);
});

test('test discovery rejects partial suites, ambiguous entries and code overrides', () => {
  const valid = { name: 'works', entry: 'index.js', expected: '42' };
  const discover = (suite: unknown[]) => readCases(project(['index.js', 'console.log(42)'],
    ['case.test.json', JSON.stringify(suite)]).files);
  for (const suite of [[valid, { ...valid, fixtures: { 'index.js': '1' } }], Array(65).fill(valid),
    [{ ...valid, entry: 'unknown.js' }], [{ ...valid, expected: 42 }]]) {
    assert.deepEqual(discover(suite), { cases: [], invalid: ['case.test.json'] });
  }
  assert.equal(readCases(project(['index.js', ''], ['index.js', ''],
    ['case.test.json', JSON.stringify([valid])]).files).cases.length, 0);
  assert.equal(discover([valid]).cases.length, 1);
  assert.ok(matchesOutput('42\r\n', '42'));
  assert.ok(!matchesOutput('42 \n', '42'));
});

test('pinned dependencies and lock changes participate in the project graph', () => {
  const input = project(['omi.lock.json', '{"packages":{"stats":"1.0.0"}}'],
    ['src/main.ts', 'import {n} from "stats"; console.log(n);'],
    ['vendor/stats/1.0.0/index.ts', 'export const n = 1']);
  const reports = analyzeProject(input);
  assert.deepEqual(reports[1]!.links, [0, 2]);
  assert.deepEqual(dependencyImpact(reports).direct, [1]);
  input.files[0]!.source = '{"packages":{"stats":"2.0.0"}}';
  assert.ok(analyzeProject(input)[1]!.issues.some(i => i.rule === 'missing'));
});

test('symbol navigation follows aliases and excludes a shadowed name, string and comment', () => {
  const source = 'import {sum as total} from "./lib";\nconst n = total(1);\n// total\nfunction f(total: string) { return total }';
  const files = [{ name: 'src/main.ts', source, language: 'typescript' as const },
    { name: 'src/lib.ts', source: 'export function sum(n: number) { return n + 1 }', language: 'typescript' as const }];
  const position = source.indexOf('total(1)') + 1;
  const definition = typeCheck.symbols({ files, position, mode: 'definition' });
  assert.deepEqual(definition, { hits: [{ index: 1, from: 16, to: 19 }], truncated: false });
  const result = typeCheck.symbols({ files, position, mode: 'references' });
  assert.ok('hits' in result);
  assert.ok(result.hits.some(hit => hit.index === 0 && hit.from === position - 1));
  assert.ok(result.hits.every(hit => hit.index !== 0 || hit.from < source.indexOf('//')));
  files[0]!.source = 'import {sum} from "./lib";\nsum(2).toF';
  const complete = typeCheck.symbols({ files, position: files[0]!.source.length, mode: 'complete' });
  assert.ok('names' in complete && complete.names.includes('toFixed'));
});

test('semantic rename follows exports without touching unrelated bindings, comments, strings or shorthand keys', () => {
  const files = [
    { name: 'lib.ts', language: 'typescript' as const, source: 'export const count = 42; const obj = { count };' },
    { name: 'main.ts', language: 'typescript' as const, source: 'import {count} from "./lib"; print(count); // count\nfunction f(count: string) { return "count" + count }' },
    { name: 'other.ts', language: 'typescript' as const, source: 'import {count as size} from "./lib"; print(size);' },
  ];
  const result = typeCheck.symbols({ files, position: 14, mode: 'rename', next: 'total' });
  assert.ok('edits' in result);
  const updated = files.map(f => f.source);
  for (const { index, from, to, after } of [...result.edits].reverse()) {
    updated[index] = updated[index]!.slice(0, from) + after + updated[index]!.slice(to);
  }
  assert.equal(updated[0], 'export const total = 42; const obj = { count: total };');
  assert.equal(updated[1], 'import {total} from "./lib"; print(total); // count\nfunction f(count: string) { return "count" + count }');
  assert.equal(updated[2], 'import {total as size} from "./lib"; print(size);');
});

test('semantic rename refuses reserved words, duplicate bindings and silent variable capture', () => {
  const source = 'const count = 3; const taken = 2; function f(other: number) { return count + other }';
  for (const next of ['class', 'a.b', 'taken', 'other', 'count']) {
    assert.throws(() => typeCheck.symbols({ files: [{ name: 'a.ts', language: 'typescript', source }],
      mode: 'rename', position: 7, next }), RangeError, next);
  }
});

test('Python follows aliased relative imports, typed returns and self fields across files', () => {
  const lib = 'class Report:\n    def __init__(self):\n        self.count = 1\n    def total(self):\n        return self.count\n' +
    'def make() -> Report:\n    return Report()';
  const main = 'from .lib import make as build\nr = build()\nprint(r.total())\nr.';
  const { files } = project(['p/main.py', main], ['p/lib.py', lib], ['other.py', 'import p.lib as l\nx=l.Report()\nx.total()']);
  assert.deepEqual(pythonSymbols({ files, mode: 'complete', position: main.length }), { names: ['__init__', 'count', 'total'] });
  const position = main.indexOf('total');
  const from = lib.indexOf('total');
  assert.deepEqual(pythonSymbols({ files, mode: 'definition', position }), { hits: [{ index: 1, from, to: from + 5 }], truncated: false });
  const refs = pythonSymbols({ files, mode: 'references', position });
  assert.deepEqual(refs?.hits?.map(hit => hit.index), [0, 1, 2]);
  assert.equal(pythonSymbols({ files, mode: 'definition', position: main.indexOf('build()') })?.hits?.[0]?.from, lib.indexOf('make'));
});

test('Python respects local scope, excludes string and comment matches, and bounds cyclic aliases', () => {
  const code = 'x = 3\n# x\nprint("x", x)\ndef show(x: str):\n    print(x)\n    x.up';
  const { files } = project(['a.py', code], ['b.py', 'x=1']);
  assert.deepEqual(pythonSymbols({ files, mode: 'complete', position: code.length }), { names: ['upper'] });
  assert.deepEqual(pythonSymbols({ files, mode: 'references', position: 0 })?.hits?.map(h => h.from), [0, code.indexOf('x)')]);
  const cycle = project(['a.py', 'from b import x\nx.'], ['b.py', 'from a import x']);
  assert.deepEqual(pythonSymbols({ files: cycle.files, mode: 'complete', position: cycle.files[0]!.source.length }), { names: [] });
});

test('Python completion filters imported names and understands annotated containers', () => {
  for (const [source, names] of [
    ['from lib import ', ['Report', 'report']],
    ['from lib import Re', ['Report']],
    ['import li', ['lib']],
    ['def show(rows: list[str]):\n    rows.ap', ['append']],
    ['def show(name=""):\n    name.up', ['upper']],
    ['# print', []],
  ] as const) {
    const { files } = project(['main.py', source], ['lib.py', 'class Report: pass\nreport=Report()']);
    assert.deepEqual(pythonSymbols({ files, mode: 'complete', position: source.length }), { names }, source);
  }
});

test('debug markers track edits by source ID and drop deleted statements without resetting watches', () => {
  const start = newSession();
  start.watch = 'x';
  start.rows = [{ id: 'a', line: 2, condition: 'x == 1' }, { id: 'b', line: 1, condition: '' }];
  const marked = toggleLine(toggleLine(start, 'a', 2), 'b', 1);
  assert.equal(start.lines.size, 0);
  const doc = Text.of(['f()', 'g()', 'h()']);
  const add = ChangeSet.of({ from: 4, insert: 'x=1\n' }, doc.length);
  const after = add.apply(doc);
  const moved = remapLines(marked, 'a', doc, after, add);
  assert.deepEqual([...moved.lines], [['a', '3'], ['b', '1']]);
  assert.deepEqual(moved.rows[0], { id: 'a', line: 3, condition: 'x == 1' });
  assert.deepEqual(remapLines(moved, 'a', after, doc, add.invert(doc)), marked);
  const format = ChangeSet.of({ from: 0, to: doc.length, insert: 'f();\ng();\nh();' }, doc.length);
  assert.deepEqual(remapLines(marked, 'a', doc, format.apply(doc), format), marked);
  const remove = ChangeSet.of({ from: 4, to: 8 }, doc.length);
  const deleted = remapLines(marked, 'a', doc, remove.apply(doc), remove);
  assert.deepEqual(deleted, forgetFile(marked, 'a'));
  assert.equal(deleted.watch, 'x');
  assert.equal(toggleLine(deleted, 'b', 1).lines.size, 0);
});

test('Python rename follows module-qualified calls, keyword parameters, alias boundaries and nested scopes', () => {
  const { files } = project(['p/lib.py', 'def count(value):\n    return value+1\n'],
    ['p/a.py', 'from .lib import count as measure\nprint(measure(value=1))  # count'],
    ['main.py', 'import p.lib as lib\nprint(lib.count(value=2))\ndef local(count):\n    return count'],
    ['consumer.py', 'from p.lib import count\nprint(count(2), "count")']);
  function rename(position: number, next: string, units = files) {
    const plan = pythonSymbols({ mode: 'rename', files: units, position, next });
    assert.ok(plan && 'edits' in plan);
    const result = units.map(f => f.source);
    for (const { index, from, to, after } of [...plan.edits].reverse()) {
      result[index] = result[index]!.slice(0, from) + after + result[index]!.slice(to);
    }
    return result;
  }
  const scoped = project(['lib.py', 'x = 0\ndef a():\n    n, x = 1, 2\n    return x\ndef b():\n    with f() as x: return x\nprint(x)']);
  assert.equal(rename(0, 'outer', scoped.files)[0], 'outer = 0\ndef a():\n    n, x = 1, 2\n    return x\ndef b():\n    with f() as x: return x\nprint(outer)');
  const changed = rename(5, 'összeg');
  assert.equal(changed[0], 'def összeg(value):\n    return value+1\n');
  assert.equal(changed[1], 'from .lib import összeg as measure\nprint(measure(value=1))  # count');
  assert.equal(changed[2], 'import p.lib as lib\nprint(lib.összeg(value=2))\ndef local(count):\n    return count');
  assert.equal(changed[3], 'from p.lib import összeg\nprint(összeg(2), "count")');
  const params = rename(11, 'amount');
  assert.match(params[0]!, /return amount/);
  assert.match(params[1]!, /measure\(amount=1/);
  assert.match(params[2]!, /lib.count\(amount=2/);
  const alias = rename(files[1]!.source.indexOf('measure'), 'read', [files[1]!, files[0]!]);
  assert.equal(alias[0], 'from .lib import count as read\nprint(read(value=1))  # count');
  assert.equal(alias[1], files[0]!.source);
});

test('Python rename rejects collisions, unsafe scopes and incomplete or oversized rename plans', () => {
  const { files } = project(['lib.py', 'x = 1\ntaken = 3'], ['main.py', 'from lib import x\ndef read(hidden):\n    return x + hidden']);
  for (const next of ['x', 'taken', 'hidden', 'class', 'two words', 'a.b', '__init__', 'x\n', 'x'.repeat(129)]) {
    assert.equal(pythonSymbols({ mode: 'rename', files, next, position: 0 }), undefined, next);
  }
  for (const source of ['from lib import *', 'from lib import x\nprint(', 'from lib import x\nprint(x, missing)',
    'from lib import x\n' + 'print(x)\n'.repeat(300)]) {
    const units = project(['lib.py', 'x=1'], ['other.py', source]).files;
    assert.equal(pythonSymbols({ mode: 'rename', files: units, next: 'missing', position: 0 }), undefined, source);
  }
});

test('parameter help resolves imported signatures, nested calls, keyword positions and plain text documentation', () => {
  const ctor = project(['main.py', 'from lib import Entry\nEntry(1, '],
    ['lib.py', 'class Entry:\n    def __init__(self, x, /, y): pass']);
  const instance = pythonSymbols({ files: ctor.files, mode: 'signature', position: ctor.files[0]!.source.length });
  assert.ok(instance && 'hint' in instance);
  assert.equal(instance.hint.parameters[instance.hint.active], 'y');
  const py = project(['main.py', 'from lib import f\nf(max(1,2), b='],
    ['lib.py', 'def f(a: int, b: int = 0) -> int:\n    """Add <b>numbers</b>."""\n    return a+b']);
  const help = pythonSymbols({ files: py.files, mode: 'signature', position: py.files[0]!.source.length });
  assert.deepEqual(help, { hint: { prefix: 'def f(', parameters: ['a: int', 'b: int = 0'], active: 1,
    suffix: ') -> int', documentation: 'Add <b>numbers</b>.' } });
  const ts = project(['main.ts', 'import {sum} from "./lib"; sum(1, '],
    ['lib.ts', '/** Total value */\nexport function sum(first:number, second:number){return first+second}']);
  const signature = typeCheck.symbols({ files: ts.files, mode: 'signature', position: ts.files[0]!.source.length });
  assert.ok(signature && 'hint' in signature);
  assert.equal(signature.hint.active, 1);
  assert.equal(signature.hint.documentation, 'Total value');
  assert.match(signature.hint.parameters[1]!, /second/);
  const info = typeCheck.symbols({ files: ts.files, mode: 'info', position: ts.files[0]!.source.indexOf('sum(') });
  assert.ok(info && 'hint' in info);
  assert.match(info.hint.prefix, /sum/);
});

test('project outline lists real nested declarations and preserves qualified names, offsets and lines', () => {
  const { files } = project(['lib.py', '# def fake():\nclass Mérés:\n    @staticmethod\n    def érték():\n        def inner(): pass\n        return "class Fake:"'],
    ['ui.tsx', 'interface Props { render(): void }\nexport const Card = () => <b/>;\nclass A { render(){} }'],
    ['main.js', '/* function hidden() {} */\nexport function outer() { function fn(){} }'],
    ['data.txt', 'def text(): pass']);
  const result = outline(files)!;
  assert.equal(result.partial, false);
  assert.deepEqual(result.items.map(r => [r.kind, r.owner, files[r.index]!.source.slice(r.from, r.to), r.line]), [
    ['class', '', 'Mérés', 2], ['method', 'Mérés', 'érték', 4], ['function', 'Mérés.érték', 'inner', 5],
    ['type', '', 'Props', 1], ['method', 'Props', 'render', 1], ['function', '', 'Card', 2],
    ['class', '', 'A', 3], ['method', 'A', 'render', 3], ['function', '', 'outer', 2], ['function', 'outer', 'fn', 2],
  ]);
  assert.equal(choices(files, result, 'mérés.ÉR lib')[0]?.title, 'érték');
  assert.equal(choices(files, result, 'render ui').length, 2);
  assert.equal(readOutline(result, files), result);
  assert.equal(readOutline({ ...result, items: [{ ...result.items[0], to: 9999 }] }, files), undefined);
  assert.equal(outline(project(['bad.py', 'def bad(:']).files)?.partial, true);
  assert.equal(outline(project(['big.js', ' '.repeat(checkLimit + 1)]).files)?.partial, true);
});

test('quick navigation ranks exact file names and checks one-based line and column targets', () => {
  const { files } = project(['long/other-calc.py', ''], ['src/calc.py', 'first\nsecond\n']);
  assert.deepEqual(choices(files, undefined, 'calc.py:2:3')[0], { title: 'src/calc.py', index: 1, line: 2, column: 3 });
  assert.equal(choices(files, undefined, ':1').length, 1);
  const source = files[1]!.source;
  assert.equal(lineOffset(source, 2, 3), 8);
  assert.equal(lineOffset(source, 3, 1), source.length);
  for (const [line, col] of [[1, 0], [1, 7], [0, 1], [4, 1], [1e30, 2]] as const) {
    assert.equal(lineOffset(source, line, col), undefined);
  }
});

test('navigation trail tracks both panes, limits history and clears forward destinations after branching', () => {
  const a = { id: 'a', from: 3, to: 6 }, b = { id: 'b', from: 0, to: 0 };
  const trail = remember(remember(emptyTrail(), a), b, 'back');
  assert.deepEqual(trail.forward, [b]);
  const next = remember(trail, a, 'forward');
  const moved = mapTrail(next, 'a', ChangeSet.of({ from: 3, insert: '++' }, 7));
  assert.deepEqual(moved.back, [{ ...a, from: 5, to: 8 }]);
  assert.deepEqual(mapTrail(moved, 'a'), emptyTrail());
  let history = remember(trail, b);
  assert.equal(history.forward.length, 0);
  for (let i = 0; i < 80; i++) history = remember(history, a);
  assert.equal(history.back.length, 60);
});

test('draft recovery validates expiry, source identity, file names and duplicate records', () => {
  const file = { id: 'a', ...project(['a.py', 'print(1)']).files[0]! };
  const time = Date.now();
  const draft = { ...file, source: 'print(2)', base: baseOf(file) };
  const raw = JSON.stringify({ time, drafts: [draft] });
  const backup = readBackup(raw, time)!;
  assert.ok(matchesBase(backup, [file]));
  for (const other of [{ ...file, id: 'b' }, { ...file, name: 'b.py' }, { ...file, source: 'print(0)' }]) {
    assert.equal(matchesBase(backup, [other]), false);
  }
  for (const bad of [null, [], [draft, draft], [{ ...draft, language: '__proto__' }], [{ ...draft, source: '\0' }]]) {
    assert.equal(readBackup(JSON.stringify({ time, drafts: bad }), time), undefined);
  }
  assert.equal(readBackup(raw, time + 7 * 86400000), undefined);
  assert.equal(readBackup('{', time), undefined);
});

test('Python type checks verify imported parameters, keyword arguments, returns, defaults and inferred calls', () => {
  const input = project(['main.py', 'from lib import f as calc\nx: str = calc(1)\ncalc("bad")\ncalc(1, count="two")\ncalc()\ncalc(1, unknown=1)'],
    ['lib.py', 'def f(n: float, count: int=2) -> int:\n    return "bad"']);
  const reports = analyzeProject(input);
  assert.deepEqual(reports[0]!.issues.map(i => i.rule), ['pyAssignment','pyArgument','pyArgument','pyCall','pyCall']);
  assert.equal(reports[1]!.issues[0]?.rule, 'pyReturn');
  assert.equal(reports[1]!.issues[0]?.detail, 'str → int');
  assert.ok(readProject(reports, input.files, false));
  assert.deepEqual(analyzeProject({ ...input, pythonTypes: false }).flatMap(r => r.issues), []);
  const standalone = analyze({ language: 'python', source: 'n: int = "41"\nn = "42"\nx: str = unknown()\ny: float = 2' });
  assert.deepEqual(standalone.issues.map(i => i.rule), ['pyAssignment','pyAssignment']);
  assert.deepEqual(analyze({ language: 'python', source: 'def f(*args): pass\nf(1,2)\nv: int = True' }).issues, []);
});

test('project import proposals preserve headers and reject ambiguous providers, aliases, strings and member access', () => {
  const lib: [string, string] = ['pkg/calc.py', 'def count(x): return x'];
  const action = (source: string, extra: [string, string][] = []) => {
    const { files } = project(['app.py', source], lib, ...extra);
    const from = source.lastIndexOf('count');
    return codeActions({ files, action: 'quick', from, to: from });
  };
  const start = '#!/usr/bin/python\n"""Docstring"""\nfrom __future__ import annotations\n';
  const src = start + 'count(42)';
  assert.equal(editedSource(src, action(src)[0]!.edits), start + 'from pkg.calc import count\ncount(42)');
  for (const text of ['r.count(1)', '"count"', '# count', 'def f(count): return count(1)', 'import x as count\ncount(1)']) {
    assert.deepEqual(action(text), [], text);
  }
  assert.deepEqual(action('count(1)', [['alt.py', lib[1]]]), []);
  const { files } = project(['src/main.ts', 'inc(1)'], ['lib.ts', 'export function inc(x:number){return x+1}']);
  const plans = codeActions({ files, action: 'quick', from: 0, to: 0 });
  assert.equal(plans[0]?.title, 'import { inc } from "../lib.ts";');
  assert.equal(readActions(plans, files), plans);
  assert.equal(readActions([{ title: 'bad', edits: [{ index: 0, from: -1, to: 0, insert: 'x' }] }], files), undefined);
});

test('quick fixes only rewrite unambiguous Python literals and missing colons', () => {
  for (const [source, expected] of [['x = true','x = True'], ['n: int = "42"', 'n: int = 42'],
    ['n: str = 42', 'n: str = "42"'], ['if True\n    pass', 'if True:\n    pass']] as const) {
    const from = source.split('\n')[0]!.length;
    const plans = codeActions({ files: project(['app.py', source]).files, action: 'quick', from, to: from });
    assert.equal(editedSource(source, plans[0]!.edits), expected);
  }
  const source = 'id: int = "001"';
  assert.deepEqual(codeActions({ files: project(['app.py', source]).files, action: 'quick', from: 12, to: 12 }), []);
});

test('extract and move preserve local scope and reject collisions, short circuits and captured dependencies', () => {
  for (const [name, source, dest] of [['lib.py', 'def inc(n: int):\n    return n + 1', 'calc.py'],
    ['lib.ts', 'export function inc(n: number) {\n  return n + 1;\n}', 'calc.ts']] as const) {
    const files = project([name, source], [dest, '# helper'.replace('#', name.endsWith('ts') ? '//' : '#')]).files;
    const from = source.indexOf('n + 1');
    const req = { files, from, to: from + 5, name: 'subtotal' };
    for (const action of ['variable','function'] as const) {
      const plan = codeActions({ ...req, action })[0]!;
      const value = editedSource(source, plan.edits);
      assert.match(value, action === 'variable' ? /return subtotal/ : /return subtotal\(\)/);
      for (const invalid of ['n','return','a.b','inc']) assert.deepEqual(codeActions({ ...req, action, name: invalid }), []);
    }
    const move = codeActions({ ...req, action: 'move', target: 1 })[0]!;
    assert.equal(move.edits.length, 2);
    assert.ok(move.edits[1]?.insert.includes(source));
    assert.match(move.edits[0]!.insert, /import/);
    const captured = project([name, source.replace('n + 1', 'n + factor')], [dest, '']).files;
    assert.deepEqual(codeActions({ ...req, files: captured, action: 'move', target: 1 }), []);
    const conditional = project([name, source.replace('n + 1', 'n and n + 1')]).files;
    assert.deepEqual(codeActions({ ...req, files: conditional, action: 'variable', from: from + 6, to: from + 11 }), []);
  }
});

test('affected tests follow transitive imports and respect JSON fixture isolation and the open test file', () => {
  const full = { name: 'live', entry: 'index.js', expected: 'ok' };
  const cases = [full, { ...full, name: 'override', fixtures: { 'data.json': '{}' } },
    { ...full, name: 'unrelated', entry: 'misc.js' }];
  const input = project(['data.json', '{}'], ['helper.js', 'import data from "./data.json"; export const result=data;'],
    ['index.js', 'import {result} from "./helper.js";'], ['misc.js', 'console.log("ok")'],
    ['check.test.json', JSON.stringify(cases)]);
  function selected() {
    const { tests, incomplete } = affectedTests(readCases(input.files).cases, analyzeProject(input));
    return { names: tests.map(row => row.name.split(' · ')[1]), incomplete };
  }
  assert.deepEqual(selected(), { names: ['live'], incomplete: false });
  input.files.push({ name: 'broken.js', language: 'javascript', source: 'import "./missing.js";' });
  assert.equal(selected().incomplete, true);
  input.files.push(input.files.shift()!);
  assert.deepEqual(selected().names, ['live', 'override']);
  input.files.unshift(input.files.splice(3, 1)[0]!);
  assert.deepEqual(selected().names, ['live', 'override', 'unrelated']);
});

test('test identities survive tab reordering and expectation edits and select the correct duplicate case', () => {
  const sample = { name: 'same', entry: 'index.js', expected: '41' };
  const suite = [sample, { ...sample, fixtures: { 'data.json': '{"text":"}"}' }, expected: '42' }];
  const source = JSON.stringify(suite, null, 2);
  const input = project(['index.js', ''], ['data.json', '{}'], ['spec.test.json', source]);
  const { cases } = readCases(input.files);
  assert.equal(cases.length, 2);
  assert.notEqual(cases[0]!.key, cases[1]!.key);
  const range = testLocation(source, cases[1]!.position);
  assert.deepEqual(JSON.parse(source.slice(range.from, range.to)), suite[1]);
  input.files[2]!.source = source.replace('42', '43');
  assert.deepEqual(readCases(input.files.reverse()).cases.map(c => c.key), cases.map(c => c.key));
});

test('output comparison locates spaces, missing characters, Unicode and normalized line endings', () => {
  assert.equal(firstDifference('x\r\ny\r', 'x\ny'), undefined);
  assert.deepEqual(firstDifference('x\r\n😀😀', 'x\n😀😁'), { line: 2, column: 2, expected: '"😀"', actual: '"😁"' });
  assert.deepEqual(firstDifference('x', 'x '), { line: 1, column: 2, expected: '∅', actual: '␠' });
  assert.deepEqual(firstDifference('x\n\n', 'x'), { line: 1, column: 2, expected: '"\\n"', actual: '∅' });
  assert.equal(firstDifference('a'.repeat(65535), 'a'.repeat(65535) + 'b')?.column, 65536);
});

test('Python checks container elements, simple unions and explicit defaults conservatively', () => {
  const source = [
    'a: list[int] = [1, "two"]', 'b: dict[str, int] = {"ok": 1, "bad": "x"}',
    'c: tuple[int, str] = (1, 2)', 'd: set[str] = {"hello", 3}', 'x: Optional[int] = None',
    'y: Union[str, int] = 2', 'z: int | None = "wrong"', 'unknown: int | Custom = "opaque"',
    'def f(n: int = "bad") -> int | None:', '    return None', 'f(4)',
  ].join('\n');
  const issues = analyze({ language: 'python', source }).issues;
  assert.deepEqual(issues.map(i => source.slice(i.from, i.to)), ['"two"', '"x"', '2', '3', '"wrong"', '"bad"']);
});

test('Python type checks and navigation use only the pinned version and record the lock edge', () => {
  const main = 'from stats import calc\ncalc(42)';
  for (const version of ['1.0.0', '2.0.0']) {
    const input = project(['main.py', main], ['omi.lock.json', JSON.stringify({ python: { stats: version } })],
      ['vendor/python/stats/1.0.0/stats.py', 'def calc(x: str): return x'],
      ['vendor/python/stats/2.0.0/stats.py', 'def calc(x: int): return x']);
    const index = version === '1.0.0' ? 2 : 3;
    const reports = analyzeProject(input);
    assert.deepEqual(reports[0]!.links.sort(), [1, index]);
    assert.deepEqual(reports[0]!.issues.map(i => i.rule), index === 2 ? ['pyArgument'] : []);
    assert.ok(readProject(reports, input.files, false));
    assert.equal(pythonSymbols({ files: input.files, mode: 'definition', position: main.lastIndexOf('calc') })?.hits?.[0]?.index, index);
  }
});

test('parameter permutations follow declarations and direct references across files and reject side effects', () => {
  for (const py of [true, false]) {
    const files = py ? project(['calc.py', 'def sub(x: int, y: int):\n    return x-y'], ['app.py', 'from calc import sub\nprint(sub(45, 3))']).files :
      project(['calc.ts', 'export function sub(x: number, y: number) { return x-y }'], ['app.ts', 'import { sub } from "./calc"; console.log(sub(45, 3))']).files;
    const from = files[0]!.source.indexOf('sub');
    const change = () => codeActions({ files, action: 'parameters', name: 'y, x', from, to: from }, py ? undefined : typeCheck.symbols);
    const plan = change()[0];
    assert.ok(plan, files[0]!.source);
    assert.equal(plan.edits.length, 2, JSON.stringify(plan));
    assert.match(plan.edits[0]!.insert, /^y: \w+, x:/);
    assert.equal(plan.edits[1]!.insert, '3, 45');
    files[1]!.source = files[1]!.source.replace('45', 'getNumber()');
    assert.deepEqual(change(), []);
  }
});

test('import organization preserves barriers and unused code is only reported', () => {
  const source = 'import sys\nimport os\n# group\nimport re\nprint(sys.version, os, re)\nunread = 2';
  const req = { files: project(['main.py', source]).files, from: 0, to: 0 };
  const sorted = codeActions({ ...req, action: 'imports' })[0]!;
  assert.equal(editedSource(source, sorted.edits), source.replace('import sys\nimport os', 'import os\nimport sys'));
  assert.deepEqual(codeActions({ ...req, action: 'unused' }).map(p => p.title), ['unread']);
});

test('signature changes account for every parameter and never silently drop an argument', () => {
  const file = 'def f(x, y): return x\nprint(f(42, 0))';
  const req = { files: project(['main.py', file]).files, action: 'parameters' as const, from: 4, to: 4 };
  const proposal = codeActions({ ...req, name: 'x, -y, scale=1' })[0]!;
  assert.equal(editedSource(file, proposal.edits), 'def f(x, scale = 1): return x\nprint(f(42, 1))');
  for (const name of ['x', 'y, -x', 'x,x', '-y, x, x=1', 'x, y, bad=eval()']) {
    assert.deepEqual(codeActions({ ...req, name }), []);
  }
});

test('named bookmarks track line edits, remove deleted lines and stay attached to their own file', () => {
  const before = Text.of(['first', 'second', 'last']);
  const marks = toggleBookmark([{ id: 'a', line: 2, label: 'model' }], 'b', 2);
  assert.deepEqual(toggleBookmark(marks, 'b', 2), marks.slice(0, 1));
  const insert = ChangeSet.of({ from: 6, insert: 'new\n' }, before.length);
  const after = insert.apply(before);
  const moved = mapBookmarks(marks, 'a', before, after, insert);
  assert.deepEqual(orderedBookmarks(moved, [{ id: 'b' }, { id: 'a' }]),
    [marks[1], { id: 'a', line: 3, label: 'model' }]);
  const remove = ChangeSet.of({ from: after.line(3).from, to: after.line(4).from }, after.length);
  assert.deepEqual(mapBookmarks(moved, 'a', after, remove.apply(after), remove), [marks[1]]);
});

test('watch mode compares all drafts by path and ignores changes masked by test fixtures', () => {
  const test = { name: 'live', entry: 'main.js', expected: 'ok' };
  const input = project(['main.js', 'import "./helper.js";'], ['helper.js', 'import "./data.json";'],
    ['data.json', '{}'], ['other.js', ''], ['check.test.json', JSON.stringify([test,
      { ...test, name: 'fixed', fixtures: { 'data.json': '{}' } }, { ...test, name: 'other', entry: 'other.js' }])]);
  const baseline = input.files.map(file => ({ ...file })).reverse();
  const select = () => changedTests(baseline, input.files, readCases(input.files).cases, analyzeProject(input))
    .map(row => row.name.split(' · ')[1]);
  assert.deepEqual(select(), []);
  input.files[2]!.source = '{"value":1}';
  assert.deepEqual(select(), ['live']);
  input.files[1]!.source += ' // edit';
  assert.deepEqual(select(), ['live', 'fixed']);
  input.files[4]!.source += ' ';
  assert.deepEqual(select(), ['live', 'fixed', 'other']);
});

test('R completions use sourced signatures and table fields without evaluating the draft', () => {
  const suggest = (snippet: string) => {
    const source = 'source("helper.R")\n' + snippet;
    const { files } = project(['app/main.R', source],
      ['app/helper.R', 'total <- function(amount, rate) amount * rate\ndf <- data.frame(year=c(1), n=c(2))'],
      ['input.json', '[["city","size"],["A",2]]'], ['unused.R', 'hidden <- 42']);
    return dataSymbols({ files, position: source.length });
  };
  assert.deepEqual(suggest('df$').map(item => item.label), ['year', 'n']);
  assert.deepEqual(suggest('rows <- omi.data("input.json")\nrows$').map(item => item.label), ['city', 'size']);
  assert.equal(suggest('total(ra').find(item => item.label === 'rate')?.apply, 'rate = ');
  assert.equal(suggest('alias <- total\nalias(ra').find(item => item.label === 'rate')?.apply, 'rate = ');
  assert.ok(!suggest('hi').some(item => item.label === 'hidden'));
});

test('SQL completions resolve included schemas and restrict columns to the requested alias', () => {
  const source = '-- omi:include db.sql\nSELECT b. FROM authors a JOIN books AS b ON a.id=b.author;';
  const { files } = project(['main.sql', source],
    ['db.sql', 'CREATE TABLE authors(id INTEGER); CREATE TABLE books(author INTEGER, "book title" TEXT);']);
  const result = dataSymbols({ files, position: source.indexOf('SELECT b.') + 9 });
  assert.deepEqual(result.map(item => item.label), ['author', 'book title']);
  assert.equal(result[1]?.apply, '"book title"');
  assert.match(result[0]!.detail, /INTEGER/i);
});

test('dependency neighbourhood distinguishes cycles, imports and reverse references', () => {
  const input = project(['a.py', 'import b\nimport leaf'], ['b.py', 'import a'], ['leaf.py', 'x = 42'], ['top.py', 'import a']);
  const reports = analyzeProject(input);
  const graph = neighbourhood(reports, 0);
  assert.deepEqual(graph.incoming.map(n => [n.index, n.cycle]), [[1, true], [3, false]]);
  assert.deepEqual(graph.outgoing.map(n => [n.index, n.cycle]), [[1, true], [2, false]]);
  const edge = neighbourhood(reports, 2).incoming[0]!;
  assert.equal(input.files[edge.source]!.source.slice(edge.location.from, edge.location.to), 'leaf');
});

test('project documentation uses parsed declarations and escapes Markdown from user comments', () => {
  const input = project(['app.py', 'import lib\nclass Calc:\n    def run(self):\n        """Compute total."""\n        pass'],
    ['lib.py', 'value = 1'], ['math.ts', '/** Sum ![bad](url) <img> */\nexport function sum() { return 1; }']);
  const doc = projectGuide(input.files, analyzeProject(input), outline(input.files)!, 'hu');
  assert.match(doc, /Calc\.run.*Compute total/);
  assert.match(doc, /Hivatkozott fájlok.*lib\.py/);
  assert.ok(doc.includes('sum') && doc.includes('Sum !\\[bad\\]'));
  assert.ok(!doc.includes('<img>') && !doc.includes('return 1'));
});

for (const [extension, entry, body] of [
  ['c', 'combine(1, ', '/** Add values. */\nint combine(int first, int second) {return first+second;}'],
  ['cpp', 'combine(1, ', '/** Add values. */\nint combine(int first, int second) {return first+second;}'],
  ['java', 'Calc.combine(1, ', 'class Calc {\n/** Add values. */\nstatic int combine(int first, int second){ return first+second; }\n}'],
  ['cs', 'Calc.combine(1, ', 'class Calc {\n/// <summary>Add values.</summary>\npublic static int combine(int first, int second) => first+second;\n}'],
  ['go', 'combine(1, ', 'package main\n// Add values.\nfunc combine(first, second int) int { return first+second }'],
  ['rs', 'combine(1, ', '/// Add values.\nfn combine(first: i32, second: i32) -> i32 {first+second}'],
  ['php', '<?php combine(1, ', '<?php\n/** Add values. */\nfunction combine($first,$second) {return $first+$second;}'],
  ['lua', 'combine(1, ', '-- Add values.\nfunction combine(first,second) return first+second end'],
  ['r', 'combine(1, ', '# Add values.\ncombine <- function(first,second) first+second'],
  ['jl', 'combine(1, ', '"""Add values."""\ncombine(first,second)=first+second'],
  ['rb', 'combine(1, ', '# Add values.\ndef combine(first,second)\nfirst+second\nend'],
  ['sql', 'SELECT combine(1, ', '-- Add values.\nCREATE FUNCTION combine(first INT, second INT) RETURNS INT RETURN first+second;'],
  ['ps1', 'Get-Total 1 ', '# Add values.\nfunction Get-Total { param([int]$first,[int]$second) $first + $second }'],
  ['sh', 'combine 1 ', '# Add values.\ncombine() { local first="$1"; local second="$2"; echo "$first $second"; }'],
] as const) {
  test('function info locates project calls and declarations for .' + extension, () => {
    const { files } = project(['main.' + extension, entry], ['lib.' + extension, body]);
    const name = extension === 'ps1' ? 'Get-Total' : 'combine';
    const position = entry.indexOf(name) + 2;
    const result = callHelp({ files, mode: 'info', position });
    assert.ok(result);
    assert.equal(result.hint.active, -1);
    assert.equal(result.hint.documentation, 'Add values.');
    assert.deepEqual(result.hint.origin, { index: 1, from: body.indexOf(name) });
    const definition = callHelp({ files: [files[1]!], mode: 'info', position: body.indexOf(name) });
    assert.equal(definition?.hint.documentation, 'Add values.');
    assert.equal(definition?.hint.origin?.index, 0);
  });

  test('call help reads project signatures and documentation for .' + extension, () => {
    const { files } = project(['main.' + extension, entry], ['lib.' + extension, body]);
    const result = callHelp({ files, mode: 'signature', position: entry.length });
    assert.ok(result);
    assert.equal(result.hint.active, 1);
    assert.match(result.hint.parameters[1]!, /second/);
    assert.equal(result.hint.documentation, 'Add values.');
  });
}

for (const ext of ['js', 'jsx', 'ts', 'tsx']) {
  test('function info retains quick info and project locations for .' + ext, () => {
    const entry = 'import {combine} from "./lib"; combine(1,2)';
    const lib = '/** Sum */\nexport function combine(x,y){return x+y}';
    const { files } = project(['main.' + ext, entry], ['lib.' + ext, lib]);
    const result = typeCheck.symbols({ files, mode: 'info', position: entry.indexOf('combine(') });
    assert.ok(result && 'hint' in result);
    assert.equal(result.hint.documentation, 'Sum');
    assert.deepEqual(result.hint.origin, { index: 1, from: lib.indexOf('combine') });
  });

  test('call help uses the TypeScript service in .' + ext, () => {
    const entry = '/** Add values. */\nfunction combine(first, second) {return first+second}\ncombine(1, ';
    const { files } = project(['main.' + ext, entry]);
    const result = typeCheck.symbols({ files, mode: 'signature', position: entry.length });
    assert.ok(result && 'hint' in result);
    assert.equal(result.hint.active, 1);
    assert.match(result.hint.parameters[1]!, /second/);
    assert.equal(result.hint.documentation, 'Add values.');
  });
}

test('call help lists typing overloads and keeps implementation documentation', () => {
  const entry = 'from lib import combine\ncombine(1, ';
  const { files } = project(['main.py', entry], ['lib.py', 'from typing import overload\n' +
    '@overload\ndef combine(first: int, second: int) -> int: ...\n' +
    '@overload\ndef combine(first: str, second: str) -> str: ...\n' +
    'def combine(first, second):\n    """Add values."""\n    return first+second']);
  const info = pythonSymbols({ files, mode: 'info', position: entry.indexOf('combine(') });
  assert.ok(info && 'hint' in info);
  assert.equal(info.hint.active, -1);
  assert.equal(info.hint.documentation, 'Add values.');
  assert.equal(info.overloads?.length, 1);
  assert.equal(info.overloads[0]!.origin?.from, files[1]!.source.indexOf('def combine(first: str'));
  const help = pythonSymbols({ files, mode: 'signature', position: entry.length });
  assert.ok(help && 'hint' in help);
  assert.equal(help.hint.active, 1);
  assert.equal(help.hint.documentation, 'Add values.');
  assert.equal(help.overloads?.length, 1);
  assert.match(help.overloads[0]!.parameters[1]!, /str/);
  const stringCall = entry.replace('1', '"x"');
  const text = pythonSymbols({ files: [{ ...files[0]!, source: stringCall }, files[1]!], mode: 'signature', position: stringCall.length });
  assert.ok(text && 'hint' in text);
  assert.match(text.hint.parameters[1]!, /str/);
});

test('Java overloads prefer matching receivers and literals, ignoring nested commas and comments', () => {
  const lib = 'class Other { int combine(int value) {return value;} }\nclass Calc {\n' +
    '/** Numbers */\nint combine(int a, int b) {return a+b;}\n' +
    '/** Strings */\nString combine(String x, String y) {return x+y;}\n}';
  function lookup(entry: string) {
    const { files } = project(['Main.java', entry], ['Calc.java', lib]);
    return callHelp({ files, mode: 'signature', position: entry.length });
  }
  const help = lookup('Calc.combine("a,)", /* ignored, */ inner(1,2)');
  assert.equal(help?.hint.documentation, 'Strings');
  assert.equal(help?.hint.active, 1);
  assert.equal(help?.overloads?.length, 1);
  assert.equal(help.overloads[0]!.documentation, 'Numbers');
  assert.equal(lookup('Calc.combine(1, // ignored'), undefined);
  assert.equal(lookup('Calc.combine(1, 2)'), undefined);
  assert.equal(lookup('String name = "Calc.combine('), undefined);
});

test('call help distinguishes command flags, named arguments, overload arity and variadic calls', () => {
  function hint(name: string, entry: string) {
    return callHelp({ files: project([name, entry]).files, mode: 'signature', position: entry.length })?.hint;
  }
  assert.equal(hint('x.ps1', 'Get-Content -TotalCount ')?.active, 2);
  assert.equal(hint('x.r', 'mean(na.rm = ')?.active, 2);
  assert.equal(hint('x.php', '<?php substr(length: ')?.active, 2);
  assert.equal(hint('x.sql', 'SELECT round(coalesce(a, b), ')?.parameters[1], 'digits');
  assert.equal(hint('x.sh', 'printf "%s %s" a b ')?.active, 1);
  assert.equal(hint('x.rs', 'println!("{}", x, ')?.active, 1);
  assert.equal(hint('x.c', 'printf("%s, %s", "a", ')?.active, 1);
  assert.equal(hint('x.jl', 'round(1; digits=')?.active, 1);
});

test('built-in Python overloads respect shadowing and the active argument', () => {
  const signature = (entry: string) => {
    const result = pythonSymbols({ files: project(['main.py', entry]).files, mode: 'signature', position: entry.length });
    assert.ok(result && 'hint' in result);
    return result;
  };
  const builtin = signature('range(1, ');
  assert.equal(builtin.hint.parameters[1], 'stop');
  assert.equal(builtin.overloads?.length, 1);
  const local = signature('def range(other): pass\nrange(');
  assert.deepEqual(local.hint.parameters, ['other']);
  assert.equal(local.overloads, undefined);
});

test('TypeScript overloads retain per-signature docs and reject malformed worker results', () => {
  const entry = '/** Numeric */\ndeclare function parse(value: number): number;\n' +
    '/** Text */\ndeclare function parse(value: string): string;\nparse("sample"';
  const request = { files: project(['main.ts', entry]).files, mode: 'signature' as const, position: entry.length };
  const result = typeCheck.symbols(request);
  assert.ok(result && 'hint' in result);
  assert.equal(result.hint.documentation, 'Text');
  assert.equal(result.overloads?.[0]?.documentation, 'Numeric');
  assert.deepEqual(readSymbols(result, request), result);
  assert.equal(readSymbols({ ...result, overloads: [null] }, request), undefined);
  assert.equal(readSymbols({ ...result, overloads: Array(12).fill(result.hint) }, request), undefined);
});

test('call help only reads pinned versions of selected library sources', () => {
  const entry = 'total(';
  const { files } = project(['main.lua', entry], ['omi.lock.json', '{"types":{"lua":{"stats":"2.0.0"}}}'],
    ['vendor/lua/stats/1.0.0/lib.lua', '-- Old code.\nfunction total(count) end'],
    ['vendor/lua/stats/2.0.0/lib.lua', '-- New code.\nfunction total(values, weights) end']);
  const help = callHelp({ files, mode: 'signature', position: entry.length });
  assert.equal(help?.hint.documentation, 'New code.');
  assert.equal(help?.overloads, undefined);
});

test('YARD and LuaLS overload tags expose documented signatures for a variadic implementation', () => {
  for (const [ext, body] of [
    ['lua', '--- Find values.\n---@overload fun(name: string): string\n---@overload fun(id: number, index: number): number\nfunction find(...) end'],
    ['rb', '# Find values.\n# @overload find(name)\n# @overload find(id, index)\ndef find(*args)\nend'],
  ] as const) {
    const entry = 'find(1, ';
    const { files } = project(['main.' + ext, entry], ['lib.' + ext, body]);
    const help = callHelp({ files, mode: 'signature', position: entry.length });
    assert.equal(help?.hint.documentation, 'Find values.');
    assert.equal(help?.hint.active, 1);
    assert.match(help.hint.parameters[1]!, /index/);
    assert.match(help.overloads![0]!.parameters[0]!, /name/);
  }
});

test('function info skips comments, strings and unrelated identifiers even inside another call', () => {
  for (const [file, source, name] of [
    ['x.java', 'f("max(1, 2)")', 'max'], ['x.java', '/** max( */', 'max'],
    ['x.java', 'int max = 10;', 'max'], ['x.sql', '-- round(123)', 'round'],
    ['x.sql', "SELECT 'round(123)'", 'round'], ['x.lua', 'print("-- insert(1)")', 'insert'],
    ['x.ps1', '# Get-Content data', 'Get-Content'], ['x.sh', 'echo printf', 'printf'],
    ['x.c', 'int printfCount = 1;', 'printf'], ['x.r', 'mean(mean)', 'mean'],
  ] as const) {
    const { files } = project([file, source]);
    assert.equal(callHelp({ files, mode: 'info', position: source.lastIndexOf(name) + 1 }), undefined, source);
  }
});

test('function info follows qualified nested calls, Unicode offsets and package versions', () => {
  const entry = 'SELECT ROUND(SUBSTR(title, 1, 2))';
  const sql = callHelp({ files: project(['main.sql', entry]).files, mode: 'info', position: entry.indexOf('SUBSTR') + 4 });
  assert.equal(sql?.hint.prefix, 'SUBSTR(');
  assert.equal(sql?.overloads?.length, 1);
  assert.equal(sql?.hint.origin, undefined);
  const source = '-- 😀\nprint(math.érték(1))';
  const { files } = project(['main.lua', source], ['omi.lock.json', '{"types":{"lua":{"stats":"2.0.0"}}}'],
    ['vendor/lua/stats/1.0.0/lib.lua', '-- Old\nfunction math.érték(a) end'],
    ['other.lua', '-- Other\nfunction other.érték(x) end'],
    ['vendor/lua/stats/2.0.0/lib.lua', '-- Safe <b>text</b>\nfunction math.érték(x) end']);
  const request = { files, mode: 'info' as const, position: source.indexOf('érték') };
  const result = callHelp(request);
  assert.ok(result);
  assert.equal(result.hint.origin?.index, 4);
  assert.equal(result.hint.documentation, 'Safe <b>text</b>');
  assert.equal(result.overloads, undefined);
  assert.deepEqual(readSymbols(result, request), result);
  for (const origin of [{ index: 9, from: 0 }, { index: 0, from: -1 }, { index: 0, from: source.length }, null]) {
    const bad = { ...result.hint, origin };
    assert.equal(readSymbols({ hint: bad }, request), undefined);
    assert.equal(readSymbols({ hint: result.hint, overloads: [bad] }, request), undefined);
  }
});

test('function info offers overloads from TypeScript calls and Python built-ins', () => {
  const entry = '/** Numeric */\ndeclare function parse(value: number): number;\n' +
    '/** Text */\ndeclare function parse(value: string): string;\nparse("sample")';
  const ts = typeCheck.symbols({ files: project(['main.ts', entry]).files, mode: 'info', position: entry.lastIndexOf('parse') });
  assert.ok(ts && 'hint' in ts);
  assert.equal(ts.hint.active, -1);
  assert.deepEqual([ts.hint.documentation, ts.overloads?.[0]?.documentation].sort(), ['Numeric', 'Text']);
  const py = pythonSymbols({ files: project(['main.py', 'range(1,2)']).files, mode: 'info', position: 1 });
  assert.ok(py && 'hint' in py);
  assert.equal(py.hint.active, -1);
  assert.equal(py.overloads?.length, 1);
});

for (const [ext, prologue, name, path, body, statement, replacement] of [
  ['c', '', 'increase', 'calc.h', 'int increase(int x);', '#include "calc.h"'],
  ['cpp', '', 'increase', 'lib/calc.hpp', 'inline int increase(int x) {return x+1;}', '#include "lib/calc.hpp"'],
  ['java', 'package app;\n', 'increase', 'lib/Calc.java', 'package lib;\npublic class Calc { public static int increase(int x){return x+1;} }', 'import static lib.Calc.increase;'],
  ['cs', '', 'Increase', 'Calc.cs', 'namespace Lib;\npublic static class Calc { public static int Increase(int x) => x+1; }', 'using static Lib.Calc;'],
  ['go', 'package main\n', 'Increase', 'calc/add.go', 'package calc\nfunc Increase(x int) int {return x+1}', 'import "studio/calc"', 'calc.Increase'],
  ['rs', '', 'increase', 'calc.rs', 'pub fn increase(x:i32) -> i32 {x+1}', 'mod calc;\nuse calc::increase;'],
  ['sh', '#!/usr/bin/env bash\n', 'increase', 'calc.sh', 'increase() { echo "$1"; }', 'source "./calc.sh"'],
  ['ps1', 'param([int]$x)\n', 'Get-Increase', 'calc.ps1', 'function Get-Increase { 42 }', '. "$PSScriptRoot/calc.ps1"'],
  ['php', '<?php\ndeclare(strict_types=1);\n', 'increase', 'calc.php', '<?php\nfunction increase($x) {return $x+1;}', "require_once __DIR__ . '/calc.php';"],
  ['rb', '# frozen_string_literal: true\n', 'increase', 'calc.rb', 'def increase(x)\n x+1\nend', "require_relative 'calc.rb'"],
  ['jl', '', 'increase', 'calc.jl', 'increase(x) = x+1', 'include("calc.jl")'],
  ['r', '', 'increase', 'calc.r', 'increase <- function(x) x+1', 'source("calc.r")'],
  ['lua', '', 'increase', 'calc.lua', 'local M = {}\nfunction M.increase(x) return x+1 end\nreturn M', 'local increase = require("./calc.lua").increase'],
  ['sql', '', 'increases', 'schema.sql', 'CREATE TABLE increases(id INTEGER);', '-- omi:include ./schema.sql'],
  ['py', '', 'increase', 'calc.py', 'def increase(x): return x+1', 'from calc import increase'],
  ...(['js', 'jsx', 'ts', 'tsx'] as const).map(ext => [ext, '', 'increase', 'calc.' + ext,
    'export function increase(x){return x+1}', 'import { increase } from "./calc.' + ext + '";'] as const),
] as const) {
  test('editing modes offer matching auto-import and quick fix in .' + ext, () => {
    const prefix = ext === 'sql' ? 'SELECT * FROM ' : '';
    const word = name.slice(0, 3);
    const suffix = ext === 'sh' || ext === 'ps1' ? ' 1' : ext === 'sql' ? '' : '(1)';
    for (const action of ['quick', 'suggest'] as const) {
      const current = prologue + prefix + (action === 'quick' ? name + suffix : word);
      const { files } = project(['main.' + ext, current], [path, body]);
      const from = prologue.length + prefix.length;
      const plans = codeActions({ files, action, from, to: from + (action === 'quick' ? 0 : word.length) });
      assert.equal(canFormat(files[0]!.language), true);
      assert.equal(canFix(files[0]!.language), true);
      assert.equal(readActions(plans, files), plans);
      const plan = plans.find(p => p.title === (action === 'quick' ? statement : name));
      assert.ok(plan, JSON.stringify({ action, plans }));
      const updated = editedSource(current, plan.edits);
      assert.equal(updated, prologue + statement + '\n' + prefix + (replacement ?? name) + (action === 'quick' ? suffix : ''));
      if (action === 'quick' && ['sql', 'r', 'lua'].includes(ext)) {
        assert.equal(planRun([{ ...files[0]!, source: updated }, files[1]!]).modules[0]?.name, path);
      }
    }
  });
  test('explicit import source selection keeps automatic completion unambiguous in .' + ext, () => {
    const other = path.replace('lib/', 'extra/').replace('calc', 'other').replace('schema', 'other').replace('Calc.cs', 'Other.cs');
    const second = body.replace('package lib;', 'package extra;').replace('namespace Lib;', 'namespace Extra;')
      .replace('package calc', 'package other');
    const libraries: [string, string][] = [[path, body], [other, second]];
    const start = prologue + (ext === 'sql' ? 'SELECT * FROM ' : '');
    const choices = importFix('main.' + ext, start + name, name, libraries);
    assert.deepEqual(choices.map(c => c.provider), [1, 2]);
    assert.notEqual(choices[0]!.title, choices[1]!.title);
    const word = name.slice(0, 3);
    assert.deepEqual(importFix('main.' + ext, start + word, word, libraries, true), []);
  });
}

test('project import proposals skip ambiguous providers, comments, local bindings and unsafe paths', () => {
  const definition = 'def increase(x)\n x+1\nend';
  function imports(source: string, ...libs: [string, string][]) {
    const { files } = project(['main.rb', source], ...libs);
    const from = source.lastIndexOf('increase');
    return codeActions({ action: 'quick', files, from, to: from });
  }
  for (const name of ["bad'file.rb", 'a$1.rb', 'vendor/test.rb', '../calc.rb', 'a\nb.rb']) {
    assert.deepEqual(imports('increase(1)', [name, definition]), []);
  }
  for (const source of ['# increase(1)', '"increase"', 'x.increase(1)', 'increase = 1\nincrease(1)',
    "require_relative 'calc.rb'\nincrease(1)"]) {
    assert.deepEqual(imports(source, ['calc.rb', definition]), [], source);
  }
  assert.deepEqual(imports('increase(1)', ['a.rb', definition], ['b.rb', definition]), []);
  assert.deepEqual(imports('increase(1)', ['a.rb', '# def increase(x)']), []);
});

test('quick fixes close only a single open delimiter across additional modes', () => {
  for (const ext of ['c', 'cpp', 'java', 'cs', 'go', 'rs', 'php', 'lua', 'r', 'rb', 'jl', 'sql', 'ps1', 'sh']) {
    for (const source of ['f(1', 'f(g(1', 'f(")', '"f("']) {
      const { files } = project(['main.' + ext, source]);
      const plans = codeActions({ files, action: 'quick', from: source.length, to: source.length });
      assert.equal(plans.length, source === 'f(1' ? 1 : 0, ext + ' ' + source);
      if (plans[0]) assert.equal(editedSource(source, plans[0].edits), 'f(1)');
    }
  }
});

test('block formatting preserves literal and comment contents and is idempotent', () => {
  for (const [language, source, expected] of [
    ['julia', 'function add(a,b)\nx="a,b" # y=z\nend', 'function add(a, b)\n  x = "a,b" # y=z\nend'],
    ['ruby', 'def add(a,b)\nx=42\nend', 'def add(a, b)\n  x = 42\nend'],
    ['powershell', 'function Test-It{\n$x=42\n}', 'function Test-It {\n  $x = 42\n}'],
    ['r', 'x<-c(1,2)', 'x <- c(1, 2)'],
    ['rust', 'fn main(){\nlet x=3;\n}', 'fn main() {\n  let x = 3;\n}'],
  ] as const) {
    assert.equal(formatBlocks(source, language, '  '), expected);
    assert.equal(formatBlocks(expected, language, '  '), expected);
  }
  assert.throws(() => formatBlocks('function f()\n"""a\n b"""\nend', 'julia', '  '));
  assert.throws(() => formatBlocks('def f()\n x=42', 'ruby', '  '));
});

test('standard library headers and imports work in a standalone file without duplicating directives', () => {
  for (const [ext, source, name, statement] of [
    ['c', 'printf("ok");', 'printf', '#include <stdio.h>'],
    ['cpp', 'std::vector<int> v;', 'vector', '#include <vector>'],
    ['java', 'package app; class Main { List items; }', 'List', 'import java.util.List;'],
    ['cs', 'Console.WriteLine(1);', 'Console', 'using System;'],
    ['rs', 'fn main(){let m = HashMap::new();}', 'HashMap', 'use std::collections::HashMap;'],
    ['go', 'package main\nfunc main(){fmt.Println(1)}', 'fmt', 'import "fmt"'],
  ] as const) {
    function quick(text: string) {
      const { files } = project(['main.' + ext, text]);
      const from = text.lastIndexOf(name);
      return codeActions({ files, action: 'quick', from, to: from });
    }
    const plan = quick(source).find(p => p.title === statement);
    assert.ok(plan, ext);
    const updated = editedSource(source, plan.edits);
    assert.ok(updated.includes(statement + '\n'));
    assert.equal(updated.includes('std::std::'), false);
    assert.deepEqual(quick(updated), []);
  }
});

test('project imports respect prologues, alternate quoting, heredocs and module names', () => {
  function imports(ext: string, source: string, ...libs: [string, string][]) {
    const { files } = project(['main.' + ext, source], ...libs);
    const from = source.toLowerCase().lastIndexOf('increase');
    return codeActions({ files, action: 'quick', from, to: from });
  }
  const php = '<?php increase(1);';
  const [fix] = imports('php', php, ['lib.php', '<?php function increase($x) {return $x+1;}']);
  assert.ok(fix);
  assert.equal(editedSource(php, fix.edits), "<?php\nrequire_once __DIR__ . '/lib.php';\n increase(1);");
  assert.deepEqual(imports('r', "source('calc.r')\nincrease(1)", ['calc.r', 'increase <- function(x) x+1']), []);
  assert.deepEqual(imports('rb', 'def increase(x)\nend', ['calc.rb', 'def increase(x)\nx+1\nend']), []);
  assert.deepEqual(imports('sh', 'cat <<EOF\nincrease\nEOF', ['calc.sh', 'increase() { true; }']), []);
  assert.deepEqual(imports('c', '/* comment\n */ increase();', ['calc.h', 'void increase();']), []);
  assert.equal(imports('go', 'package main\nfunc main(){ Increase() }', ['calc/x.go', 'package calc\nfunc Increase(){}'],
    ['go.mod', 'module example.org/project\n'])[0]?.title, 'import "example.org/project/calc"');
});

function importFix(entry: string, source: string, word: string, libs: [string, string][], suggest = false) {
  const { files } = project([entry, source], ...libs);
  const from = source.lastIndexOf(word);
  assert.ok(from >= 0);
  const plans = codeActions({ files, action: suggest ? 'suggest' : 'quick', from,
    to: suggest ? from + word.length : from, includeAlternatives: true });
  assert.equal(readActions(plans, files), plans);
  return plans;
}

test('ambiguous imports require an explicit choice and never enter automatic completion', () => {
  for (const [entry, ext, body] of [
    ['main.py', 'py', 'def increase(x): return x+1'],
    ['main.ts', 'ts', 'export function increase(n: number) { return n+1; }'],
    ['main.rb', 'rb', 'def increase(x)\nx+1\nend'],
    ['main.c', 'h', 'int increase(int x);'],
  ] as const) {
    const libs: [string, string][] = [['first.' + ext, body], ['second.' + ext, body]];
    const source = 'increase(1);';
    const choices = importFix(entry, source, 'increase', libs);
    assert.deepEqual(choices.map(c => c.provider), [1, 2], ext);
    const second = editedSource(source, choices[1]!.edits);
    assert.match(second, /second/);
    assert.doesNotMatch(second, /first/);
    assert.deepEqual(importFix(entry, 'incr', 'incr', libs, true), []);
  }
  const duplicate: [string, string] = ['calc.py', 'def increase(x): return x'];
  assert.deepEqual(importFix('app.py', 'increase(1)', 'increase', [duplicate, duplicate]), []);
  const { files } = project(['app.py', 'increase(1)']);
  const edits = [{ index: 0, from: 0, to: 0, insert: 'X' }];
  assert.equal(readActions([{ title: 'X', provider: 2, edits }], files), undefined);
  assert.equal(readActions([{ title: 'X', detail: 'x'.repeat(513), edits }], files), undefined);
});

test('quick fixes and completion extend grouped imports without losing aliases or comments', () => {
  for (const [entry, library, body, start, updated, replacement] of [
    ['main.py', 'calc.py', 'def increase(x): return x+1\ndef keep(): pass',
      'from calc import (\n    keep as k,  # note\n)\n', 'from calc import (\n    increase,\n    keep as k,  # note\n)\n', 'increase'],
    ['app.ts', 'calc.ts', 'export const increase = x => x+1; export const keep = 0;',
      "import { keep as k } from './calc.js'; // note\n", "import { increase, keep as k } from './calc.js'; // note\n", 'increase'],
    ['app.jsx', 'calc.js', 'export function increase() {} export const keep = 0;',
      'import {\n  keep,\n} from "./calc";\n', 'import {\n  increase,\n  keep,\n} from "./calc";\n', 'increase'],
    ['main.go', 'calc/lib.go', 'package calc\nfunc Increase(x int) int { return x+1 }',
      'package main\nimport (\n\t"fmt" // note\n)\nfunc main(){ ', 'package main\nimport (\n\t"studio/calc"\n\t"fmt" // note\n)\nfunc main(){ ', 'calc.Increase'],
  ] as const) {
    for (const suggest of [false, true]) {
      const go = entry === 'main.go';
      const word = (go ? 'Increase' : 'increase').slice(0, suggest ? 4 : undefined);
      const end = suggest ? '' : go ? '(1) }' : '(1)';
      const text = start + word + end;
      const [plan] = importFix(entry, text, word, [[library, body]], suggest);
      assert.ok(plan, entry);
      assert.equal(editedSource(text, plan.edits), updated + replacement + end);
    }
  }
});

test('already imported names and namespaces use the active alias and reject shadowed bindings', () => {
  for (const [entry, library, body, start, replacement] of [
    ['app.py', 'calc.py', 'def increase(x): return x+1', 'import calc as ops\n', 'ops.increase'],
    ['app.py', 'calc.py', 'def increase(x): return x+1', 'from calc import increase as inc\n', 'inc'],
    ['app.tsx', 'calc.ts', 'export function increase() {}', 'import * as ops from "./calc";\n', 'ops.increase'],
    ['app.js', 'calc.js', 'export function increase() {}', 'import { increase as inc } from "./calc";\n', 'inc'],
    ['main.go', 'calc/lib.go', 'package calc\nfunc Increase(){}', 'package main\nimport ops "studio/calc"\nfunc main(){ ', 'ops.Increase'],
  ] as const) {
    const name = entry === 'main.go' ? 'Increase' : 'increase';
    for (const suggest of [false, true]) {
      const word = suggest ? name.slice(0, 4) : name;
      const end = entry === 'main.go' ? '() }' : '';
      const text = start + word + end;
      const [plan] = importFix(entry, text, word, [[library, body]], suggest);
      assert.ok(plan, start);
      assert.equal(plan.edits.length, 1);
      assert.equal(editedSource(text, plan.edits), start + replacement + end);
    }
  }
  assert.deepEqual(importFix('app.py', 'import calc as ops\ndef f(ops): return increase(1)', 'increase',
    [['calc.py', 'def increase(x): return x+1']]), []);
  assert.deepEqual(importFix('app.ts', 'import * as ops from "./calc";\nfunction f(ops) { return increase(1); }', 'increase',
    [['calc.ts', 'export function increase() {}']]), []);
  for (const alias of ['ops', '_', '.']) {
    assert.deepEqual(importFix('main.go', 'package main\nimport ' + alias + ' "studio/calc"\nfunc main(){ ops := 1; Increase() }',
      'Increase', [['calc/lib.go', 'package calc\nfunc Increase(){}']]), []);
  }
});

test('named default declarations and renamed runtime exports use the public name', () => {
  for (const [body, statement] of [
    ['export default function increase() {}', 'import increase from "./calc.js";'],
    ['function plus(){} export {plus as increase};', 'import { increase } from "./calc.js";'],
  ]) {
    const [plan] = importFix('main.js', 'increase()', 'increase', [['calc.js', body!]]);
    assert.equal(plan?.title, statement);
  }
  assert.deepEqual(importFix('main.ts', 'increase()', 'increase', [['calc.ts', 'export type { increase };']]), []);
  assert.deepEqual(importFix('main.js', 'plus()', 'plus', [['calc.js', 'function plus(){} export {plus as increase};']]), []);
});

test('auto-imports use the uniquely pinned package entry point and ignore other vendor files', () => {
  const sources: [string, string][] = [
    ['vendor/@lib/stats/1.0.0/index.js', 'export function increase() {}'],
    ['vendor/@lib/stats/2.0.0/index.js', 'export function increase() {}'],
    ['vendor/@lib/stats/2.0.0/private.js', 'export function increase() {}'],
  ];
  assert.deepEqual(importFix('app.ts', 'increase()', 'increase', sources), []);
  const lock: [string, string] = ['omi.lock.json', '{"packages":{"@lib/stats":"2.0.0"}}'];
  const plans = importFix('app.ts', 'increase()', 'increase', [lock, ...sources]);
  assert.deepEqual(plans.map(plan => plan.title), ['import { increase } from "@lib/stats";']);
  assert.deepEqual(importFix('app.ts', 'increase()', 'increase',
    [lock, ...sources, ['vendor/@lib/stats/2.0.0/index.ts', 'export function increase() {}']]), []);
  const text = 'import inc from "./calc";\nincrease()';
  const [alias] = importFix('app.js', text, 'increase', [['calc.js', 'export default function increase() {}']]);
  assert.equal(editedSource(text, alias!.edits), 'import inc from "./calc";\ninc()');
});

for (const [ext, library, body, name, existing, directive, aliasStart, replacement] of [
  ['c', 'calc.h', 'int increase(int x);', 'increase', '#include <stdio.h> // untouched\n', '#include "calc.h"',
    '#include "calc.h"\n#define inc increase\n', 'inc'],
  ['cpp', 'calc.hpp', 'namespace calc {\nint increase(int);\n}', 'increase', '#include <vector>\n', '#include "calc.hpp"',
    '#include "calc.hpp"\nnamespace ops = calc;\n', 'ops::increase'],
  ['java', 'lib/Calc.java', 'package lib;\npublic class Calc { public static int increase(int x){return x+1;} }', 'increase',
    'package app;\nimport java.util.List;\n', 'import static lib.Calc.increase;', 'package app;\nimport lib.Calc;\n', 'Calc.increase'],
  ['cs', 'Calc.cs', 'namespace Lib;\npublic static class Calc { public static int Increase(int x) => x+1; }', 'Increase',
    'global using System;\nusing System.IO;\n', 'using static Lib.Calc;', 'using Ops = Lib.Calc;\n', 'Ops.Increase'],
  ['rs', 'calc.rs', 'pub fn increase(x:i32) -> i32 {x+1}', 'increase', 'mod calc;\nuse std::fmt;\n', 'use calc::increase;',
    'mod calc;\nuse calc::{keep, increase as inc};\n', 'inc'],
  ['php', 'calc.php', '<?php\nnamespace Lib;\nfunction increase($x) {return $x+1;}', 'increase',
    "<?php\nnamespace App;\nrequire_once __DIR__ . '/base.php';\n", "require_once __DIR__ . '/calc.php';",
    "<?php\nrequire_once __DIR__ . '/calc.php';\nuse function Lib\\increase as inc;\n", 'inc'],
  ['sh', 'calc.sh', 'increase() { echo "$1"; }', 'increase', '#!/usr/bin/env bash\nsource "./base.sh"\n', 'source "./calc.sh"',
    'shopt -s expand_aliases\nsource "./calc.sh"\nalias inc=increase\n', 'inc'],
  ['ps1', 'calc.ps1', 'function Get-Increase { 42 }', 'Get-Increase', 'param([int]$x)\n. "$PSScriptRoot/base.ps1"\n',
    '. "$PSScriptRoot/calc.ps1"', '. "$PSScriptRoot/calc.ps1"\nSet-Alias -Name Get-Inc -Value Get-Increase\n', 'Get-Inc'],
  ['rb', 'calc.rb', 'def increase(x)\nx+1\nend', 'increase', "# frozen_string_literal: true\nrequire_relative 'base'\n",
    "require_relative 'calc.rb'", "require_relative 'calc'\nalias :inc :increase\n", 'inc'],
  ['jl', 'calc.jl', 'module Calc\nincrease(x) = x+1\nend', 'increase', 'include("base.jl")\n', 'include("calc.jl")',
    'include("calc.jl")\nimport .Calc as Ops\n', 'Ops.increase'],
  ['r', 'calc.r', 'increase <- function(x) x+1', 'increase', 'source("base.r")\n', 'source("calc.r")',
    'source("calc.r")\ninc <- increase\n', 'inc'],
  ['lua', 'calc.lua', 'local M = {}\nfunction M.increase(x) return x+1 end\nreturn M', 'increase',
    'local lib = require("./base.lua")\n', 'local increase = require("./calc.lua").increase',
    'local ops = require("./calc.lua")\n', 'ops.increase'],
  ['sql', 'schema.sql', 'CREATE TABLE increases(id INTEGER);', 'increases', '-- header\n-- omi:include ./base.sql\n',
    '-- omi:include ./schema.sql', '-- omi:include ./schema.sql\nSELECT * FROM increases AS i WHERE ', 'i'],
] as const) {
  test('leading import blocks and alias reuse in .' + ext, () => {
    const libs: [string, string][] = [[library, body]];
    for (const suggest of [false, true]) {
      const prefix = ext === 'sql' ? 'SELECT * FROM ' : '';
      const word = suggest ? name.slice(0, 5) : name;
      const source = existing + prefix + word;
      const add = importFix('main.' + ext, source, word, libs, suggest).find(plan => plan.title === (suggest ? name : directive));
      assert.ok(add, 'extend ' + ext);
      const qualified = ext === 'cpp' ? 'calc::' : ext === 'php' ? '\\Lib\\' : ext === 'jl' ? 'Calc.' : '';
      assert.equal(editedSource(source, add.edits), existing + directive + '\n' + prefix + qualified + name);
      const suffix = ext === 'sql' ? '.id > 1' : '';
      const withAlias = aliasStart + word + suffix;
      const [reuse] = importFix('main.' + ext, withAlias, word, libs, suggest);
      assert.ok(reuse, 'alias ' + ext);
      assert.equal(reuse.edits.length, 1);
      assert.equal(editedSource(withAlias, reuse.edits), aliasStart + replacement + suffix);
    }
  });
}

test('flat grouped imports retain their existing aliases, comments and indentation', () => {
  for (const [ext, lib, body, before, expected] of [
    ['rs', 'calc.rs', 'pub fn increase() {}', 'mod calc;\nuse calc::{\n    keep as k, // kept\n};\n',
      'mod calc;\nuse calc::{\n    increase,\n    keep as k, // kept\n};\n'],
    ['php', 'calc.php', '<?php namespace Lib; function increase() {}', "<?php\nrequire_once __DIR__ . '/calc.php';\nuse function Lib\\{keep as k};\n",
      "<?php\nrequire_once __DIR__ . '/calc.php';\nuse function Lib\\{increase, keep as k};\n"],
    ['jl', 'calc.jl', 'module Calc\nincrease(x) = x+1\nend', 'include("calc.jl")\nusing .Calc: keep as k\n',
      'include("calc.jl")\nusing .Calc: increase, keep as k\n'],
  ] as const) {
    for (const suggest of [true, false]) {
      const word = suggest ? 'incr' : 'increase';
      const suffix = ext === 'php' ? '(1);' : '(1)';
      const text = before + word + suffix;
      const [plan] = importFix('main.' + ext, text, word, [[lib, body]], suggest);
      assert.ok(plan, ext);
      assert.equal(editedSource(text, plan.edits), expected + 'increase' + suffix);
    }
  }
});

test('alias guards ignore shadowed and competing bindings, inactive Bash aliases and other SQL scopes', () => {
  const lua: [string, string][] = [['calc.lua', 'return { increase = 1 }']];
  for (const header of ['local ops = require("calc")\nlocal ops = 1',
    'local ops = require("calc")\nlocal ops = require("other")',
    'local a = require("calc")\nlocal b = require("calc")']) {
    assert.deepEqual(importFix('app.lua', header + '\nincrease', 'increase', lua), []);
  }
  assert.deepEqual(importFix('app.sh', 'source "./calc.sh"\nalias inc=increase\nincrease', 'increase',
    [['calc.sh', 'increase(){ true; }']]), []);
  for (const sql of ['SELECT * FROM increases AS i; SELECT increases.id FROM other',
    'SELECT * FROM increases a JOIN increases b ON increases.id=b.id',
    'SELECT * FROM increases AS a WHERE EXISTS (SELECT increases.id FROM other)',
    'SELECT * FROM increases WHERE increases.id=1', "SELECT 'increases.id' FROM increases AS i"]) {
    const from = sql.indexOf('increases.id');
    const { files } = project(['main.sql', sql]);
    assert.deepEqual(codeActions({ files, action: 'quick', from, to: from }), []);
  }
});

test('direct Lua fields and Rust module aliases reuse the original binding', () => {
  for (const [main, lib, body, start, replacement] of [
    ['main.lua', 'calc.lua', 'return { increase = 1 }', 'local inc=require("calc").increase\n', 'inc'],
    ['main.lua', 'calc.lua', 'return { increase = 1 }', 'local ops=require("calc")\nlocal inc=ops.increase\n', 'inc'],
    ['main.rs', 'calc.rs', 'pub fn increase() {}', 'mod calc;\nuse calc as ops;\n', 'ops::increase'],
  ] as const) {
    const source = start + 'increase';
    const [plan] = importFix(main, source, 'increase', [[lib, body]]);
    assert.ok(plan, start);
    assert.equal(editedSource(source, plan.edits), start + replacement);
  }
});

for (const [main, code, target, body, runtime] of [
  ['app.py', 'part = "calc"\nops = importlib.import_module(f"pkg.{part}")', 'pkg/calc.py', 'n = 1', '__import__(input())'],
  ...['js', 'ts', 'jsx', 'tsx'].map(ext => ['app.' + ext, 'const part = "calc"; const ops = await import(\x60./lib/\x24{part}\x60);',
    'lib/calc.' + ext, 'export const n = 1;', 'require(getPath());']),
  ['app.c', '#define HEADER "calc.h"\n#include HEADER\n', 'calc.h', 'int n;', '#include RUNTIME_HEADER\n'],
  ['app.cpp', '#define HEADER "lib/calc.hpp"\n#include HEADER\n', 'lib/calc.hpp', 'int n;', 'dlopen(path, 1);'],
  ['Main.java', 'class Main { void f() { Class.forName("pkg." + "Calc"); } }', 'src/Calc.java', 'package pkg; public class Calc {}', 'Class.forName(args[0]);'],
  ['Main.cs', 'const string part = "Calc";\nType.GetType("Lib." + part);', 'src/Calc.cs', 'namespace Lib; public class Calc {}', 'Assembly.Load(name);'],
  ['main.go', 'package main\nimport (\n ops "studio/calc"\n)\nfunc main(){}', 'calc/lib.go', 'package calc\nfunc Add(){}', 'plugin.Open(os.Getenv("MOD"))'],
  ['main.rs', 'include!(concat!("lib/", "calc.rs"));', 'lib/calc.rs', 'pub fn f() {}', 'include!(env!("FILE"));'],
  ['main.php', '<?php\n$part = "calc";\nrequire_once __DIR__ . "/" . $part . ".php";', 'calc.php', '<?php function f() {}', '<?php require_once getenv("LIB");'],
  ['app.rb', 'part = "calc"\nrequire_relative "lib/#{part}"', 'lib/calc.rb', 'n = 1', 'require_relative ENV["MOD"]'],
  ['app.jl', 'part = "calc.jl"\ninclude(joinpath(@__DIR__, "lib", part))', 'lib/calc.jl', 'n = 1', 'include(readline())'],
  ['app.sh', 'base="./lib"\nsource "$base/calc.sh"', 'lib/calc.sh', 'n=1', 'source "$RUNTIME"'],
  ['app.ps1', '$name = "calc.ps1"\n. (Join-Path $PSScriptRoot $name)', 'calc.ps1', '$n = 1', '. $env:MODULE'],
  ['app.lua', 'local part = "calc"\nlocal ops = require("./lib/" .. part)', 'lib/calc.lua', 'return {}', 'require(get_name())'],
  ['app.r', 'part <- "calc"\nsource(paste0(part, ".r"))', 'calc.r', 'n <- 1', 'source(readline())'],
  ['app.sql', "ATTACH DATABASE 'calc' || '.db' AS local;", 'calc.db', '', 'ATTACH DATABASE ? AS local;'],
] as [string, string, string, string, string][]) {
  test('computed project imports and runtime-only sites in ' + main, () => {
    const input = project([main, code], [target, body]);
    const reports = analyzeProject(input);
    const first = reports[0]!;
    assert.deepEqual(first.links, [1], JSON.stringify(first));
    const site = first.discoveries?.[0];
    assert.equal(site?.state, 'resolved', JSON.stringify(first));
    assert.deepEqual(site?.targets, [1]);
    assert.deepEqual(readProject(reports, input.files, false), reports);
    assert.ok(code.slice(site!.from, site!.to).length);
    const unknown = analyzeProject(project([main, runtime], [target, body]))[0]!;
    assert.deepEqual(unknown.links, []);
    assert.equal(unknown.discoveries?.[0]?.state, 'runtime', JSON.stringify(unknown));
  });
}

test('computed alternatives stay separate from confirmed links and respect package pins', () => {
  const input = project(['app.ts', 'const flag = env(); const m = import(flag ? "./a" : "./b");'],
    ['a.ts', ''], ['b.ts', '']);
  const reports = analyzeProject(input);
  const item = reports[0]!.discoveries![0]!;
  assert.equal(item.state, 'possible');
  assert.deepEqual(item.targets, [1, 2]);
  assert.deepEqual(reports[0]!.links, []);
  assert.ok(dependencyImpact(reports).incomplete);
  item.targets.push(5);
  assert.equal(readProject(reports, input.files, false), undefined);
  const pins = project(['app.js', 'const lib = "math"; require(lib);'],
    ['omi.lock.json', '{"packages":{"math":"2.0.0"}}'], ['vendor/math/1.0.0/index.js', ''], ['vendor/math/2.0.0/index.js', '']);
  assert.deepEqual(analyzeProject(pins)[0]!.links, [3, 1]);
});

test('computed imports ignore comments, JSX text, regex and shadowed or reassigned paths', () => {
  const input = project(['main.tsx', 'const a = /require(foo)/; const b = <div>import(foo)</div>; // import(foo)\nconst c = "require(foo)";']);
  assert.equal(analyzeProject(input)[0]!.discoveries, undefined);
  for (const [file, code] of [
    ['main.py', 'lib = "calc"\nlib = input()\n__import__(lib)'],
    ['main.py', 'lib = "calc"\ndef f(lib): return __import__(lib)'],
    ['main.py', 'lib = "calc"\nlib += input()\n__import__(lib)'],
    ['main.py', 'if flag:\n    lib = "calc"\n__import__(lib)'],
    ['main.js', 'const lib = "./calc"; function f(lib){ return import(lib); }'],
    ['main.lua', 'local name="calc"\nname = next()\nrequire(name)'],
  ] as const) {
    const report = analyzeProject(project([file, code], ['calc.' + file.split('.')[1], '']))[0]!;
    assert.deepEqual(report.links, []);
    assert.equal(report.discoveries?.[0]?.state, 'runtime');
  }
  const rust = project(['lib.rs', '#[path = "real.rs"]\nmod calc;'], ['real.rs', ''], ['calc.rs', '']);
  assert.deepEqual(analyzeProject(rust)[0]!.links, [1]);
});

test('computed imports retain their budget after literal require calls and read typed constants', () => {
  const input = project(['app.ts', 'require("./util");\n'.repeat(70) + 'const name: string = "./calc";\nimport(name);'],
    ['util.ts', ''], ['calc.ts', '']);
  const report = analyzeProject(input)[0]!;
  assert.equal(report.truncated, false);
  assert.deepEqual(report.links, [1, 2]);
  assert.equal(report.discoveries?.length, 1);
});

test('computed path fragments expose bounded choices without inventing a dependency', () => {
  const input = project(['main.js', 'const m = import(\x60./plugins/\x24{lang}.js\x60);'],
    ['plugins/en.js', ''], ['plugins/hu.js', ''], ['plugins/sub/fr.js', ''], ['other.js', '']);
  const report = analyzeProject(input)[0]!;
  assert.deepEqual(report.links, []);
  assert.equal(report.discoveries![0]!.state, 'possible');
  assert.deepEqual(report.discoveries![0]!.targets, [1, 2]);
  const missing = project(['lib/a.lua', 'local x = require("../../" .. "secret")'], ['secret.lua', '']);
  assert.equal(analyzeProject(missing)[0]!.discoveries![0]!.state, 'unmatched');
  const many = analyzeProject(project(['app.js', 'import(unknown);\n'.repeat(80)]))[0]!;
  assert.equal(many.truncated, true);
  assert.equal(many.discoveries?.length, 64);
});

test('computed imports reuse direct module bindings, avoid duplicate loads and block unsafe renames', () => {
  for (const [main, lib, body, start] of [
    ['main.js', 'calc.js', 'export function increase() {}', 'const ops = await import("./" + "calc");\n'],
    ['main.ts', 'calc.ts', 'export function increase() {}', 'const lib = "./calc";\nconst ops = require(lib);\n'],
    ['main.py', 'calc.py', 'def increase(): pass', 'part = "calc"\nops = importlib.import_module(part)\n'],
    ['main.lua', 'calc.lua', 'return { increase = 1 }', 'local part = "calc"\nlocal ops = require("./" .. part)\n'],
  ] as const) {
    for (const suggest of [false, true]) {
      const word = suggest ? 'incr' : 'increase';
      const source = start + word;
      const [plan] = importFix(main, source, word, [[lib, body]], suggest);
      assert.ok(plan, main);
      assert.equal(editedSource(source, plan.edits), start + 'ops.increase');
    }
  }
  assert.deepEqual(importFix('main.r', 'source(paste0("calc",".r"))\nincrease', 'increase',
    [['calc.r', 'increase <- function(x) x+1']]), []);
  const cycle = project(['app.js', 'import("./" + "calc")'], ['calc.js', 'import "./app.js"']);
  const reports = analyzeProject(cycle);
  assert.equal(reports[0]!.issues[0]?.rule, 'cycle');
  assert.deepEqual(repairOptions(cycle.files, reports)(reports[0]!.issues[0]!), []);
  assert.ok(readProject(reports, cycle.files, false));
  assert.equal(planRename(project(['new.js', ''], ['app.js', 'import("./" + "calc")']).files, 'calc.js'), 'unsupported');
});

test('complex import groups resolve all local declarations without fetching external libraries', () => {
  for (const [file, code, a, b, body] of [
    ['Main.java', 'package app; import lib.*;', 'One.java', 'Two.java', 'package lib;'],
    ['Main.cs', 'using Lib;', 'One.cs', 'Two.cs', 'namespace Lib;'],
    ['main.go', 'package main\nimport "studio/lib"', 'lib/one.go', 'lib/two.go', 'package lib'],
  ] as const) {
    const report = analyzeProject(project([file, code], [a, body], [b, body]))[0]!;
    assert.deepEqual(report.links, [1, 2]);
  }
});

function webQuery(first: [string, string], ...rest: [string, string][]) {
  const parts = first[1].split('|');
  assert.equal(parts.length, 2, 'Expected exactly one cursor marker in the active web fixture');
  const position = parts[0].length;
  const { files } = project([first[0], parts.join('')], ...rest);
  const request = { files, position, mode: 'complete' } as const;
  const result = readWebOptions(webSymbols(request), request);
  const lookup = (mode: 'definition' | 'references') => {
    const data = readSymbols(webSymbols({ ...request, mode }), { ...request, mode });
    assert.ok(data && 'hits' in data);
    return data.hits.map(({ index, from, to }) => [files[index]!.name, files[index]!.source.slice(from, to)]);
  };
  return { request, result, labels: result?.options.map(opt => opt.label), lookup };
}

test('web project resolves linked classes through cyclic CSS imports and replaces only the active token', () => {
  const html = '<link href="../css/app.css?v=1" rel="alternate stylesheet">📚<p class="a cí|old címke b"></p>';
  const linked: [string, string][] = [
    ['css/app.css', '@import url(base.css); .címke {}'],
    ['css/base.css', '@import "app.css"; /* .címhiba {} */ .cím-elem, .cím-elem {}'],
    ['other.css', '.címhiba {}'], ['other.html', '<link rel=stylesheet href="css/base.css"><style>.címhiba {}</style>'],
  ];
  const q = webQuery(['pages/index.html', html], ...linked);
  assert.deepEqual(q.result, { from: html.indexOf('cí|'), to: html.indexOf('cí|') + 5, options: [{ label: 'cím-elem', index: 2 }] });
  const done = webQuery(['pages/index.html', html.replace('cí|old', 'cím-|elem')], ...linked);
  assert.deepEqual(done.lookup('definition'), [['css/base.css', 'cím-elem'], ['css/base.css', 'cím-elem']]);
  assert.deepEqual(webQuery(['a.html', '<style>.one {} .two {}</style><b class="one |"></b>']).labels, ['two']);
  assert.deepEqual(webQuery(['a.html', '<style>.one {}</style><b class="o|']).labels, ['one']);
});

test('web project finds HTML classes and IDs from CSS and distinguishes color literals and comments', () => {
  const pages: [string, string][] = [
    ['main.html', '<link rel=stylesheet href=style.css><b class="top name" id="title"></b>'],
    ['unlinked.html', '<p id="tip" class="tip"></p>'],
  ];
  const css = (text: string) => webQuery(['style.css', text], ...pages);
  assert.deepEqual(css('.|').labels, ['top', 'name']);
  assert.deepEqual(css('#t| {}').labels, ['title']);
  assert.deepEqual(css('#title| {}').lookup('definition'), [['main.html', 'title']]);
  assert.deepEqual(css('body| {}').lookup('definition'), []);
  assert.deepEqual(css('|.top {}').lookup('references'), [['main.html', 'top']]);
  for (const body of ['/* .| */', 'b { color: #| }', 'b { color: #fff| }', 'b { content: ".top|" }']) {
    assert.equal(css(body).result, undefined);
  }
});

test('web project completes custom properties across embedded declarations, style blocks and linked sheets', () => {
  const html = '<style>@import "vars.css"; .a { --ink: blue; }</style><i style="color: var(--i|)"></i>';
  const q = webQuery(['index.html', html], ['vars.css', ':root { --ice: #fff; }']);
  assert.deepEqual(q.labels, ['--ink', '--ice']);
  assert.deepEqual(analyzeProject({ files: q.request.files, typed: false, js: false })[0]!.links, [1]);
  assert.deepEqual(webQuery(['theme.css', '@import "base.css"; a { color: var(--ink|, #aaa) }'],
    ['base.css', ':root { --ink: blue; }']).lookup('definition'), [['base.css', '--ink']]);
  assert.deepEqual(webQuery(['index.html', '<style>.a {color:var(--|)}</style><i style="--ink:red"></i>']).labels, ['--ink']);
});

test('web project completes local fragment, label and ARIA references without guessing from script text', () => {
  const head = '<input id="field"><p id="first"></p><script>const text = \'<p id="fake">\'</script>';
  for (const attr of ['<a href="#f|">', '<label for="f|">', '<div aria-controls="f|">']) {
    assert.deepEqual(webQuery(['a.html', head + attr]).labels, ['field', 'first']);
  }
  assert.deepEqual(webQuery(['a.html', head + '<div aria-labelledby="first f|">']).labels, ['field']);
  assert.equal(webQuery(['a.html', head + '<!-- <p class="a|"> -->']).result, undefined);
  assert.deepEqual(webQuery(['a.html', head + '<style>#field {} #final {}</style><b id="fi|">']).labels, ['final']);
});

test('web project offers unambiguous relative files and preserves query strings and fragments', () => {
  const rest: [string, string][] = [['dir/main.js', ''], ['dir/app.css', ''], ['other.html', ''],
    ['dir/dup.css', ''], ['dir/dup.css', ''], ['vendor/test.css', '']];
  const page = (html: string) => webQuery(['dir/main.html', html], ...rest);
  assert.deepEqual(page('<script src="./m|?q=1"></script>').labels, ['./main.js']);
  assert.deepEqual(page('<a href="../|#anchor">').labels, ['../other.html']);
  assert.deepEqual(page('<link rel=stylesheet href="|">').labels, ['app.css']);
  assert.deepEqual(page('<link rel=stylesheet href="app.css|?q=1">').lookup('definition'), [['dir/app.css', '']]);
  assert.equal(page('<link rel=stylesheet href="https://invalid/a|">').result, undefined);
  assert.deepEqual(webQuery(['dir/main.css', '@import "a|'], ...rest).labels, ['app.css']);
  assert.deepEqual(webQuery(['dir/main.css', '@import url(a|);'], ...rest).labels, ['app.css']);
});

test('web project rejects out of bounds ranges, invalid suggestions and oversized active files', () => {
  const { request, result } = webQuery(['a.html', '<style>.note {}</style><p class="n|">']);
  assert.ok(result);
  for (const change of [{ from: -1 }, { to: 999 }, { from: 0 }, { options: [{ label: 'a"', index: 0 }] },
    { options: [{ label: 'note', index: 12 }] }]) assert.equal(readWebOptions({ ...result, ...change }, request), undefined);
  assert.equal(webSymbols({ ...request, position: -1 }), undefined);
  assert.equal(webQuery(['a.html', '<p class="n|">' + 'x'.repeat(checkLimit)]).result, undefined);
});

test('LaTeX completion and navigation cover references, BibTeX, macros and files', () => {
  const query = (source: string, mode: 'complete' | 'definition' | 'references' = 'complete') => {
    const position = source.indexOf('|');
    const { files } = project(['main.tex', source.split('|').join('')],
      ['part.tex', '% \\label{sec:hidden}\n\\section{Test}\\label{sec:abc}\n\\newcommand{\\myName}{Joe}'],
      ['refs.bib', '@article{Kiss:2026, title={A}}']);
    const request = { mode, files, position };
    const value = latexSymbols(request);
    if (mode === 'complete') return readWebOptions(value, request)?.options.map(item => item.label);
    return value && 'hits' in value ? value.hits.map(hit => [hit.index, files[hit.index]!.source.slice(hit.from, hit.to)]) : [];
  };
  assert.deepEqual(query('\\ref{sec:|}'), ['sec:abc']);
  assert.deepEqual(query('\\cite[p. 2]{author,Ki|}'), ['Kiss:2026']);
  assert.deepEqual(query('\\myN|'), ['myName']);
  assert.deepEqual(query('\\NewDocumentCommand{\\writer}{m}{#1} \\writ|er{X}', 'definition'), [[0, 'writer']]);
  assert.deepEqual(query('\\newtheorem{claim}{Claim} \\begin{cl|aim}', 'definition'), [[0, 'claim']]);
  assert.deepEqual(query('\\input{pa|}'), ['part.tex']);
  assert.deepEqual(query('\\ref{sec:a|bc}', 'definition'), [[1, 'sec:abc']]);
  assert.deepEqual(query('\\label{new|} \\eqref{new}', 'references'), [[0, 'new']]);
  assert.deepEqual(query('\\cite{Kiss:2|026}', 'definition'), [[2, 'Kiss:2026']]);
  assert.equal(query('% \\ref{sec:|}'), undefined);
  assert.deepEqual(latexIssues('\\verb|{{| % }\n\\begin{verbatim}{\\end{verbatim}\\%\\{'), []);
  assert.ok(latexIssues('\\begin{equation}x\\end{align}').length);
});

test('API browser inspection uses actual TypeScript and Python services for dependencies and signatures',async()=>{
  const {inspectApi}=await import('../src/components/code/apiInspection.ts');
  const {signal}=new AbortController();
  for(const [language,main,lib,ext] of [
    ['typescript',"import {add} from './lib';\nconst result = add(1)",'export function add(x: number): number { return x }','ts'],
    ['python','from lib import add\nresult = add(1)','def add(x: int) -> int:\n    return x','py'],
  ] as const) {
    const files=[{name:'main.'+ext,id:'a',language,source:main},{name:'lib.'+ext,id:'b',language,source:lib}];
    let disposed=false;
    const session={symbols:async request=>language==='python'?pythonSymbols(request):typeCheck.symbols(request),dispose:()=>{disposed=true;}};
    const lines=await inspectApi(files,'editor',[main.lastIndexOf('add')+1],signal,undefined,session);
    assert.ok(disposed);
    assert.ok(lines.some(line=>line.includes('lib.'+ext+':1:')),lines.join('\n'));
    assert.match(lines.join('\n'),/signature .*add/);
  }
});
