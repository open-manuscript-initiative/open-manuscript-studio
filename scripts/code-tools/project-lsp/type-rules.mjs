// Rules for the core libraries that can be resolved without loading a project.
// A missing result means the call is not covered, including user-defined types.
const numeric = new Set(['Int', 'Int64', 'Float64', 'Integer', 'Float', 'int', 'float', 'double', 'integer', 'numeric', 'number']);
const canonical = t => t === 'Int' ? 'Int64' : t;
export function element(type) {
  return type?.match(/^(?:Array|Vector|array)<(.+)>$/)?.[1] ?? type?.match(/^Vector\{(.+)\}$/)?.[1] ??
    type?.match(/^([\w.]+)\[\]$/)?.[1];
}
export function vector(language, values, union) {
  if (language === 'r') {
    const order = ['logical', 'integer', 'numeric', 'complex', 'character'];
    const types = values.filter(t => t !== 'NULL');
    if (!types.length) return 'NULL';
    if (types.every(t => order.includes(t))) return order[Math.max(...types.map(t => order.indexOf(t)))];
    return;
  }
  let item = union(values);
  if (language === 'julia' && values.length && values.every(t => numeric.has(t))) {
    item = values.includes('Float64') ? 'Float64' : 'Int64';
  }
  const name = language === 'julia' ? 'Vector' : language === 'php' ? 'array' : 'Array';
  return item ? name + '<' + item + '>' : name;
}

const library = {
  php: { strlen: 'int', count: 'int', strval: 'string', intval: 'int', floatval: 'float', strtolower: 'string',
    strtoupper: 'string', trim: 'string', implode: 'string', explode: 'array<string>', is_string: 'bool', is_int: 'bool' },
  ruby: { to_s: 'String', to_i: 'Integer', to_f: 'Float' },
  julia: { length: 'Int64', string: 'String', Float64: 'Float64', Int: 'Int64', Int64: 'Int64', sqrt: 'Float64', isempty: 'Bool' },
  r: { 'as.integer': 'integer', 'as.numeric': 'numeric', 'as.character': 'character', 'as.logical': 'logical',
    length: 'integer', nrow: 'integer', ncol: 'integer', paste: 'character', paste0: 'character', mean: 'numeric',
    'is.na': 'logical', 'is.numeric': 'logical', 'data.frame': 'data.frame', list: 'list' },
  lua: { tostring: 'string', type: 'string', tonumber: 'nil | number' },
  powershell: { 'get-date': 'DateTime', 'read-host': 'string', 'convertto-json': 'string' },
};

export function builtin(language, name, args, receiver, union) {
  const item = element(receiver);
  if (language === 'ruby') {
    if (item && ['first', 'last', 'fetch', 'at'].includes(name)) return item;
    if (item && ['reverse', 'sort', 'uniq', 'compact', 'select'].includes(name)) return receiver;
    if ((item || receiver === 'String') && ['size', 'length', 'count'].includes(name)) return 'Integer';
    if (receiver === 'String' && ['upcase', 'downcase', 'strip', 'reverse'].includes(name)) return 'String';
    if (receiver === 'String' && name === 'split') return 'Array<String>';
    if (['empty?', 'nil?', 'include?'].includes(name)) return 'Boolean';
  }
  if (language === 'powershell') {
    if ((item || receiver === 'string') && ['length', 'count'].includes(name)) return 'int';
    if (receiver === 'string' && ['tolower', 'toupper', 'trim', 'substring'].includes(name)) return 'string';
    if (receiver === 'string' && name === 'split') return 'Array<string>';
  }
  if (language === 'julia' && ['first', 'last', 'only', 'sum', 'maximum', 'minimum'].includes(name)) return element(args[0]);
  if (language === 'lua' && receiver === 'string') {
    if (['upper', 'lower', 'sub', 'rep', 'reverse', 'format'].includes(name)) return 'string';
    if (name === 'len') return 'number';
  }
  if (language === 'r') {
    if (name === 'ifelse') return vector('r', args.slice(1, 3), union);
    if (['sum', 'max', 'min', 'abs', 'round', 'rep', 'sort', 'unique'].includes(name)) return args[0];
  }
  if (Object.hasOwn(library[language], name) && (!receiver || language === 'ruby')) return library[language][name];
}

export function assignable(language, target, type) {
  if (!target || !type || type.includes(' | ') || type.startsWith('#')) return;
  if (language === 'php') {
    const choices = target.replace(/^\?/, 'null|').split('|');
    if (choices.includes(type) || choices.includes('mixed') || (choices.includes('float') && type === 'int') ||
        (choices.includes('array') && type.startsWith('array<'))) return true;
    if (choices.every(t => ['int', 'float', 'string', 'bool', 'array', 'null'].includes(t))) return false;
  }
  if (language === 'julia') {
    if (target === 'Any' || canonical(target) === canonical(type)) return true;
    if (['Number', 'Real'].includes(target)) return numeric.has(type);
    if (target === 'Integer') return ['Int64', 'Int'].includes(type);
    if (['String', 'Bool', 'Float64', 'Int64', 'Int', 'Nothing'].includes(target)) return false;
  }
}

export function substitute(type, bindings) {
  return type?.replace(/\b[A-Za-z_]\w*\b/g, name => bindings.get(name) ?? name);
}

export function bind(language, fn, args, labels = []) {
  const params = fn.params ?? [], ordered = [], generics = new Map();
  let next = 0;
  for (let i = 0; i < args.length; i++) {
    if (!labels[i]) continue;
    const index = params.findIndex(p => p.key.replace(/^\$/, '') === labels[i]);
    if (index >= 0) ordered[index] = args[i];
  }
  for (let i = 0; i < args.length; i++) {
    if (labels[i]) continue;
    while (next in ordered) next++;
    ordered[next++] = args[i];
  }
  let rank = 0, mismatch;
  params.forEach((p, i) => {
    if (!p.declared || !ordered[i]) return;
    let type = ordered[i], formal = p.declared;
    if (language === 'julia' && /^Vector\{\w+\}$/.test(formal) && element(type)) {
      formal = formal.slice(7, -1);
      type = element(type);
    }
    if (fn.generics?.includes(formal)) {
      if (!generics.has(formal)) generics.set(formal, type);
      formal = generics.get(formal);
    }
    const ok = assignable(language, formal, type);
    if (ok === false) mismatch ??= { param: p.name, expected: formal, actual: type };
    else if (ok) rank += canonical(formal) === canonical(type) ? 2 : 1;
  });
  return { ordered, generics, rank, mismatch };
}

// Warn only for known incompatible core operands. A named object may supply
// its own operators. Conversion and method dispatch differ across languages.
export function operatorIssue(language, op, left, right) {
  if (!['+', '-', '*', '/', '%'].includes(op)) return;
  if (language === 'r' && (left === 'character' || right === 'character')) return true;
  if (language === 'lua' && (['nil', 'boolean'].includes(left) || ['nil', 'boolean'].includes(right))) return true;
  if (language === 'ruby' && op === '+' && ((numeric.has(left) && right === 'String') || (numeric.has(right) && left === 'String'))) return true;
  if (language === 'julia' && op === '+' && [left, right].every(t => numeric.has(t) || t === 'String') && [left, right].includes('String')) return true;
}

// Interpret only a complete, single positive test on a simple variable.
// Compound conditions and negations do not establish this fact.
export function guard(language, condition) {
  const tests = {
    php: /^\(?\s*is_(int|float|string|bool|array)\(\s*(\$\w+)\s*\)\s*\)?$/,
    r: /^is\.(character|integer|logical|double|list)\(\s*([\w.]+)\s*\)$/,
    ruby: /^(\w+)\.(?:is_a|kind_of)\?\(\s*([A-Z]\w*)\s*\)$/,
    lua: /^type\(\s*(\w+)\s*\)\s*==\s*["'](string|table|number|boolean|nil|function)["']$/,
    julia: /^(\w+)\s+isa\s+(\w+)$/,
    powershell: /^(\$\w+)\s+-is\s+\[([\w.]+)\]$/i,
  };
  const match = tests[language]?.exec(condition);
  if (!match) return;
  if (language === 'r' || language === 'php') return { name: match[2], type: match[1] === 'double' ? 'numeric' : match[1] };
  return { name: match[1], type: language === 'powershell' ? match[2].toLowerCase() : match[2] };
}

const methods = {
  ruby: ['to_s', 'to_i', 'to_f', 'first', 'last', 'fetch', 'at', 'reverse', 'sort', 'uniq', 'compact',
    'select', 'size', 'length', 'count', 'upcase', 'downcase', 'strip', 'split', 'empty?', 'nil?', 'include?'],
  lua: ['upper', 'lower', 'sub', 'rep', 'reverse', 'format', 'len'],
  powershell: ['Length', 'Count', 'ToLower', 'ToUpper', 'Trim', 'Substring', 'Split'],
};
export function libraryNames(language, receiver) {
  if (receiver) {
    if (language === 'ruby' && !element(receiver) && !['String', 'Float', 'Integer'].includes(receiver)) return [];
    return methods[language] ?? [];
  }
  return Object.keys(library[language]);
}
