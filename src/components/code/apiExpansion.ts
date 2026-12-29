import type { Tree } from '@lezer/common';
import type { SourceUnit } from '../../editor/codeDocument';
import { parameters } from './checks/callContext';
import { expressionReader } from './checks/importExpressions';
import { defineConstants } from './checks/importDiscovery';
import { scripts } from './checks/project';

export type ApiSite = {
  from: number;
  mechanism: string;
  kind: 'definition' | 'reference' | 'expansion';
  names: string[];
};
const identifier = /^[\p{ID_Start}_$][\p{ID_Continue}$-]*(?:[.:][\p{ID_Start}_$][\p{ID_Continue}$-]*)*[?!]?$/u;
const limit = 256;

// Use the actual grammar's token boundaries. Strings are placeholders in
// matching, and read from the original source only for a bounded expression.
export function tokenMask(source: string, tree: Tree) {
  const clean = source.split('');
  tree.iterate({
    enter(node) {
      const comment = /comment|JSXText|regexp|regexliteral/i.test(node.name);
      if (!comment && !/string|quoted|charliteral|heredoc|^TextInterpolation$/i.test(node.name)) return;
      for (let i = node.from; i < node.to; i++)
        if (clean[i] !== '\n' && clean[i] !== '\r') clean[i] = comment ? ' ' : '~';
      return false;
    },
  });
  return clean.join('');
}

// Parameter index of a generated or reflected name. Looking up an existing
// method is never a declaration. A projected name is not proof of execution.
type Rule = [RegExp, number, ApiSite['kind'], number?];
const javascript: Rule[] = [
  [/\b(?:Object|Reflect)\.defineProperty\s*\(/g, 1, 'definition', 0],
  [/\bReflect\.set\s*\(/g, 1, 'definition', 0],
  [/\bReflect\.get\s*\(/g, 1, 'reference', 0],
  [/\b(?:eval|Function|Proxy)\s*\(/g, -1, 'expansion'],
];
const calls: Partial<Record<SourceUnit['language'], Rule[]>> = {
  python: [
    [/\bsetattr\s*\(/g, 1, 'definition', 0],
    [/\bgetattr\s*\(/g, 1, 'reference', 0],
    [/\btype\s*\(/g, 0, 'definition'],
    [/\b(?:exec|eval|__getattr__|__init_subclass__)\s*\(/g, -1, 'expansion'],
  ],
  ruby: [
    [/\b(?:define_method|define_singleton_method|const_set)\s*\(/g, 0, 'definition'],
    [/\b(?:send|public_send|const_get)\s*\(/g, 0, 'reference'],
    [/\b(?:class_eval|module_eval|instance_eval|eval)\s*\(/g, -1, 'expansion'],
  ],
  php: [
    [/\bdefine\s*\(/gi, 0, 'definition'],
    [/\bclass_alias\s*\(/gi, 1, 'definition'],
    [/\b(?:call_user_func|call_user_func_array|constant)\s*\(/gi, 0, 'reference'],
    [/\b(?:eval|__call|__callStatic)\s*\(/gi, -1, 'expansion'],
  ],
  r: [
    [/\b(?:assign|setMethod|setGeneric|setClass)\s*\(/g, 0, 'definition'],
    [/\b(?:get|do.call)\s*\(/g, 0, 'reference'],
    [/\beval\s*\(/g, -1, 'expansion'],
  ],
  lua: [
    [/\brawset\s*\(/g, 1, 'definition', 0],
    [/\brawget\s*\(/g, 1, 'reference', 0],
    [/\b(?:load|string\.dump|setmetatable)\s*\(/g, -1, 'expansion'],
  ],
  julia: [
    [/\b(?:eval|include_string|generated)\s*\(/g, -1, 'expansion'],
    [/\bgetfield\s*\(/g, 1, 'reference', 0],
  ],
  java: [
    [/\b(?:getDeclaredMethod|getMethod|getField|getDeclaredField|Class\.forName)\s*\(/g, 0, 'reference'],
    [/\b(?:newProxyInstance|defineClass)\s*\(/g, -1, 'expansion'],
  ],
  csharp: [
    [/\b(?:GetMethod|GetProperty|GetField|GetType)\s*\(/g, 0, 'reference'],
    [/\b(?:DefineMethod|DefineType|DefineProperty|DefineField)\s*\(/g, 0, 'definition'],
  ],
  go: [
    [/\b(?:MethodByName|FieldByName|Lookup)\s*\(/g, 0, 'reference'],
    [/\breflect\.(?:MakeFunc|StructOf)\s*\(/g, -1, 'expansion'],
  ],
  c: [[/\b(?:dlsym|GetProcAddress)\s*\(/g, 1, 'reference']],
  cpp: [[/\b(?:dlsym|GetProcAddress)\s*\(/g, 1, 'reference']],
  rust: [[/\b(?:concat_idents|include|paste)!\s*\(/g, -1, 'expansion']],
  sql: [[/\b(?:create_function|create_aggregate)\s*\(/gi, 0, 'definition']],
};
const opaque: Partial<Record<SourceUnit['language'], RegExp>> = {
  python: /(?:^[ \t]*@[\w.]+|\bmetaclass\s*=)/gm,
  java: /@[\w.]+/g,
  csharp: /\[(?:GeneratedRegex|LibraryImport|GeneratedCode|JsonSerializable)\b/g,
  rust: /#\s*\[\s*(?:derive|proc_macro|cfg_attr)\b/g,
  julia: /@(?:generated|eval)\b/g,
  shell: /\b(?:eval|declare\s+-f)\b/g,
  powershell: /\b(?:Invoke-Expression|iex|Add-Type)\b/gi,
  ruby: /\b(?:method_missing|class_eval|module_eval|instance_eval)\b(?!\s*\()/g,
  sql: /\b(?:execute\s+immediate|exec(?:ute)?\s*\(|sp_executesql|prepare\b)/gi,
  latex: /\\(?:directlua|scantokens|expandafter)\b/g,
};
export function apiSites(file: SourceUnit, tree: Tree, clean: string) {
  const { language, source } = file;
  const js = scripts.includes(language);
  const reader = expressionReader(language, source, clean);
  defineConstants(file, tree, reader);
  const sites: ApiSite[] = [];
  function add(from: number, mechanism: string, kind: ApiSite['kind'], names: string[] = []) {
    if (sites.length >= limit) throw Error('API expansion limit');
    const valid = names.length && names.every(name => name.length <= 192 && identifier.test(name));
    sites.push({ from, mechanism, kind, names: valid ? [...new Set(names)] : [] });
  }
  function values(raw: string, at: number) {
    return (language === 'ruby' || language === 'julia') && /^:\w+[?!]?$/.test(raw)
      ? [raw.slice(1)]
      : reader.read(raw, at);
  }
  for (const [pattern, index, kind, owner] of js ? javascript : (calls[language] ?? [])) {
    for (const match of clean.matchAll(pattern)) {
      const mechanism = match[0].slice(0, -1).trimEnd();
      if (index < 0) {
        add(match.index, mechanism, kind);
        continue;
      }
      const args = parameters(source, clean, match.index + match[0].length - 1)?.parts;
      if (mechanism === 'type' && args?.length !== 3) continue;
      if (!args?.[index]) {
        if (!args) add(match.index, mechanism, kind);
        continue;
      }
      const receiver = owner !== undefined ? args[owner] : undefined;
      const names = values(args[index]!, match.index);
      const prefix = receiver && receiver !== 'globals()' ? receiver + '.' : '';
      add(
        match.index,
        mechanism,
        kind,
        names.map(name => prefix + name)
      );
    }
  }
  if (js || language === 'python' || language === 'lua') {
    // Limit computed assignments to a simple receiver. Never index a read.
    for (const m of clean.matchAll(
      /(?<![\w.])([\w$]+(?:\.[\w$]+){0,4}|globals\(\))\s*\[([^\]\n]{1,512})\]\s*=(?!=|>)/g
    )) {
      const expr = source.slice(m.index + m[0].indexOf('[') + 1, m.index + m[0].lastIndexOf(']'));
      const receiver = m[1] === 'globals()' ? '' : m[1] + '.';
      add(
        m.index,
        'computed key',
        'definition',
        values(expr, m.index).map(name => receiver + name)
      );
    }
  }
  if (js) {
    tree.iterate({
      enter(ref) {
        if (ref.name === 'CallExpression') {
          const target = ref.node.firstChild;
          const method = target && source.slice(target.from, target.to);
          if (method !== 'Object.assign' && method !== 'Object.defineProperties') return;
          const receiver = ref.node.getChild('ArgList')?.firstChild?.nextSibling;
          if (!receiver) return;
          const base = source.slice(receiver.from, receiver.to);
          for (let arg = receiver.nextSibling; arg; arg = arg.nextSibling) {
            if (arg.name === ',' || arg.name === ')') continue;
            if (arg.name !== 'ObjectExpression' || !identifier.test(base)) {
              add(arg.from, method, 'expansion');
              continue;
            }
            for (const prop of arg.getChildren('Property')) {
              const id = prop.getChild('PropertyDefinition'),
                left = prop.getChild('['),
                right = prop.getChild(']');
              const string = prop.getChild('String');
              const names = id
                ? [source.slice(id.from, id.to)]
                : left && right
                  ? values(source.slice(left.to, right.from), prop.from)
                  : string && prop.firstChild?.from === string.from
                    ? values(source.slice(string.from, string.to), prop.from)
                    : [];
              add(
                prop.from,
                method,
                'definition',
                names.map(name => base + '.' + name)
              );
            }
          }
          return;
        }
        if (!['MethodDeclaration', 'PropertyDeclaration'].includes(ref.name)) return;
        const left = ref.node.getChild('[');
        if (!left) return;
        const end = ref.node.getChild(']')?.from;
        const owner = ref.node.parent?.parent?.getChild('VariableDefinition');
        const prefix = owner ? source.slice(owner.from, owner.to) + '.' : '';
        add(
          ref.from,
          'computed member',
          'definition',
          end ? values(source.slice(left.to, end), ref.from).map(name => prefix + name) : []
        );
      },
    });
    for (const m of clean.matchAll(/\b((?:module\.)?exports\.[\w$]+)\s*=(?!=|>)/g))
      add(m.index, 'CommonJS', 'definition', [m[1]!]);
  }
  if (language === 'ruby')
    for (const m of clean.matchAll(
      /\b(define_method|define_singleton_method|attr_reader|attr_writer|attr_accessor)[ \t]+(:\w+[!?]?|~+|\w+)/g
    )) {
      const at = m.index + m[0].length - m[2]!.length;
      add(m.index, m[1]!, 'definition', values(source.slice(at, at + m[2]!.length), at));
    }
  if (language === 'powershell')
    for (const m of clean.matchAll(/\b(?:Set-Item|New-Item)\s+(?:-Path\s+)?function:\\?([\w-]+|\$\w+)/gi))
      add(m.index, 'Function provider', 'definition', m[1]!.startsWith('$') ? values(m[1]!, m.index) : [m[1]!]);
  if (language === 'shell')
    for (const m of clean.matchAll(/\balias[ \t]+([\w-]+)=/g)) add(m.index, 'alias', 'definition', [m[1]!]);
  if (language === 'julia')
    for (const m of clean.matchAll(/@eval\s+(?:function\s+)?([\w!]+)\s*\(/g))
      add(m.index, '@eval function', 'definition', [m[1]!]);
  if (language === 'latex')
    for (const m of clean.matchAll(/\\csname\s*([^\\\n]{1,192})\\endcsname/g))
      add(
        m.index,
        'csname',
        /\\(?:gdef|def|edef|xdef)\s*$/.test(clean.slice(Math.max(0, m.index - 64), m.index))
          ? 'definition'
          : 'reference',
        [m[1]!.trim()]
      );
  // Inspect the declaration header of a literal program only. Computed
  // programs remain opaque. Never show the program text or run it here.
  const literalProgram =
    language === 'sql'
      ? /\bexecute\s+immediate\s+(~+)\s*(?=;|$)/gim
      : language === 'shell'
        ? /\beval[ \t]+(~+)[ \t]*(?=;|$)/gm
        : undefined;
  if (literalProgram)
    for (const m of clean.matchAll(literalProgram)) {
      const start = m.index + m[0].indexOf('~');
      const literal = source.slice(start, start + m[1]!.length);
      if (literal[0] !== "'" || !literal.endsWith("'")) continue;
      const header =
        language === 'sql'
          ? /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE|VIEW|TABLE)\s+([\w.]+)(?=\s|\()/i
          : /^\s*(?:function\s+)?([\w-]+)\s*\(\s*\)\s*\{/;
      const name = header.exec(literal.slice(1, -1))?.[1];
      if (name) add(start, 'literal program', 'definition', [name]);
    }
  if (language === 'go')
    tree.iterate({
      enter(n) {
        if (/comment/i.test(n.name) && source.startsWith('//go:generate ', n.from))
          add(n.from, 'go:generate', 'expansion');
      },
    });
  if (language === 'c' || language === 'cpp' || language === 'rust') macroSites(language, clean, add);
  const pattern = opaque[language];
  if (pattern) for (const m of clean.matchAll(pattern)) add(m.index, m[0].trim(), 'expansion');
  return sites.sort((a, b) => a.from - b.from);
}

// Only project single-identifier templates. No execution, include search,
// recursive expansion or guessing the output of procedural macros.
function macroSites(
  language: string,
  clean: string,
  add: (from: number, mechanism: string, kind: ApiSite['kind'], names?: string[]) => void
) {
  const rust = language === 'rust';
  const macros = new Map<string, { at: number; prefix: string; suffix: string } | null>();
  const pattern = rust
    ? /\bmacro_rules!\s*(\w+)\s*\{\s*\(\s*\$(\w+):ident\s*\)\s*=>\s*\{\s*(?:pub\s+)?(?:fn|struct|enum|type|mod)\s+\$(\w+)\b/g
    : /^[ \t]*#[ \t]*define[ \t]+(\w+)\((\w+)\)[ \t]+([^\n]{1,512})$/gm;
  for (const m of clean.matchAll(pattern)) {
    const [, macro, variable, body] = m;
    const template = rust ? undefined : /(?:^|\s)((?:\w+\s*##\s*){0,2}\w+)\s*\(/.exec(body!);
    const parts = template?.[1]?.split(/\s*##\s*/) ?? [];
    const at = parts.indexOf(variable!);
    const valid = rust ? variable === body : at >= 0 && at === parts.lastIndexOf(variable!);
    macros.set(
      macro!,
      valid && !macros.has(macro!)
        ? { at: m.index, prefix: parts.slice(0, at).join(''), suffix: parts.slice(at + 1).join('') }
        : null
    );
  }
  for (const m of clean.matchAll(rust ? /\b(\w+)!\s*\(\s*(\w+)\s*\)/g : /\b(\w+)\(\s*(\w+)\s*\)/g)) {
    if (!rust && (!macros.has(m[1]!) || /#\s*define\s*$/.test(clean.slice(Math.max(0, m.index - 64), m.index))))
      continue;
    const spec = macros.get(m[1]!);
    add(
      m.index,
      m[1]! + (rust ? '!' : ''),
      'definition',
      spec && spec.at < m.index ? [spec.prefix + m[2] + spec.suffix] : []
    );
  }
}
