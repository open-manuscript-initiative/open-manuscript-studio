// Fixed cross-file examples shared by the process tests and Docker smoke check.
export const examples = {
  java: ['java', 'class Main { int x = Calc.total(40); }', 'class Calc { static int total(int value) { return value+2; } }', 'total', 'class Bad { int x = ; }'],
  csharp: ['cs', 'class Main { int x = Calc.Total(40); }', 'class Calc { public static int Total(int value) => value+2; }', 'Total', 'class Bad { int x = ; }'],
  php: ['php', '<?php echo total(40);', '<?php function total(int $value): int { return $value+2; }', 'total', '<?php function bad( {'],
  ruby: ['rb', 'puts total(40)', 'def total(value)\n  value+2\nend', 'total', 'def bad(\nend'],
  powershell: ['ps1', 'Get-Total 40', 'function Get-Total($value) { return $value+2 }', 'Get-Total', 'function Broken {'],
  julia: ['jl', 'println(total(40))', 'function total(value)\n  value+2\nend', 'total', 'function broken('],
  python: ['py', 'import calc\nprint(calc.total(40))', 'def total(value: int) -> int:\n    return value+2', 'total', 'def broken(:\n    pass'],
  r: ['R', 'print(total.value(40))', 'total.value <- function(value) { value+2 }', 'total.value', 'x <- function( {'],
  lua: ['lua', 'print(total(40))', 'function total(value) return value+2 end', 'total', 'function broken('],
  sql: ['sql', 'SELECT total FROM scores;', 'CREATE TABLE scores (id INTEGER, total INTEGER);', 'total', 'CREATE TABLE scores (id INTEGER, ;'],
};

// Each fixture pairs a valid cross-file type with one deliberate mistake.
// Fields are language, extension, entry, sibling, inferred type and warning.
export const semanticExamples = [
  ['php', 'php', '<?php $result=pick(label:"ok", n:2);\npick(n:"bad", label:1);',
    '<?php function pick(int $n, $label) { return $label; }', 'string', 'expects int'],
  ['ruby', 'rb', 'b=Box.new("ok")\nresult=b.name.upcase\nwrong=1+"x"',
    'class Box\n attr_reader :name\n def initialize(name)\n  @name=name\n end\nend', 'String', 'Integer + String'],
  ['powershell', 'ps1', '$result = Get-Name -Name "abc" -Value 2\n[int]$wrong="abc"',
    'function Get-Name($Value,$Name) { return $Name }', 'string', 'Cannot convert'],
  ['julia', 'jl', 'result=firstval([1, 2.0])\nwrong=half("bad")',
    'firstval(xs::Vector{T}) where T = xs[1]\nhalf(x::Int) = x/2', 'Float64', 'expects Int'],
  ['r', 'R', 'result <- label(df[["name"]])\nbad <- 1 + "x"',
    'df <- data.frame(id=1:3, name=c("a", "b","c"))\nlabel <- function(x) x', 'character', 'numeric + character'],
  ['lua', 'lua', 'local lib = require("calc")\nlocal a,result = lib.pair(2)\nlocal bad = true + 1',
    'local M={}\nfunction M.pair(x) return x, tostring(x) end\nreturn M', 'string', 'boolean + number'],
  ['sql', 'sql', 'WITH sums AS (SELECT AVG(score) AS result FROM scores) SELECT s.result FROM sums s;\nSELECT bad FROM scores;',
    'CREATE TABLE scores(score INTEGER);', 'REAL', 'Unknown column bad'],
];

// Language, extension, package, consumer, dependency, symbol and result type.
export const packageExamples = [
  ['php', 'php', 'Acme', '<?php use function Acme\\score as calc; $result=calc(1);', '<?php namespace Acme; function score($n) { return 42; }', 'calc', 'int'],
  ['ruby', 'rb', 'Stats', 'require "stats"\nresult=Stats.score(2)', 'module Stats\n def self.score(x)\n 42\n end\nend', 'score', 'Integer'],
  ['powershell', 'ps1', 'Stats', '$result = Stats\\Get-Score 3', 'function Get-Score($n) { return 42 }', 'Get-Score', 'int'],
  ['julia', 'jl', 'Stats', 'import Stats as S\nresult=S.score(2)', 'module Stats\nscore(x)=42\nend', 'score', 'Int64'],
  ['r', 'R', 'stats', 'result <- stats::score(3)', 'score <- function(x) 42', 'score', 'numeric'],
  ['lua', 'lua', 'stats', 'local lib=require("stats")\nlocal result=lib.score(3)', 'local function f(n) return 42 end\nreturn {score=f}', 'score', 'number'],
  ['sql', 'sql', 'stats', 'SELECT s.result FROM stats.scores s;', 'CREATE TABLE scores(result INTEGER);', 'result', 'INTEGER'],
];

export function pinnedSources(language, ext, name, main, source, release = '2.0.0') {
  const lock = JSON.stringify({ types: { [language]: { [name]: release } } });
  const dir = 'vendor/' + language + '/' + name + '/';
  const file = '/' + name + '.' + ext;
  const older = language === 'sql' ? source.replace('INTEGER', 'TEXT') : source.replace('42', '"old"');
  return [['main.' + ext, main], ['omi.lock.json', lock], [dir + '1.0.0' + file, older], [dir + '2.0.0' + file, source]];
}

export const observationExamples = [
  ['php', 'php', '<?php foreach ([1,"x",2] as $v) { $result = $v; }', 'int', 'string'],
  ['ruby', 'rb', '[1,"x",2].each do |v|\n result = v\nend', 'Integer', 'String'],
  ['powershell', 'ps1', 'foreach($item in 1,"x",2) { $result = $item }', 'Int32', 'String'],
  ['julia', 'jl', 'for v in Any[1,"x",2]\n result = v\nend', 'Int64', 'String'],
  ['r', 'R', 'for (v in list(1L,"x",2L)) { result <- v }', 'integer', 'character'],
  ['lua', 'lua', 'for _, v in ipairs({1,"x",2}) do\n local result = v\nend', 'number', 'string'],
  ['sql', 'sql', 'SELECT 1 AS result UNION ALL SELECT \'x\' UNION ALL SELECT 2;', 'INTEGER', 'TEXT'],
];

// Exercise multi-file workspace edits from the five paired external providers.
export const renameExamples = [
  ...['c', 'cpp'].map(id => [id, [['main.' + id, '#include "lib.h"\nint main(){return total();}'],
    ['lib.h', 'int total(void);'], ['calc.' + id, '#include "lib.h"\nint total(void){return 1;}']]]),
  ['shell', [['main.sh', 'source ./calc.sh\ntotal'], ['calc.sh', 'total() { echo 42; }']]],
  ['go', [['main.go', 'package main\nfunc main(){println(total())}'], ['calc.go', 'package main\nfunc total() int {return 1}']]],
  ['rust', [['main.rs', 'mod calc;\nfn main(){calc::total();}'], ['calc.rs', 'pub fn total()->i32 {42}']]],
];
