import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guest } from '../guest.mjs';
import { examples } from './examples.mjs';
import { extensions } from './languages.mjs';

async function query(language, pairs, position, action = 'inspect') {
  const root = mkdtempSync(join(tmpdir(), 'omi-project-'));
  try {
    const files = pairs.map(([name, source]) => ({ name, source }));
    return await guest({ language, files, action, position }, root);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('every project server has a real stdio example and is advertised to the editor', async () => {
  const probe = await guest({ action: 'probe' });
  assert.deepEqual(Object.keys(examples).sort(), Object.keys(extensions).sort());
  for (const id of Object.keys(extensions)) assert.ok(probe.servers.includes(id));
});

for (const [language, [ext, source, library, name, invalid]] of Object.entries(examples)) {
  test(language + ' resolves selected declarations, completes a prefix and reports invalid syntax', async () => {
    const files = [['main.' + ext, source], ['ignored.txt', library], ['lib/Árvíz #1.' + ext, library]];
    const position = source.indexOf(name) + 2;
    const info = await query(language, files, position);
    assert.deepEqual(info.diagnostics, []);
    assert.deepEqual(info.definitions, [{ index: 2, position: { line: 0, character: library.indexOf(name) } }]);
    assert.ok(info.hover.includes(name), info.hover);
    const completion = await query(language, files, position, 'complete');
    assert.ok(completion.items.some(item => item.insert === name), JSON.stringify(completion));
    const broken = await query(language, [['main.' + ext, invalid]], 1);
    assert.ok(broken.diagnostics.length, JSON.stringify(broken));
  });
}

test('UTF-16 positions survive emoji, CRLF and non-ASCII paths, and declarations in comments are ignored', async () => {
  const main = 'class Main { String s = "😀"; int n = Calc.total(1); }';
  const decl = '  /* 😀 */ static int total(int value) { return value; }';
  const info = await query('java', [['Main.java', main], ['árvíz/Calc.java', 'class Calc {\r\n' + decl + '\r\n}'],
    ['Other.java', 'class Other { static int total(int y) { return y; } }'],
    ['Ghost.java', '// class Calc { static int total() { return 0; } }']], main.indexOf('total') + 1);
  assert.deepEqual(info.definitions, [{ index: 1, position: { line: 1, character: decl.indexOf('total') } }]);
  assert.match(info.hover, /total\(int value\)/);
});

test('local variables do not leak across functions or sibling documents', async () => {
  const source = 'value = 1\ndef first():\n    value = 2\n    return value\ndef second():\n    return value';
  const files = [['main.py', source], ['other.py', 'def helper():\n    value = 3']];
  const local = await query('python', files, source.indexOf('return value') + 9);
  assert.deepEqual(local.definitions, [{ index: 0, position: { line: 2, character: 4 } }]);
  const global = await query('python', files, source.lastIndexOf('value') + 1);
  assert.deepEqual(global.definitions, [{ index: 0, position: { line: 0, character: 0 } }]);
});

test('ambiguous declarations yield multiple links, without picking one by file order', async () => {
  const info = await query('ruby', [['main.rb', 'total(1)'], ['one.rb', 'def total(a)\n a\nend'],
    ['two.rb', 'def total(b)\n b\nend'], ['notes.rb', '# def total(c)\n"def total(d)"']], 2);
  assert.deepEqual(info.definitions.map(d => d.index), [1, 2]);
  assert.equal(info.hover, 'def total(a)\ndef total(b)');
});

test('PowerShell and SQL use case-insensitive lookups and preserve the declared spelling', async () => {
  const commands = [['main.ps1', 'get-to'], ['Tools.psm1', 'function Get-Total { 42 }']];
  const result = await query('powershell', commands, 6, 'complete');
  assert.equal(result.items[0].insert, 'Get-Total');
  const sql = await query('sql', [['main.sql', 'SELECT marks.total FROM marks;'],
    ['schema.sql', 'CREATE TABLE Others (Total INT); CREATE TABLE Marks (Total INT);']], 15);
  assert.equal(sql.definitions.length, 1);
  assert.equal(sql.definitions[0].position.character, 53);
});

test('valid Julia short functions and Ruby predicate methods retain their suffixes', async () => {
  const cases = [
    ['julia', 'jl', 'update!(x)', 'update!(x) = x+1', 'update!'],
    ['ruby', 'rb', 'done?(x)', 'def done?(x)\n x\nend', 'done?'],
  ];
  for (const [id, ext, source, body, name] of cases) {
    const result = await query(id, [['main.' + ext, source], ['lib.' + ext, body]], 2, 'complete');
    assert.ok(result.items.some(item => item.insert === name));
  }
});

test('unselected files and words inside strings do not supply definitions', async () => {
  const source = 'print("total")\nprint(other())';
  const files = [['main.py', source], ['calc.py', 'def total():\n    return 42']];
  for (const name of ['total', 'other']) {
    const info = await query('python', files, source.indexOf(name) + 2);
    assert.deepEqual(info.definitions, []);
    assert.equal(info.hover, '');
  }
});

test('long lists are capped after prefix filtering', async () => {
  const library = Array.from({ length: 150 }, (_, i) => 'function total' + i + '() return 0 end').join('\n');
  const files = [['main.lua', 'total149()'], ['calc.lua', library]];
  assert.equal((await query('lua', files, 3, 'complete')).items.length, 128);
  assert.equal((await query('lua', files, 8, 'complete')).items[0].insert, 'total149');
});
