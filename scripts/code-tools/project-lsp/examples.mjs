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
