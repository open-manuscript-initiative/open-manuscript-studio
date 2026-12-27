import { command, declaration, definitionLimit, group, MacroLimit, readArguments, readDefinition, selectBranches,
  skip, unsupported, type Definition, type Macro } from './latexMacroSyntax';

const counterWrite = /^(?:new|set|addto|step|refstep)counter$/;
const counterRead = /^(?:value|arabic|roman|Roman|alph|Alph)$/;
const identifier = /^[\p{L}@]{1,120}$/u;
const integer = (raw: string) => {
  if (!/^[+-]?\d{1,10}$/.test(raw) || Math.abs(Number(raw)) > 2147483647) throw Error('integer');
  return Number(raw);
};

function flagName(text: string, start: number) {
  const pos = skip(text, start);
  const name = command(text, pos);
  if (!name?.startsWith('if') || !identifier.test(name) || name.length < 3) throw Error('switch');
  return { name: name.slice(2), to: pos + name.length + 1 };
}

// Recognize setup in a preamble without interpreting package or class code.
export function setupEnd(text: string, name: string, pos: number) {
  if (name === 'newif') return flagName(text, pos).to;
  if (counterWrite.test(name)) {
    const end = group(text, pos).to;
    if (name === 'newcounter' && text[skip(text, end)] === '[') return group(text, end, '[').to;
    return name === 'setcounter' || name === 'addtocounter' ? group(text, end).to : end;
  }
  if (!name.startsWith('if') && /^(?:.+)(?:true|false)$/.test(name)) return pos;
}

function formatCounter(value: number, style: string) {
  if (/^[aA]lph$/.test(style)) {
    if (value < 0 || value > 26) throw Error('alphabetic counter');
    return value ? String.fromCharCode((style === 'Alph' ? 64 : 96) + value) : '';
  }
  if (!/^[rR]oman$/.test(style)) return String(value);
  if (value > 3999) throw Error('roman counter');
  let out = '';
  for (const [n, digits] of [[1000,'M'], [900,'CM'], [500,'D'], [400,'CD'], [100,'C'], [90,'XC'],
    [50,'L'], [40,'XL'], [10,'X'], [9,'IX'], [5,'V'], [4,'IV'], [1,'I']] as const) {
    while (value >= n) { value -= n; out += digits; }
  }
  return style === 'Roman' ? out : out.toLowerCase();
}

// The discarded branch must never be expanded, even to discover its names.
function branch(text: string, start: number, take: boolean) {
  const tokens = /\\([\p{L}@]+|.)/gu;
  tokens.lastIndex = start;
  let token, nested = 0, middle = -1;
  while ((token = tokens.exec(text))) {
    const name = token[1]!;
    if (name === 'newif') tokens.lastIndex = flagName(text, tokens.lastIndex).to;
    else if (name.startsWith('if') && !['iff', 'ifthenelse'].includes(name)) nested++;
    else if (name === 'else' && !nested) {
      if (middle >= 0) throw Error('else');
      middle = token.index;
    } else if (name === 'fi') {
      if (nested) { nested--; continue; }
      const value = take ? text.slice(start, middle < 0 ? token.index : middle)
        : middle < 0 ? '' : text.slice(skip(text, middle + 5), token.index);
      return { value, to: skip(text, tokens.lastIndex) };
    }
  }
  throw Error('conditional');
}

type Mode = 'body' | 'freeze' | 'path';
type Undo = { key: string; prior?: Macro };
type Samples = ReadonlyMap<number, { call: string; escaped: string }>;

// No TeX engine, filesystem or package lookup. All costs, even failed probes,
// count against one document budget. A writeback probe never consumes state.
export function macroRuntime(definitions: number) {
  const macros = new Map<string, Macro>();
  const names = new Set<string>();
  const journal: Undo[] = [];
  const scopes: Map<string, Macro | undefined>[] = [];
  let calls = 0, count = 0, remaining = 8 * 1024 * 1024, runtime = 0, changes = 0;
  function charge(size: number) {
    remaining -= size;
    if (remaining < 0) throw new MacroLimit();
  }
  function put(key: string, next?: Macro) {
    if (++changes > 32000) throw new MacroLimit();
    journal.push({ key, prior: macros.get(key) });
    if (next) macros.set(key, next);
    else macros.delete(key);
  }
  function assign(key: string, next: Macro, global = false) {
    if (!macros.has(key) && macros.size >= definitionLimit * 2) throw new MacroLimit();
    const scope = scopes.at(-1);
    if (global) for (const local of scopes) local.delete(key);
    else if (scope && !scope.has(key)) scope.set(key, macros.get(key));
    put(key, next);
  }
  function beginScope() {
    if (scopes.length >= 32) throw new MacroLimit();
    scopes.push(new Map());
  }
  function finishScope() {
    const scope = scopes.pop();
    if (!scope) throw Error('group');
    for (const [key, prior] of scope) put(key, prior);
  }
  function rollback(start: number) {
    while (journal.length > start) {
      const { key, prior } = journal.pop()!;
      if (prior) macros.set(key, prior);
      else macros.delete(key);
    }
  }
  function transaction<T>(work: () => T, commit: boolean) {
    let ok = false;
    try {
      const value = work();
      if (scopes.length) throw Error('unclosed scope');
      ok = commit;
      return value;
    } finally {
      if (!ok) rollback(0);
      journal.length = scopes.length = 0;
    }
  }
  function register(def: Definition, depth: number) {
    const { kind, macro } = def;
    if (kind === 'setup') {
      if (expand(macro.body, depth + 1, 'body').trim()) throw Error('preamble text');
      return;
    }
    const key = def.computed ? computed(def.name, depth) : def.name;
    if (macro.provide && macros.has(key)) return;
    let value = macro;
    if (kind === 'let') {
      const target = macros.get(macro.body);
      if (!target) throw Error('unresolved alias');
      value = target;
      runtime++;
    } else if (kind === 'edef' || kind === 'xdef') {
      value = { ...macro, body: expand(macro.body, depth + 1, 'freeze') };
      runtime++;
    }
    assign(key, value, kind === 'gdef' || kind === 'xdef');
  }
  function computed(expression: string, depth: number) {
    const key = expand(expression.trim(), depth + 1, 'freeze');
    if (!/^[\p{L}@][\p{L}\p{N}@.:_-]{0,119}$/u.test(key) || unsupported.test(key) || declaration.test(key)) throw Error('computed name');
    runtime++;
    return key;
  }
  function readCounter(name: string) {
    const current = macros.get('counter:' + name);
    if (!current) throw Error('unknown counter');
    return integer(current.body);
  }
  function condition(text: string, pos: number, kind: string, depth: number) {
    function number() {
      pos = skip(text, pos);
      const token = command(text, pos);
      if (token) {
        const start = pos;
        pos += token.length + 1;
        if (counterRead.test(token)) pos = group(text, pos).to;
        return integer(expand(text.slice(start, pos), depth + 1, 'freeze').trim());
      }
      const m = /^[+-]?\d{1,10}/.exec(text.slice(pos, pos + 11));
      if (!m || /\d/.test(text[pos + m[0].length] ?? '')) throw Error('operand');
      pos += m[0].length;
      return integer(m[0]);
    }
    let take: boolean;
    if (kind === 'ifnum') {
      const a = number();
      pos = skip(text, pos);
      const op = text[pos++]!;
      if (!['<', '>', '='].includes(op)) throw Error('operator');
      const b = number();
      take = op === '<' ? a < b : op === '>' ? a > b : a === b;
    } else if (kind === 'ifodd') take = number() % 2 !== 0;
    else if (kind === 'ifdefined') {
      pos = skip(text, pos);
      const name = command(text, pos);
      if (!name || !identifier.test(name)) throw Error('defined');
      take = macros.has(name);
      pos += name.length + 1;
    } else if (kind === 'iftrue' || kind === 'iffalse') take = kind === 'iftrue';
    else {
      const flag = macros.get('flag:' + kind.slice(2));
      if (!flag) throw Error('unknown test');
      take = flag.body === 'true';
    }
    runtime++;
    pos = skip(text, pos);
    if ((kind === 'ifnum' || kind === 'ifodd') && command(text, pos) === 'relax') pos = skip(text, pos + 6);
    return branch(text, pos, take);
  }
  function expand(text: string, depth: number, mode: Mode, samples?: Samples): string {
    if (depth > 24) throw new MacroLimit();
    charge(text.length);
    let at = 0, start = 0, out = '', observed = 0;
    // A standalone brace group containing assignments has its own scope.
    // Syntax groups such as formatting arguments retain their delimiters.
    const groups = mode === 'body' && /\{\s*\\(?:[egx]?def|let|(?:re)?newcommand|expandafter|newif)\b/.test(text);
    const tokens = groups ? /[\\{]/g : undefined;
    function nextToken() {
      if (!tokens) return text.indexOf('\\', at);
      tokens.lastIndex = at;
      return tokens.exec(text)?.index ?? -1;
    }
    function replace(pos: number, value = '') {
      charge(value.length);
      out += text.slice(start, at) + value;
      start = at = pos;
    }
    while ((at = nextToken()) >= 0) {
      if (text[at] === '{') {
        if (!/^\{\s*\\(?:[egx]?def|let|(?:re)?newcommand|expandafter|newif)\b/.test(text.slice(at, at + 128))) {
          at++; continue;
        }
        const arg = group(text, at);
        beginScope();
        const content = expand(arg.value.trimStart(), depth + 1, mode);
        finishScope();
        const argument = /\\[\p{L}@]+\s*$/u.test(text.slice(Math.max(0, at - 128), at));
        replace(arg.to, argument ? '{' + content + '}' : content);
        continue;
      }
      const sample = samples?.get(at);
      if (sample) {
        // Observations override visible text only. Simulate a known call
        // once so later, unmeasured counters still see its state change.
        if (scopes.length || !text.startsWith(sample.call, at)) throw Error('observation scope');
        const checkpoint = journal.length;
        try {
          expand(sample.call, depth + 1, mode);
          if (scopes.length) throw Error('unclosed scope');
        } catch (e) {
          rollback(checkpoint);
          scopes.length = 0;
          if (e instanceof MacroLimit) throw e;
        }
        observed++;
        replace(at + sample.call.length, sample.escaped);
        continue;
      }
      const name = command(text, at);
      if (!name) { at++; continue; }
      let pos = at + name.length + 1;
      if (mode === 'freeze' && name === 'noexpand') {
        pos = skip(text, pos);
        const token = command(text, pos);
        if (!token || unsupported.test(token)) throw Error('noexpand');
        replace(pos + token.length + 1, '\\' + token);
        continue;
      }
      if (mode === 'body' && (name === 'begingroup' || name === 'endgroup')) {
        if (name === 'begingroup') beginScope();
        else finishScope();
        replace(skip(text, pos));
        continue;
      }
      if (mode === 'body' && declaration.test(name)) {
        const def = readDefinition(text, at, name, text);
        register(def, depth);
        runtime++;
        replace(def.to);
        continue;
      }
      if (mode === 'body' && name === 'newif') {
        const flag = flagName(text, pos);
        assign('flag:' + flag.name, { args: [], body: 'false' });
        runtime++;
        replace(skip(text, flag.to));
        continue;
      }
      const toggle = mode === 'body' && /^(.+)(true|false)$/.exec(name);
      if (toggle && macros.has('flag:' + toggle[1])) {
        assign('flag:' + toggle[1], { args: [], body: toggle[2]! });
        runtime++;
        replace(skip(text, pos));
        continue;
      }
      if (mode !== 'path' && name.startsWith('if') && !['iff','ifthenelse'].includes(name)) {
        const selected = condition(text, pos, name, depth);
        replace(selected.to, expand(selected.value, depth + 1, mode));
        continue;
      }
      // The note parser owns Studio's relative \numexpr marks and the
      // matching \addtocounter{footnote} at the end of a deferred note.
      if (mode === 'body' && (name === 'value' || name === 'addtocounter') &&
          text.startsWith('{footnote}', pos)) { at = pos + 10; continue; }
      if (mode === 'body' && counterWrite.test(name)) {
        const arg = group(text, pos);
        const key = arg.value;
        if (!identifier.test(key)) throw Error('counter');
        pos = arg.to;
        let value = 0;
        if (name === 'newcounter') {
          if (macros.has('counter:' + key) || text[skip(text, pos)] === '[') throw Error('counter');
        } else {
          value = readCounter(key);
          if (name === 'stepcounter' || name === 'refstepcounter') value++;
          else {
            const amount = group(text, pos);
            pos = amount.to;
            const n = integer(expand(amount.value, depth + 1, 'freeze').trim());
            value = name === 'setcounter' ? n : value + n;
          }
        }
        assign('counter:' + key, { args: [], body: String(integer(String(value))) }, true);
        runtime++;
        replace(pos);
        continue;
      }
      if (mode !== 'path' && counterRead.test(name)) {
        const arg = group(text, pos);
        replace(arg.to, formatCounter(readCounter(arg.value), name));
        runtime++;
        continue;
      }
      if (mode !== 'path' && name.startsWith('the') && !macros.has(name) && macros.has('counter:' + name.slice(3))) {
        replace(text.startsWith('{}', pos) ? pos + 2 : pos, String(readCounter(name.slice(3))));
        runtime++;
        continue;
      }
      let key = name;
      if (mode !== 'path' && name === 'csname') {
        const end = text.indexOf('\\endcsname', pos);
        if (end < 0 || end - pos > 128) throw Error('csname');
        key = computed(text.slice(pos, end), depth);
        if (!macros.has(key)) throw Error('unresolved name');
        pos = end + 10;
      } else if (unsupported.test(name) || declaration.test(name) || /^(?:verb|newif|(?:new|set|addto|step|refstep)counter)$/.test(name)) {
        throw Error('dynamic command');
      }
      const env = name === 'begin' || name === 'end';
      if (env) {
        const arg = group(text, pos);
        key = 'env:' + arg.value;
        pos = arg.to;
        if (mode === 'body' && name === 'begin') beginScope();
      }
      const macro = macros.get(key);
      if (!macro) {
        if (mode === 'body' && name === 'end') finishScope();
        if (mode === 'freeze' && identifier.test(name) && !/^(?:textbf|textit|emph|textsc|underline|texttt)$/.test(name)) throw Error('unresolved expansion');
        at = pos; continue;
      }
      if (++calls > 16000) throw new MacroLimit();
      const parsed = readArguments(text, pos, macro, name, env);
      const values = parsed.values;
      pos = parsed.to;
      const body = name === 'end' ? macro.end! : macro.body;
      charge(body.length);
      const template = body.includes('\\If') ? selectBranches(body, macro.args, values) : body;
      const replacement = template.replace(/\\[\\#]|##|#([1-9])|#/g, (token, n) => {
        if (token.startsWith('\\')) return token;
        if (token === '##') return '#';
        const value = values[Number(n) - 1];
        if (value === undefined) throw Error('parameter');
        charge(value.length);
        return value;
      });
      replace(pos, expand(replacement, depth + 1, mode));
      if (mode === 'body' && name === 'end') finishScope();
      names.add(key);
      if (name !== 'end') count++;
    }
    if (samples && observed !== samples.size) throw Error('observation boundary');
    return out + text.slice(start);
  }
  return {
    install(def: Definition) {
      try { transaction(() => register(def, 0), true); }
      catch (e) {
        // A failed immediate definition must not leave the old value active.
        if (def.name && !def.computed) macros.delete(def.name);
        if (e instanceof MacroLimit) remaining = 0;
      }
    },
    // The local path resolver deliberately accepts static definitions only.
    define(def: Definition) {
      if (def.computed || ['setup','edef','xdef','let'].includes(def.kind)) {
        if (def.name) macros.delete(def.name);
      } else if (!def.macro.provide || !macros.has(def.name)) macros.set(def.name, def.macro);
    },
    stats: () => ({ definitions, calls: count, runtime, names: [...names].slice(0, 40) }),
    expand(text: string) { return transaction(() => expand(text, 0, 'body').trim(), false); },
    path(text: string) { return transaction(() => expand(text, 0, 'path').trim(), false); },
    run<T>(text: string, accept: (expanded: string) => T, samples?: Samples) {
      return transaction(() => accept(expand(text, 0, 'body', samples).trim()), true);
    },
  };
}
