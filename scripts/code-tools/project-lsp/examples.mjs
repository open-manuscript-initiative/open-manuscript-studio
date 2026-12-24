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
