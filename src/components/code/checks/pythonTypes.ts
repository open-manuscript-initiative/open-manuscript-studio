import type { SyntaxNode } from '@lezer/common';
import { issueLimit, type Report } from './protocol';

type Kind = 'pyAssignment' | 'pyReturn' | 'pyArgument' | 'pyCall';
type Parameter = { type: () => string | undefined; optional: boolean };
export type Signature = { params: Map<string, Parameter>; method: boolean };

export function pythonChecks(report: Report, source: string) {
  function add(rule: Kind, node: SyntaxNode, detail: string) {
    if (report.issues.length >= issueLimit) { report.truncated = true; return; }
    report.issues.push({ rule, from: node.from, to: node.to, detail: detail.slice(0, 160) });
  }
  function compare(rule: Kind, node: SyntaxNode, expected?: string, actual?: string) {
    if (!expected || !actual || expected === actual) return;
    if (actual === 'bool' && expected === 'int') return;
    if (expected === 'float' && ['int', 'bool'].includes(actual)) return;
    add(rule, node, actual + ' → ' + expected);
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
      compare('pyArgument', value, param.type(), infer(value));
    }
    const missing = params.find(([key, param]) => !param.optional && !seen.has(key));
    if (missing) add('pyCall', args, missing[0]);
  }
  return { compare, call };
}
