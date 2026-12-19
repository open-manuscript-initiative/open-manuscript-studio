import assert from 'node:assert/strict';
import test from 'node:test';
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
  lua: ['print(12)', 'if a then print(1)'],
  sql: ['SELECT 1; SELECT 2;', 'SELECT FROM t'],
  python: ['def f():\n    return 42', 'if x\n    pass'],
  cpp: ['int main() { return 0; }', 'int n = ;'],
  go: ['package main\nfunc main(){println(42)}', 'func main( {'],
  xml: ['<a></a>', '<a>'],
  yaml: ['key: [one, two]', 'key: [one, two'],
  html: ['<div></div>', '<div></span>'],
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
  assert.equal(supportsSyntax('r'), false);
  assert.deepEqual(analyze({ language: 'r', source: '<<<<<<< branch\nx <- "\u202e"\n>>>>>>> main' }).issues.map(i => i.rule),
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
