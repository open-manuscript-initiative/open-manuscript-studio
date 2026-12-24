import { assignable, libraryNames, bind, builtin, element, operatorIssue, substitute, vector } from './type-rules.mjs';
import { fold } from './languages.mjs';

// Resolve only after all didOpen messages have arrived. Bind function parameters
// separately for each call so two uses of an identity function cannot pollute
// each other's results. Cycles, unsupported expressions and budget limits fail
// closed instead of being assigned the type of the first matching declaration.
export function resolver(language, symbols, { checks, branches, modules, guards, readers }, [integer, real, string, , nil]) {
  const names = new Map(), owners = new Set(), parents = new Map(), fieldsByOwner = new Map();
  const key = name => fold(language, name);
  for (const s of symbols) {
    if (!names.has(s.key)) names.set(s.key, []);
    names.get(s.key).push(s);
    if (s.owner) {
      owners.add(s.owner);
      if (s.kind === 'variable' && !s.local) {
        if (!fieldsByOwner.has(s.owner)) fieldsByOwner.set(s.owner, []);
        fieldsByOwner.get(s.owner).push(s);
      }
    }
    if (s.kind === 'type') owners.add(s.key);
    if (s.base) parents.set(s.key, s.base);
  }
  let remaining = 100000;
  const stack = new Set();
  // Per-request structural types. Intern an instantiation separately for each
  // call environment, retaining source locations for field navigation.
  const shapes = new Map();
  function shape(kind, fields, env, owner, uri) {
    if (shapes.size >= 4096) return;
    const id = '#' + shapes.size;
    shapes.set(id, { kind, fields, env, owner, uri });
    return id;
  }
  function display(type) {
    return type?.replace(/#\d+/g, id => shapes.get(id)?.kind ?? '?');
  }
  function narrowed(name, uri, offset) {
    const facts = guards.get(name);
    if (!facts || (remaining -= facts.length) < 0) return;
    const fact = facts.findLast(g => g.uri === uri && g.start <= offset && offset < g.end);
    if (!fact || (names.get(name) ?? []).some(s => !s.parameter && s.uri === uri && s.at >= fact.start && s.at <= offset)) return;
    return fact.type;
  }
  function visible(name, uri, offset) {
    const items = names.get(name) ?? [];
    if ((remaining -= items.length + 1) < 0) return [];
    const candidates = items.filter(s => (!s.local || (s.uri === uri && s.local.start <= offset && offset < s.local.end)) &&
      (s.kind !== 'variable' || s.uri !== uri || s.owner || s.at <= offset));
    const local = candidates.filter(s => s.local);
    const same = candidates.filter(s => s.uri === uri);
    const pool = local.length ? local : same.length ? same : candidates;
    const earlier = pool.filter(s => s.kind === 'variable' && s.uri === uri && s.at <= offset);
    const current = earlier.at(-1);
    if (!current) return pool;
    if (!current.branch || offset < current.branch.end) return [current];
    const branch = current.branch;
    const choices = [...branches.get(branch.group)];
    const prior = earlier.findLast(s => s.at < branch.start);
    if (!branch.alternative && prior) choices.unshift(prior);
    return choices;
  }
  function members(type, matches, prefix, partial = false) {
    if (!type) return [];
    const selected = new Map(), record = shapes.get(type);
    const accepts = name => partial ? name.startsWith(prefix) : name === prefix;
    if (record) {
      for (const s of record.fields) {
        if (accepts(s.key)) selected.set(s.key, [{ ...s, bound: record.env }]);
      }
    }
    const generic = type.match(/^(\w+)\{([^{}]+)\}$/);
    let owner = record?.owner ?? key((generic?.[1] ?? type).replace(/^\?/, ''));
    const params = generic && names.get(owner)?.find(s => s.generics)?.generics;
    const args = generic?.[2].split(',');
    const seen = new Set();
    for (let i = 0; owner && i < 16 && !seen.has(owner); ++i, owner = parents.get(owner)) {
      seen.add(owner);
      if ((remaining -= matches.length) < 0) break;
      for (const s of matches) {
        if (s.owner !== owner || s.local || (language === 'ruby' && s.key.startsWith('@')) || (record?.uri && s.uri !== record.uri)) continue;
        const value = params && s.declared ? { ...s, declared: substitute(s.declared, new Map(params.map((p, j) => [p, args[j]]))) } : s;
        if (!selected.has(s.key)) selected.set(s.key, [value]);
        else if (selected.get(s.key)[0].owner === owner) selected.get(s.key).push(value);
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
  function receiverType(receiver, s, env) {
    const name = receiver.ref;
    if (name === '$this' || name === 'self') return s.owner;
    if (language === 'lua' && name === 'string') return 'string';
    const type = evaluate(receiver, s, env);
    if (name && owners.has(name) && (!type || shapes.get(type)?.kind === 'table')) {
      if (shapes.get(type)) shapes.get(type).owner = name;
      return type ?? name;
    }
    return type;
  }
  function candidates(value, s, env) {
    if (!value.receiver) return { matches: visible(value.ref, s.uri, value.at) };
    const receiver = receiverType(value.receiver, s, env);
    const matches = members(receiver, names.get(value.ref) ?? [], value.ref);
    return { matches, receiver };
  }
  function evaluate(value, s, env) {
    if (!value || --remaining < 0) return;
    if (typeof value === 'string') return value;
    const sub = child => evaluate(child, s, env);
    if (value.module) {
      const file = value.module.replaceAll('.', '/') + '.lua';
      if ((remaining -= modules.size) < 0) return;
      const hits = [...modules].filter(([uri]) => uri.endsWith('/' + file));
      if (hits.length === 1) return shape('table', [], env, hits[0][1], hits[0][0]);
      return;
    }
    if (value.construct) {
      const init = members(value.construct, names.get('initialize') ?? [], 'initialize')[0];
      if (!init) return value.construct;
      const bindings = new Map(init.params.map((p, i) => [p.key, sub(value.args[i])]));
      const fields = (fieldsByOwner.get(value.construct) ?? []).filter(m => m.name.startsWith('@') && readers.get(value.construct)?.has(m.name.slice(1)))
        .map(m => ({ ...m, name: m.name.slice(1), key: m.key.slice(1) }));
      return shape(value.construct, fields, bindings, value.construct);
    }
    if (value.fields) return shape(value.kind, value.fields, env);
    if (value.options) return unique(value.options.map(sub));
    if (value.list) return vector(language, value.list.map(sub), unique);
    if (value.array) {
      const item = sub(value.array);
      return element(item) ? item : vector(language, [item], unique);
    }
    if (value.element) {
      const type = sub(value.element), record = shapes.get(type);
      if (record && value.index) {
        const match = record.fields.find(f => f.key === key(value.index));
        if (match) return infer(match, record.env);
      }
      if (language === 'r' && ['numeric', 'logical', 'character', 'integer'].includes(type)) return type;
      return element(type);
    }
    if (value.op) {
      const numeric = t => language === 'julia' && t === 'Int' ? 'Int64' : t;
      const a = numeric(sub(value.left)), b = numeric(sub(value.right));
      if (value.op === '??') return a === nil ? b : a?.startsWith('?') ? unique([a.slice(1), b]) :
        a?.split(' | ').includes(nil) ? unique([...a.split(' | ').filter(t => t !== nil), b]) : a;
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
    if (!value.args && !value.receiver) {
      const specific = narrowed(value.ref, s.uri, value.at);
      if (specific) return specific;
      if (env?.has(value.ref)) return env.get(value.ref);
    }
    const args = value.args?.map(sub);
    const { matches, receiver } = candidates(value, s, env);
    if (value.map && element(receiver)) {
      const bindings = new Map(env);
      bindings.set(value.map.param, element(receiver));
      return vector(language, [evaluate(value.map.body, s, bindings)], unique);
    }
    let type;
    if (!matches.length) {
      if (args || receiver) type = builtin(language, value.ref, args ?? [], receiver, unique);
    } else {
      type = unique(overloads(matches, args, value.labels).map(m => infer(m, env, args, value.labels, value.slot)));
    }
    return value.safe && receiver?.startsWith('?') ? unique([type, nil]) : type;
  }
  function overloads(matches, args, labels) {
    if (!args || matches.length < 2) return matches;
    const ranked = matches.filter(m => m.params && m.params.length >= args.length &&
      m.params.slice(args.length).every(p => p.fallback)).map(m => ({ m, ...bind(language, m, args, labels) }))
      .filter(r => !r.mismatch);
    const best = Math.max(...ranked.map(r => r.rank));
    return ranked.length ? ranked.filter(r => r.rank === best).map(r => r.m) : matches;
  }
  function infer(s, env, args, labels, slot = 0) {
    env = s.bound ?? env;
    if (s.narrowed) return s.narrowed;
    if (s.kind === 'type') {
      if (s.generics && args?.length) {
        const fields = fieldsByOwner.get(s.key) ?? [];
        const types = s.generics.map(g => args[fields.findIndex(f => f.declared === g)]);
        if (types.every(Boolean)) return s.name + '{' + types.join(',') + '}';
      }
      return s.name;
    }
    if (stack.size >= 32 || stack.has(s) || --remaining < 0) return;
    stack.add(s);
    try {
      if (s.parameter) return env?.get(s.key) ?? s.declared ?? evaluate(s.fallback, s, env);
      if (s.params) {
        const { ordered, generics, mismatch } = bind(language, s, args ?? [], labels);
        if (mismatch && language === 'julia') return;
        if (s.declared) return substitute(s.declared, generics);
        env = new Map();
        s.params.forEach((p, i) => {
          const declared = substitute(p.declared, generics);
          const actual = language === 'julia' && ordered[i] && ['Number', 'Integer', 'Real', 'Any'].includes(declared) ? ordered[i] : declared;
          env.set(p.key, actual ?? ordered[i] ?? evaluate(p.fallback, s, env));
        });
      }
      if (s.declared) return s.declared;
      if (s.returns) return unique(s.returns.map(row => row.length > slot ? evaluate(row[slot], s, env) : 'nil'));
      return unique(s.values.map(v => evaluate(v, s, env)));
    } finally { stack.delete(s); }
  }
  function issue(value, uri) {
    if (!value) return;
    const sub = v => evaluate(v, { uri });
    if (value.expected) {
      const actual = sub(value.result);
      if (assignable(language, value.expected, actual) === false)
        return 'Return type ' + value.expected + ' expected, received ' + display(actual);
      return;
    }
    if (value.op) {
      const a = sub(value.left), b = sub(value.right);
      if (a && b && operatorIssue(language, value.op, a, b)) return 'Incompatible operands: ' + a + ' ' + value.op + ' ' + b;
      return;
    }
    const { matches } = candidates(value, { uri });
    const args = value.args.map(sub);
    const targets = overloads(matches, args, value.labels);
    if (!targets.length || !targets.every(t => t.params)) return;
    const failures = targets.map(t => bind(language, t, args, value.labels).mismatch);
    if (failures.every(Boolean)) {
      const { param, expected, actual } = failures[0];
      return value.ref + ' ' + param + ' expects ' + expected + ', received ' + display(actual);
    }
  }
  function libraryItems(prefix, partial, receiver) {
    const results = [];
    for (const name of libraryNames(language, receiver)) {
      const id = key(name);
      if (partial ? !id.startsWith(prefix) : id !== prefix) continue;
      const type = builtin(language, id, [], receiver, unique);
      if (type) results.push({ name, key: id, header: name, declared: type, kind: 'builtin' });
    }
    return results;
  }
  return {
    diagnostics(uri) {
      const messages = [];
      const saved = remaining;
      remaining = 40000;
      for (const check of checks) {
        if (messages.length >= 32 || remaining < 0) break;
        const message = check.message ?? issue(check.value, uri);
        if (message) messages.push({ range: check.range, message });
      }
      remaining = saved;
      shapes.clear();
      return messages;
    },
    atCall(matches, call, uri) {
      const args = call.args.map(arg => evaluate(arg, { uri }));
      return overloads(matches, args, call.labels).map(s => ({ ...s, callArgs: args, labels: call.labels }));
    },
    detail(s) {
      if (s.kind === 'type') return s.header;
      const type = display(infer(s, undefined, s.callArgs, s.labels));
      return type ? s.header + ' · ' + (s.declared ? 'declared' : 'inferred') + ' ' + type : s.header + ' · ?';
    },
    select(matches, qualifier, uri, offset, partial, prefix, receiver) {
      if (qualifier || receiver) {
        const owner = receiverType(receiver ?? { ref: qualifier, at: offset }, { uri }, undefined);
        const found = members(owner, matches, prefix, partial);
        if (!owner || (!partial && found.length)) return found;
        return [...found, ...libraryItems(prefix, partial, owner)];
      }
      const fact = narrowed(prefix, uri, offset);
      if (fact) return visible(prefix, uri, offset).map(s => ({ ...s, narrowed: fact }));
      if (!partial && matches.length && matches.every(s => s.kind === 'variable')) {
        return visible(matches[0].key, uri, offset);
      }
      if (partial) {
        // Prefer the latest accessible write for each spelling.
        matches = matches.filter(s => s.uri !== uri || s.kind !== 'variable' || s.owner || s.at <= offset);
        matches.sort((a, b) => Number(b.uri === uri) - Number(a.uri === uri) || b.at - a.at);
      }
      if (prefix && (partial || !matches.length)) return [...matches, ...libraryItems(prefix, partial)];
      return matches;
    },
  };
}
