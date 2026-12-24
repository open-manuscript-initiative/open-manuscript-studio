import { fold } from './languages.mjs';

// Extract small expression records before releasing sibling syntax trees.
// An absent result means insufficient static information, never a runtime probe.
const field = (n, key) => n?.childForFieldName(key);
const first = n => n?.firstNamedChild;
const last = n => n?.lastNamedChild;
const small = n => n && n.endIndex - n.startIndex <= 128 ? n.text.trim() : undefined;
const names = new Set(['identifier', 'name', 'variable_name', 'variable', 'instance_variable', 'constant', 'command_name']);
const binaries = new Set(['binary', 'binary_expression', 'binary_operator', 'additive_expression', 'multiplicative_expression']);
const calls = new Set(['call', 'call_expression', 'function_call_expression', 'function_call', 'member_call_expression', 'command', 'invocation']);
const access = new Set(['field_expression', 'dot_index_expression', 'member_access_expression', 'extract_operator', 'field']);
const literalNames = {
  php: ['int', 'float', 'string', 'bool', 'null'], ruby: ['Integer', 'Float', 'String', 'Boolean', 'NilClass'],
  powershell: ['int', 'double', 'string', 'bool', 'null'], julia: ['Int64', 'Float64', 'String', 'Bool', 'Nothing'],
  r: ['integer', 'numeric', 'character', 'logical', 'NULL'], lua: ['number', 'number', 'string', 'boolean', 'nil'],
  sql: ['INTEGER', 'REAL', 'TEXT', 'BOOLEAN', 'NULL'],
};
const builtins = {
  php: { strlen: 'int', count: 'int', strval: 'string', intval: 'int', floatval: 'float' },
  ruby: { to_s: 'String', to_i: 'Integer', to_f: 'Float' },
  julia: { length: 'Int64', string: 'String', Float64: 'Float64', Int: 'Int64', sqrt: 'Float64' },
  r: { 'as.integer': 'integer', 'as.numeric': 'numeric', 'as.character': 'character', length: 'integer', paste: 'character', mean: 'numeric', 'data.frame': 'data.frame', list: 'list' },
  lua: { tostring: 'string', type: 'string' },
  sql: { count: 'INTEGER', avg: 'REAL', length: 'INTEGER', lower: 'TEXT', upper: 'TEXT' },
};

export function semantics(language, symbols) {
  const types = literalNames[language];
  if (!types) return;
  const [integer, real, string, boolean, nil] = types;
  const key = name => fold(language, name);
  const aliases = [];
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
    if (type === 'literal' && language === 'sql') {
      const value = small(n);
      if (value?.startsWith("'")) return string;
      if (/^\d+$/.test(value)) return integer;
      if (/^\d+\.\d+$/.test(value)) return real;
    }
    if (names.has(type)) {
      const ref = small(n);
      if (!ref) return;
      if (language === 'powershell' && /^\$(true|false)$/i.test(ref)) return boolean;
      if (language === 'julia' && ref === 'nothing') return nil;
      return { ref: key(ref), at: n.startIndex };
    }
    if (type === 'object_creation_expression') return small(first(n));
    if (type === 'cast_expression') return small(first(n))?.replace(/^\[|\]$/g, '');
    if (type === 'table_constructor') return 'table';
    if (type === 'array' || type === 'array_creation_expression' || type === 'vector_expression') {
      return { list: n.namedChildren.slice(0, 32).map(sub) };
    }
    if (type === 'element_reference' || type === 'index_expression' || type === 'subscript') return { element: sub(first(n)) };
    if (binaries.has(type) && n.namedChildCount >= 2) {
      const op = small(n.child(1));
      if (['==', '!=', '<', '>', '<=', '>=', '===', '!==', '~='].includes(op)) return boolean;
      return { op, left: sub(first(n)), right: sub(last(n)) };
    }
    if (calls.has(type)) {
      const target = field(n, 'method') ?? field(n, 'name') ?? field(n, 'function') ?? first(n);
      const receiver = field(n, 'receiver') ?? field(n, 'object');
      if (language === 'ruby' && small(target) === 'new') return small(receiver);
      const name = small(target?.namedChildCount ? last(target) : target);
      if (!name) return;
      const args = field(n, 'arguments') ?? (last(n) !== target ? last(n) : null);
      const values = args?.namedChildren.filter(a => !['comma', 'command_argument_sep'].includes(a.type)).slice(0, 24).map(sub) ?? [];
      if (language === 'r' && name === 'return') return values[0];
      if (language === 'r' && name === 'c') return { list: values };
      return { ref: key(name), at: n.startIndex, args: values, receiver: sub(receiver ?? (target.namedChildCount ? first(target) : null)) };
    }
    if (access.has(type) && small(last(n))) return { ref: key(small(last(n))), at: n.startIndex, receiver: sub(first(n)) };
    if (['argument', 'term', 'array_element_initializer'].includes(type)) return sub(last(n));
    if (n.namedChildCount === 1 && (language === 'powershell' ||
      ['parenthesized_expression', 'expression_list', 'argument_list', 'unary_expression', 'parentheses'].includes(type))) return sub(first(n));
  }

  function capture(s, n) {
    if (s.kind === 'type') {
      const base = field(n, 'superclass') ?? (language === 'php' && n.namedChildren.find(c => c.type === 'base_clause'));
      if (base && small(last(base))) s.base = key(small(last(base)));
      return;
    }
    s.values = [];
    if (s.kind === 'function') {
      s.params = [];
      s.declared = small(field(n, 'return_type'));
      let implicit;
      if (language === 'julia') {
        const signature = n.type === 'assignment' ? first(n) : first(first(n));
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
    if (n.type === 'column_definition') s.declared = small(field(n, 'type'))?.toUpperCase();
    if (n.type === 'property_element') s.declared = small(field(parent, 'type'));
    if (n.type === 'simple_parameter') s.declared = small(field(n, 'type'));
    if (n.type === 'script_parameter') s.declared = small(first(n))?.match(/^\[([\w.]+)\]$/)?.[1];
    if (n.type === 'typed_expression') s.declared = small(last(n));
    if (language === 'julia' && first(n)?.type === 'typed_expression') s.declared = small(last(first(n)));
    if (language === 'powershell' && n.type === 'assignment_expression') {
      s.declared = small(first(n))?.match(/^\[([\w.]+)\]/)?.[1];
    }
    if (['simple_parameter', 'script_parameter', 'parameter'].includes(n.type) ||
        ['parameters', 'method_parameters'].includes(parent?.type) ||
        (language === 'julia' && parent?.type === 'argument_list')) s.parameter = true;
    let value = field(n, 'right') ?? field(n, 'rhs') ?? field(n, 'value');
    if (language === 'julia' && n.type === 'assignment') value = last(n);
    if (language === 'lua' && parent?.type === 'variable_list') {
      const assignment = parent.parent;
      if (assignment?.type === 'assignment_statement') value = last(assignment)?.namedChild(parent.namedChildren.findIndex(v => v.id === n.id));
    }
    if (value) s.values.push(expression(value));
  }

  function visit(n, fn, uri) {
    if (fn && ['return_statement', 'return', 'flow_control_statement'].includes(n.type) && fn.values.length < 32) {
      fn.values.push(expression(last(n)));
    }
    if (language === 'sql' && n.type === 'relation') {
      const alias = small(field(n, 'alias')), table = small(field(first(n), 'name'));
      let statement = n.parent;
      while (statement && statement.type !== 'statement') statement = statement.parent;
      if (table && statement) aliases.push({ uri, start: statement.startIndex, end: statement.endIndex,
        alias: key(alias ?? table), table: key(table) });
    }
  }

  function callAt(node, name) {
    for (let depth = 0; node && depth < 5; node = node.parent, depth++) {
      if (!calls.has(node.type)) continue;
      const call = expression(node);
      return call?.ref === name && call.args ? call : undefined;
    }
  }

  return { capture, visit, callAt, resolve: () => resolver(language, symbols, aliases, types) };
}

// Resolve only after all didOpen messages have arrived. Bind function parameters
// separately for each call so two uses of an identity function cannot pollute
// each other's results. Cycles, unsupported expressions and budget limits fail
// closed instead of being assigned the type of the first matching declaration.
function resolver(language, symbols, aliases, [integer, real, string]) {
  const names = new Map(), owners = new Set(), parents = new Map();
  const key = name => fold(language, name);
  for (const s of symbols) {
    if (!names.has(s.key)) names.set(s.key, []);
    names.get(s.key).push(s);
    if (s.owner) owners.add(s.owner);
    if (s.kind === 'type') owners.add(s.key);
    if (s.base) parents.set(s.key, s.base);
  }
  let remaining = 100000;
  const stack = new Set();
  function visible(name, uri, offset) {
    const items = names.get(name) ?? [];
    if ((remaining -= items.length + 1) < 0) return [];
    const candidates = items.filter(s => !s.local || (s.uri === uri && s.local.start <= offset && offset < s.local.end));
    const local = candidates.filter(s => s.local);
    const same = candidates.filter(s => s.uri === uri);
    const pool = local.length ? local : same.length ? same : candidates;
    const earlier = pool.filter(s => s.kind === 'variable' && s.uri === uri && s.at <= offset);
    return earlier.length ? [earlier.at(-1)] : pool;
  }
  function ownerOf(name, uri, offset, env) {
    if (!name) return;
    const table = aliases.find(a => a.uri === uri && a.start <= offset && offset < a.end && name === a.alias);
    if (table) return table.table;
    if (owners.has(name)) return name;
    const type = env?.get(name) ?? unique(visible(name, uri, offset).map(s => infer(s, env)));
    return type && key(type.replace(/^\?/, ''));
  }
  function members(owner, matches) {
    const selected = new Map();
    for (let i = 0; owner && i < 16; ++i, owner = parents.get(owner)) {
      for (const s of matches) {
        if (s.owner !== owner || s.local) continue;
        if (!selected.has(s.key)) selected.set(s.key, [s]);
        else if (selected.get(s.key)[0].owner === owner) selected.get(s.key).push(s);
      }
    }
    return [...selected.values()].flat();
  }
  function unique(values) {
    if (!values.length || values.some(t => !t)) return;
    const union = [...new Set(values.flatMap(t => t.split(' | ')))].sort();
    const type = union.join(' | ');
    if (union.length <= 6 && type.length <= 128) return type;
  }
  function evaluate(value, s, env) {
    if (!value || --remaining < 0) return;
    if (typeof value === 'string') return value;
    const sub = child => evaluate(child, s, env);
    if (value.list) {
      const element = unique(value.list.map(sub));
      if (language === 'r') return element && !element.includes(' | ') ? element : undefined;
      const name = language === 'julia' ? 'Vector' : language === 'php' ? 'array' : 'Array';
      return element ? name + '<' + element + '>' : name;
    }
    if (value.element) return sub(value.element)?.match(/^[^<]+<(.+)>$/)?.[1];
    if (value.op) {
      const a = sub(value.left), b = sub(value.right);
      if ((value.op === '..' && language === 'lua') || (value.op === '.' && language === 'php')) return string;
      if (!a || !b) return;
      if (a === string && b === string && ((language === 'julia' && value.op === '*') ||
          (['ruby', 'powershell'].includes(language) && value.op === '+'))) return string;
      if ([integer, real].includes(a) && [integer, real].includes(b)) {
        if (value.op === '/' && language === 'php' && a === integer && b === integer) return 'float | int';
        if (value.op === '/' && language !== 'ruby') return real;
        if (['+', '-', '*', '%', '/', '^'].includes(value.op)) return a === real || b === real ? real : integer;
      }
      return;
    }
    if (!value.ref) return;
    if (!value.args && env?.has(value.ref)) return env.get(value.ref);
    const args = value.args?.map(sub);
    let matches = visible(value.ref, s.uri, value.at);
    if (value.receiver) {
      const owner = ownerOf(value.receiver.ref, s.uri, value.at, env) ?? sub(value.receiver);
      if (owner) matches = members(key(owner), names.get(value.ref) ?? []);
    }
    if (args && !matches.length && Object.hasOwn(builtins[language] ?? {}, value.ref)) return builtins[language][value.ref];
    return unique(overloads(matches, args).map(m => infer(m, env, args)));
  }
  function overloads(matches, args) {
    if (!args || matches.length < 2) return matches;
    const canonical = type => language === 'julia' && type === 'Int' ? 'Int64' : type;
    const exact = matches.filter(m => m.params?.length === args.length &&
      m.params.every((p, i) => !p.declared || !args[i] || canonical(p.declared) === canonical(args[i])));
    return exact.length ? exact : matches;
  }
  function infer(s, env, args) {
    if (s.declared) return s.declared;
    if (s.kind === 'type') return s.name;
    if (s.parameter) return env?.get(s.key);
    if (stack.size >= 32 || stack.has(s) || --remaining < 0) return;
    stack.add(s);
    try {
      if (s.params) env = new Map(s.params.map((p, i) => [p.key, p.declared ?? args?.[i]]));
      return unique(s.values.map(v => evaluate(v, s, env)));
    } finally { stack.delete(s); }
  }
  return {
    atCall(matches, call, uri) {
      const args = call.args.map(arg => evaluate(arg, { uri }));
      return overloads(matches, args).map(s => ({ ...s, callArgs: args }));
    },
    detail(s) {
      if (s.kind === 'type') return s.header;
      const type = infer(s, undefined, s.callArgs);
      return type ? s.header + ' · ' + (s.declared ? 'declared' : 'inferred') + ' ' + type : s.header + ' · ?';
    },
    select(matches, qualifier, uri, offset, partial) {
      const owner = ownerOf(qualifier, uri, offset);
      if (owner) return members(owner, matches);
      if (!qualifier && language === 'sql') {
        const tables = aliases.filter(a => a.uri === uri && a.start <= offset && offset < a.end).map(a => a.table);
        if (tables.length) return matches.filter(s => !s.owner || tables.includes(s.owner));
      }
      if (!partial && !qualifier && matches.length > 1 && matches.every(s => s.kind === 'variable')) {
        const items = visible(matches[0].key, uri, offset);
        if (items.length) return items;
      }
      return matches;
    },
  };
}
