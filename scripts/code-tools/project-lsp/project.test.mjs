import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guest } from '../guest.mjs';
import { observationExamples, examples, semanticExamples, packageExamples, pinnedSources } from './examples.mjs';
import { extensions } from './languages.mjs';

async function query(language, pairs, position, action = 'inspect', completion = false) {
  const root = mkdtempSync(join(tmpdir(), 'omi-project-'));
  try {
    const files = pairs.map(([name, source]) => ({ name, source }));
    return await guest({ language, files, action, position, completion }, root);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('every project server has a real stdio example and is advertised to the editor', async () => {
  const probe = await guest({ action: 'probe' });
  assert.deepEqual(Object.keys(examples).sort(), Object.keys(extensions).sort());
  assert.deepEqual(probe.typeServers.sort(), Object.keys(extensions).sort());
  for (const id of Object.keys(extensions)) assert.ok(probe.servers.includes(id));
});

for (const [language, [ext, source, library, name, invalid]] of Object.entries(examples)) {
  test(language + ' resolves selected declarations, completes a prefix and reports invalid syntax', async () => {
    const files = [['main.' + ext, source], ['ignored.txt', library], [language === 'python' ? 'calc.py' : 'lib/Árvíz #1.' + ext, library]];
    const position = source.indexOf(name) + 2;
    const info = await query(language, files, position);
    assert.deepEqual(info.diagnostics, []);
    assert.deepEqual(info.definitions, [{ index: 2, position: { line: 0, character: library.indexOf(name) } }]);
    assert.ok(info.hover.includes(name), info.hover);
    const engine = { java: 'javac', csharp: 'Roslyn', python: 'Pyright' }[language];
    if (engine) assert.ok(info.hover.startsWith(engine + ' · '), info.hover);
    if (language === 'lua') assert.match(info.hover, /inferred number/);
    if (language === 'sql') assert.match(info.hover, /declared INTEGER/);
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
  assert.equal(info.hover, 'def total(a) · inferred Integer\ndef total(b) · inferred Integer');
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

const dynamic = [
  ['php', 'php', '<?php $c = new Calc(); $result = $c->score(1); echo $result;',
    '<?php class Calc { public function score(int $x): float { return 1.0; } }', 'float'],
  ['ruby', 'rb', 'c = Calc.new\nresult = c.double(2)\nputs result',
    'class Base\n def double(n)\n  n+n\n end\nend\nclass Calc < Base\nend', 'Integer'],
  ['powershell', 'ps1', '$result = Get-Total 3\nWrite-Output $result',
    'function Get-Total([int]$value) { return $value + 1 }', 'int'],
  ['julia', 'jl', 'result = half(4)\nprintln(result)', 'half(x::Int)::Float64 = x/2', 'Float64'],
  ['r', 'R', 'result <- total(1,2)\nprint(result)', 'total <- function(x,y) { z <- x+y; return(z) }', 'numeric'],
  ['lua', 'lua', 'local result = twice(21)\nprint(result)', 'function twice(x) return x+x end', 'number'],
  ['sql', 'sql', 'SELECT s.result FROM scores AS s;',
    'CREATE TABLE names(result TEXT); CREATE TABLE scores(result INTEGER);', 'INTEGER'],
];
for (const [id, ext, source, library, expected] of dynamic) {
  test(id + ' resolves a cross-file type and includes it in completion details', async () => {
    const files = [['main.' + ext, source], ['calc.' + ext, library]];
    const position = source.lastIndexOf('result') + 2;
    const info = await query(id, files, position);
    assert.ok(info.hover.endsWith(' ' + expected), info.hover);
    const completion = await query(id, files, position, 'complete');
    assert.ok(completion.items.some(i => i.label.endsWith('result') && i.detail.endsWith(' ' + expected)), JSON.stringify(completion));
  });
}

test('propagate record fields, different return branches and call-specific arguments', async () => {
  for (const [id, ext, source, expected] of [
    ['lua', 'lua', 'local item={score=42, name="ab"}\nlocal result=item.name', 'string'],
    ['r', 'R', 'df <- data.frame(score=1, category="a")\nresult <- df$category', 'character'],
    ['julia', 'jl', 'struct Point\n score::Int\nend\np = Point(1)\nresult=p.score', 'Int'],
    ['php', 'php', '<?php class Calc { public string $name; } $c = new Calc(); $result = $c->name;', 'string'],
    ['lua', 'lua', 'function choose(x) if x then return "ok" else return 2 end end\nlocal result=choose(flag)', 'number | string'],
    ['ruby', 'rb', 'def identity(x)\n x\nend\na=identity(42)\nresult=identity("test")', 'String'],
    ['powershell', 'ps1', '[int]$result=4\nWrite-Output $result', 'int'],
  ]) {
    const info = await query(id, [['main.' + ext, source]], source.lastIndexOf('result') + 1);
    assert.ok(info.hover.endsWith(' ' + expected), id + ' ' + info.hover);
  }
});

test('member completion follows the receiver instead of mixing classes with similarly named methods', async () => {
  const source = 'c=Calc.new\nc.sc';
  const files = [['main.rb', source], ['lib.rb',
    'class Calc\n def score\n  42\n end\nend\nclass Other\n def scale\n  "bad"\n end\nend']];
  const result = await query('ruby', files, source.length, 'complete');
  assert.deepEqual(result.items.map(item => item.label), ['score']);
  assert.match(result.items[0].detail, /Integer/);
});

test('recursion and unsupported dynamic calls remain unknown without evaluating code', async () => {
  for (const source of ['function recur(x) return recur(x) end\nlocal result=recur(1)',
    'local result = load("return 42")()']) {
    const info = await query('lua', [['main.lua', source]], source.lastIndexOf('result') + 1);
    assert.ok(info.hover.endsWith('· ?'), info.hover);
  }
});

test('Pyright follows real imports, uses generics and flags a wrong argument', async () => {
  const source = 'from calc import get\nresult = get([1, 2])\nwrong: str = result\nprint(result)';
  const files = [['main.py', source], ['calc.py', 'def get[T](values: list[T]) -> T:\n    return values[0]'],
    ['pyrightconfig.json', '{"typeCheckingMode":"off"}']];
  const info = await query('python', files, source.lastIndexOf('result') + 2);
  assert.match(info.hover, /Pyright.*result: int/);
  assert.ok(info.diagnostics.some(d => d.position.line === 2), JSON.stringify(info));
});

for (const [id, ext, engine, code, error, member] of [
  ['java', 'java', 'javac', 'class Main { void test(){ var values=java.util.List.of("x"); var result=values.get(0); String bad=1; result.sub; } }',
    'compiler.err.prob.found.req', 'substring'],
  ['csharp', 'cs', 'Roslyn', 'class Main { void Test(){ var values=new [] {"x"}; var result=values[0]; string bad=1; result.Sub; } }',
    'CS0029', 'Substring'],
]) {
  test(engine + ' infers element types, reports assignment errors and completes members', async () => {
    const files = [['Main.' + ext, code]];
    const info = await query(id, files, code.indexOf('result') + 1);
    assert.ok(info.hover.includes(engine) && /string/i.test(info.hover), JSON.stringify(info));
    assert.ok(info.diagnostics.some(d => d.message.includes(error)), JSON.stringify(info));
    const completion = await query(id, files, code.lastIndexOf('result') + 10, 'complete');
    assert.ok(completion.items.some(i => i.label === member), JSON.stringify(completion));
  });
}

test('overload resolution narrows the target in a selected sibling', async () => {
  for (const [id, ext, main, lib, type] of [
    ['java', 'java', 'class Main { String s=Calc.pick(1); }', 'class Calc {\n static int pick(String s){ return 0; }\n static String pick(int n){return "one";}\n}', 'java.lang.String'],
    ['csharp', 'cs', 'class Main { string s=Calc.pick(1); }', 'class Calc {\n public static int pick(string s) => 0;\n public static string pick(int n) => "one";\n}', 'string'],
  ]) {
    const info = await query(id, [['Main.' + ext, main], ['Calc.' + ext, lib]], main.indexOf('pick') + 1);
    assert.ok(info.hover.includes(type), JSON.stringify(info));
    assert.deepEqual(info.definitions, [{ index: 1, position: { line: 2, character: lib.split('\n')[2].indexOf('pick') } }]);
  }
});

test('hover on a call follows the argument type and Julia method dispatch', async () => {
  const lua = 'local value = "text"\nprint(identity(value))';
  const identity = await query('lua', [['main.lua', lua], ['lib.lua', 'function identity(x) return x end']], lua.indexOf('identity') + 1);
  assert.match(identity.hover, /inferred string/);
  const julia = await query('julia', [['main.jl', 'pick(1)'], ['calc.jl', 'pick(x::String) = 2\npick(x::Int) = "text"']], 1);
  assert.match(julia.hover, /inferred String/);
  assert.deepEqual(julia.definitions, [{ index: 1, position: { line: 1, character: 0 } }]);
});

test('a known receiver without members never borrows a different class method', async () => {
  const source = 'class Empty\nend\nclass Other\n def score\n 42\n end\nend\nc=Empty.new\nc.sc';
  assert.deepEqual((await query('ruby', [['main.rb', source]], source.length, 'complete')).items, []);
});

for (const [id, ext, source, lib, type, warning] of semanticExamples) {
  test(id + ' combines cross-file inference with active document semantic diagnostics', async () => {
    const files = [['main.' + ext, source], ['calc.' + ext, lib]];
    const position = source.lastIndexOf('result') + 2;
    const info = await query(id, files, position);
    assert.ok(info.hover.endsWith('inferred ' + type), info.hover);
    const completion = await query(id, files, position, 'complete');
    assert.ok(completion.items.some(i => i.label.endsWith('result') && i.detail.endsWith(' ' + type)), JSON.stringify(completion));
    assert.deepEqual(info.diagnostics.map(d => [d.position.line, d.severity, d.message.includes(warning)]),
      [[source.split('\n').length - 1, 2, true]], JSON.stringify(info));
  });
}

test('type guards refine a value within the tested branch in each language', async () => {
  for (const [id, ext, source, type] of [
    ['php', 'php', '<?php function test($x) { if (is_int($x)) { $result=$x+1; } }', 'int'],
    ['ruby', 'rb', 'def f(x)\n if x.is_a?(String)\n result=x.upcase\n end\nend', 'String'],
    ['r', 'R', 'f <- function(x) { if(is.character(x)) { result <- x } }', 'character'],
    ['lua', 'lua', 'function f(x) if type(x) == "string" then local result=x end end', 'string'],
    ['julia', 'jl', 'function f(x)\n if x isa Float64\n result=x\n end\nend', 'Float64'],
    ['powershell', 'ps1', 'function Read-Value($x) { if ($x -is [string]) { $result=$x } }', 'string'],
  ]) {
    const info = await query(id, [['main.' + ext, source]], source.indexOf('result') + 2);
    assert.ok(info.hover.endsWith('inferred ' + type), id + ' ' + info.hover);
  }
});

test('guard facts expire on reassignment and outside a branch, alternative writes join', async () => {
  for (const [source, expected] of [
    ['function f(x) if type(x) == "string" then x=42 local result=x end end', 'number'],
    ['function f(x) if type(x) == "string" then print(x) end local result=x end', '?'],
    ['local x=1\nif flag then x=2 else x="ok" end\nlocal result=x', 'number | string'],
  ]) {
    const info = await query('lua', [['main.lua', source]], source.indexOf('result') + 1);
    assert.ok(info.hover.endsWith(' ' + expected), info.hover);
  }
});

test('nested fields, element access, callbacks, promotions and defaults have concrete types', async () => {
  for (const [id, ext, source, expected] of [
    ['php', 'php', '<?php $data=["key"=>1,"note"=>"a"]; $result=$data["key"];', 'int'],
    ['php', 'php', '<?php class C { public function __construct(public int $score) {} } $c=new C(1); $result=$c->score;', 'int'],
    ['php', 'php', '<?php $f=fn($n)=>$n*2; $result=$f(3);', 'int'],
    ['ruby', 'rb', 'x=[1,2].map { |i| i.to_s }\nresult=x.first', 'String'],
    ['ruby', 'rb', 'v={name:"x", n:1}\nresult=v[:name]', 'String'],
    ['ruby', 'rb', 'class Box\n def initialize(n)\n @name=n\n end\nend\nb=Box.new(2)\nresult=b.name', '?'],
    ['powershell', 'ps1', '$item=[PSCustomObject]@{Name="item";Score=3}\n$result=$item.Name.ToUpper()', 'string'],
    ['powershell', 'ps1', '$v=@(1,2,3)\n$result=$v[0]', 'int'],
    ['julia', 'jl', 'struct Box{T}\n value::T\nend\nb=Box(1)\nresult=b.value', 'Int64'],
    ['julia', 'jl', 'id(x::T) where T = x\nresult=id("text")', 'String'],
    ['r', 'R', 'f <- function(x, label="ok") label\nresult <- f(1)', 'character'],
    ['r', 'R', 'f <- function(x, label="ok") label\nresult <- f(label=3L,x=4)', 'integer'],
    ['r', 'R', 'result <- c(1L, 3.2, "text")', 'character'],
    ['lua', 'lua', 'local r={user={name="a"}, tags={1,2}}\nlocal result=r.user.name', 'string'],
    ['lua', 'lua', 'local r={user={name="a"}, tags={1,2}}\nlocal result=r["tags"][1]', 'number'],
    ['lua', 'lua', 'local f=function(x) return x+1 end\nlocal result=f(2)', 'number'],
  ]) {
    const info = await query(id, [['main.' + ext, source]], source.indexOf('result') + 1);
    assert.ok(info.hover.endsWith(' ' + expected), source + ' ' + info.hover);
    assert.deepEqual(info.diagnostics, []);
  }
});

test('SQL projections preserve source locations and separate aliases across statements', async () => {
  const view = 'CREATE VIEW totals AS SELECT s.score+1 AS result FROM scores s;';
  const source = 'SELECT r.result FROM totals r; SELECT r.result FROM labels r;';
  const files = [['main.sql', source], ['view.sql', view], ['schema.sql', 'CREATE TABLE scores(score INTEGER); CREATE TABLE labels(result TEXT);']];
  const info = await query('sql', files, source.indexOf('result') + 2);
  assert.match(info.hover, /inferred INTEGER/);
  assert.deepEqual(info.definitions, [{ index: 1, position: { line: 0, character: view.indexOf('result') } }]);
  assert.match((await query('sql', files, source.lastIndexOf('result') + 2)).hover, /declared TEXT/);
});

test('SQL joins report ambiguity only when the selected schemas support it', async () => {
  const source = 'SELECT score, s.score FROM scores s JOIN b ON b.id=s.id;';
  const info = await query('sql', [['main.sql', source], ['schema.sql', 'CREATE TABLE scores(id INT,score REAL); CREATE TABLE b(id INT,score TEXT);']], 8);
  assert.equal(info.definitions.length, 2);
  assert.deepEqual(info.diagnostics.map(d => d.message), ['Ambiguous column score']);
  const missing = await query('sql', [['main.sql', 'SELECT u.score FROM unknown_table u;']], 10);
  assert.deepEqual(missing.diagnostics, []);
  assert.deepEqual(missing.definitions, []);
});

test('built-in member suggestions include type details without fictitious definition links', async () => {
  for (const [id, file, source, name, type] of [
    ['powershell', 'main.ps1', '$label="abc"\n$label.ToUpper()', 'ToUpper', 'string'],
    ['ruby', 'main.rb', 's="text"\ns.upcase', 'upcase', 'String'],
    ['lua', 'main.lua', 'print(string.upper("text"))', 'upper', 'string'],
    ['php', 'main.php', '<?php echo strlen("abc");', 'strlen', 'int'],
    ['r', 'main.R', 'print(as.character(1))', 'as.character', 'character'],
    ['julia', 'main.jl', 'length([1,2])', 'length', 'Int64'],
  ]) {
    const position = source.indexOf(name) + 2;
    const info = await query(id, [[file, source]], position);
    assert.deepEqual(info.definitions, []);
    assert.ok(info.hover.endsWith(' ' + type), id + ' ' + JSON.stringify(info));
    const completion = await query(id, [[file, source]], position, 'complete');
    assert.ok(completion.items.some(i => i.label === name && i.detail.endsWith(' ' + type)), JSON.stringify(completion));
  }
});

test('PHP return warnings refer to the current file, unresolved values stay unknown', async () => {
  const source = '<?php function wrong(): int { return "oops"; }\nfunction unresolved(): int { return external(); }';
  const info = await query('php', [['main.php', source], ['other.php', source.replace('wrong', 'bad')]], 18);
  assert.deepEqual(info.diagnostics.map(d => d.message), ['Return type int expected, received string']);
});

test('recursive default arguments and cyclical SQL views stop safely', async () => {
  const r = await query('r', [['main.R', 'f <- function(x=x) x\nresult <- f()']], 23);
  assert.match(r.hover, /· \?$/);
  const cyclic = await query('sql', [['main.sql', 'SELECT v.score FROM v;'], ['view.sql',
    'CREATE VIEW v AS SELECT * FROM w; CREATE VIEW w AS SELECT * FROM v;']], 10);
  assert.deepEqual(cyclic.definitions, []);
});

for (const [id, ext, pkg, main, src, symbol, expected] of packageExamples) {
  test(id + ' uses the selected package version for types, completion and navigation', async () => {
    const files = pinnedSources(id, ext, pkg, main, src);
    const result = await query(id, files, main.lastIndexOf('result') + 2);
    assert.ok(result.hover.endsWith(' ' + expected), JSON.stringify(result));
    assert.deepEqual(result.diagnostics, []);
    const position = main.lastIndexOf(symbol) + 2;
    const info = await query(id, files, position);
    assert.deepEqual(info.definitions.map(d => d.index), [3], JSON.stringify(info));
    assert.ok(info.hover.includes(pkg + '@2.0.0'));
    const completion = await query(id, files, position, 'complete');
    assert.ok(completion.items.some(i => i.label === symbol && i.detail.includes(pkg + '@2.0.0')), JSON.stringify(completion));
    const uses = await query(id, files, position, 'references');
    const before = main.slice(0, main.lastIndexOf(symbol)).split('\n');
    assert.ok(uses.references.some(hit => hit.index === 0 && hit.position.line === before.length - 1 &&
      hit.position.character === before.at(-1).length), JSON.stringify(uses));
    assert.ok(uses.references.every(hit => hit.index !== 2));
    const switched = await query(id, pinnedSources(id, ext, pkg, main, src, '1.0.0'), position);
    assert.deepEqual(switched.definitions.map(d => d.index), [2]);
    assert.ok(switched.hover.includes(pkg + '@1.0.0'));
    assert.ok(!switched.hover.endsWith(' ' + expected), switched.hover);
  });
}

test('invalid pins, missing packages and unselected locks never select another version', async () => {
  const main = 'result <- stats::score(3)';
  const entry = ['main.R', main], lib = ['vendor/r/stats/2.0.0/stats.R', 'score <- function(x) "bad"'];
  for (const [source, warning] of [
    ['', 'Select omi.lock.json'],
    ['{"types":{"r":{"stats":"3.0.0"}}}', 'Missing selected type sources'],
    ['{"types":{"r":{"stats":"2.0.0","stats":"1.0.0"}}}', 'Invalid type package'],
    ['{"types":{"r":{"stats":"^2.0.0"}}}', 'Invalid type package'],
    ['{"types":{"r":{"../stats":"2.0.0"}}}', 'Invalid type package'],
    ['{"types":{"r":{"stats":"https://example.invalid"}}}', 'Invalid type package'],
    ['{', 'Invalid type package'],
  ]) {
    const files = source ? [entry, lib, ['omi.lock.json', source]] : [entry, lib];
    const info = await query('r', files, main.indexOf('score') + 1);
    assert.deepEqual(info.definitions, []);
    assert.ok(info.diagnostics.some(d => d.message.startsWith(warning)), JSON.stringify(info));
  }
});

test('pinned dependencies resolve transitive calls without mixing similarly named exports', async () => {
  const main = 'result <- tools::convert(3)';
  const files = [['main.R', main], ['omi.lock.json', '{"types":{"r":{"tools":"1.0.0","core":"2.0.0"}}}'],
    ['vendor/r/tools/1.0.0/helpers.R', 'convert <- function(x) core::convert(x)'],
    ['vendor/r/core/2.0.0/helpers.R', 'convert <- function(x) as.character(x)'],
    ['project.R', 'convert <- function(x) 1L']];
  const result = await query('r', files, 2);
  assert.match(result.hover, /inferred character/);
  const target = await query('r', files, main.indexOf('convert') + 1);
  assert.deepEqual(target.definitions.map(d => d.index), [2]);
});

test('dynamic constant keys, property writes and alternative record types', async () => {
  for (const [id, ext, source, type] of [
    ['php', 'php', '<?php $r=[]; $r[\'id\']=2; $key=\'id\'; $result=$r[$key];', 'int'],
    ['ruby', 'rb', 'row={}\nrow[:score]=2\nkey=:score\nresult=row[key]', 'Integer'],
    ['lua', 'lua', 'local r={}\nr.score=42\nlocal key="score"\nlocal result=r[key]', 'number'],
    ['julia', 'jl', 'r=Dict("x"=>1, "z"=>"a")\nk="x"\nresult=r[k]', 'Int64'],
    ['powershell', 'ps1', '$r=@{}\n$r.Score=42\n$result=$r.Score', 'int'],
    ['r', 'R', 'x <- list(a=1, b="x")\nx$score <- "ok"\nkey <- "score"\nresult <- x[[key]]', 'character'],
    ['lua', 'lua', 'local x\nif flag then x={id=1,a=3} else x={id="ok"} end\nlocal result=x.id', 'number | string'],
    ['lua', 'lua', 'local r={a=1,b="ok"}\nlocal result=r[unknown]', 'number | string'],
    ['lua', 'lua', 'local r={a=1}\nr.a="new"\nlocal result=r.a\nr.a=5', 'string'],
    ['lua', 'lua', 'local r={a=1}\nr.a="new"\nr={}\nlocal result=r.a', '?'],
    ['lua', 'lua', 'local r={a=1}\nfunction f() r.a="new" end\nlocal result=r.a', 'number'],
    ['lua', 'lua', 'local x\nif flag then x={id=1,a=3} else x={id="ok"} end\nlocal result=x.a', '?'],
    ['ruby', 'rb', 'result=[[1,"s"]]', 'Array<Array<Integer | String>>'],
  ]) {
    const info = await query(id, [['main.' + ext, source]], source.indexOf('result') + 2);
    assert.ok(info.hover.endsWith(' ' + type), source + ' ' + JSON.stringify(info));
  }
});

test('only shared fields of a union are suggested and all source locations survive', async () => {
  const main = 'local x\nif flag then x={id=1,info=3} else x={id="ok"} end\nprint(x.id)';
  const files = [['main.lua', main]];
  const position = main.lastIndexOf('id') + 1;
  const info = await query('lua', files, position);
  assert.equal(info.definitions.length, 2);
  assert.match(info.hover, /number \| string/);
  const completion = await query('lua', files, position, 'complete');
  assert.deepEqual(completion.items.map(i => i.label), ['id']);
  assert.match(completion.items[0].detail, /number \| string/);
});

test('SQL set expressions combine corresponding columns from independent scopes', async () => {
  const sql = 'SELECT t.result FROM (SELECT score AS result FROM scores UNION ALL SELECT title AS val FROM titles) t;';
  const result = await query('sql', [['main.sql', sql], ['tables.sql',
    'CREATE TABLE scores(score INTEGER);CREATE TABLE titles(title TEXT);']], sql.indexOf('result') + 1);
  assert.match(result.hover, /INTEGER \| TEXT/);
  assert.deepEqual(result.diagnostics, []);
});

test('Lua export tables keep their fields and nested return types across package boundaries', async () => {
  const main = 'local lib=require("stats")\nlocal result=lib.make(4).data.score';
  const src = 'local function make(n) return {data={score=n}} end\nlocal M={make=make}\nreturn M';
  const files = [['main.lua', main], ['vendor/lua/stats/1.0.0/init.lua', src], ['omi.lock.json', '{"types":{"lua":{"stats":"1.0.0"}}}']];
  const info = await query('lua', files, main.indexOf('result') + 1);
  assert.match(info.hover, /inferred number/);
  const target = await query('lua', files, main.lastIndexOf('score') + 1);
  assert.equal(target.definitions[0].index, 1);
  assert.match(target.hover, /stats@1.0.0/);
});

for (const [language, ext, source, first, second] of observationExamples) {
  test(language + ' observes changing types at the same assignment or output column',
    { skip: language !== 'sql' && !process.env.OMI_NATIVE_TYPE_TESTS }, async () => {
      const result = await query(language, [['main.' + ext, source]], source.indexOf('result') + 2, 'observe');
      const name = ['php', 'powershell'].includes(language) ? '$result' : 'result';
      assert.deepEqual(result, { status: 'done', name, position: source.indexOf(name), truncated: false,
        types: [{ name: first, count: 2 }, { name: second, count: 1 }] });
    });
}

test('unsafe cursor targets are rejected before invoking any interpreter', async () => {
  const { observe } = await import('./observe.mjs');
  let calls = 0;
  for (const [language, source] of [
    ['php', '<?php if ($result = read()) echo 1;'], ['ruby', '# result = read()'],
    ['powershell', '$result.name = 1'], ['julia', 'println("result = 1")'],
    ['r', 'f(result = 1)'], ['lua', 'result.x, b = read()'],
    ['sql', 'SELECT *, v AS result FROM t'], ['sql', 'SELECT (SELECT 2 AS result) AS outer_value'],
  ]) {
    const job = { language, position: source.indexOf('result'), files: [{ source }] };
    assert.deepEqual(await observe(job, '', '', () => { calls++; }), { status: 'unsupported' }, language);
  }
  assert.equal(calls, 0);
  await assert.rejects(query('java', [['Demo.java', 'class Demo {}']], 0, 'observe'), /Unsupported request/);
});

test('SQL samples selected includes, preserves SQLite storage types and skips later statements', async () => {
  const source = '-- omi:include lib/setup.sql\n-- 😀\r\nSELECT 42 AS a, v AS result FROM t; DROP TABLE absent;';
  const setup = '-- omi:include schema.sql\nINSERT INTO t VALUES (9223372036854775807),(1.0),(NULL),(\'private\'),(X\'01\');';
  const position = source.indexOf('result');
  const files = [['src/main.sql', source], ['src/lib/setup.sql', setup], ['src/lib/schema.sql', 'CREATE TABLE t(v);'],
    ['other.sql', 'DROP TABLE absent;']];
  const result = await query('sql', files, position + 6, 'observe');
  assert.deepEqual(result, { status: 'done', name: 'result', position, truncated: false,
    types: ['INTEGER', 'REAL', 'NULL', 'TEXT', 'BLOB'].map(name => ({ name, count: 1 })) });
  for (const incomplete of [files.slice(0, 2), [...files.slice(0, 2), ['src/lib/schema.sql', '-- omi:include setup.sql']]]) {
    assert.deepEqual(await query('sql', incomplete, position, 'observe'), { status: 'failed' });
  }
});

test('SQL empty results and capped samples are distinct', async () => {
  for (const count of [0, 256, 257]) {
    const source = 'SELECT value AS result FROM json_each(\'' + JSON.stringify(Array(count).fill(1)) + '\');';
    const result = await query('sql', [['main.sql', source]], source.indexOf('result'), 'observe');
    assert.deepEqual(result.types, count ? [{ name: 'INTEGER', count: 256 }] : []);
    assert.equal(result.truncated, count > 256);
  }
});

test('an unvisited branch, user output and a failing run never become type samples',
  { skip: !process.env.OMI_NATIVE_TYPE_TESTS }, async () => {
    const run = source => query('lua', [['main.lua', source]], source.indexOf('result'), 'observe');
    const empty = 'print("secret")\nio.stderr:write("OMI:private\\n")\nif false then local result = 42 end';
    assert.deepEqual(await run(empty), { status: 'done', name: 'result', position: empty.indexOf('result'), types: [], truncated: false });
    assert.deepEqual(await run('local result = 4\nerror("secret")'), { status: 'failed' });
    const once = '-- 😀\r\nlocal n=0\nlocal function f() n=n+1; return "private" end\nlocal result = f()\nassert(n==1)';
    assert.deepEqual((await run(once)).types, [{ name: 'string', count: 1 }]);
  });

test('a selected module can supply a dynamic second return value without exposing its contents',
  { skip: !process.env.OMI_NATIVE_TYPE_TESTS }, async () => {
    const source = 'local calc = require("calc")\nlocal value, result = calc.pair(42)';
    const lib = 'return {pair=function(n) return n, tostring(n) end}';
    const result = await query('lua', [['src/main.lua', source], ['src/calc.lua', lib]], source.indexOf('result'), 'observe');
    assert.deepEqual(result.types, [{ name: 'string', count: 1 }]);
  });

test('native observations distinguish object classes, nulls and collections',
  { skip: !process.env.OMI_NATIVE_TYPE_TESTS }, async () => {
    for (const [language, ext, source, type] of [
      ['php', 'php', '<?php class Book {} $result = new Book();', 'Book'],
      ['ruby', 'rb', 'def f(v)\n result = v\nend\nraise unless f(nil).nil?', 'NilClass'],
      ['powershell', 'ps1', '$result = $null', 'null'],
      ['julia', 'jl', 'function f(v)\n result = v\nend\n@assert length(f([1,2])) == 2', 'Array'],
      ['r', 'R', 'f <- function(v) { result <- v }\nstopifnot(is.data.frame(f(data.frame(x=1))))', 'data.frame'],
      ['lua', 'lua', 'local result = {}', 'table'],
    ]) {
      const result = await query(language, [['main.' + ext, source]], source.indexOf('result'), 'observe');
      assert.deepEqual(result.types, [{ name: type, count: 1 }], language);
    }
  });

test('all script probes use the staged source, suppress stdout and bound the accepted labels', async () => {
  const { observe } = await import('./observe.mjs');
  const root = mkdtempSync(join(tmpdir(), 'omi-probe-'));
  try {
    for (const [language, ext, source] of observationExamples) {
      if (language === 'sql') continue;
      const entry = join(root, 'main.' + ext);
      const job = { language, position: source.indexOf('result'), files: [{ source }] };
      const result = await observe(job, root, entry, (_program, args, cwd, stderrOnly) => {
        assert.equal(stderrOnly, true);
        assert.equal(cwd, root);
        assert.equal(args.at(-1), entry);
        const staged = readFileSync(entry, 'utf8');
        const mark = staged.match(/OMI[0-9a-f]{24}:/)?.[0];
        assert.ok(mark);
        const output = 'unrelated\nOMI:private\n' + (mark + 'Example\n').repeat(257);
        return { status: 'done', output };
      });
      assert.equal(job.files[0].source, source);
      assert.deepEqual(result.types, [{ name: 'Example', count: 256 }], language);
      assert.equal(result.truncated, true);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('completion metadata includes only common member identifiers from the measured values',
  { skip: !process.env.OMI_NATIVE_TYPE_TESTS }, async () => {
    for (const [language, ext, source] of [
      ['php', 'php', '<?php class Book { public $title = "secret"; private $hidden; public static $shared; } $result = new Book();'],
      ['ruby', 'rb', 'class Book\n def title; "secret"; end\n private\n def hidden; 1; end\nend\nresult = Book.new'],
      ['powershell', 'ps1', '$result = [pscustomobject]@{title="secret"; "bad name"=0}'],
      ['julia', 'jl', 'struct Book\n title::String\nend\nresult = Book("secret")'],
      ['r', 'R', 'result <- data.frame(title="secret")'],
      ['lua', 'lua', 'for _,v in ipairs({{title="secret", hidden=2},{title=3,other=1}}) do\n local result = v\nend'],
    ]) {
      const result = await query(language, [['main.' + ext, source]], source.indexOf('result'), 'observe', true);
      assert.deepEqual(result.hints?.members, ['title'], language);
      assert.ok(result.hints.after > result.position && result.hints.until <= source.length);
      assert.ok(!JSON.stringify(result).includes('secret'));
      if (language === 'lua') assert.equal(result.hints.until, source.indexOf('end'));
    }
  });

test('observation hints are scoped to one SQL statement and require complete nonempty samples', async () => {
  const sample = async source => query('sql', [['main.sql', source]], source.indexOf('result'), 'observe', true);
  const sql = 'SELECT 1 AS result; SELECT 2 AS result;';
  assert.deepEqual((await sample(sql)).hints, { after: sql.indexOf(';'), until: sql.indexOf(';'), members: [] });
  const ordered = "SELECT value AS result FROM json_each('[1,2]') ORDER BY result;";
  const orderedResult = await sample(ordered);
  assert.equal(orderedResult.hints.after, ordered.indexOf('ORDER'));
  const empty = await sample('SELECT 1 AS result WHERE 0;');
  assert.deepEqual(empty.types, []);
  assert.equal(empty.hints, undefined);
  assert.equal((await sample('SELECT value AS result FROM json_each(\'' + JSON.stringify(Array(257).fill(1)) + '\');')).hints, undefined);
});

for (const [language, [ext, source, library, name]] of Object.entries(examples)) {
  test(language + ' references resolve from either side of a file boundary and omit the declaration', async () => {
    const caller = ['main.' + ext, source];
    const declaration = [language === 'python' ? 'calc.py' : 'lib/Calc.' + ext, library];
    const start = source.indexOf(name);
    const line = source.slice(0, start).split('\n').length - 1;
    const character = start - source.lastIndexOf('\n', start - 1) - 1;
    for (const index of [0, 2]) {
      const pairs = [caller, ['ignored.txt', source], declaration];
      const result = await query(language, index ? pairs.reverse() : pairs,
        index ? library.indexOf(name) + 1 : start + 1, 'references');
      assert.deepEqual(result, { status: 'done', truncated: false, references: [
        { index, position: { line, character }, end: { line, character: character + name.length } },
      ] }, 'caller index ' + index);
    }
  });
}

test('references skip ambiguous names, comments and quoted text, retaining case and UTF-16 offsets', async () => {
  const cmd = 'function Get-Total { 42 }';
  const line = '"😀"; get-total';
  const data = await query('powershell', [['lib.ps1', cmd],
    ['calls.ps1', '# Get-Total\r\n"Get-Total"\r\n' + line]], 11, 'references');
  assert.deepEqual(data.references, [{ index: 1, position: { line: 2, character: line.indexOf('get') },
    end: { line: 2, character: line.length } }]);
  const ruby = await query('ruby', [['main.rb', 'total(1)'], ['one.rb', 'def total(a)\n a\nend'],
    ['two.rb', 'def total(a)\n a\nend']], 2, 'references');
  assert.deepEqual(ruby.references, []);
});

test('references select just the resolved overload in javac and Roslyn', async () => {
  for (const [language, ext, type] of [['java', 'java', 'String'], ['csharp', 'cs', 'string']]) {
    const source = 'class Calc { static int total(int x) { return x; } static int total(' + type +
      ' x) { return 1; } int n = total(2) + total("ok"); }';
    const result = await query(language, [['Calc.' + ext, source]], source.indexOf('total') + 1, 'references');
    const start = source.indexOf('total(2)');
    assert.deepEqual(result.references, [{ index: 0, position: { line: 0, character: start },
      end: { line: 0, character: start + 5 } }], language);
  }
});

test('references retain original file indices for pinned inputs and report truncation', async () => {
  const files = [['main.ps1', 'Get-Total\n'.repeat(130)], ['omi.lock.json', '{"types":{"powershell":{"Stats":"2.0.0"}}}'],
    ['vendor/powershell/Stats/1.0.0/stats.ps1', 'function Get-Total { 0 }\nGet-Total'],
    ['vendor/powershell/Stats/2.0.0/stats.ps1', 'function Get-Total { 1 }']];
  const result = await query('powershell', files, 1, 'references');
  assert.equal(result.references.length, 128);
  assert.equal(result.truncated, true);
  files[0][1] = 'Get-Total';
  files.push(['other.ps1', 'Get-Total']);
  const small = await query('powershell', files, 1, 'references');
  assert.deepEqual(small.references.map(hit => hit.index), [0, 4]);
  assert.equal(small.truncated, false);
});

async function rename(language, entries, position, next) {
  const root = mkdtempSync(join(tmpdir(), 'omi-rename-test-'));
  const files = entries.map(([name, source]) => ({ name, source }));
  try {
    const result = await guest({ language, files, action: 'rename', position, next }, root);
    for (const { name, source } of files) assert.equal(readFileSync(join(root, name), 'utf8'), source);
    return result;
  } finally { rmSync(root, { recursive: true, force: true }); }
}

for (const [language, [ext, source, library, name]] of Object.entries(examples)) {
  if (language === 'python') continue; // Python retains its browser language service.
  test(language + ' rename verifies both the selected declaration and its call after a length change', async () => {
    const files = [['main.' + ext, source], ['ignored.txt', source], ['lib/Calc.' + ext, library]];
    const from = source.indexOf(name), target = library.indexOf(name);
    const result = await rename(language, files, from + 1, language === 'powershell' ? 'Get-Amount' : 'amount');
    assert.deepEqual(result, { status: 'done', edits: [
      { index: 0, from, to: from + name.length }, { index: 2, from: target, to: target + name.length },
    ] });
  });
}

test('rename distinguishes overloads in javac and Roslyn and excludes strings and comments', async () => {
  for (const [language, ext, type] of [['java', 'java', 'String'], ['csharp', 'cs', 'string']]) {
    const source = 'class Calc { static int total(int x) { return x; } static int total(' + type +
      ' x) { return 1; } /* 😀 total */ int n = total(2) + total("total"); }';
    const result = await rename(language, [['Calc.' + ext, source]], source.indexOf('total') + 1, 'amount');
    assert.deepEqual(result.edits?.map(e => e.from), [source.indexOf('total'), source.indexOf('total(2)')], language);
  }
});

test('rename refuses ambiguity, shadow capture, truncated edits and vendor declarations', async () => {
  const target = ['calc.ps1', 'function Get-Total { 42 }'];
  for (const files of [
    [['main.ps1', 'Get-Total'], target, ['other.ps1', target[1]]],
    [['main.ps1', 'Get-Total'], target, ['other.ps1', 'function get-amount { 2 }']],
    [['main.ps1', 'Get-Total\n'.repeat(128)], target],
    [['main.ps1', 'Get-Total'], ['omi.lock.json', '{"types":{"powershell":{"Stats":"2.0.0"}}}'],
      ['vendor/powershell/Stats/2.0.0/stats.ps1', target[1]]],
  ]) assert.equal((await rename('powershell', files, 1, 'Get-Amount')).status, 'conflict');
});

test('rename tracks multiple case-folded uses through UTF-16 offsets and ignores comments', async () => {
  const source = 'function Get-Total { 42 }\r\n"😀"; get-total; GET-TOTAL # Get-Total';
  const result = await rename('powershell', [['calc.ps1', source]], 11, 'Get-CountValue');
  assert.deepEqual(result.edits?.map(edit => source.slice(edit.from, edit.to)), ['Get-Total', 'get-total', 'GET-TOTAL']);
});

test('rename separates equal SQL columns, local Ruby bindings and PHP variables', async () => {
  const sql = await rename('sql', [['main.sql', 'SELECT s.total FROM sales s; SELECT p.total FROM products p;'],
    ['schema.sql', 'CREATE TABLE sales(total INTEGER); CREATE TABLE products(total INTEGER);']], 10, 'amount');
  assert.deepEqual(sql.edits, [{ index: 0, from: 9, to: 14 }, { index: 1, from: 19, to: 24 }]);
  const ruby = await rename('ruby', [['main.rb', 'def local(total)\n total\nend\ndef other(total)\n total\nend']], 11, 'amount');
  assert.deepEqual(ruby.edits?.map(e => e.from), [10, 18]);
  const php = await rename('php', [['main.php', '<?php $total=1; echo $total;']], 8, '$amount');
  assert.deepEqual(php.edits?.map(e => e.from), [6, 21]);
});

test('runtime import probes preserve parseable entry files for the nine project grammars', async () => {
  const { createParser } = await import('./index.mjs');
  const { observeImports } = await import('../observeImports.mjs');
  const { exampleJob } = await import('../importExamples.mjs');
  const root = mkdtempSync(join(tmpdir(), 'omi-import-grammar-'));
  const skipRun = async () => ({ status: 'done', output: '' });
  try {
    for (const language of Object.keys(extensions)) {
      if (language === 'sql') continue; // exercised with the real SQLite engine
      const { job } = exampleJob(language);
      const entry = join(root, job.files[0].name);
      const result = await observeImports(job, root, [entry], skipRun, skipRun);
      assert.equal(result.status, 'done', language);
      const staged = readFileSync(entry, 'utf8');
      assert.notEqual(staged, job.files[0].source, language);
      const parser = await createParser(language);
      const tree = parser.parse(staged);
      try { assert.equal(tree.rootNode.hasError, false, language); }
      finally { tree.delete(); parser.delete(); }
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('project diagnostics cover selected siblings and not text files', async () => {
  const report = await query('python', [['main.py', 'x = 42'], ['notes.txt', 'def broken(:'],
    ['helper.py', 'def broken(:']], 0, 'diagnose');
  assert.equal(report.status, 'done');
  assert.deepEqual(report.reports.map(r => r.index), [0, 2]);
  assert.ok(report.reports.every(r => r.received));
  assert.ok(report.reports[1].diagnostics.length);
});
