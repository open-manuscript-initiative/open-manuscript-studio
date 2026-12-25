import type { CodeLanguage } from '../../../model/codeFiles';
import type { SignatureHint } from './symbols';

// Small offline fallback for common calls without a declaration in the project.
// One row per callable form. Project declarations always take precedence.
type Entry = [name: string, documentation: string, ...parameters: string[]];
const stdio: Entry[] = [
  ['printf', 'Write formatted text to standard output.', 'const char *format', '...'],
  ['strlen', 'Count bytes before the terminating null byte.', 'const char *text'],
  ['sqrt', 'Return the nonnegative square root.', 'double value'],
];
const catalog: Partial<Record<CodeLanguage, Entry[]>> = {
  c: stdio, cpp: [...stdio, ['max', 'Return the greater value.', 'const T& a', 'const T& b'],
    ['max', 'Compare the values with a custom ordering.', 'const T& a', 'const T& b', 'Compare compare']],
  go: [['append', 'Append elements and return the resulting slice.', 'slice []T', 'values ...T'],
    ['len', 'Return the length of the value.', 'value'],
    ['Printf', 'Write formatted output.', 'format string', 'values ...any']],
  rust: [['println!', 'Print formatted text followed by a newline.', 'format', '...'],
    ['format!', 'Build and return a formatted string.', 'format', '...']],
  java: [['println', 'Print a value followed by a line break.', 'Object value'],
    ['substring', 'Return the remaining characters from the given index.', 'int beginIndex'],
    ['substring', 'Return characters up to the exclusive end index.', 'int beginIndex', 'int endIndex'],
    ['max', 'Return the larger integer.', 'int a', 'int b'], ['max', 'Return the larger floating-point value.', 'double a', 'double b']],
  csharp: [['WriteLine', 'Write a line to the console.', 'string value'],
    ['WriteLine', 'Format arguments and write a line to the console.', 'string format', 'params object[] args'],
    ['Substring', 'Return a portion of the string.', 'int startIndex', 'int length']],
  php: [['strlen', 'Return the length in bytes.', 'string $string'],
    ['substr', 'Extract part of a string.', 'string $string', 'int $offset', '?int $length = null'],
    ['array_map', 'Apply a callback to corresponding elements.', 'callable $callback', 'array $array', 'array ...$arrays']],
  ruby: [['puts', 'Write each value on a separate line.', '*objects'], ['format', 'Return a formatted string.', 'format', '*values']],
  shell: [['printf', 'Write formatted output.', 'format', '...'], ['echo', 'Write arguments to standard output.', '...']],
  powershell: [['Write-Output', 'Send objects to the pipeline.', '$InputObject', '-NoEnumerate'],
    ['Get-Content', 'Read content from a path.', '$Path', '-Encoding', '-TotalCount']],
  julia: [['round', 'Round to the nearest integer value by default.', 'x', 'digits=0'],
    ['println', 'Write values followed by a newline.', 'values...'], ['sum', 'Sum the elements.', 'collection'],
    ['sum', 'Transform each element and sum the results.', 'f', 'collection']],
  lua: [['print', 'Print the arguments.', '...'], ['format', 'Return formatted text.', 'formatstring', '...'],
    ['sub', 'Return the substring between two inclusive indices.', 's', 'i', 'j = -1'],
    ['insert', 'Append a value to a list.', 'list', 'value'], ['insert', 'Insert at a position.', 'list', 'pos', 'value']],
  r: [['mean', 'Compute the arithmetic mean.', 'x', 'trim = 0', 'na.rm = FALSE', '...'],
    ['sum', 'Sum numeric values.', '...', 'na.rm = FALSE'], ['round', 'Round to the requested digits.', 'x', 'digits = 0'],
    ['seq', 'Generate a regular sequence.', 'from', 'to', 'by', 'length.out', 'along.with', '...'],
    ['print', 'Display an object.', 'x', '...'], ['c', 'Combine values into a vector.', '...']],
  sql: [['SUBSTR', 'Return a substring starting at a one-based position.', 'text', 'start'],
    ['SUBSTR', 'Return a substring of the requested length.', 'text', 'start', 'length'],
    ['ROUND', 'Round to the nearest integer.', 'value'], ['ROUND', 'Round to a number of decimal places.', 'value', 'digits'],
    ['COALESCE', 'Return the first non-null value.', 'value', '...'], ['COUNT', 'Count non-null values or rows with *.', 'expression'],
    ['SUM', 'Sum non-null values.', 'expression'], ['AVG', 'Average non-null values.', 'expression'],
    ['REPLACE', 'Replace matching substrings.', 'text', 'search', 'replacement'],
    ['LENGTH', 'Return the length of the expression.', 'expression']],
  python: [['len', 'Return the number of items.', 'obj'], ['range', 'Integers starting at zero, excluding stop.', 'stop'],
    ['range', 'Integers starting at start, excluding stop.', 'start', 'stop', 'step=1'],
    ['print', 'Write objects to a text stream.', '*objects', "sep=' '", "end='\\n'", 'file=None', 'flush=False'],
    ['sum', 'Add the items to the initial value.', 'iterable', 'start=0']],
};

export function builtins(language: CodeLanguage, name: string) {
  const insensitive = ['powershell', 'sql', 'php'].includes(language);
  return (catalog[language] ?? []).filter(([key]) => insensitive ? key.toLowerCase() === name.toLowerCase() : key === name)
    .map(([name, documentation, ...parameters]) => ({ name, documentation, parameters, start: -1 }));
}

export function pythonBuiltin(name: string, active: number, keyword?: string): SignatureHint[] {
  return builtins('python', name).map(({ documentation, parameters }) => ({
    prefix: name + '(', suffix: ')', documentation, parameters,
    active: keyword ? parameters.findIndex(p => p.split('=')[0] === keyword) : parameters[0]?.startsWith('*') ? 0 : active,
  })).sort((a, b) => Number(a.active >= a.parameters.length) - Number(b.active >= b.parameters.length));
}

// Literal matches are only a tiebreaker. Keep all other callable forms available.
export function literalMatches(arg: string, param: string) {
  const type = /^['"]/.test(arg) ? /\b(?:string|str|char|text)\b/i :
    /^[-+]?\d+$/.test(arg) ? /\b(?:u?int\d*|i\d+|integer|long|short|number)\b/i :
      /^[-+]?\d*\.\d+/.test(arg) ? /\b(?:float\d*|double|decimal|number|f\d+)\b/i :
        /^(?:true|false)$/i.test(arg) ? /\b(?:bool|boolean)\b/i : undefined;
  return type?.test(param.split('=')[0]!);
}
