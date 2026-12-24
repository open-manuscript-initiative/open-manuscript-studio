import { assignable, libraryNames, bind, builtin, element, operatorIssue, substitute, vector } from './type-rules.mjs';
import { fold } from './languages.mjs';

// Resolve only after all didOpen messages have arrived. Bind function parameters
// separately for each call so two uses of an identity function cannot pollute
// each other's results. Cycles, unsupported expressions and budget limits fail
// closed instead of being assigned the type of the first matching declaration.
export function resolver(language, symbols, { checks, branches, modules, guards, readers, libraries, imports, writes }, [integer, real, string, , nil]) {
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
  const packages = new Map();
  for (const [uri, lib] of libraries) {
    const name = key(lib.id);
    if (!packages.has(name)) packages.set(name, new Set());
    packages.get(name).add(uri);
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
  // A union inside an array or a generic is one element type, not a
  // top-level choice of two malformed container names.
  function alternatives(type) {
    if (!type) return [];
    if (!type.includes(' | ')) return [type];
    const parts = [];
    let start = 0, depth = 0;
    for (let i = 0; i < type.length; i++) {
      if ('<{('.includes(type[i])) depth++;
      if ('>})'.includes(type[i])) depth--;
      if (depth === 0 && type.startsWith(' | ', i)) {
        parts.push(type.slice(start, i));
        start = i + 3;
      }
    }
    parts.push(type.slice(start));
    return parts;
  }
  function display(type, depth = 0) {
    if (!type) return;
    return type.replace(/#\d+/g, id => {
      const row = shapes.get(id);
      if (!row) return '?';
      if (depth >= 2 || !row.fields.length || remaining < 1000) return row.kind;
      const fields = row.fields.slice(0, 4).map(f =>
        f.name + ': ' + (display(infer(f, row.env), depth + 1) ?? '?'));
      if (row.fields.length > 4) fields.push('…');
      return row.kind + ' { ' + fields.join(', ') + ' }';
    }).slice(0, 384);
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
    const candidates = items.filter(s => !(language === 'lua' && s.owner && !s.local) &&
      (!s.local || (s.uri === uri && s.local.start <= offset && offset < s.local.end)) &&
      (s.kind !== 'variable' || s.uri !== uri || s.owner || s.at <= offset));
    const local = candidates.filter(s => s.local);
    const same = candidates.filter(s => s.uri === uri);
    const pkg = libraries.get(uri);
    const siblings = pkg && candidates.filter(s => libraries.get(s.uri)?.id === pkg.id);
    const project = candidates.filter(s => !libraries.has(s.uri));
    const pool = local.length ? local : same.length ? same : siblings?.length ? siblings : project.length ? project :
      language === 'lua' ? [] : candidates;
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
  function fromPackage(name, matches) {
    if (!name) return [];
    const files = packages.get(key(name));
    if (!files || (remaining -= matches.length) < 0) return [];
    return matches.filter(s => files.has(s.uri) && !s.local && (!s.owner || s.owner === key(name)));
  }
  function members(type, matches, prefix, partial = false) {
    if (type?.startsWith('package:')) return fromPackage(type.slice(8), matches);
    const choices = alternatives(type);
    if (choices.length > 1) {
      // Only offer fields that exist on all alternatives. Retain each
      // source location and merge their types in details.
      const sets = choices.map(t => members(t, matches, prefix, partial));
      const common = sets.map(items => new Set(items.map(item => item.key)));
      return sets.flat().filter(item => common.every(set => set.has(item.key)));
    }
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
        // A table's fields come from the current value. Reusing the variable
        // name must not resurrect fields from a previous table literal.
        if (record && language === 'lua' && s.kind === 'variable') continue;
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
    const union = [...new Set(values.flatMap(alternatives))].sort();
    const type = union.join(' | ');
    if (union.length <= 6 && type.length <= 128) return type;
  }
  function receiverType(receiver, s, env) {
    if (receiver.namespace) return 'package:' + key(receiver.namespace);
    const name = receiver.ref;
    const alias = imports.get(s.uri)?.get(name);
    if (alias?.module) return 'package:' + key(alias.module);
    if (language !== 'lua' && name && packages.has(name) && !names.get(name)?.some(m => m.uri === s.uri && m.kind === 'variable'))
      return 'package:' + name;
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
    const alias = !value.receiver && imports.get(s.uri)?.get(value.ref);
    const namespace = value.namespace ?? alias?.namespace;
    if (namespace) return { receiver: 'package:' + key(namespace),
      matches: fromPackage(namespace, names.get(key(alias?.name ?? value.ref)) ?? []) };
    if (!value.receiver) return { matches: visible(value.ref, s.uri, value.at) };
    const receiver = receiverType(value.receiver, s, env);
    const base = value.safe ? alternatives(receiver).filter(t => t !== nil).join(' | ') : receiver;
    const matches = members(base, names.get(value.ref) ?? [], value.ref);
    return { matches, receiver };
  }
  function updated(type, value, s, env, declarations) {
    const record = shapes.get(type), changes = writes.get(value.ref);
    if (!record || !changes || (remaining -= changes.length) < 0) return type;
    const after = declarations.findLast(d => d.uri === s.uri)?.at ?? -1;
    const fields = new Map(record.fields.map(f => [f.key, f]));
    for (const change of changes) {
      if (change.uri !== s.uri || change.at <= after || change.end > value.at) continue;
      if (change.fn && (value.at < change.fn.start || value.at >= change.fn.end)) continue;
      fields.set(change.key, change);
    }
    return shape(record.kind, [...fields.values()], record.env ?? env, record.owner, record.uri);
  }
  function evaluate(value, s, env) {
    if (!value || --remaining < 0) return;
    if (typeof value === 'string') return value;
    const sub = child => evaluate(child, s, env);
    if (value.module) {
      if (!/^[\w-]+(?:\.[\w-]+)*$/.test(value.module)) return;
      const logical = value.module.replaceAll('.', '/');
      const file = logical + '.lua';
      if ((remaining -= modules.size) < 0) return;
      const hits = [...modules].filter(([uri]) => {
        const lib = libraries.get(uri);
        if (!lib) return uri.endsWith('/' + file) || uri.endsWith('/' + logical + '/init.lua');
        if (value.module === lib.id) return [file, 'init.lua', logical + '/init.lua'].includes(lib.path);
        return value.module.startsWith(lib.id + '.') && [file, file.slice(lib.id.length + 1)].includes(lib.path);
      });
      if (hits.length === 1) {
        const [uri, exported] = hits[0];
        if (exported.record) return evaluate(exported.record, { uri }, undefined);
        if (!exported.owner) return;
        const table = visible(exported.owner, uri, exported.at).findLast(m => m.uri === uri);
        const type = table && infer(table);
        const current = type && updated(type, { ref: exported.owner, at: exported.at }, { uri }, undefined, [table]);
        return shape('table', shapes.get(current)?.fields ?? [], undefined, exported.owner, uri);
      }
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
      const type = sub(value.element);
      let index = value.index;
      if (value.dynamic?.ref) {
        const refs = visible(value.dynamic.ref, s.uri, value.dynamic.at);
        if (refs.length === 1) index = refs[0].constant;
      }
      return unique(alternatives(type).map(part => {
        const record = shapes.get(part);
        if (record) {
          const fields = index !== undefined ? record.fields.filter(f => f.key === key(index)) : record.fields;
          return unique(fields.map(f => infer(f, record.env)));
        }
        if (language === 'r' && ['numeric', 'logical', 'character', 'integer'].includes(part)) return part;
        return element(part);
      }));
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
      if (env?.has(value.ref)) return updated(env.get(value.ref), value, s, env, []);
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
    if (!value.args && !value.receiver) type = updated(type, value, s, env, matches);
    return value.safe && (receiver?.startsWith('?') || alternatives(receiver).includes(nil)) ? unique([type, nil]) : type;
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
      if (language === 'lua' && args && s.values?.length === 1 && s.values[0]?.ref && !s.values[0].args && !s.values[0].receiver) {
        const target = s.values[0];
        const functions = visible(target.ref, s.uri, target.at).filter(t => t.params);
        if (functions.length) return unique(functions.map(f => infer(f, env, args, labels, slot)));
      }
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
      if (s.variants) {
        const types = unique(s.variants.map(item => infer(item)));
        return s.name + ' · ' + (types ? 'inferred ' + display(types) : '?');
      }
      if (s.kind === 'type') return s.header;
      const type = display(infer(s, undefined, s.callArgs, s.labels));
      return type ? s.header + ' · ' + (s.declared ? 'declared' : 'inferred') + ' ' + type : s.header + ' · ?';
    },
    select(matches, qualifier, uri, offset, partial, prefix, receiver) {
      if (qualifier || receiver) {
        const owner = receiverType(receiver ?? { ref: qualifier, at: offset }, { uri }, undefined);
        let found = members(owner, matches, prefix, partial);
        if (alternatives(owner).length > 1) {
          const groups = new Map();
          for (const item of found) {
            if (!groups.has(item.key)) groups.set(item.key, []);
            groups.get(item.key).push(item);
          }
          found = found.map(item => ({ ...item, variants: groups.get(item.key) }));
        }
        if (!owner || (!partial && found.length)) return found;
        return [...found, ...libraryItems(prefix, partial, owner)];
      }
      const aliases = imports.get(uri);
      const imported = [];
      for (const [alias, target] of aliases ?? []) {
        if (!target.name || !(partial ? alias.startsWith(prefix) : alias === prefix)) continue;
        for (const m of fromPackage(target.namespace, names.get(key(target.name)) ?? []))
          imported.push({ ...m, name: alias, key: alias, header: alias + ' · ' + m.header });
      }
      if (imported.length && !partial) return imported;
      if (language === 'lua') matches = matches.filter(m => !libraries.has(m.uri) || m.uri === uri);
      if (!partial && matches.some(m => !libraries.has(m.uri)))
        matches = matches.filter(m => !libraries.has(m.uri));
      if (imported.length) matches = [...imported, ...matches];
      const fact = narrowed(prefix, uri, offset);
      if (fact) return visible(prefix, uri, offset).map(s => ({ ...s, narrowed: fact }));
      if (!partial && matches.length && matches.every(s => s.kind === 'variable')) {
        return visible(matches[0].key, uri, offset);
      }
      if (partial) {
        // Prefer the latest accessible write for each spelling.
        matches = matches.filter(s => s.uri !== uri || s.kind !== 'variable' || s.owner || s.at <= offset);
        matches.sort((a, b) => Number(libraries.has(a.uri)) - Number(libraries.has(b.uri)) || Number(b.uri === uri) - Number(a.uri === uri) || b.at - a.at);
      }
      if (prefix && (partial || !matches.length)) return [...matches, ...libraryItems(prefix, partial)];
      return matches;
    },
  };
}
