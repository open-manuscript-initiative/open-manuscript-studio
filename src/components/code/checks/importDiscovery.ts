import type { Tree } from '@lezer/common';
import { type CodeLanguage, relativePath, scriptKey, validProjectPath } from '../../../model/codeFiles';
import { mask, ambiguousLiteral } from './callContext';
import { expressionReader, hole } from './importExpressions';
import { goImports } from './importGroups';
import { grammars } from './outline';
import { fileIndex, fits, scripts, type ProjectFile } from './project';

export type Discovery = {
  from: number; to: number; state: 'resolved' | 'possible' | 'runtime' | 'unmatched'; targets: number[];
};
export type Site = { skipProbe?: boolean; from: number; to: number; values: string[]; package?: boolean; module?: number };
export const discoveryLimit = 64;

const calls: Partial<Record<CodeLanguage, RegExp>> = {
  python: /(?<![\w.])(?:importlib\.import_module|__import__)\s*\(/g,
  r: /(?<![\w.])(?:source|sys\.source)\s*\(/g,
  julia: /(?<![\w.])(?:Base\.)?include\s*\(/g,
  lua: /(?<![\w.:])(?:require|dofile|loadfile)\s*\(/g,
  rust: /\b(?:(?:include|include_str|include_bytes)!|Library::new|dlm?open)\s*\(/g,
  c: /\b(?:dlopen|LoadLibrary[AW]?)\s*\(/g,
  cpp: /\b(?:dlopen|LoadLibrary[AW]?)\s*\(/g,
  java: /\b(?:Class\.forName|loadClass)\s*\(/g,
  csharp: /\b(?:Assembly\.Load(?:From|File)?|Type\.GetType|NativeLibrary\.Load)\s*\(/g,
  go: /(?<![\w.])(\w+)\.Open\s*\(/g,
  sql: /\bload_extension\s*\(/gi,
};

const lines: Partial<Record<CodeLanguage, RegExp>> = {
  c: /^[ \t]*#[ \t]*include[ \t]+(\w+)[ \t]*\r?$/gm,
  cpp: /^[ \t]*#[ \t]*include[ \t]+(\w+)[ \t]*\r?$/gm,
  php: /\b(?:include|require)(?:_once)?\b\s*([^;\n]+)/gi,
  shell: /(?:^|[;&|])[ \t]*(?:source|\.)[ \t]+([^;\n&|]+)/gm,
  powershell: /(?:^|;)[ \t]*(?:\.|Import-Module(?:[ \t]+-(?:Force|Global|PassThru|DisableNameChecking|NoClobber))*(?:[ \t]+-Name)?)[ \t]+([^;\n]+)/gim,
  ruby: /(?<![\w.])(?:Kernel\.)?(?:require_relative|require|load)(?=[ \t(])[ \t]*([^;\n]+)/g,
  sql: /\bATTACH[ \t]+(?:DATABASE[ \t]+)?(\S[^;\n]{0,511}?)[ \t]+AS\b/gi,
};

type Span = Pick<Site, 'from' | 'to'>;

// Work on the masked text so quotes and comments cannot terminate an
// argument. Preserve offsets even with nested calls, arrays and initializers.
function argumentsOf(text: string, start: number) {
  const stack: string[] = [], args: Span[] = [];
  let from = start;
  for (let i = start; i < Math.min(text.length, start + 513); i++) {
    const c = text[i]!;
    if (!stack.length && (c === ')' || c === ',')) {
      if (c === ',' || text.slice(from, i).trim()) args.push({ from, to: i });
      if (c === ')') return args;
      from = i + 1;
    } else if (c === '(' || c === '[' || c === '{') stack.push(c === '(' ? ')' : c === '[' ? ']' : '}');
    else if (c === ')' || c === ']' || c === '}') {
      if (stack.pop() !== c) return;
    }
  }
}

function pathArgument(text: string, start: number, language: CodeLanguage, callee: string) {
  const args = argumentsOf(text, start);
  if (!args?.length) return;
  if (language === 'r' || language === 'csharp') {
    const label = language === 'r' ? /^\s*file\s*=(?!=)\s*/ :
      /^\s*(?:typeName|assemblyRef|assemblyString|assemblyFile|path|libraryName)\s*:\s*/;
    for (const { from, to } of args) {
      const match = label.exec(text.slice(from, to));
      if (match) return { from: from + match[0].length, to };
    }
    if (language === 'r') return args.find(({ from, to }) => !/^\s*[\w.]+\s*=(?!=)/.test(text.slice(from, to)));
  }
  if (language === 'julia') return args.at(-1);
  if (language === 'rust' && callee.startsWith('dlmopen')) return args[1];
  return args[0];
}

// Keep flags, modifiers and trailing comments outside the probe. For
// parenthesized calls the path may be followed by other arguments or tests.
function linePath(text: string, language: CodeLanguage, from: number, to: number) {
  while (to > from && /\s/.test(text[to - 1]!)) to--;
  if (language === 'php' || language === 'ruby') {
    if (text[from] === '(') {
      const args = argumentsOf(text, from + 1);
      const closing = args?.at(-1)?.to;
      if (closing === undefined) return;
      if (language === 'ruby' || !/^\s*\./.test(text.slice(closing + 1, to))) return args?.[0];
    }
    if (language === 'ruby') {
      const end = /\s(?:if|unless|while|until|rescue)\b/.exec(text.slice(from, to));
      if (end) to = from + end.index;
    }
  }
  if (language === 'powershell') {
    if (text[from] === '-') return;
    if (text[from] === '(') {
      const end = argumentsOf(text, from + 1)?.at(-1)?.to;
      if (end === undefined) return;
      to = end + 1;
    } else {
      const end = text.slice(from, to).search(/[\s|]/);
      if (end >= 0) to = from + end;
    }
  }
  return { from, to };
}

function pluginBinding(source: string) {
  const { names, declared } = goImports(source);
  const binding = names.get('plugin') || 'plugin';
  if (binding === '_' || declared.has(binding)) return;
  for (const [path, alias] of names) {
    if (path !== 'plugin' && (alias || path.split('/').at(-1)) === binding) return;
  }
  return binding;
}

// Collect expressions only. Never invoke a loader, evaluate code, inspect
// environment variables or access a host filesystem during analysis.
// Use the same scope and expression rules for computed API names and imports.
export function defineConstants({ language, source }: ProjectFile, parsed: Tree, reader: ReturnType<typeof expressionReader>) {
  if (scripts.includes(language)) {
    // Take constant declarations and call sites from the syntax tree so JSX
    // text, regex literals and comments cannot masquerade as imports.
    parsed.iterate({ enter(node) {
      if (node.name !== 'VariableDefinition') return;
      const id = node.node, decl = id.parent;
      const op = id.nextSibling?.name === 'TypeAnnotation' ? id.nextSibling.nextSibling : id.nextSibling;
      const rhs = op?.name === 'Equals' ? op.nextSibling : null;
      const stable = decl?.name === 'VariableDeclaration' && decl.firstChild?.name === 'const' && decl.parent?.name === 'Script';
      reader.define(source.slice(node.from, node.to), node.from, stable && rhs ? source.slice(rhs.from, rhs.to) : '');
    } });
  } else if (language === 'python') {
    // Keep only simple module-level assignments. A parameter, local write
    // or augmented assignment invalidates a same-named constant.
    parsed.iterate({ enter(node) {
      if (node.name !== 'VariableName') return;
      const id = node.node, parent = id.parent;
      if (!parent) return;
      const assignment = parent.name === 'AssignStatement' && id.nextSibling?.name === 'AssignOp';
      const stable = assignment && parent.parent?.name === 'Script' && parent.from === id.from;
      if (assignment || parent.name === 'ParamList' || parent.name === 'UpdateStatement' ||
          parent.name === 'ForStatement' || parent.name === 'ImportStatement') {
        reader.define(source.slice(id.from, id.to), id.from, stable ? source.slice(id.nextSibling!.to, parent.to) : '');
      }
    } });
  }
}

export function importExpressions(file: ProjectFile, tree?: Tree, literals?: Set<number>) {
  const { language, source } = file;
  const sites: Site[] = [];
  if (!fits(source) || ambiguousLiteral(source, language)) return sites;
  const text = mask(source, language).text;
  const reader = expressionReader(language, source, text);
  function add(from: number, to: number, values?: string[], extra?: Partial<Site>) {
    if (sites.length > discoveryLimit) return;
    while (from < to && /\s/.test(source[from]!)) from++;
    while (to > from && /\s/.test(source[to - 1]!)) to--;
    if (from < to) sites.push({ from, to, values: values ?? reader.read(source.slice(from, to), from), ...extra });
  }
  if (scripts.includes(language)) {
    if (!/\b(?:require|import)\s*\(/.test(source)) return sites;
    const parsed = tree ?? grammars[language as keyof typeof grammars].parse(source);
    defineConstants(file, parsed, reader);
    parsed.iterate({ enter(node) {
      if (node.name !== 'DynamicImport' && node.name !== 'CallExpression') return;
      const first = node.node.firstChild;
      if (!first || (node.name === 'CallExpression' && (first.name !== 'VariableName' ||
          source.slice(first.from, first.to) !== 'require'))) return;
      const open = node.name === 'DynamicImport' ? first.nextSibling : node.node.getChild('ArgList')?.firstChild;
      const arg = open?.nextSibling;
      if (arg && arg.name !== ')' && !literals?.has(arg.from)) add(arg.from, arg.to);
    } });
    return sites;
  }
  if (language === 'python') {
    if (!/\b(?:import_module|__import__)\s*\(/.test(text)) return sites;
    defineConstants(file, tree ?? grammars.python.parse(source), reader);
  }
  const matcher = calls[language];
  const plugin = language === 'go' && text.includes('.Open') ? pluginBinding(source) : undefined;
  if (matcher) for (const match of text.matchAll(matcher)) {
    if (language === 'go' && match[1] !== plugin) continue;
    if (language === 'rust' && /\bfn\s+$/.test(text.slice(Math.max(0, match.index - 16), match.index))) continue;
    const arg = pathArgument(text, match.index + match[0].length, language, match[0]);
    if (arg) {
      // Rust include macros run at compile time. Never reinterpret an
      // arbitrary pointer as a path or try to read through it in a probe.
      const skip = language === 'rust' && (match[0].includes('!') ||
        match[0].startsWith('dl') && !/\.as_ptr\s*\(\s*\)\s*$/.test(text.slice(arg.from, arg.to)));
      add(arg.from, arg.to, undefined, skip ? { skipProbe: true } : undefined);
    }
    if (sites.length > discoveryLimit) break;
  }
  const pattern = lines[language];
  if (pattern) for (const m of text.matchAll(pattern)) {
    const from = m.index + m[0].lastIndexOf(m[1]!);
    if (language === 'ruby') {
      if (/\bdef\s+$/.test(text.slice(Math.max(0, m.index - 16), m.index)) || text[from] === '=') continue;
      // A bare require string usually names a library on Ruby's load path.
      // Keep that case out of the local file graph.
      if (/^(?:Kernel\.)?require\b/.test(m[0]) && /^(?:~+|\(\s*~+\s*\))$/.test(m[1]!.trim())) continue;
    }
    const arg = linePath(text, language, from, from + m[1]!.length);
    if (arg) add(arg.from, arg.to, undefined, language === 'c' || language === 'cpp' ? { skipProbe: true } : undefined);
    if (sites.length > discoveryLimit) break;
  }
  if (language === 'rust') {
    for (const m of text.matchAll(/#\s*\[\s*path\s*=\s*(~+)\s*\]\s*(?:pub\s+)?mod\s+(\w+)\s*;/g)) {
      const from = m.index + m[0].indexOf('~');
      add(from, from + m[1]!.length, undefined, { module: m.index + m[0].lastIndexOf(m[2]!) });
    }
  }
  if (language === 'go') {
    for (const m of text.matchAll(/^[ \t]*import[ \t]+(\([^)]*\)|(?:[\w.]+\s+)?~+)/gm)) {
      for (const literal of m[1]!.matchAll(/~+/g)) {
        const from = m.index + m[0].indexOf(m[1]!) + literal.index;
        add(from, from + literal[0].length, undefined, { package: true });
      }
    }
  }
  if (language === 'java' || language === 'csharp') {
    const pattern = language === 'java' ? /\bimport\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;/g :
      /\busing\s+(?:(?:static|\w+\s*=)\s*)?([\w.]+)\s*;/g;
    for (const m of text.matchAll(pattern)) {
      const from = m.index + m[0].lastIndexOf(m[1]!);
      add(from, from + m[1]!.length, [m[1]!], { package: true });
    }
  }
  return sites.sort((a, b) => a.from - b.from);
}

// Index declared namespaces, not filename stems. A package can legitimately
// span several files. An ambiguous class or path never selects the first hit.
export function importResolver(files: ProjectFile[], index: ReturnType<typeof fileIndex>) {
  const packages = new Map<string, number[]>(), types = new Map<string, number[]>();
  const mods = index.lookup('go.mod');
  const mod = mods.length === 0 ? 'studio' : mods.length === 1 ?
    /^module[ \t]+([\w./-]+)[ \t]*$/m.exec(files[mods[0]!]!.source)?.[1] : undefined;
  function register(map: Map<string, number[]>, name: string, i: number) {
    const list = map.get(name) ?? [];
    if (!list.includes(i)) list.push(i);
    map.set(name, list);
  }
  function declarations({ name, language, source }: ProjectFile, i: number) {
    if (!['go', 'java', 'csharp'].includes(language) || !validProjectPath(name) || name.startsWith('vendor/') || !fits(source)) return;
    const text = mask(source, language).text;
    if (language === 'go') {
      if (mod && !name.endsWith('_test.go') && /^package\s+\w+/m.test(text)) {
        const dir = name.split('/').slice(0, -1).join('/');
        register(packages, 'go:' + mod + (dir ? '/' + dir : ''), i);
      }
      return;
    }
    const ns = (language === 'java' ? /\bpackage\s+([\w.]+)\s*;/ : /\bnamespace\s+([\w.]+)\s*[{;]/).exec(text)?.[1];
    if (ns) register(packages, language + ':' + ns, i);
    for (const match of text.matchAll(/\b(?:class|record|struct|interface|enum)\s+(\w+)/g)) {
      register(types, language + ':' + (ns ? ns + '.' : '') + match[1], i);
    }
  }
  let indexed = false;
  return (i: number, site: Site): Discovery | undefined => {
    const file = files[i]!, { language } = file;
    if (!indexed && ['java', 'csharp', 'go'].includes(language)) {
      files.forEach(declarations);
      indexed = true;
    }
    const matches = new Set<number>();
    let unresolved = false, ambiguous = false;
    for (const value of site.values) {
      if (value.includes(hole)) {
        unresolved = true;
        // A single unknown filename component can narrow the choices, but
        // even one candidate is not proof of a runtime value.
        const [prefix, suffix, extra] = value.split(hole);
        if (extra === undefined && prefix && suffix?.startsWith('.') && prefix.endsWith('/') &&
            (!scripts.includes(language) || prefix.startsWith('.'))) {
          const template = relativePath(file.name, prefix + 'X' + suffix);
          if (template && !template.startsWith('vendor/')) {
            const dir = template.slice(0, -suffix.length - 1);
            files.forEach(({ name }, j) => {
              if (validProjectPath(name) && name.startsWith(dir) && name.endsWith(suffix) &&
                  !name.slice(dir.length).includes('/') && j !== i && matches.size < 16) matches.add(j);
            });
          }
        }
        continue;
      }
      if (!value || value.length > 255 || /[\p{Cc}\p{Cf}\\]/u.test(value)) { unresolved = true; continue; }
      let ids: number[] = [];
      let many = false;
      if (site.package || (language === 'java' || language === 'csharp') && !value.includes('/')) {
        const key = language + ':' + value.replace(/\.\*$/, '');
        const pkg = site.package && packages.get(key);
        if (pkg) { ids = pkg.filter(j => j !== i); many = true; }
        else ids = types.get(key) ?? (site.package && language === 'java' ? types.get(key.slice(0, key.lastIndexOf('.'))) : undefined) ?? [];
        if (language === 'csharp' && !site.package && !ids.length && value.endsWith('.dll')) ids = index.lookup(value);
      } else if (scripts.includes(language)) {
        const key = scriptKey(file.name, value);
        if (key) ids = index.script(key);
      } else if (language === 'python') {
        if (/^[\p{ID_Start}_][\p{ID_Continue}]*(?:\.[\p{ID_Start}_][\p{ID_Continue}]*)*$/u.test(value)) {
          ids = index.python(value.replaceAll('.', '/') + '.py');
        }
      } else {
        const ext = language === 'ruby' ? '.rb' : language === 'lua' ? '.lua' : '';
        const name = value.endsWith(ext) ? value : value + ext;
        const key = relativePath(language === 'lua' && !name.startsWith('.') ? '' : file.name, name);
        if (key) ids = index.lookup(key);
      }
      if (!many && ids.length > 1 || ids.some(j => index.lookup(files[j]!.name).length !== 1)) ambiguous = true;
      for (const id of ids) matches.add(id);
    }
    if (site.package && !matches.size) return;
    const state = unresolved && !matches.size ? 'runtime' : unresolved || ambiguous || site.values.length > 1 ? 'possible' :
      matches.size ? 'resolved' : 'unmatched';
    return { from: site.from, to: site.to, targets: [...matches], state };
  };
}

// Only direct, top-level, already completed assignments can supply a module
// binding. A conditional import must not become an unconditional new load.
export function loadedModules(files: ProjectFile[], index: ReturnType<typeof fileIndex>, limit: number, tree?: Tree, after = 0) {
  const file = files[0]!, { source, language } = file;
  const bindings = new Map<number, { name: string; at: number } | null>();
  const resolve = importResolver(files, index);
  for (const site of importExpressions(file, tree)) {
    if (site.package || site.from < after || site.to > limit) continue;
    const item = resolve(0, site);
    if (!item?.targets.length) continue;
    const start = source.lastIndexOf('\n', site.from - 1) + 1;
    const before = source.slice(start, site.from);
    const match = language === 'python' ? /^(\w+)\s*=\s*(?:importlib\.import_module|__import__)\s*\(\s*$/.exec(before) :
      language === 'lua' ? /^local\s+(\w+)\s*=\s*require\s*\(\s*$/.exec(before) :
        /^const\s+(\w+)\s*=\s*(?:await\s+import|require)\s*\(\s*$/.exec(before);
    const name = match?.[1];
    let node = tree?.resolveInner(site.from, 1);
    while (node?.parent && node.parent.name !== 'Script') node = node.parent;
    const top = !tree || (node && node.from === start && ['VariableDeclaration', 'AssignStatement'].includes(node.name));
    const complete = /^[ \t]*\)[ \t]*;?[ \t]*(?:\r?\n|$)/.test(source.slice(site.to));
    const binding = name && top && complete && name.length <= 128 && item.state === 'resolved' &&
      !(before.includes('__import__') && site.values[0]?.includes('.')) ?
      { name, at: start + before.slice(0, before.indexOf('=')).lastIndexOf(name) } : null;
    for (const j of item.targets) bindings.set(j, bindings.has(j) ? null : binding);
  }
  return bindings;
}
