import { StateEffect, StateField } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import type { CodeLanguage } from '../../../model/codeFiles';
import type { RuntimeHint } from '../runtime/toolchain';

// Editor-local, absent from history, saved documents and split views.
export const setRuntimeHint = StateEffect.define<RuntimeHint | undefined>();
export const runtimeHints = StateField.define<readonly RuntimeHint[]>({
  create: () => [],
  update(previous, tr) {
    let next = previous;
    if (previous.length && tr.docChanged) {
      next = previous.flatMap(hint => {
        let valid = true;
        tr.changes.iterChangedRanges((from, to) => {
          if (from < hint.after || to > hint.until) valid = false;
        });
        return valid ? [{ ...hint, until: tr.changes.mapPos(hint.until, 1) }] : [];
      });
    }
    for (const effect of tr.effects) if (effect.is(setRuntimeHint)) {
      const hint = effect.value;
      next = hint ? [hint, ...next.filter(item => item.name !== hint.name).slice(0, 7)] : [];
    }
    return next;
  },
});

// These names are language operations, never executable text supplied by a probe.
const methods: Record<string, Record<string, string>> = {
  powershell: {
    DateTime: 'Year Month Day DayOfWeek DayOfYear Hour Minute Second Date TimeOfDay AddDays AddMonths AddYears ToShortDateString ToLongDateString ToString',
    String: 'Length ToLower ToUpper Trim Substring Split Contains StartsWith EndsWith Replace ToString',
    Int32: 'CompareTo Equals ToString', Double: 'CompareTo Equals ToString',
    'Object[]': 'Count Length Rank GetLength',
  },
  ruby: {
    String: 'length size empty? include? strip split upcase downcase reverse to_s to_i to_f',
    Integer: 'abs round even? odd? to_s to_i to_f', Float: 'abs round ceil floor to_s to_i to_f',
    Array: 'first last each map select compact sort uniq size length empty? include? reverse',
    Hash: 'keys values each fetch size length empty? key?',
  },
  lua: { string: 'len upper lower sub reverse rep find match gsub format' },
};

const functions: Record<string, Record<string, string>> = {
  php: { string: 'strlen trim strtolower strtoupper', array: 'count array_keys array_values array_reverse',
    int: 'abs strval', float: 'abs round ceil floor strval' },
  julia: { Array: 'length size first last isempty eltype', String: 'length uppercase lowercase strip isempty',
    Int64: 'abs sign iseven isodd', Float64: 'abs sign round floor ceil' },
  r: { 'data.frame': 'nrow ncol names dim summary head', list: 'length names head',
    character: 'length nchar toupper tolower trimws', integer: 'mean sum min max length abs',
    double: 'mean sum min max length abs' },
  lua: { table: 'next pairs ipairs', number: 'tostring', string: 'tonumber tostring' },
  sql: { TEXT: 'length upper lower trim', BLOB: 'length hex', INTEGER: 'abs round', REAL: 'abs round' },
};

function common(catalog: typeof methods, language: string, types: string[]) {
  const groups = types.map(type => {
    const names = catalog[language]?.[type];
    return typeof names === 'string' ? names.split(' ') : [];
  });
  return groups[0]?.filter(name => groups.every(group => group.includes(name))) ?? [];
}

const operators: Record<string, string[]> = {
  php: ['->', '?->'], ruby: ['.', '&.'], powershell: ['.'], julia: ['.'], r: ['$'], lua: ['.', ':'],
};

function reachable(language: CodeLanguage, hint: RuntimeHint, context: CompletionContext, end: number) {
  const { after, until, name } = hint;
  if (end < after || end - after > 4096 || context.pos > until) return false;
  const text = context.state.sliceDoc(after, end);
  if (language === 'sql') {
    return !/[;]|--|\/\*|\b(?:union|intersect|except|select)\b/i.test(text) &&
      /\b(?:order\s+by|group\s+by|having)\s+(?:[^;]*,\s*)?$/i.test(text);
  }
  // An edit immediately at the end of the RHS can change the measured
  // expression. Require a statement boundary before using any later fact.
  if (!/^[ \t]*(?:;|\r?\n)/.test(text) &&
      !(language === 'php' && context.state.sliceDoc(after - 1, after) === ';')) return false;
  if (/[{}]|<\?|\?>|\b(?:function|class|struct|def|end|do|begin|for|while|if|else|let|local|param|catch)\b/i.test(text)) return false;
  // Do not carry measurements across writes or a potential rebinding.
  // Compare whole identifiers as data, including the PHP/PowerShell sigil.
  const fold = (id: string) => language === 'powershell' ? id.toLowerCase() : id;
  const key = fold(name);
  const identifiers = /[\p{ID_Continue}$]+/gu;
  for (const match of text.matchAll(identifiers)) {
    if (fold(match[0]) !== key) continue;
    const tail = text.slice(match.index + match[0].length);
    if (/^\s*(?:(?:[+*/%&|.-]|\?\?|\|\||&&)?=(?!=)|<-|\+\+|--|\[|,)/.test(tail)) return false;
  }
  return true;
}

export function runtimeCompletion(context: CompletionContext, language: CodeLanguage, origin: string): CompletionResult | null {
  const hints = context.state.field(runtimeHints, false);
  if (!hints?.length) return null;
  const token = syntaxTree(context.state).resolveInner(context.pos, -1);
  if (/comment|string|number|regexp/i.test(token.name)) return null;
  const line = context.state.doc.lineAt(context.pos);
  const text = context.state.sliceDoc(Math.max(line.from, context.pos - 256), context.pos);
  const access = /(?:^|[^\p{ID_Continue}$.>:])(\$?[\p{ID_Continue}]+)(\?->|->|&\.|[.$:])([\p{ID_Continue}?!]*)$/u.exec(text);
  const prefix = access ? access[3]! : /[\p{ID_Continue}$]+$/u.exec(text)?.[0] ?? '';
  if (!access && (!prefix || /[.$:>]$/.test(text.slice(0, -prefix.length)))) return null;
  const from = context.pos - prefix.length;
  const options = new Map<string, Completion>();
  const fold = (s: string) => language === 'powershell' || language === 'sql' ? s.toLowerCase() : s;
  for (const hint of hints) {
    const { name, types, members } = hint;
    if (access && (fold(access[1]!) !== fold(name) || !operators[language]?.includes(access[2]!))) continue;
    if (!reachable(language, hint, context, access ? from - access[1]!.length - access[2]!.length : from)) continue;
    const detail = origin + ' · ' + name + ' · ' + types.join(' | ').slice(0, 128);
    function add(label: string, type: string, apply = label) {
      if (!options.has(label) && fold(label).startsWith(fold(prefix))) {
        options.set(label, { label, type, detail, apply, boost: 60 });
      }
    }
    if (access) {
      if (language !== 'lua' || access[2] === '.') {
        for (const member of members) add(member, 'property');
      }
      if (language !== 'lua' || access[2] === ':') {
        for (const method of common(methods, language, types)) add(method, 'method');
      }
    } else {
      add(name, 'variable');
      for (const fn of common(functions, language, types)) {
        const call = fn + '(' + name + ')';
        add(call, 'function');
      }
    }
  }
  return options.size ? { from, options: [...options.values()] } : null;
}
