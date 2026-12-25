import { fileIndex } from '../../../model/codeFiles';
import { annotationType, pythonChecks, type Signature } from './pythonTypes';
import type { Report } from './protocol';
import { parser } from '@lezer/python';
import type { SyntaxNode } from '@lezer/common';
import { hitLimit, type Location, type SearchReport } from '../../../model/projectSearch';
import { fits, withinBudget } from './project';
import { literalMatches, pythonBuiltin } from './functionCatalog';
import { pythonHelp } from './pythonHelp';
import { pythonRename, type PythonIndex } from './pythonRename';
import { signatureList, maxSignatures, type Help, type Suggestions, type SymbolRequest } from './symbols';

type Scope = { fn?: Binding; parent?: Scope; names: Map<string, Binding>; owner?: Binding };
type Binding = {
  site?: Location;
  signature?: Signature;
  declared?: () => Binding | undefined;
  primitive?: string;
  explicit?: boolean;
  declaration?: SyntaxNode;
  overloads?: SyntaxNode[];
  parameters?: Map<string, Binding>;
  members?: Scope;
  alias?: () => Binding | undefined;
  value?: () => Binding | undefined;
  returns?: () => Binding | undefined;
};
const scope = (parent?: Scope): Scope => ({ names: new Map(), parent });
function lookup(env: Scope | undefined, name: string): Binding | undefined {
  for (; env; env = env.parent) if (env.names.has(name)) return env.names.get(name);
}
function children(node: SyntaxNode) {
  const parts: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) parts.push(child);
  return parts;
}

// Resolve lazily after indexing all files. Import aliases share identity with
// their target, while assigning an instance gives it a separate definition.
export function pythonSymbols(request: SymbolRequest) {
  const result = analyzePython(request);
  if (!result || !('occurrences' in result)) return result;
  if (request.mode !== 'rename') return;
  return pythonRename(request.files, request.position, request.next, result, files => {
    const checked = analyzePython({ ...request, files });
    return checked && 'occurrences' in checked ? checked : undefined;
  });
}

export function checkPythonTypes(files: SymbolRequest['files'], reports: Report[]) {
  const paths = fileIndex(files);
  const valid = files.flatMap((file, i) => {
    const key = paths.pythonPath(file.name);
    return key && paths.python(key).length === 1 && file.language === 'python' && fits(file.source) &&
    !reports[i]?.issues.some(issue => ['syntax', 'incomplete', 'indent', 'colon', 'duplicateFile'].includes(issue.rule)) ? [i] : [];
  });
  if (!valid.length) return;
  if (files.some(file => file.language === 'json' && file.name === 'omi.lock.json')) {
    files.forEach((file, i) => { if (file.name === 'omi.lock.json') valid.push(i); });
  }
  const checks: (() => void)[] = [];
  analyzePython({ files: valid.map(i => files[i]!), mode: 'references', position: 0 },
    { reports: valid.map(i => reports[i]!), checks });
  for (const check of checks) check();
}

function analyzePython({ files, position, mode }: SymbolRequest, diagnostics?: { reports: Report[]; checks: (() => void)[] }): PythonIndex | Help | Suggestions | SearchReport | undefined {
  if (!withinBudget(files) || files[0]?.language !== 'python') return;
  const renaming = mode === 'rename';
  let unsafe = false;
  let call: { args: SyntaxNode; fn: () => Binding | undefined } | undefined;
  const paths = fileIndex(files);
  const modules = new Map<string, Binding>();
  const uses: { site: Location; resolve: () => Binding | undefined }[] = [];
  let active: Scope | undefined;
  let receiver: (() => Binding | undefined) | undefined;
  let inLiteral = false;
  const builtins = scope();
  for (const [type, methods] of Object.entries({
    str: 'capitalize casefold count endswith find format index isdigit join lower lstrip partition replace rsplit rstrip split splitlines startswith strip title upper',
    list: 'append clear copy count extend index insert pop remove reverse sort',
    dict: 'clear copy fromkeys get items keys pop popitem setdefault update values',
    set: 'add clear copy difference discard intersection pop remove union update',
    int: 'bit_count bit_length to_bytes', float: 'as_integer_ratio is_integer hex',
  })) {
    const members = scope();
    for (const key of methods.split(' ')) members.names.set(key, {});
    builtins.names.set(type, { members, primitive: type });
  }
  for (const key of 'abs all any bool enumerate filter len map max min open print range round sorted sum tuple type zip'.split(' ')) {
    builtins.names.set(key, {});
  }

  for (const key of ['bool', 'tuple', 'None', 'bytes']) builtins.names.set(key, { primitive: key });

  // Limit cyclic imports and recursive assignments, including long alias chains.
  const visiting = new Set<Binding>();
  function follow(binding: Binding | undefined, value = false): Binding | undefined {
    if (!binding || visiting.size >= 48 || visiting.has(binding)) return;
    visiting.add(binding);
    try {
      if (binding.alias && !(renaming && !value && binding.explicit)) return follow(binding.alias(), value) ?? binding;
      return value && binding.value ? binding.value() : binding;
    } finally { visiting.delete(binding); }
  }
  function moduleAt(path: string): Binding {
    let item = modules.get(path);
    if (!item) {
      item = { members: scope(builtins) };
      modules.set(path, item);
      const dot = path.lastIndexOf('.');
      if (dot >= 0) moduleAt(path.slice(0, dot)).members!.names.set(path.slice(dot + 1), item);
    }
    return item;
  }

  for (const [index, file] of files.entries()) {
    if (file.language !== 'python') continue;
    if (!fits(file.source)) return;
    const key = paths.pythonPath(file.name);
    if (!key || paths.python(key).length !== 1) {
      if (index === 0 || renaming && key) return;
      continue;
    }
    const path = key.replace(/\.py$/i, '').replaceAll('/', '.');
    const root = moduleAt(path);
    if (root.site) return;
    root.site = { index, from: 0, to: 0 };
    const text = (node: SyntaxNode) => file.source.slice(node.from, node.to);
    const site = ({ from, to }: SyntaxNode) => ({ index, from, to });
    const bind = (env: Scope, node: SyntaxNode) => {
      const key = text(node);
      const existing = env.names.get(key);
      if (existing?.alias || (existing && node.parent?.name === 'ImportStatement')) unsafe = true;
      const item: Binding = existing ?? { site: site(node) };
      env.names.set(key, item);
      return item;
    };
    function expression(node: SyntaxNode | null, env: Scope, value = true): Binding | undefined {
      if (!node) return;
      if (node.name === 'VariableName') return follow(lookup(env, text(node)), value);
      if (node.name === 'MemberExpression' && node.lastChild?.name === 'PropertyName') {
        return follow(expression(node.firstChild, env)?.members?.names.get(text(node.lastChild)), value);
      }
      if (node.name === 'CallExpression') {
        const fn = expression(node.firstChild, env);
        if (!fn || visiting.size >= 48 || visiting.has(fn)) return;
        visiting.add(fn);
        try { return fn.members || fn.primitive ? fn : fn.returns?.(); }
        finally { visiting.delete(fn); }
      }
      if (node.name === 'TypeDef') {
        const annotation = node.lastChild;
        const resolved = expression(annotation?.lastChild?.name === 'Subscript' ? annotation.firstChild : annotation, env);
        const kind = annotation && annotationType(text(annotation));
        if (kind && (kind.includes('[') || kind.includes('|'))) return { ...resolved, primitive: kind };
        return resolved;
      }
      if (node.name === 'ParenthesizedExpression' || node.name === 'UnaryExpression' && ['+', '-'].includes(node.firstChild?.name ?? '')) {
        return expression(node.firstChild?.nextSibling ?? null, env);
      }
      const type = new Map([['String', /^b/i.test(text(node)) ? 'bytes' : 'str'], ['Boolean', 'bool'], ['None', 'None'], ['TupleExpression', 'tuple'], ['ArrayExpression', 'list'], ['DictionaryExpression', 'dict'],
        ['SetExpression', 'set'], ['Number', /j$/i.test(text(node)) ? '' : !/^0x/i.test(text(node)) && /[.e]/i.test(text(node)) ? 'float' : 'int']]).get(node.name);
      if (type) return builtins.names.get(type);
    }
    function imports(node: SyntaxNode, env: Scope) {
      const parts = children(node);
      if (parts.some(n => n.name === '*')) unsafe = true;
      const split = parts.findIndex(n => n.name === 'import');
      const base = parts.slice(1, split);
      const dots = base.findIndex(n => n.name === 'VariableName');
      const up = dots < 0 ? base.length : dots;
      const prefix = up ? path.split('.').slice(0, -up) : [];
      for (const n of base.filter(n => n.name === 'VariableName')) {
        prefix.push(text(n));
        const key = prefix.join('.');
        uses.push({ site: site(n), resolve: () => modules.get(key) });
      }
      if (!index && split > 0 && position >= parts[split]!.to && (position <= node.to ||
          /^[ \t]*$/.test(file.source.slice(node.to, position)))) {
        receiver = () => modules.get(prefix.join('.'));
      }
      for (let i = split + 1; i < parts.length; i++) {
        const first = parts[i]!;
        if (first.name !== 'VariableName') continue;
        const names = [first];
        while (parts[i + 1]?.name === '.' && parts[i + 2]?.name === 'VariableName') names.push(parts[i += 2]!);
        const alias = parts[i + 1]?.name === 'as' ? parts[i += 2] : undefined;
        const key = [...prefix, ...names.map(text)].join('.');
        const target = () => modules.get(key) ?? modules.get(prefix.join('.'))?.members?.names.get(text(first));
        const local = bind(env, alias ?? first);
        local.explicit = !!alias;
        local.alias = !alias && names.length > 1 ? () => modules.get(text(first)) : target;
        if (alias) uses.push({ site: site(alias), resolve: () => follow(local) });
        names.forEach((n, j) => uses.push({ site: site(n), resolve: () => j === names.length - 1
          ? follow(target() ?? (renaming ? undefined : local)) : modules.get(names.slice(0, j + 1).map(text).join('.')) }));
      }
    }
    function bindTarget(node: SyntaxNode, env: Scope) {
      if (node.name === 'VariableName') bind(env, node);
      else if (['TupleExpression', 'ArrayExpression', 'ParenthesizedExpression'].includes(node.name)) {
        for (const child of children(node)) bindTarget(child, env);
      }
    }
    const report = diagnostics?.reports[index];
    const checker = report && pythonChecks(report, file.source);
    function infer(node: SyntaxNode, env: Scope) {
      // A type object in value position is not an instance of that type.
      if (node.name === 'VariableName' && lookup(env, text(node))?.primitive) return;
      return expression(node, env)?.primitive;
    }
    function visit(node: SyntaxNode, env: Scope) {
      const inside = index === 0 && node.from <= position && position <= node.to;
      if (inside) active = env;
      if (node.name === 'ImportStatement') return imports(node, env);
      if (checker && node.name === 'ArgList' && node.parent?.name === 'CallExpression') {
        const callee = node.parent.firstChild;
        diagnostics!.checks.push(() => {
          const fn = expression(callee, env);
          const signature = fn?.signature ?? fn?.members?.names.get('__init__')?.signature;
          if (!signature || signature.params.size > 128 || (signature.method && fn?.signature && callee?.name !== 'MemberExpression')) return;
          if (signature.method && callee?.name === 'MemberExpression' && expression(callee.firstChild, env, false)?.members?.owner) return;
          checker.call(node, signature, value => infer(value, env));
        });
      }
      if (checker && node.name === 'ReturnStatement' && env.fn?.returns && !node.getChild(',')) {
        const value = node.firstChild?.nextSibling;
        diagnostics!.checks.push(() => checker.compare('pyReturn', value ?? node, env.fn?.returns?.()?.primitive,
          value ? infer(value, env) : 'None', child => infer(child, env)));
      }
      if (inside && node.name === 'ArgList' && node.parent?.name === 'CallExpression' && position > node.from &&
          (node.lastChild?.name !== ')' || position < node.to)) {
        const callee = node.parent.firstChild;
        call = { args: node, fn: () => expression(callee, env) };
      }
      if (node.name === 'VariableName' && node.parent?.name === 'ArgList' && node.nextSibling?.name === 'AssignOp') {
        const callee = node.parent.parent?.firstChild;
        uses.push({ site: site(node), resolve: () => {
          const fn = expression(callee ?? null, env);
          return (fn?.parameters ?? fn?.members?.names.get('__init__')?.parameters)?.get(text(node));
        } });
        return;
      }
      if (inside && ['Comment', 'String'].includes(node.name)) inLiteral = true;
      if (inside && node.name === 'MemberExpression' && node.getChild('.') && position >= node.getChild('.')!.to) {
        receiver = () => expression(node.firstChild, env);
      }
      if (node.name === 'VariableName' || node.name === 'PropertyName') {
        uses.push({ site: site(node), resolve: () => expression(node.name === 'PropertyName' ? node.parent : node, env, false) });
        return;
      }
      const id = node.getChild('VariableName');
      if (id && (node.name === 'ClassDefinition' || node.name === 'FunctionDefinition')) {
        const item = bind(env, id);
        if (item.declaration) unsafe = true;
        if ((mode === 'signature' || mode === 'info') && node.name === 'FunctionDefinition' && node.parent?.name === 'DecoratedStatement' &&
            node.parent.getChildren('Decorator').some(d => /^@\s*(?:typing\.)?overload\b/.test(text(d)))) {
          item.overloads ??= [];
          if (item.overloads.length < maxSignatures) item.overloads.push(node);
        }
        item.declaration = node;
        const nested = scope(env.owner ? env.parent : env);
        if (node.name === 'ClassDefinition') {
          item.members = nested;
          nested.owner = item;
        } else {
          item.parameters = new Map();
          nested.fn = item;
          const params = node.getChild('ParamList');
          if (checker && node.parent?.name !== 'DecoratedStatement' && !node.getChild('async') && params &&
              !children(params).some(n => ['*', '**'].includes(n.name)) && !text(params).includes('/')) {
            item.signature = { params: new Map(), method: !!env.owner };
          }
          const returns = node.getChild('TypeDef');
          if (returns) item.returns = () => expression(returns, env);
        }
        for (const part of children(node)) {
          if (part.name === 'ParamList') {
            for (const arg of children(part)) {
              if (arg.name === 'VariableName' && ['(', ',', '*', '**'].includes(arg.prevSibling?.name ?? '')) {
                const param = bind(nested, arg);
                item.parameters!.set(text(arg), param);
                const annotation = arg.nextSibling;
                const typed = annotation?.name === 'TypeDef';
                if (typed) param.value = param.declared = () => expression(annotation, env);
                else if (annotation?.name === 'AssignOp') param.value = () => expression(annotation.nextSibling, env);
                else if (env.owner && ['self', 'cls'].includes(text(arg))) param.value = () => env.owner;
                const optional = (typed ? annotation.nextSibling : annotation)?.name === 'AssignOp';
                const fallback = typed && optional && annotation.nextSibling?.nextSibling;
                if (checker && fallback) diagnostics!.checks.push(() =>
                  checker.compare('pyAssignment', fallback, param.declared?.()?.primitive, infer(fallback, env), child => infer(child, env)));
                item.signature?.params.set(text(arg), { type: () => param.declared?.()?.primitive, optional });
                visit(arg, nested);
              } else visit(arg, env);
            }
          } else visit(part, part.name === 'Body' ? nested : env);
        }
        return;
      }
      const left = node.firstChild;
      if (node.name === 'AssignStatement' && left) {
        let item: Binding | undefined;
        const lastOp = node.getChildren('AssignOp').at(-1);
        if (lastOp && left.nextSibling?.name !== 'TypeDef' && left.nextSibling?.from !== lastOp.from) {
          for (let part: SyntaxNode | null = left; part && part.from < lastOp.from; part = part.nextSibling) bindTarget(part, env);
        } else if (left.name === 'VariableName') item = bind(env, left);
        else bindTarget(left, env);
        if (left.name === 'MemberExpression' && left.lastChild?.name === 'PropertyName' &&
            left.firstChild?.name === 'VariableName' && ['self', 'cls'].includes(text(left.firstChild))) {
          const owner = expression(left.firstChild, env);
          if (owner?.members?.owner) item = bind(owner.members, left.lastChild);
        }
        const rhs = node.getChild('TypeDef') ?? node.getChild('AssignOp')?.nextSibling;
        if (item && rhs) {
          if (rhs.name === 'TypeDef') item.declared = () => expression(rhs, env);
          if (item.declared) item.value = item.declared;
          else if (!item.value) item.value = () => expression(rhs, env);
          else if (checker) item.value = () => undefined;
          const value = lastOp?.nextSibling;
          const declared = item.declared;
          if (checker && declared && value && !node.getChild(',')) diagnostics!.checks.push(() =>
            checker.compare('pyAssignment', value, declared()?.primitive, infer(value, env), child => infer(child, env)));
        }
      }
      if (node.name === 'ForStatement') {
        for (let part = left; part && part.name !== 'in'; part = part.nextSibling) bindTarget(part, env);
      }
      if (node.name === 'TryStatement' || node.name === 'WithStatement') {
        for (const alias of node.getChildren('as')) if (alias.nextSibling) bindTarget(alias.nextSibling, env);
      }
      if (node.name === 'UpdateStatement' && left) bindTarget(left, env);
      if (node.name === 'DeleteStatement') for (const part of children(node)) bindTarget(part, env);
      for (const child of children(node)) visit(child, env);
    }
    const tree = parser.parse(file.source);
    if (renaming) tree.iterate({ enter({ type, name }) {
      // These introduce bindings outside the scopes indexed above. Avoid
      // guessing about their capture rules when producing project edits.
      if (type.isError || name.includes('Comprehension') ||
          ['ScopeStatement', 'LambdaExpression', 'MatchStatement', 'NamedExpression'].includes(name)) unsafe = true;
    } });
    visit(tree.topNode, root.members!);
  }
  if (diagnostics) return;
  if (mode === 'complete') {
    // At trailing whitespace Lezer may end the import before the cursor.
    const line = files[0].source.slice(0, position).split('\n').at(-1)!;
    const modulePrefix = /^\s*(?:from|import)\s+([\p{ID_Continue}_.]*)$/u.exec(line);
    if (modulePrefix && !inLiteral) {
      const typed = modulePrefix[1]!;
      const names = new Set<string>();
      for (const path of modules.keys()) {
        if (path.startsWith(typed)) names.add(path.slice(typed.lastIndexOf('.') + 1).split('.')[0]!);
      }
      return { names: [...names].filter(name => name.length <= 128).slice(0, hitLimit) };
    }
    const names = new Set<string>();
    for (let env = receiver ? receiver()?.members : active; env && !inLiteral; env = receiver ? undefined : env.parent) {
      for (const key of env.names.keys()) if (key.length <= 128) names.add(key);
    }
    const prefix = /[\p{ID_Continue}_]*$/u.exec(files[0].source.slice(0, position))![0];
    return { names: [...names].filter(key => key.startsWith(prefix)).slice(0, hitLimit) };
  }
  if (renaming) {
    const occurrences = uses.map(({ site, resolve }) => ({ site, definition: resolve()?.site }));
    return { occurrences, unsafe };
  }
  const target = uses.find(({ site }) => !site.index && site.from <= position && position <= site.to)?.resolve();
  if (mode === 'info' || mode === 'signature') {
    const fn = mode === 'info' ? target : call?.fn();
    const item = mode === 'signature' ? fn?.members?.names.get('__init__') ?? fn : fn;
    if (item && !item.site) {
      const name = [...builtins.names].find(([, binding]) => binding === item)?.[0];
      if (!name) return;
      if (mode === 'info') return signatureList(pythonBuiltin(name, -1).map(hint => ({ ...hint, active: -1 })));
      if (!call) return;
      const parts = children(call.args).filter(child => child.from < position);
      const active = parts.filter(child => child.name === ',').length;
      const key = parts.slice(parts.map(child => child.name).lastIndexOf(',') + 1)
        .find(child => child.name === 'VariableName' && child.nextSibling?.name === 'AssignOp');
      return signatureList(pythonBuiltin(name, active, key && files[0].source.slice(key.from, key.to)));
    }
    if (!item?.site || !item.declaration) return;
    const { index } = item.site;
    const source = files[index]!.source;
    const describe = (node: SyntaxNode) => {
      const hint = pythonHelp(node, source, mode === 'signature' ? call?.args : undefined, position, files[0].source).hint;
      return mode === 'info' ? { ...hint, origin: { index, from: node.from } } : hint;
    };
    const primary = describe(item.declaration);
    if (!item.overloads?.length) return { hint: primary };
    const overloads = item.overloads.map(node => {
      const hint = describe(node);
      return { ...hint, documentation: hint.documentation || primary.documentation };
    });
    if (mode === 'info') return signatureList(overloads);
    const args: string[] = [];
    if (call) {
      let start = call.args.from + 1;
      for (const part of children(call.args)) {
        if (part.from >= position || args.length >= 64) break;
        if (part.name !== ',') continue;
        args.push(files[0].source.slice(start, part.from).trim());
        start = part.to;
      }
      args.push(files[0].source.slice(start, position).trim());
    }
    const rank = (h: Help['hint']) => {
      const params = h.parameters.filter(p => p !== '/' && p !== '*');
      const valid = h.active >= 0 && h.active < h.parameters.length;
      return (valid ? 100 : 0) + params.filter((param, i) => literalMatches(args[i] ?? '', param)).length;
    };
    return signatureList(overloads.sort((a, b) => rank(b) - rank(a)));
  }
  const hits: Location[] = [];
  if (target?.site) {
    if (mode === 'definition') hits.push(target.site);
    else for (const use of uses) {
      if (use.resolve() !== target) continue;
      if (hits.length === hitLimit) return { hits, truncated: true };
      hits.push(use.site);
    }
  }
  return { hits, truncated: false };
}
