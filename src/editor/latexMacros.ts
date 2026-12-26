// Static LaTeX import only. Never invoke TeX, fetch packages, or evaluate
// control flow. Every substitution is charged before its output is allocated.
export class MacroLimit extends Error {}
type Arg = { optional?: string; test?: 'star' | 'presence' };
type Macro = { args: Arg[]; body: string; end?: string; provide?: boolean };
type Definition = { from: number; to: number; name: string; macro: Macro };
const declaration = /^(?:(?:new|renew|provide)command|DeclareRobustCommand|(?:re)?newenvironment|(?:New|Renew|Provide|Declare)Document(?:Command|Environment)|g?def|DeclareMathOperator|newtheorem)$/;
const control = /\\([\p{L}@]+|[^\r\n])/uy;
const unsupported = /^(?:csname|endcsname|catcode|expandafter|noexpand|let|futurelet|global|edef|xdef|input|include|read|write|openin|openout|directlua|special|immediate|usepackage|documentclass|if(?!f$)[a-zA-Z@]*|else|fi|loop|repeat|scantokens)$/;
const definitionLimit = 1024;

function command(text: string, at: number) {
  control.lastIndex = at;
  return control.exec(text)?.[1];
}

function skip(text: string, at: number) {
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

// Only branch on the presence of a parsed argument, never on a TeX
// expression. Resolve branches before substitution so discarded arguments
// cannot introduce definitions or further control flow.
function selectBranches(text: string, args: Arg[], values: (string | undefined)[], depth = 0): string {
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

function readDefinition(text: string, from: number, kind: string, source: string): Definition {
  let pos = from + kind.length + 1;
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
  if (environment) name = read();
  else if (controlName) { name = controlName; pos += name.length + 1; }
  else {
    const token = read().trim();
    if (!/^\\[\p{L}@]+$/u.test(token)) throw Error('control sequence');
    name = token.slice(1);
  }
  if (!name || name.length > 120 || (environment && !/^[\w@*-]+$/.test(name))) throw Error('name');
  let args: Arg[] = [];
  let body: string, end: string | undefined;
  if (kind === 'newtheorem') {
    optional();
    body = '\\begin{quote}\\textbf{' + read() + '.} ';
    optional(); end = '\\end{quote}';
  } else if (kind === 'DeclareMathOperator') {
    body = '\\operatorname' + (star ? '*' : '') + '{' + read() + '}';
  } else {
    if (kind.endsWith('def')) {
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
  return { from, to: pos, name: environment ? 'env:' + name : name,
    macro: { args, body, end, provide: /^provide/i.test(kind) } };
}

// Use a same-length scan buffer. Definitions inside comments, verbatim
// regions and other definitions are not visible at the document level.
function maskComments(source: string, hideCode = false) {
  const lex = /\\begin\{(verbatim\*?|lstlisting|minted)\}[\s\S]*?(?:\\end\{\1\}|$)|\\verb\*?([^\sA-Za-z])[^\n]*?(?:\2|(?=\n|$))|\\[\\%{}]|%[^\r\n]*/g;
  const mask = (part: string) => part.replace(/[^\r\n]/g, ' ');
  return source.replace(lex, part => part[0] === '%' || (hideCode && part.length > 2) ? mask(part) : part);
}

export type SourceDirective = { from: number; to: number; command: string; value: string };

// Collect dependencies with the declaration scanner so comments, inactive
// branches, macro bodies, verbatim text and local scopes all stay opaque.
export function scanLatex(source: string, directives?: SourceDirective[]) {
  const visible = maskComments(source);
  const view = maskComments(source, true);
  const opaque = new Map<number, number>();
  let branch = 0;
  const definitions: Definition[] = [];
  const tokens = /\\([\p{L}@]+|.)|[{}]/gu;
  let token, depth = 0, from = 0, to = view.length, found = false;
  let attempts = 0, conditional = 0, local = 0;
  let newIf = false;
  while ((token = tokens.exec(view))) {
    if (token[0] === '{') depth++;
    else if (token[0] === '}') depth = Math.max(0, depth - 1);
    if (depth || !token[1]) continue;
    if (newIf) { newIf = false; continue; }
    if (token[1] === 'newif') { newIf = true; continue; }
    if (/^if[A-Za-z@]*$/.test(token[1]) && !['iff', 'ifthenelse'].includes(token[1])) {
      if (!conditional) branch = token.index;
      conditional++;
      continue;
    }
    if (token[1] === 'fi') {
      if (conditional) {
        conditional--;
        if (!conditional) opaque.set(branch, tokens.lastIndex);
      }
      continue;
    }
    if (conditional) continue;
    if (token[1] === 'begin' && view.startsWith('{document}', tokens.lastIndex)) {
      if (!found) { from = tokens.lastIndex + 10; found = true; }
    } else if (token[1] === 'end' && view.startsWith('{document}', tokens.lastIndex)) {
      to = token.index; break;
    } else if (token[1] === 'begin' || token[1] === 'begingroup') local++;
    else if (token[1] === 'end' || token[1] === 'endgroup') local = Math.max(0, local - 1);
    else if (!local && directives && /^(?:input|include|includeonly|usepackage|RequirePackage|documentclass|LoadClass|endinput|bibliography|addbibresource)$/.test(token[1])) {
      if (directives.length >= 2048) throw new MacroLimit();
      const name = token[1];
      if (name === 'endinput') {
        directives.push({ from: token.index, to: tokens.lastIndex, value: '', command: name });
        break;
      }
      let pos = skip(view, tokens.lastIndex);
      try {
        if (view[pos] === '[') pos = group(view, pos, '[').to;
        const bare = name === 'input' && view[pos] !== '{' ? /^[\p{L}\p{N}_./-]+(?=\s|$)/u.exec(view.slice(pos, pos + 257)) : null;
        const arg = bare ? { value: bare[0], to: pos + bare[0].length } : group(view, pos);
        directives.push({ from: token.index, to: arg.to, command: name, value: arg.value.trim() });
        tokens.lastIndex = arg.to;
      } catch (e) {
        if (e instanceof MacroLimit) throw e;
        directives.push({ from: token.index, to: tokens.lastIndex, value: '', command: name });
      }
    } else if (!local && declaration.test(token[1])) {
      if (++attempts > definitionLimit) throw new MacroLimit();
      try {
        const def = readDefinition(visible, token.index, token[1], source);
        definitions.push(def); tokens.lastIndex = def.to;
      } catch (e) {
        if (e instanceof MacroLimit) throw e;
        // An incomplete declaration must not consume the next paragraph.
      }
    }
  }
  if (conditional) opaque.set(branch, to);
  return { visible, masked: view, definitions, from, to, opaque };
}

export function latexContext(source: string) {
  const { visible, definitions, from, to, opaque } = scanLatex(source);
  const macros = new Map<string, Macro>();
  const blockNames = new Set(definitions.filter(def =>
    /^\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph|begin)\b/.test(def.macro.body.trimStart())).map(def => def.name));
  const names = new Set<string>();
  let next = 0, count = 0, remaining = 8 * 1024 * 1024, calls = 0;
  const charge = (size: number) => {
    remaining -= size;
    if (remaining < 0) throw new MacroLimit();
  };
  function expand(text: string, depth: number): string {
    if (depth > 24) throw new MacroLimit();
    charge(text.length);
    let at = 0, start = 0, out = '';
    while ((at = text.indexOf('\\', at)) >= 0) {
      const name = command(text, at);
      if (!name) { at++; continue; }
      let pos = at + name.length + 1;
      if (unsupported.test(name) || declaration.test(name)) throw Error('dynamic command');
      const env = name === 'begin' || name === 'end';
      let key = name;
      if (env) {
        const arg = group(text, pos);
        key = 'env:' + arg.value;
        pos = arg.to;
      }
      const macro = macros.get(key);
      if (!macro) { at = pos; continue; }
      if (++calls > 16000) throw new MacroLimit();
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
      const body = name === 'end' ? macro.end! : macro.body;
      charge(body.length);
      const template = body.includes('\\If') ? selectBranches(body, macro.args, values) : body;
      const replacement = template.replace(/\\[\\#]|#([1-9])|#/g, (token, n) => {
        if (token.startsWith('\\')) return token;
        const value = values[Number(n) - 1];
        if (value === undefined) throw Error('parameter');
        charge(value.length);
        return value;
      });
      const result = expand(replacement, depth + 1);
      charge(result.length);
      out += text.slice(start, at) + result;
      start = at = pos;
      names.add(key);
      if (name !== 'end') count++;
    }
    return out + text.slice(start);
  }
  function define({ name, macro }: Definition) {
    if (!macro.provide || !macros.has(name)) macros.set(name, macro);
  }
  function advance(position: number) {
    while (next < definitions.length && definitions[next]!.to <= position) {
      define(definitions[next++]!);
    }
  }
  return {
    visible, definitions, from, to, opaque, advance, define, maskComments, isBlock: (name: string) => blockNames.has(name),
    stats: () => ({ definitions: definitions.length, calls: count, names: [...names].slice(0, 40) }),
    expand(text: string) {
      return expand(text, 0).trim();
    },
  };
}
