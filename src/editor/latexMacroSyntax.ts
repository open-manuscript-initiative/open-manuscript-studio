export class MacroLimit extends Error {}
type Arg = { optional?: string; test?: 'star' | 'presence' };
export type Macro = { args: Arg[]; body: string; end?: string; provide?: boolean };
export type Definition = { kind: string; computed?: boolean; from: number; to: number; name: string; macro: Macro };
export const declaration = /^(?:(?:new|renew|provide)command|DeclareRobustCommand|(?:re)?newenvironment|(?:New|Renew|Provide|Declare)Document(?:Command|Environment)|[gex]?def|let|expandafter|DeclareMathOperator|newtheorem)$/;
const control = /\\([\p{L}@]+|[^\r\n])/uy;
export const unsupported = /^(?:csname|endcsname|catcode|expandafter|noexpand|let|futurelet|global|edef|xdef|input|include|read|write|openin|openout|directlua|special|immediate|usepackage|documentclass|if(?!f$)[a-zA-Z@]*|else|fi|loop|repeat|scantokens)$/;
export const definitionLimit = 1024;

export function command(text: string, at: number) {
  control.lastIndex = at;
  return control.exec(text)?.[1];
}

export function skip(text: string, at: number) {
  while (at < text.length && /\s/.test(text[at]!)) at++;
  return at;
}

type Group = { value: string; to: number };
export function group(text: string, start: number, open = '{'): Group {
  let at = skip(text, start);
  if (text[at] !== open) throw Error('argument');
  const first = ++at;
  let depth = 0;
  while (at < text.length) {
    const ch = text[at++]!;
    if (ch === '\\') { at++; continue; }
    if (!depth && ch === (open === '{' ? '}' : ']')) return { value: text.slice(first, at - 1), to: at };
    if (ch === '{' && ++depth > 64) throw new MacroLimit();
    if (ch === '}' && --depth < 0) break;
  }
  throw Error('group');
}

function signature(spec: string) {
  const args: Arg[] = [];
  for (let at = 0; at < spec.length;) {
    const kind = spec[at++]!;
    if (/[\s+]/.test(kind)) continue;
    if (kind === 'm') args.push({});
    else if (kind === 's') args.push({ test: 'star' });
    else if (kind === 'o') args.push({ test: 'presence' });
    else if (kind === 'O') {
      const arg = group(spec, at);
      args.push({ optional: arg.value }); at = arg.to;
    } else throw Error('argument specification');
    if (args.length > 9) throw Error('arity');
  }
  return args;
}

// Resolve xparse branches before substitution so discarded arguments
// cannot introduce definitions or further control flow.
export function selectBranches(text: string, args: Arg[], values: (string | undefined)[], depth = 0): string {
  if (depth > 16) throw new MacroLimit();
  const tests = /\\If(Boolean|NoValue|Value)(TF|T|F)\s*\{\s*#([1-9])\s*\}/g;
  let start = 0, out = '', test;
  while ((test = tests.exec(text))) {
    const index = Number(test[3]) - 1;
    if (args[index]?.test !== (test[1] === 'Boolean' ? 'star' : 'presence')) throw Error('argument test');
    const ok = (values[index] !== undefined) !== (test[1] === 'NoValue');
    let branch = '';
    for (const flag of test[2]!) {
      const arg = group(text, tests.lastIndex);
      if (ok === (flag === 'T')) branch = arg.value;
      tests.lastIndex = arg.to;
    }
    out += text.slice(start, test.index) + selectBranches(branch, args, values, depth + 1);
    start = tests.lastIndex;
  }
  return out + text.slice(start);
}

export function readDefinition(text: string, from: number, kind: string, source: string): Definition {
  let pos = from + kind.length + 1;
  const computed = kind === 'expandafter';
  if (computed) {
    pos = skip(text, pos);
    kind = command(text, pos) ?? '';
    if (!/^[gex]?def$/.test(kind)) throw Error('computed definition');
    pos = skip(text, pos + kind.length + 1);
  }
  const star = text[pos] === '*';
  if (star) pos++;
  const read = (open = '{') => {
    const arg = group(text, pos, open);
    pos = arg.to;
    const raw = source.slice(pos - 1 - arg.value.length, pos - 1);
    return raw.replace(/\\[\\%]|%[^\n\r]*(?:\r\n?|\n)?[ \t]*/g, match => match[0] === '%' ? '' : match);
  };
  const optional = () => text[skip(text, pos)] === '[' ? read('[') : undefined;
  const environment = /environment$/i.test(kind) || kind === 'newtheorem';
  pos = skip(text, pos);
  const controlName = command(text, pos);
  let name: string;
  if (computed) {
    const end = text.indexOf('\\endcsname', pos);
    if (controlName !== 'csname' || end < 0 || end - pos > 128) throw Error('computed name');
    name = text.slice(pos + 7, end).trim();
    pos = skip(text, end + 10);
  } else if (environment) name = read();
  else if (controlName) { name = controlName; pos += name.length + 1; }
  else {
    const token = read().trim();
    if (!/^\\[\p{L}@]+$/u.test(token)) throw Error('control sequence');
    name = token.slice(1);
  }
  if (!name || name.length > 120 || (environment && !/^[\w@*-]+$/.test(name))) throw Error('name');
  let args: Arg[] = [];
  let body: string, end: string | undefined;
  if (kind === 'let') {
    pos = skip(text, pos);
    if (text[pos] === '=') pos = skip(text, pos + 1);
    const target = command(text, pos);
    if (!target) throw Error('alias');
    body = target;
    pos += target.length + 1;
  } else if (kind === 'newtheorem') {
    optional();
    body = '\\begin{quote}\\textbf{' + read() + '.} ';
    optional(); end = '\\end{quote}';
  } else if (kind === 'DeclareMathOperator') {
    body = '\\operatorname' + (star ? '*' : '') + '{' + read() + '}';
  } else {
    if (kind.endsWith('def')) {
      pos = skip(text, pos);
      while (text[pos] === '#') {
        if (args.length >= 9 || text[pos + 1] !== String(args.length + 1)) throw Error('parameters');
        args.push({}); pos += 2;
      }
    } else if (kind.includes('Document')) args = signature(read());
    else {
      const count = optional() ?? '0';
      if (!/^[0-9]$/.test(count)) throw Error('arity');
      for (let i = 0; i < Number(count); i++) args.push({});
      if (args.length) args[0] = { optional: optional() };
    }
    body = read();
    if (environment) end = read();
  }
  if (pos - from > 65536) throw new MacroLimit();
  return { kind, computed, from, to: pos, name: environment ? 'env:' + name : name,
    macro: { args, body, end, provide: /^provide/i.test(kind) } };
}

export function readArguments(text: string, pos: number, macro: Macro, name: string, env = false) {
  const values: (string | undefined)[] = [];
  if (name !== 'end') {
    for (const arg of macro.args) {
      if (arg.test === 'star') {
        const star = skip(text, pos);
        if (text[star] === '*') { pos = star + 1; values.push('*'); }
        else values.push(undefined);
      } else if ((arg.test === 'presence' || arg.optional !== undefined) && text[skip(text, pos)] !== '[') values.push(arg.optional);
      else {
        const value = group(text, pos, !arg.test && arg.optional === undefined ? '{' : '[');
        values.push(value.value); pos = value.to;
      }
    }
    if (!env && !values.length && text.startsWith('{}', pos)) pos += 2;
  }
  return { values, to: pos };
}
