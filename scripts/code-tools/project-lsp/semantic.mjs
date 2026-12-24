import { guard } from './type-rules.mjs';
import { resolver } from './resolve.mjs';
import { fold } from './languages.mjs';

// Extract small expression records before releasing sibling syntax trees.
// An absent result means insufficient static information, never a runtime probe.
const field = (n, key) => n?.childForFieldName(key);
const first = n => n?.firstNamedChild;
const last = n => n?.lastNamedChild;
const small = n => n && n.endIndex - n.startIndex <= 128 ? n.text.trim() : undefined;
const names = new Set(['identifier', 'name', 'variable_name', 'variable', 'instance_variable', 'constant', 'command_name']);
const binaries = new Set(['binary', 'binary_expression', 'binary_operator', 'additive_expression', 'multiplicative_expression']);
const calls = new Set(['call', 'call_expression', 'function_call_expression', 'function_call', 'member_call_expression', 'nullsafe_member_call_expression', 'command', 'invokation_expression']);
const access = new Set(['field_expression', 'dot_index_expression', 'member_access_expression', 'extract_operator', 'member_access', 'nullsafe_member_access_expression']);
const literalNames = {
  php: ['int', 'float', 'string', 'bool', 'null'], ruby: ['Integer', 'Float', 'String', 'Boolean', 'NilClass'],
  powershell: ['int', 'double', 'string', 'bool', 'null'], julia: ['Int64', 'Float64', 'String', 'Bool', 'Nothing'],
  r: ['integer', 'numeric', 'character', 'logical', 'NULL'], lua: ['number', 'number', 'string', 'boolean', 'nil'],
};
const point = p => ({ line: p.row, character: p.column });
const range = n => ({ start: point(n.startPosition), end: point(n.endPosition) });
const unquote = n => small(n)?.replace(/^['":]|['"]$/g, '');
const indexNodes = new Set(['element_reference', 'index_expression', 'subscript_expression', 'subset', 'subset2',
  'bracket_index_expression', 'element_access']);
const functions = new Set(['function_definition', 'function_declaration', 'method', 'method_declaration', 'function_statement']);
const conditionals = new Set(['conditional_expression', 'conditional', 'ternary_expression', 'if', 'if_statement']);

export function semantics(language, symbols, libraries) {
  const types = literalNames[language];
  if (!types) return;
  const [integer, real, string, boolean, nil] = types;
  const key = name => fold(language, name);
  const checks = [], modules = new Map(), branches = new Map(), guards = new Map(), readers = new Map();
  const writes = new Map(), imports = new Map();
  let activeUri, currentUri;
  // Only a literal key or a reference to a known constant can identify
  // a unique field. Do not equate x[key] with x["key"].
  function literal(n) {
    if (!n) return;
    if (['integer', 'number', 'integer_literal', 'simple_symbol', 'hash_key_symbol'].includes(n.type)) return unquote(n);
    if (!['string', 'encapsed_string', 'string_literal'].includes(n.type)) return;
    const raw = small(n);
    if (raw && /^(['"])[^'"\\$#]*\1$/.test(raw)) return unquote(n);
  }
  function unpack(n) {
    while (n?.namedChildCount === 1 && !names.has(n.type) && !access.has(n.type) &&
      !indexNodes.has(n.type) && !['string', 'string_literal', 'encapsed_string'].includes(n.type)) n = first(n);
    return n;
  }
  function write(n, fn, uri) {
    let lhs = field(n, 'left') ?? field(n, 'lhs'), rhs = field(n, 'right') ?? field(n, 'rhs') ?? field(n, 'value');
    if (language === 'lua') { lhs = first(first(n)); rhs = first(last(n)); }
    if (language === 'powershell') lhs = unpack(first(n));
    if (language === 'julia') { lhs = first(n); rhs = last(n); }
    if (!lhs || !rhs || (!access.has(lhs.type) && !indexNodes.has(lhs.type))) return;
    if (language === 'r' && !['<-', '=', '<<-'].includes(small(n.child(1)))) return;
    const target = first(lhs), name = unpack(last(lhs));
    if (!names.has(target?.type) || !small(target)) return;
    const label = access.has(lhs.type) ? small(last(lhs)) : literal(name);
    if (!label || label.length > 128) return;
    const id = key(small(target));
    if (!writes.has(id)) writes.set(id, []);
    if (writes.get(id).length >= 256) return;
    writes.get(id).push({ uri, at: name.startIndex, end: n.endIndex, fn, key: key(label), name: label, header: label,
      kind: 'variable', range: range(name), values: [expression(rhs)] });
  }
  function record(n, entries, kind, depth) {
    const fields = [];
    for (const entry of entries.slice(0, 64)) {
      const name = field(entry, 'name') ?? field(entry, 'key') ??
        (entry.type === 'hash_entry' || entry.namedChildCount > 1 ? first(entry) : undefined);
      const label = unquote(name);
      if (!label || /[\p{Cc}]/u.test(label)) continue;
      fields.push({ name: label, key: key(label), kind: 'variable', header: label, range: range(name),
        uri: currentUri, at: name.startIndex, values: [expression(last(entry), depth + 1)] });
    }
    return { kind, fields, at: n.startIndex };
  }
  let budget = 100000;
  function expression(n, depth = 0) {
    if (!n || depth > 32 || --budget < 0 || n.isMissing || n.isError) return;
    const sub = child => expression(child, depth + 1);
    const type = n.type;
    if (['string', 'string_literal', 'encapsed_string', 'char_literal'].includes(type)) return string;
    if (['integer', 'integer_literal', 'decimal_integer_literal'].includes(type)) return integer;
    if (['float', 'float_literal', 'real_literal', 'number'].includes(type)) return real;
    if (['true', 'false', 'boolean', 'boolean_literal'].includes(type)) return boolean;
    if (['null', 'nil'].includes(type)) return nil;
    if (type === 'na') return ({ NA_integer_: 'integer', NA_real_: 'numeric', NA_character_: 'character' })[small(n)] ?? 'logical';
    if (type === 'simple_symbol') return 'Symbol';
    if (conditionals.has(type)) {
      const yes = field(n, 'consequence') ?? field(n, 'body') ?? n.namedChild(1);
      const no = field(n, 'alternative') ?? (n.namedChildCount === 3 ? last(n) : undefined);
      return { options: [sub(yes), no ? sub(no) : nil] };
    }
    if (['then', 'else', 'braced_expression', 'block_body', 'return_statement', 'return'].includes(type)) return sub(last(n));
    if (names.has(type)) {
      const ref = small(n);
      if (!ref) return;
      if (language === 'powershell' && /^\$(true|false)$/i.test(ref)) return boolean;
      if (language === 'julia' && ref === 'nothing') return nil;
      if (language === 'powershell' && ref.toLowerCase() === '$null') return nil;
      return { ref: key(ref), at: n.startIndex };
    }
    if (type === 'object_creation_expression') {
      const cls = small(first(n));
      if (!cls) return;
      return imports.get(currentUri)?.get(key(cls))?.name ?? cls.split('\\').at(-1);
    }
    if (type === 'cast_expression') {
      const cast = small(first(n))?.replace(/^\[|\]$/g, '');
      if (cast?.toLowerCase() === 'pscustomobject') return { ...sub(last(n)), kind: 'PSCustomObject' };
      return cast;
    }
    if (type === 'hash_literal_expression') return record(n, first(n)?.namedChildren ?? [], 'Hashtable', depth);
    if (type === 'hash') return record(n, n.namedChildren, 'Hash', depth);
    if (type === 'table_constructor' && (!n.namedChildCount || field(first(n), 'name'))) return record(n, n.namedChildren, 'table', depth);
    if (type === 'array_creation_expression' && (!n.namedChildCount || first(n)?.namedChildCount > 1)) return record(n, n.namedChildren, 'array', depth);
    if (['array', 'array_creation_expression', 'vector_expression', 'table_constructor'].includes(type) ||
        (type === 'array_literal_expression' && n.namedChildCount > 1)) {
      return { list: n.namedChildren.slice(0, 32).map(sub) };
    }
    if (type === 'array_expression') return { array: sub(first(n)) };
    if (indexNodes.has(type)) {
      const index = ['subset', 'subset2'].includes(type) ? last(last(last(n))) : last(n);
      if (language === 'julia' && ['Int', 'Int64', 'Float64', 'String', 'Bool'].includes(small(first(n)))) {
        return 'Vector<' + small(first(n)) + '>';
      }
      const item = unpack(index);
      return { element: sub(first(n)), index: literal(item), dynamic: names.has(item?.type) ? sub(item) : undefined };
    }
    if (type === 'field' || type === 'script_parameter_default') return sub(last(n));
    if (binaries.has(type) && n.namedChildCount >= 2) {
      const op = small(n.child(1));
      if (language === 'r' && op === ':') return 'integer';
      if (['==', '!=', '<', '>', '<=', '>=', '===', '!==', '~='].includes(op)) return boolean;
      return { op, left: sub(first(n)), right: sub(last(n)) };
    }
    if (calls.has(type)) {
      const psMethod = type === 'invokation_expression';
      const target = psMethod ? n.namedChild(1) : field(n, 'method') ?? field(n, 'name') ?? field(n, 'function') ?? first(n);
      const receiver = psMethod ? first(n) : field(n, 'receiver') ?? field(n, 'object');
      if (!target) return;
      const qualified = ['dot_index_expression', 'method_index_expression', 'field_expression', 'namespace_operator', 'qualified_name'].includes(target.type);
      let name = small(qualified ? last(target) : target);
      let namespace;
      if (['namespace_operator', 'qualified_name'].includes(target.type)) namespace = small(first(target));
      if (language === 'powershell' && name?.includes('\\')) [namespace, name] = name.split('\\');
      if (!name) return;
      const args = field(n, 'arguments') ?? (last(n)?.id !== target.id ? last(n) : null);
      const nodes = args?.namedChildren.filter(a => !['comma', 'command_argument_sep'].includes(a.type)).slice(0, 48) ?? [];
      if (language === 'julia' && name === 'Dict') return record(n, nodes, 'Dict', depth);
      const values = [], labels = [];
      let flag;
      for (const arg of nodes) {
        if (arg.type === 'command_parameter') { flag = small(arg)?.slice(1); continue; }
        const label = flag ?? (arg.type === 'argument' ? small(field(arg, 'name')) : undefined);
        labels.push(label ? key(label) : undefined);
        flag = undefined;
        values.push(sub(arg));
        if (values.length === 24) break;
      }
      if (language === 'r' && name === 'return') return values[0];
      if (language === 'r' && name === 'c') return { list: values };
      if (language === 'r' && ['data.frame', 'list'].includes(name)) return record(n, nodes, name, depth);
      if (language === 'lua' && name === 'require' && first(args)?.type === 'string') return { module: unquote(first(args)) };
      if (language === 'ruby' && name === 'new') return { construct: small(receiver), args: values };
      if (language === 'julia' && target.type === 'parametrized_type_expression') return name;
      const block = field(n, 'block');
      const map = block && name === 'map' && { param: small(first(field(block, 'parameters'))), body: sub(field(block, 'body')) };
      return { ref: key(name), at: n.startIndex, args: values, labels, map, namespace,
        safe: type === 'nullsafe_member_call_expression' || small(field(n, 'operator')) === '&.',
        receiver: sub(receiver ?? (qualified ? first(target) : null)) };
    }
    if (access.has(type) && small(last(n))) return { ref: key(small(last(n))), at: n.startIndex,
      safe: type === 'nullsafe_member_access_expression', receiver: sub(first(n)) };
    if (['argument', 'term', 'array_element_initializer'].includes(type)) return sub(last(n));
    if (n.namedChildCount === 1 && (language === 'powershell' ||
      ['parenthesized_expression', 'expression_list', 'argument_list', 'unary_expression', 'parentheses'].includes(type))) return sub(first(n));
  }

  function capture(s, n) {
    if (s.kind === 'type') {
      if (language === 'julia' && first(first(n))?.type === 'parametrized_type_expression')
        s.generics = last(first(first(n))).namedChildren.map(small);
      const base = field(n, 'superclass') ?? (language === 'php' && n.namedChildren.find(c => c.type === 'base_clause'));
      if (base && small(last(base))) s.base = key(small(last(base)));
      return;
    }
    s.values = [];
    if (s.kind === 'function') {
      s.params = [];
      s.declared = small(field(n, 'return_type'));
      let implicit;
      if (language === 'php' && n.type === 'assignment_expression') implicit = field(last(n), 'body');
      if (language === 'julia') {
        let signature = n.type === 'assignment' ? first(n) : first(first(n));
        if (signature?.type === 'where_expression') {
          const vars = last(signature);
          s.generics = (vars.type === 'curly_expression' ? vars.namedChildren : [vars]).map(v => small(first(v) ?? v));
          signature = first(signature);
        }
        if (signature?.type === 'typed_expression') s.declared = small(last(signature));
        implicit = last(n);
      }
      if (language === 'ruby') implicit = last(field(n, 'body'));
      if (language === 'powershell') {
        const statements = first(field(last(n), 'script_block_body'));
        if (statements?.namedChildCount === 1 && first(statements)?.type === 'pipeline') implicit = first(statements);
      }
      if (language === 'r') {
        const body = field(field(n, 'rhs'), 'body');
        implicit = body?.type === 'braced_expression' ? last(body) : body;
      }
      if (implicit && !['return', 'return_statement'].includes(implicit.type)) s.values.push(expression(implicit));
      return;
    }
    const parent = n.parent;
    if (n.type === 'property_promotion_parameter') {
      s.local = undefined;
      s.declared = small(field(n, 'type'));
    }
    if (language === 'ruby' && s.name.startsWith('@') && s.owner) s.local = undefined;
    if (n.type === 'property_element') s.declared = small(field(parent, 'type'));
    if (n.type === 'simple_parameter') s.declared = small(field(n, 'type'));
    if (n.type === 'script_parameter') s.declared = small(first(n))?.match(/^\[([\w.]+)\]$/)?.[1];
    if (n.type === 'typed_expression') s.declared = small(last(n));
    if (language === 'julia' && first(n)?.type === 'typed_expression') s.declared = small(last(first(n)));
    if (language === 'powershell' && n.type === 'assignment_expression') {
      s.declared = small(first(n))?.match(/^\[([\w.]+)\]/)?.[1];
    }
    if (['simple_parameter', 'script_parameter', 'parameter', 'optional_parameter', 'named_argument'].includes(n.type) ||
        ['parameters', 'method_parameters'].includes(parent?.type) ||
        (language === 'julia' && parent?.type === 'argument_list')) s.parameter = true;
    if (s.parameter) {
      const fallback = field(n, 'default') ?? field(n, 'default_value') ?? field(n, 'value') ??
        (['named_argument', 'script_parameter'].includes(n.type) ? last(n) : null);
      if (fallback && fallback.type !== 'variable') s.fallback = expression(fallback);
    }
    let value = field(n, 'right') ?? field(n, 'rhs') ?? field(n, 'value');
    if (language === 'julia' && n.type === 'assignment') value = last(n);
    if (language === 'lua' && parent?.type === 'variable_list') {
      const assignment = parent.parent;
      if (assignment?.type === 'assignment_statement') {
        const pos = parent.namedChildren.findIndex(v => v.id === n.id);
        const rhs = last(assignment);
        value = rhs?.namedChild(pos);
        if (!value && last(rhs)?.type === 'function_call') {
          s.values.push({ ...expression(last(rhs)), slot: pos - rhs.namedChildCount + 1 });
        }
      }
    }
    if (value) {
      s.constant = literal(unpack(value));
      s.values.push(expression(value));
    }
    if (s.parameter || !value) return;
    let child = n;
    for (let i = 0; i < 10 && child.parent; ++i, child = child.parent) {
      const branch = child.parent;
      if (functions.has(branch.type)) break;
      if (!['if_statement', 'if'].includes(branch.type)) continue;
      const group = s.uri + ':' + branch.startIndex + ':' + s.key;
      if (!branches.has(group)) branches.set(group, []);
      branches.get(group).push(s);
      s.branch = { group, start: branch.startIndex, end: branch.endIndex, alternative: !!field(branch, 'alternative') };
      break;
    }
  }

  function visit(n, fn, uri, owner) {
    activeUri ??= uri;
    currentUri = uri;
    if (!imports.has(uri)) imports.set(uri, new Map());
    const aliases = imports.get(uri);
    if (n.type === 'namespace_use_clause') {
      const qualified = n.namedChildren.find(c => c.type === 'qualified_name');
      const name = small(last(qualified)), alias = small(field(n, 'alias')) ?? name;
      if (name && alias) aliases.set(key(alias), { name, namespace: small(first(qualified)) });
    }
    if (language === 'julia' && n.type === 'import_alias' && small(first(n)) && small(last(n)))
      aliases.set(key(small(last(n))), { module: small(first(n)) });
    if (language === 'julia' && n.type === 'selected_import' && small(first(n))) {
      for (const arg of n.namedChildren.slice(1, 65)) {
        const name = small(arg);
        if (name) aliases.set(key(name), { name, namespace: small(first(n)) });
      }
    }
    if (['assignment', 'assignment_expression', 'assignment_statement', 'binary_operator'].includes(n.type)) write(n, fn, uri);
    if (language === 'ruby' && owner && n.type === 'call' && ['attr_reader', 'attr_accessor'].includes(small(field(n, 'method')))) {
      if (!readers.has(owner)) readers.set(owner, new Set());
      for (const arg of field(n, 'arguments')?.namedChildren ?? []) readers.get(owner).add(unquote(arg));
    }
    if (n.type === 'if' || n.type === 'if_statement') {
      const condition = field(n, 'condition');
      const fact = guard(language, small(condition));
      if (fact) {
        const name = key(fact.name);
        if (!guards.has(name)) guards.set(name, []);
        const alternative = field(n, 'alternative') ?? n.namedChildren.find(c => c.type === 'else_clause');
        const end = field(n, 'consequence')?.endIndex ?? field(n, 'body')?.endIndex ?? alternative?.startIndex ?? n.endIndex;
        guards.get(name).push({ uri, start: condition.endIndex, end, type: fact.type });
      }
    }
    if (language === 'lua' && n.type === 'return_statement' && n.parent?.type === 'chunk') {
      const exported = first(last(n));
      if (exported?.type === 'identifier') modules.set(uri, { owner: small(exported), at: exported.startIndex });
      if (exported?.type === 'table_constructor') modules.set(uri, { record: expression(exported) });
    }
    if (fn && ['return_statement', 'return', 'flow_control_statement'].includes(n.type) && (fn.returns ?? fn.values).length < 32) {
      if (language === 'lua' && last(n)?.type === 'expression_list') {
        fn.returns ??= [];
        fn.returns.push(last(n).namedChildren.slice(0, 24).map(v => expression(v)));
      } else {
        const result = expression(last(n));
        fn.values.push(result);
        if (language === 'php' && fn.declared && uri === activeUri && checks.length < 512)
          checks.push({ range: range(n), value: { expected: fn.declared, result } });
      }
    }
    if (uri !== activeUri || checks.length >= 512) return;
    const isCall = calls.has(n.type);
    if (isCall && language === 'julia' && (n.parent?.type === 'signature' ||
        (n.parent?.type === 'assignment' && first(n.parent)?.id === n.id) || ['where_expression', 'typed_expression'].includes(n.parent?.type))) return;
    if (isCall || binaries.has(n.type) || (language === 'powershell' && n.type === 'assignment_expression')) {
      const value = expression(n);
      const cast = language === 'powershell' && n.type === 'assignment_expression' && small(first(n))?.match(/^\[(int|double|long)\]/i);
      if (cast && field(n, 'value')?.endIndex - field(n, 'value')?.startIndex < 128) {
        const raw = small(field(n, 'value'));
        if (/^["'][a-zA-Z]+["']$/.test(raw)) checks.push({ range: range(field(n, 'value')), message: 'Cannot convert string to ' + cast[1] });
      } else if (value?.op || value?.args) checks.push({ range: range(n), value });
    }
  }

  function callAt(node, name) {
    for (let depth = 0; node && depth < 5; node = node.parent, depth++) {
      if (!calls.has(node.type)) continue;
      const call = expression(node);
      return call?.ref === name && call.args ? call : undefined;
    }
  }

  function receiverAt(token, name, uri = activeUri) {
    currentUri = uri;
    for (let n = token, i = 0; n && i < 6; n = n.parent, i++) {
      if (!access.has(n.type) && !calls.has(n.type)) continue;
      const item = expression(n);
      if (item?.ref === name) return item.namespace ? { namespace: item.namespace } : item.receiver;
    }
  }

  return { capture, visit, callAt, receiverAt, imports, resolve: () => resolver(language, symbols, { checks, branches, modules, guards, readers, libraries, imports, writes }, types) };
}
