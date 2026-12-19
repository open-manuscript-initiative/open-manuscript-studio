import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze } from '../src/components/code/checks/analyze.ts';
import { checkLimit, issueLimit, readReport, severity, supportsSyntax, syntaxLanguages, type SyntaxLanguage } from '../src/components/code/checks/protocol.ts';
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
