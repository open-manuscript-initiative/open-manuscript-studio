import type { SyntaxNode } from '@lezer/common';
import type { Help } from './symbols';

// Only read source slices. In particular, defaults, annotations and docstrings
// are never compiled or evaluated to display a hint.
export function pythonHelp(node: SyntaxNode, source: string, args?: SyntaxNode, position = -1, caller = ''): Help {
  const name = node.getChild('VariableName')!;
  const params = node.getChild('ParamList');
  const body = node.getChild('Body');
  let first = body?.firstChild;
  while (first && (first.name === ':' || first.name === 'Comment')) first = first.nextSibling;
  const literal = first?.name === 'ExpressionStatement' && first.firstChild?.name === 'String' ? first.firstChild : undefined;
  const documentation = literal ? source.slice(literal.from, literal.to).replace(/^[ru]*(?:"""|'''|"|')|(?:"""|'''|"|')$/gi, '').trim().slice(0, 2048) : '';
  const parameters: string[] = [];
  if (params) {
    let start = params.from + 1;
    for (let part = params.firstChild; part; part = part.nextSibling) {
      if (part.name !== ',' && part.name !== ')') continue;
      const label = source.slice(start, part.from).trim();
      if (label) parameters.push(label);
      start = part.to;
    }
  }
  let active = -1;
  if (args) {
    if (/^(self|cls)\b/.test(parameters[0] ?? '') &&
        (args.parent?.firstChild?.name === 'MemberExpression' || source.slice(name.from, name.to) === '__init__')) parameters.shift();
    active = 0;
    let keyword: string | undefined;
    for (let part = args.firstChild; part && part.from < position; part = part.nextSibling) {
      if (part.name === ',') { active++; keyword = undefined; }
      if (part.name === 'VariableName' && part.nextSibling?.name === 'AssignOp') keyword = caller.slice(part.from, part.to);
    }
    const keys = parameters.map(p => p.split(/[\s:=]/)[0]);
    if (keyword) {
      active = keys.indexOf(keyword);
      if (active < 0 && keys.at(-1)?.startsWith('**')) active = keys.length - 1;
    } else {
      const slash = keys.indexOf('/');
      if (slash >= 0 && active >= slash) active++;
      const rest = keys.findIndex(key => key?.startsWith('*'));
      if (rest >= 0 && active >= rest) active = keys[rest] === '*' ? rest + 1 : rest;
    }
  }
  return { hint: { prefix: source.slice(node.from, name.to) + (params ? '(' : ''), parameters, active,
    suffix: params ? ')' + source.slice(params.to, body?.from ?? params.to).trimEnd() : '', documentation } };
}
