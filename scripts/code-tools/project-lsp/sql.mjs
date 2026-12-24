// Bind SELECT scopes against selected DDL. Keep only offsets and expressions,
// never a parser node, database handle or executable SQL.
const field = (node, key) => node?.childForFieldName(key);
const first = node => node?.firstNamedChild;
const last = node => node?.lastNamedChild;
const word = node => node && node.endIndex - node.startIndex <= 128 ? node.text.replace(/^["`[]|["`\]]$/g, '') : '';
const key = node => word(node).toLowerCase();
const point = p => ({ line: p.row, character: p.column });
const range = n => ({ start: point(n.startPosition), end: point(n.endPosition) });
const queries = new Set(['statement', 'create_query', 'subquery']);
const returns = new Map(Object.entries({
  count: 'INTEGER', length: 'INTEGER', row_number: 'INTEGER', rank: 'INTEGER', dense_rank: 'INTEGER',
  avg: 'REAL', round: 'REAL', total: 'REAL', upper: 'TEXT', lower: 'TEXT', trim: 'TEXT',
  substr: 'TEXT', group_concat: 'TEXT', date: 'TEXT', datetime: 'TEXT', printf: 'TEXT',
}));

function union(types) {
  if (!types.length || types.some(t => !t)) return;
  const values = [...new Set(types.flatMap(t => t.split(' | ')))].sort();
  if (values.length <= 6) return values.join(' | ');
}

export function sqlAnalysis(symbols, libraries) {
  const scopes = [], byId = new Map(), views = new Map();
  let current, budget = 100000;
  function reference(n) {
    return { name: key(field(n, 'name')), table: n.namedChildCount > 1 ? key(field(first(n), 'name')) : '',
      range: range(n), at: n.startIndex };
  }
  function expression(n, depth = 0) {
    if (!n || depth > 32 || --budget < 0) return;
    const sub = child => expression(child, depth + 1);
    switch (n.type) {
      case 'field': return reference(n);
      case 'term': return sub(field(n, 'value'));
      case 'literal': {
        const value = word(n);
        if (/^null$/i.test(value)) return 'NULL';
        if (/^[-+]?\d+$/.test(value)) return 'INTEGER';
        if (/^[-+]?[\d.]+(?:e[+-]?\d+)?$/i.test(value)) return 'REAL';
        if (value.startsWith("'")) return 'TEXT';
        return;
      }
      case 'cast': return word(last(n)).toUpperCase();
      case 'case': {
        const options = [];
        for (let i = 0; i < n.namedChildCount; ++i) {
          if (['keyword_then', 'keyword_else'].includes(n.namedChild(i).type)) options.push(sub(n.namedChild(i + 1)));
        }
        if (!n.namedChildren.some(c => c.type === 'keyword_else')) options.push('NULL');
        return { options };
      }
      case 'invocation':
        return { fn: key(field(first(n), 'name')), args: n.namedChildren.slice(1, 25).map(sub) };
      case 'binary_expression':
        return { op: word(field(n, 'operator')), left: sub(first(n)), right: sub(last(n)) };
      default: if (n.namedChildCount === 1) return sub(first(n));
    }
  }

  function visit(n, fn, uri) {
    if (uri !== current) { current = uri; byId.clear(); }
    if (queries.has(n.type)) {
      const parent = n.parent;
      let outer = parent;
      for (let i = 0; outer && i < 64 && !byId.has(outer.id); ++i) outer = outer.parent;
      const scope = { start: n.startIndex, end: n.endIndex, uri, sources: [], refs: [], columns: [], ctes: new Map(),
        parent: outer && byId.get(outer.id) };
      byId.set(n.id, scope);
      scopes.push(scope);
      if (parent?.type === 'cte') scope.parent?.ctes.set(key(first(parent)), scope);
      if (parent?.type === 'create_view') {
        const name = key(field(parent.namedChildren.find(c => c.type === 'object_reference'), 'name'));
        const library = libraries.get(uri);
        if (name) {
          if (library) views.set(library.id.toLowerCase() + '.' + name, scope);
          if (!library || !views.has(name)) views.set(name, scope);
          else if (libraries.has(views.get(name)?.uri)) views.set(name, null);
        }
      }
      if (parent?.type === 'relation' && scope.parent) {
        const source = scope.parent.sources.find(s => s.at === parent.startIndex);
        if (source) source.query = scope;
      }
      return;
    }
    if (n.type === 'set_operation') {
      const current = byId.get(n.parent.id);
      if (current) byId.set(n.id, current);
      return;
    }
    if (n.parent?.type === 'set_operation' && (n.type === 'select' || n.type === 'from')) {
      const outer = byId.get(n.parent.id);
      if (!outer) return;
      outer.arms ??= [];
      if (n.type === 'select') {
        const part = { start: n.startIndex, end: n.endIndex, uri, sources: [], refs: [], columns: [], ctes: new Map(), parent: outer };
        outer.arms.push(part);
        scopes.push(part);
      }
      const part = outer.arms.at(-1);
      if (part) {
        part.end = n.endIndex;
        byId.set(n.id, part);
      }
      return;
    }
    if (!['term', 'relation', 'field'].includes(n.type)) return;
    let owner = n.parent;
    for (let i = 0; owner && i < 64 && !byId.has(owner.id); ++i) owner = owner.parent;
    const scope = owner && byId.get(owner.id);
    if (!scope) return;
    if (n.type === 'relation') {
      const table = key(field(first(n), 'name'));
      scope.sources.push({ table, schema: key(field(first(n), 'schema')), alias: key(field(n, 'alias')) || table, at: n.startIndex });
    } else if (n.type === 'field') scope.refs.push(reference(n));
    else if (n.parent.type === 'select_expression') {
      const value = field(n, 'value'), alias = field(n, 'alias');
      const name = alias ?? field(value, 'name');
      if (value?.type === 'all_fields') scope.columns.push({ star: true, table: key(field(first(value), 'name')) });
      else if (name) scope.columns.push({ name: word(name), key: key(name), header: word(name), at: name.startIndex,
        range: range(name), uri, alias: !!alias, expr: expression(value), scope, kind: 'variable' });
    }
  }
  function resolve() {
    const schemas = new Map();
    for (const s of symbols) {
      if (!s.owner || s.kind !== 'variable') continue;
      if (!schemas.has(s.owner)) schemas.set(s.owner, []);
      schemas.get(s.owner).push(s);
    }
    let remaining = 100000;
    const pending = new Set();
    function columns(scope, source, depth = 0) {
      if (!source || depth > 16 || --remaining < 0) return [];
      let query = source.query;
      for (let q = scope, i = 0; !query && !source.schema && q && i < 16; ++i, q = q.parent) query = q.ctes.get(source.table);
      const schema = source.schema || libraries.get(scope.uri)?.id.toLowerCase();
      if (schema) query ??= views.get(schema + '.' + source.table);
      if (!source.schema) query ??= views.get(source.table);
      if (!query) {
        const list = schemas.get(source.table) ?? [];
        if (source.schema) return list.filter(c => libraries.get(c.uri)?.id.toLowerCase() === source.schema);
        const sibling = libraries.get(scope.uri);
        const preferred = list.filter(c => libraries.get(c.uri)?.id === sibling?.id);
        return preferred.length ? preferred : list;
      }
      if (query.expanded) return query.expanded;
      if (pending.has(query)) return [];
      pending.add(query);
      const result = [];
      if (query.arms?.length) {
        const arms = query.arms.map(arm => columns(query, { query: arm }, depth + 1));
        if (arms.every(a => a.length === arms[0].length)) {
          for (let i = 0; i < arms[0].length && (remaining -= arms.length) > 0; ++i)
            result.push({ ...arms[0][i], declared: undefined, alternatives: arms.map(a => a[i]) });
        }
      }
      for (const col of query.columns) {
        if (--remaining < 0) break;
        if (!col.star) result.push(col);
        else for (const src of query.sources) {
          if (col.table && col.table !== src.alias) continue;
          for (const item of columns(query, src, depth + 1)) {
            if (--remaining < 0 || result.length >= 16384) break;
            result.push(item);
          }
        }
      }
      pending.delete(query);
      return query.expanded = result;
    }
    function candidates(scope, table, name, partial = false) {
      const result = [];
      for (const source of scope.sources) {
        if (--remaining < 0) break;
        if (table && table !== source.alias) continue;
        const list = columns(scope, source);
        if ((remaining -= list.length) < 0) break;
        for (const col of list) if (partial ? col.key.startsWith(name) : col.key === name) result.push(col);
      }
      return result;
    }
    function evaluate(expr, scope) {
      if (!expr || --remaining < 0) return;
      if (typeof expr === 'string') return expr;
      const sub = child => evaluate(child, scope);
      if (expr.name) {
        const hits = candidates(scope, expr.table, expr.name);
        return hits.length === 1 ? infer(hits[0]) : undefined;
      }
      if (expr.options) return union(expr.options.map(sub));
      if (expr.fn) {
        if (returns.has(expr.fn)) return returns.get(expr.fn);
        if (['min', 'max', 'sum', 'abs', 'lag', 'lead'].includes(expr.fn)) return sub(expr.args[0]);
        if (['coalesce', 'ifnull'].includes(expr.fn)) return union(expr.args.map(sub).filter(t => t !== 'NULL'));
      }
      if (expr.op) {
        if (expr.op === '||') return 'TEXT';
        if (['=', '<', '>', '<=', '>=', '!=', '<>'].includes(expr.op)) return 'BOOLEAN';
        const types = [sub(expr.left), sub(expr.right)];
        if (types.every(t => /^(INTEGER|INT|REAL|FLOAT|DOUBLE|NUMERIC)$/.test(t)))
          return types.every(t => t.startsWith('INT')) ? 'INTEGER' : 'REAL';
      }
    }
    function infer(col) {
      if (col.declared) return col.declared;
      if (pending.has(col) || pending.size >= 24) return;
      pending.add(col);
      try { return col.alternatives ? union(col.alternatives.map(infer)) : evaluate(col.expr, col.scope); } finally { pending.delete(col); }
    }
    return {
      select(matches, table, uri, offset, partial, name) {
        const scope = scopes.findLast(q => q.uri === uri && q.start <= offset && offset <= q.end);
        if (!scope) return matches;
        const projected = scope.columns.filter(c => c.alias && (partial ? c.key.startsWith(name) : c.key === name));
        if (!table && projected.some(c => c.at <= offset && offset <= c.at + c.name.length)) return projected;
        const found = candidates(scope, table, name, partial);
        if (table || found.length) return found;
        if (projected.length) return projected;
        return scope.sources.length ? matches.filter(s => s.kind === 'type') : matches;
      },
      detail(s) {
        const type = infer(s);
        return s.kind === 'type' ? s.header : s.header + ' · ' + (type ? (s.declared ? 'declared ' : 'inferred ') + type : '?');
      },
      diagnostics(uri) {
        const messages = [];
        const saved = remaining;
        remaining = 40000;
        inspect: for (const q of scopes) {
          if (q.uri !== uri || !q.sources.length) continue;
          for (const ref of q.refs) {
            if (messages.length >= 32 || remaining < 1000) break inspect;
            const hits = candidates(q, ref.table, ref.name);
            if (hits.length === 1) continue;
            const sources = q.sources.filter(s => !ref.table || ref.table === s.alias);
            if (!sources.length || sources.some(s => !schemas.has(s.table) || (s.schema && !columns(q, s).length)) || !ref.name) continue;
            if (!ref.table && (q.parent || q.columns.some(c => c.alias && c.key === ref.name))) continue;
            if (remaining > 0) messages.push({ range: ref.range, message: (hits.length ? 'Ambiguous' : 'Unknown') + ' column ' + ref.name });
          }
        }
        remaining = saved;
        return messages;
      },
    };
  }
  return { visit, resolve, capture(s, n) {
    if (n.type === 'column_definition') s.declared = word(field(n, 'type')).toUpperCase();
  } };
}
