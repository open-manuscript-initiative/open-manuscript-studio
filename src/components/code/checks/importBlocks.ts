import type { CodeLanguage } from '../../../model/codeFiles';
import type { Edit, Plan } from './actionProtocol';
import { mask } from './callContext';
import { importPlan } from './importGroups';
import { sqlIncludes } from './sqlIncludes';
import type { Candidate } from './standardImports';

type Token = { start: number; end: number; name: string };
type Group = { at: number; separator: string };

const directives: Partial<Record<CodeLanguage, RegExp>> = {
  c: /^#\s*include\s*(?:~+|<[^>]+>)$/,
  cpp: /^(?:#\s*include\s*(?:~+|<[^>]+>)|using (?:namespace )?[\w:]+;|namespace \w+\s*=\s*[\w:]+;)$/,
  java: /^import (?:static )?[\w.*]+;$/,
  csharp: /^(?:global )?using (?:static |\w+\s*=\s*)?[\w.]+;$/,
  rust: /^(?:pub )?(?:mod \w+|use [\w:*, {}]+);$/,
  php: /^(?:(?:require|include)(?:_once)?\s*(?:__DIR__\s*\.\s*)?~+|use (?:function )?[\w\\, {}]+);$/i,
  ruby: /^require_relative\s*\(?~+\)?$/,
  shell: /^(?:source|\.) (?:~+|[\w./-]+)$/,
  powershell: /^\.\s+(?:~+|[\w./-]+)$/,
  r: /^source\s*\(\s*~+\s*\)\s*;?$/,
  julia: /^(?:include\s*\(\s*~+\s*\)|(?:import|using) \.[\w:!, ]+)$/,
  lua: /^(?:local \w+\s*=\s*)?require\s*\(?\s*~+\s*\)?(?:\.\w+)?;?$/,
};

function pathKey(path: string) {
  return path.replace(/^(?:\$PSScriptRoot[\\/]|\.?\/)/i, '').replaceAll('\\', '/');
}

// A sequence of leading directives is safe to extend. Stop on executable
// statements, conditionals and unfamiliar syntax. Never reorder loads.
export function importBlock(language: CodeLanguage, source: string, text: string, start: number, limit: number) {
  const aliases = new Map<string, string | null>();
  const targets = new Map<string, string>();
  const groups = new Map<string, Group>();
  const loaded = new Set<string>(), uses = new Set<string>(), locals = new Set<string>();
  const fold = (s: string) => ['php', 'powershell'].includes(language) ? s.toLowerCase() : s;
  function bind(target: string, name: string) {
    if (name.length > 128 || target.length > 256) return;
    const key = fold(target), previous = targets.get(fold(name));
    if (previous) aliases.set(previous, null);
    targets.set(fold(name), key);
    aliases.set(key, aliases.has(key) || locals.has(fold(name)) ? null : name);
    locals.add(fold(name));
  }
  let at = start;
  if (language === 'sql') {
    sqlIncludes(source, dep => {
      loaded.add(pathKey(dep.name));
      const end = source.indexOf('\n', dep.to);
      if (end >= 0) at = end + 1;
    });
  }
  const rule = directives[language];
  let shellAliases = false;
  for (let cursor = start; rule && cursor < limit;) {
    let end = text.indexOf('\n', cursor);
    if (end < 0 || end >= limit || end - cursor > 4096) break;
    let code = text.slice(cursor, end).trim();
    if (!code) { cursor = end + 1; continue; }
    // Only flat, named groups. Nested trees and glob imports are left intact.
    if ((language === 'rust' || language === 'php') && /^(?:pub )?use\s/.test(code) && code.includes('{') && !code.includes('}')) {
      const close = text.indexOf('}', end);
      if (close < 0 || close >= limit || close - cursor > 4096) break;
      end = text.indexOf('\n', close);
      if (end < 0 || end >= limit) break;
      code = text.slice(cursor, end).trim();
    }
    const raw = source.slice(cursor, end);
    const line = code.replace(/\s+/g, ' ');
    let m: RegExpExecArray | null;
    if (language === 'shell' && line === 'shopt -s expand_aliases') shellAliases = true;
    else if (language === 'shell' && shellAliases && /^alias \w+=/.test(line) &&
        (m = /^alias\s+(\w+)=(['"]?)(\w+)\2$/.exec(raw.trim()))) bind(m[3]!, m[1]!);
    else if ((language === 'c' || language === 'cpp') && (m = /^#\s*define (\w+) (\w+)$/.exec(line))) bind(m[2]!, m[1]!);
    else if (language === 'ruby' && (m = /^alias :?(\w+[?!]?) :?(\w+[?!]?)$/.exec(line))) bind(m[2]!, m[1]!);
    else if (language === 'powershell' && (m = /^(?:Set|New)-Alias (?:-Name )?([\w-]+) (?:-Value )?([\w-]+)$/i.exec(line))) bind(m[2]!, m[1]!);
    else if (language === 'r' && (m = /^([a-zA-Z.][\w.]*)\s*(?:<-|=)\s*([a-zA-Z.][\w.]*)$/.exec(line))) bind(m[2]!, m[1]!);
    else if (language === 'julia' && (m = /^(?:const )?(\w+!?)\s*=\s*([a-zA-Z_]\w*!?)$/.exec(line))) bind(m[2]!, m[1]!);
    else if (language === 'lua' && (m = /^local (\w+)\s*=\s*(\w+\.\w+)$/.exec(line))) bind(m[2]!, m[1]!);
    else if (!rule.test(line)) break;
    else {
      uses.add(fold(line.replace(/^(?:global |pub )/, '')));
      const marker = text.slice(cursor, end).indexOf('~');
      const literal = marker < 0 ? undefined : /^(['"])([^'"\r\n]+)\1/.exec(raw.slice(marker));
      const path = literal ? pathKey(literal[2]!) :
        (language === 'shell' || language === 'powershell') ? pathKey(line.split(' ')[1]!) : undefined;
      if (path) loaded.add(path);
      if (language === 'lua' && path && (m = /^local (\w+)\s*=\s*require\s*\(?\s*~+\s*\)?(?:\.(\w+))?;?$/.exec(line))) {
        bind(path.replace(/\.lua$/, '') + (m[2] ? ':' + m[2] : ''), m[1]!);
      }
      if (language === 'cpp' && (m = /^namespace (\w+)\s*=\s*([\w:]+);$/.exec(line))) bind(m[2]!, m[1]!);
      if (language === 'csharp' && (m = /^(?:global )?using (\w+)\s*=\s*([\w.]+);$/.exec(line))) bind(m[2]!, m[1]!);
      if (language === 'rust' || language === 'php' || language === 'julia') {
        const julia = language === 'julia';
        const group = julia ? /^(?:using|import) \.(\w+):\s*(.+)$/.exec(line) :
          /^(?:pub )?use ((?:function )?[\w:\\]+)\{([^{}]+)\};$/.exec(line);
        if (group) {
          const key = fold(group[1]!);
          const entries = group[2]!.split(',').map(s => s.trim()).filter(Boolean);
          const items = entries.map(s => /^(\w+!?)(?: as (\w+!?))?$/.exec(s));
          const delimiter = julia ? ':' : '{';
          const offset = code.indexOf(delimiter) + 1;
          const gap = code.slice(offset).match(/^\s*/)![0];
          const pos = cursor + text.slice(cursor, end).indexOf(code) + offset + gap.length;
          // Do not move a comment from its original item onto a new item.
          if (items.length && items.every(Boolean) && raw.slice(raw.indexOf(delimiter) + 1).trimStart().startsWith(items[0]![1]!)) {
            const indent = gap.slice(gap.lastIndexOf('\n') + 1);
            if (!line.startsWith('pub ')) groups.set(key, { at: pos, separator: gap.includes('\n') ? ',\n' + indent : ', ' });
            for (const item of items) {
              const member = key + (julia ? '.' : '') + fold(item![1]!);
              if (item![2]) bind(member, item![2]);
              else uses.add(member);
            }
          }
        } else {
          const pair = julia ? /^import \.(\w+) as (\w+)$/.exec(line) :
            /^(?:pub )?use ((?:function )?[\w:\\]+) as (\w+);$/.exec(line);
          if (pair) bind(pair[1]!, pair[2]!);
        }
      }
    }
    at = cursor = end + 1;
  }
  if (at > limit || (at && mask(source.slice(0, at), language).unfinished)) return;
  return { at, aliases, loaded, uses, groups, locals, fold };
}

type Block = NonNullable<ReturnType<typeof importBlock>>;

// SQL aliases are local to a single SELECT. Never substitute the table
// name in the FROM clause or borrow an alias across statements/subqueries.
export function sqlAlias(text: string, token: Token, suggest: boolean): Plan[] {
  if (text.charAt(token.end) !== '.') return [];
  const start = text.lastIndexOf(';', token.start) + 1;
  const end = text.indexOf(';', token.end);
  const statement = text.slice(start, end === -1 ? undefined : end);
  if (!/^\s*SELECT\b/i.test(statement) || [...statement.matchAll(/\bSELECT\b/ig)].length !== 1 ||
      /\bFROM\b[^;]*,/i.test(statement)) return [];
  const refs = [...statement.matchAll(/\b(?:FROM|JOIN)\s+(\w+)(?:\s+AS)?\s+(\w+)/ig)];
  const word = token.name.toLowerCase();
  const matches = refs.filter(ref => suggest ? ref[1]!.toLowerCase().startsWith(word) : ref[1]!.toLowerCase() === word);
  if (matches.length !== 1) return [];
  const [, table, alias] = matches[0]!;
  if (!table || !alias || alias.length > 128 || table.length > 128 || alias.toLowerCase() === word ||
      /^(?:as|on|using|where|left|right|inner|join|full|cross|natural|outer|group|order|having|limit|union|offset|except|intersect|window)$/i.test(alias)) return [];
  return [importPlan(suggest, token, table, table + ' → ' + alias, undefined, alias)];
}

export function blockPlan(language: CodeLanguage, block: Block, candidate: Candidate,
  token: Token, conflicts: Set<string>, suggest: boolean, source: string): Plan | undefined {
  const { at, aliases, loaded, uses, groups, locals, fold } = block;
  const { name, statement, scope } = candidate;
  const key = fold(name);
  if (locals.has(key) || (uses.has(fold(statement)) && !['c', 'cpp'].includes(language))) return;
  const literal = /["']([^"']+)["']/.exec(statement)?.[1];
  const path = literal ? pathKey(literal) : statement.replace(/^-- omi:include (?:\.\/)?/, '');
  const loadedFile = loaded.has(path) || (language === 'ruby' && loaded.has(path.replace(/\.rb$/, ''))) ||
    (language === 'lua' && loaded.has(path.replace(/\.lua$/, '')));
  let replacement = candidate.replacement ?? name;
  let header = statement;
  let group: Group | undefined;
  let binding: string | null | undefined;
  if (language === 'rust' || language === 'julia' || language === 'php') {
    const rust = language === 'rust', julia = language === 'julia';
    const owner = rust ? /use ([\w:]+::)\w+;/.exec(statement)?.[1] : scope;
    if (owner) {
      const prefix = fold(owner), target = prefix + (julia ? '.' : '') + key;
      const module = prefix.replace(/::$|\\$/g, '').replace(/^function /, '');
      const alias = aliases.get(module);
      binding = aliases.get(target);
      if (binding === undefined && alias !== undefined) binding = alias && alias + (rust ? '::' : julia ? '.' : '\\') + name;
      const needsMod = rust && statement.startsWith('mod ');
      if (needsMod && (groups.has(prefix) || binding !== undefined)) return;
      if (uses.has(target) || uses.has('use ' + target + ';') || uses.has('use ' + prefix + '*;')) return;
      if (rust || loadedFile) {
        group = groups.get(prefix);
        if (!rust) header = '';
        if (!group && binding === undefined && !rust) binding = candidate.replacement;
      }
    } else if (loadedFile) binding = aliases.get(key);
  } else if (language === 'java') {
    const type = /^import static ([\w.]+)\.\w+;$/.exec(statement)?.[1];
    if (type && uses.has('import static ' + type + '.*;')) return;
    if (type && uses.has('import ' + type + ';')) binding = type.split('.').at(-1) + '.' + name;
    if (!type && uses.has(statement.slice(0, statement.lastIndexOf('.') + 1) + '*;')) return;
  } else if (language === 'csharp') {
    const type = /^using static ([\w.]+);$/.exec(statement)?.[1];
    const full = type ?? statement.slice(6, -1) + '.' + name;
    const ns = full.slice(0, full.lastIndexOf('.')), short = full.slice(ns.length + 1);
    const owner = aliases.get(full), container = aliases.get(ns);
    if (owner !== undefined) binding = owner && owner + (type ? '.' + name : '');
    else if (container !== undefined) binding = container && container + '.' + short + (type ? '.' + name : '');
    else if (type && uses.has('using ' + ns + ';')) binding = short + '.' + name;
  } else if (language === 'lua') {
    const module = path.replace(/\.lua$/, '');
    const field = statement.endsWith(').' + name);
    const alias = aliases.get(module);
    if (field && aliases.has(module + ':' + name)) binding = aliases.get(module + ':' + name);
    else if (alias !== undefined) {
      binding = alias && alias + (field ? '.' + name : '');
      if (binding && aliases.has(binding)) binding = aliases.get(binding);
    } else if (loadedFile && !field) return;
    // A previous direct field import doesn't bind the module table itself.
    if (loadedFile && field && binding === undefined) {
      return importPlan(suggest, token, name, statement, { index: 0, from: at, to: at, insert: statement + '\n' });
    }
  } else if (language === 'cpp' && (scope || replacement.startsWith('std::'))) {
    const ns = scope ?? 'std';
    const alias = aliases.get(ns);
    if (alias !== undefined) replacement = alias ? alias + '::' + name : '';
    else if (uses.has('using namespace ' + ns + ';') || uses.has('using ' + ns + '::' + name + ';')) replacement = name;
    if (!replacement) return;
    if (loadedFile || uses.has(statement)) binding = replacement;
  } else if (loadedFile || (language === 'c' && uses.has(statement))) binding = aliases.get(key);

  if (binding === null) return;
  // A later or noncanonical load is not an alias we can prove. Do not
  // accidentally execute the same script twice under different quoting.
  if (!loadedFile && literal && header) {
    const paths = [literal, path, './' + path, path.replace(/\.(?:rb|lua)$/, '')];
    if (paths.some(p => source.includes('"' + p + '"') || source.includes("'" + p + "'"))) return;
  }
  if (binding !== undefined) {
    if (fold(binding) === fold(token.name) || binding.length > 256 || conflicts.has(fold(binding.split(/::|[.\\]/)[0]!))) return;
    replacement = binding;
    if (!scope || loadedFile || language === 'cpp') header = '';
    group = undefined;
  } else if (!group && (loadedFile || !header)) return;
  let edit: Edit | undefined;
  if (group) {
    replacement = name;
    edit = { index: 0, from: group.at, to: group.at, insert: name + group.separator };
  } else if (header) {
    if (source.includes(statement) || (language === 'c' || language === 'cpp') &&
        statement.startsWith('#include <') && source.includes(statement.slice(9))) return;
    const prefix = at && source[at - 1] !== '\n' ? '\n' : '';
    edit = { index: 0, from: at, to: at, insert: prefix + header + '\n' };
  }
  const detail = group && scope ? (language === 'php' ? 'use ' + scope + name + ';' : 'using .' + scope + ': ' + name) :
    header || name + ' → ' + replacement;
  if (detail.length > 512) return;
  return importPlan(suggest, token, name, detail, edit, replacement);
}
