import type { SyntaxNode } from '@lezer/common';
import { issueLimit, type Report } from './protocol';

type Kind = 'pyAssignment' | 'pyReturn' | 'pyArgument' | 'pyCall';
type Parameter = { type: () => string | undefined; optional: boolean };
export type Signature = { params: Map<string, Parameter>; method: boolean };


// Keep only simple, explicit annotations. Unknown operands make the whole
// annotation uncertain; never silently drop one arm of a union.
const primitive = /^(?:int|float|bool|str|bytes|None|tuple|set|list|dict)$/;
export function annotationType(raw: string) {
  let name = raw.replace(/\s+/g, '').replace(/\btyping\./g, '');
  if (!name || name.length > 128) return;
  const optional = /^Optional\[(\w+)\]$/.exec(name);
  if (optional) name = optional[1] + '|None';
  const union = /^Union\[([\w,]+)\]$/.exec(name);
  if (union) name = union[1]!.replaceAll(',', '|');
  const simple = (value: string) => value.split('|').every(part => primitive.test(part));
  if (simple(name)) return name;
  const generic = /^(list|List|tuple|Tuple|dict|Dict|set|Set)\[([\w|,.]+)\]$/.exec(name);
  if (!generic) return;
  const base = generic[1]!.toLowerCase(), items = generic[2]!.split(',');
  if (base === 'dict' ? items.length !== 2 : base !== 'tuple' && items.length !== 1) return;
  if (!items.every((value, i) => simple(value) || (base === 'tuple' && i === 1 && items.length === 2 && value === '...'))) return;
  return base + '[' + generic[2] + ']';
}

const baseType = (name: string) => name.split('[', 1)[0]!;
const accepts = (expected: string, actual: string) => expected === actual ||
  (expected === 'int' && actual === 'bool') || (expected === 'float' && ['int','bool'].includes(actual));
type Infer = (node: SyntaxNode) => string | undefined;

export function pythonChecks(report: Report, source: string) {
  function add(rule: Kind, node: SyntaxNode, detail: string) {
    if (report.issues.length >= issueLimit) { report.truncated = true; return; }
    report.issues.push({ rule, from: node.from, to: node.to, detail: detail.slice(0, 160) });
  }
  function compare(rule: Kind, node: SyntaxNode, expected?: string, actual?: string, infer?: Infer) {
    if (!expected || !actual || expected === actual) return;
    const base = baseType(expected);
    if (!baseType(actual).split('|').every(a => base.split('|').some(e => accepts(e, a)))) {
      return add(rule, node, actual + ' → ' + expected);
    }
    if (!infer || !expected.includes('[') || !['ArrayExpression', 'TupleExpression', 'SetExpression', 'DictionaryExpression'].includes(node.name)) return;
    const types = expected.slice(base.length + 1, -1).split(',');
    const values: SyntaxNode[] = [];
    for (let n = node.firstChild; n; n = n.nextSibling) {
      if (n.name === '*' || n.name === '**' || n.type.isError) return;
      if (!['[', ']', '(', ')', '{', '}', ':', ',', 'Comment'].includes(n.name)) values.push(n);
    }
    const fixed = base === 'tuple' && types[1] !== '...';
    if (fixed && values.length !== types.length) return add(rule, node, 'tuple[' + values.length + '] → ' + expected);
    for (const [i, value] of values.entries()) {
      if (report.truncated) break;
      compare(rule, value, types[fixed ? i : base === 'dict' ? i % 2 : 0], infer(value));
    }
  }
  function call(args: SyntaxNode, signature: Signature, infer: (node: SyntaxNode) => string | undefined) {
    const params = [...signature.params];
    if (signature.method) params.shift();
    const parts = [];
    for (let part = args.firstChild?.nextSibling; part; part = part.nextSibling) {
      if (['*', '**', 'for'].includes(part.name) || part.type.isError) return;
      if (![',', ')', 'Comment'].includes(part.name)) parts.push(part);
    }
    const seen = new Set<string>();
    let index = 0;
    for (let i = 0; i < parts.length; i++) {
      const first = parts[i]!;
      const named = parts[i + 1]?.name === 'AssignOp';
      const name = named ? source.slice(first.from, first.to) : params[index++]?.[0];
      const param = name && signature.params.get(name);
      const value = named ? parts[i += 2] : first;
      if (!value) return;
      if (!param || !name || seen.has(name) || !params.some(([key]) => key === name)) {
        add('pyCall', first, name ?? '#' + index);
        return;
      }
      seen.add(name);
      compare('pyArgument', value, param.type(), infer(value), infer);
    }
    const missing = params.find(([key, param]) => !param.optional && !seen.has(key));
    if (missing) add('pyCall', args, missing[0]);
  }
  return { compare, call };
}
