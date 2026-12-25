import { validProjectPath, relativePath, type CodeLanguage } from '../../../model/codeFiles';
import type { ActionRequest, Plan } from './actionProtocol';
import { ambiguousLiteral, mask } from './callContext';
import { fileIndex, fits, type ProjectFile } from './project';
import { goImports, importPlan } from './importGroups';
import { blockPlan, importBlock, sqlAlias } from './importBlocks';
import { loadedModules } from './importDiscovery';
import { standardImports, type Candidate } from './standardImports';

type Token = { start: number; end: number; name: string };

// The path becomes a source literal. Accept only simple virtual paths,
// never arbitrary shell text, URLs, generated dependencies or vendor code.
function localPath(from: string, name: string) {
  if (!validProjectPath(name) || !validProjectPath(from) ||
      !/^[\p{L}\p{N}_./-]+$/u.test(name) || /(?:^|\/)(?:vendor|node_modules)\//i.test(name)) return;
  const dir = from.split('/').slice(0, -1), path = name.split('/');
  while (dir.length && dir[0] === path[0]) { dir.shift(); path.shift(); }
  const spec = '../'.repeat(dir.length) + path.join('/');
  return relativePath(from, spec) === name ? spec : undefined;
}

function position(language: CodeLanguage, source: string, text: string) {
  // Leave the interpreter line, encoding declarations and leading comments
  // intact. Only insert after complete prologues, never inside a block.
  let at = 0;
  while (at < source.length) {
    const next = source.indexOf('\n', at);
    if (next < 0 || text.slice(at, next).trim()) break;
    at = next + 1;
  }
  const rest = text.slice(at);
  if (language === 'go') {
    const pkg = /^package[ \t]+\w+[ \t]*\r?\n/.exec(rest);
    if (!pkg) return;
    at += pkg[0].length;
  } else if (language === 'java') {
    const pkg = /^package\s+[\w.]+\s*;(?:[ \t]*\r?\n)?/.exec(rest);
    if (!pkg && /^package\b/.test(rest)) return;
    at += pkg?.[0].length ?? 0;
  } else if (language === 'php') {
    const tag = /^<\?php(?=\s)(?:\s+declare\s*\([^)]*\)\s*;)?(?:[ \t]*\r?\n)?/.exec(rest);
    if (!tag) return;
    at += tag[0].length;
    if (/^\s*declare\b/.test(text.slice(at))) return;
    if (/\bnamespace\b/.test(text)) {
      const ns = /^\s*namespace\s+[\w\\]+\s*;(?:[ \t]*\r?\n)?/.exec(text.slice(at));
      if (!ns || /\bnamespace\b/.test(text.slice(at + ns[0].length))) return;
      at += ns[0].length;
    }
  } else if (language === 'powershell') {
    const param = /^\s*param\s*\([^()]*\)\s*\r?\n/i.exec(rest);
    if (!param && /^\s*(?:param\b|using\b|\[)/i.test(rest)) return;
    at += param?.[0].length ?? 0;
  } else if (language === 'rust' && /^\s*#!\[/.test(rest)) return;
  else if (language === 'csharp' && /^\s*(?:extern\s+alias|#)/.test(rest)) return;
  else if (language === 'sql') return 0;
  if (!at || !mask(source.slice(0, at), language).unfinished) return at;
}

function goModule(files: ProjectFile[]) {
  const mods = files.filter(file => file.name === 'go.mod');
  if (!mods.length) return 'studio'; // Same isolated module as runners.mjs.
  if (mods.length !== 1) return;
  const name = /^module[ \t]+([\w./-]+)[ \t]*$/m.exec(mods[0]!.source)?.[1];
  if (name && name.split('/').every(part => !!part && !part.startsWith('.'))) return name;
}

// Match only explicit declarations with a known way to bring the name
// into scope. Comments and strings have already been masked at UTF-16 offsets.
function exportsOf(language: CodeLanguage, unit: ProjectFile, path: string, text: string, files: ProjectFile[], currentText: string) {
  const out: Candidate[] = [];
  function add(name: string, statement: string, replacement?: string, scope?: string) {
    if (name.length <= 128 && out.length < 512) out.push({ name, statement, replacement, scope });
  }
  const local = path.startsWith('../') ? path : './' + path;
  switch (language) {
    case 'c': case 'cpp': {
      if (!/\.(?:h|hpp)$/i.test(path)) break;
      const ns = language === 'cpp' && /\bnamespace\s+([\w:]+)\s*\{/.exec(text);
      if (ns && (/\bnamespace\b/.test(text.slice(ns.index + ns[0].length)) || !/}\s*$/.test(text))) break;
      if (ns) text = text.slice(ns.index + ns[0].length);
      for (const match of text.matchAll(/^[ \t]*(?:[\w:]+[ \t*&]+)+([A-Za-z_]\w*)[ \t]*\([^;{}]*\)[ \t]*(?:;|\{)/gm)) {
        add(match[1]!, '#include "' + path + '"', ns ? ns[1] + '::' + match[1] : undefined, ns ? ns[1] : undefined);
      }
      break;
    }
    case 'java': case 'csharp': {
      const java = language === 'java';
      const ns = (java ? /\bpackage\s+([\w.]+)\s*;/ : /\bnamespace\s+([\w.]+)\s*[;{]/).exec(text)?.[1];
      if (!ns || !ns.split('.').every(p => /^[A-Za-z_]\w*$/.test(p))) break;
      const classes = [...text.matchAll(/\bpublic\s+(?:(?:static|final|abstract|sealed|partial)\s+)*(?:class|interface|enum|record|struct)\s+(\w+)/g)];
      if (classes.length !== 1) break;
      const type = classes[0]![1]!;
      add(type, java ? 'import ' + ns + '.' + type + ';' : 'using ' + ns + ';');
      const prefix = java ? 'import static ' : 'using static ';
      for (const fn of text.matchAll(/\bpublic\s+static\s+(?:[\w.<>[\],?]+\s+)+(\w+)\s*\(/g)) {
        add(fn[1]!, prefix + ns + '.' + type + (java ? '.' + fn[1] : '') + ';');
      }
      break;
    }
    case 'go': {
      const pkg = /^package\s+(\w+)/m.exec(text)?.[1];
      const dir = unit.name.split('/').slice(0, -1).join('/');
      const mod = goModule(files);
      if (!pkg || pkg === 'main' || !dir || !mod || files[0]!.name.split('/').slice(0, -1).join('/') === dir) break;
      const statement = 'import "' + mod + '/' + dir + '"';
      add(pkg, statement);
      for (const fn of text.matchAll(/^(?:func|type|var|const)\s+([A-Z]\w*)\b/gm)) add(fn[1]!, statement, pkg + '.' + fn[1]);
      break;
    }
    case 'rust': {
      const mod = /^([A-Za-z_]\w*)\.rs$/.exec(path)?.[1];
      if (!mod || /^(?:main|lib|mod)$/.test(mod)) break;
      const existing = [...currentText.matchAll(/^\s*(?:pub\s+)?mod\s+(\w+)\s*;/gm)].some(m => m[1] === mod);
      for (const fn of text.matchAll(/^pub\s+(?:async\s+)?(?:fn|struct|enum|trait|type|const|static)\s+(\w+)/gm)) {
        add(fn[1]!, (existing ? '' : 'mod ' + mod + ';\n') + 'use ' + mod + '::' + fn[1] + ';');
      }
      break;
    }
    case 'php': {
      if (!/^\s*<\?php\b/.test(text)) break;
      const ns = /^\s*<\?php\s+(?:declare\s*\([^)]*\)\s*;\s*)?namespace\s+([\w\\]+)\s*;/.exec(text);
      if (ns) text = text.slice(ns[0].length).trimStart();
      if (/\bnamespace\b/.test(text)) break;
      for (const fn of text.matchAll(/^(?:<\?php\s+)?(function|class|interface|trait|enum)\s+(\w+)/gm)) {
        const scope = ns && ns[1] + '\\';
        add(fn[2]!, "require_once __DIR__ . '/" + path + "';", scope ? '\\' + scope + fn[2] : undefined,
          scope ? (fn[1] === 'function' ? 'function ' : '') + scope : undefined);
      }
      break;
    }
    case 'shell':
      for (const fn of text.matchAll(/^(?:function\s+)?([A-Za-z_]\w*)\s*\(\s*\)\s*\{|^function\s+([A-Za-z_]\w*)\s*\{/gm)) {
        add((fn[1] ?? fn[2])!, 'source "' + local + '"');
      }
      break;
    case 'powershell':
      if (!/\.ps1$/i.test(path)) break;
      for (const fn of text.matchAll(/^(?:function|filter)\s+([\w-]+)\s*[({]/gim)) add(fn[1]!, '. "$PSScriptRoot/' + path + '"');
      break;
    case 'ruby':
      for (const fn of text.matchAll(/^(?:def|module|class)\s+([A-Za-z_]\w*[?!]?)(?![\w.])/gm)) add(fn[1]!, "require_relative '" + path + "'");
      break;
    case 'julia': {
      const module = /^\s*module\s+(\w+)\s*\n/.exec(text)?.[1];
      if (module) text = text.replace(/^[ \t]+/gm, '');
      for (const fn of text.matchAll(/^(?:function\s+([\p{ID_Continue}!]+)\s*\(|([\p{ID_Continue}!]+)\s*\([^()\n]*\)\s*=(?!=))/gmu)) {
        const name = (fn[1] ?? fn[2])!;
        add(name, 'include("' + path + '")', module && module + '.' + name, module);
      }
      break;
    }
    case 'r':
      for (const fn of text.matchAll(/^([\p{L}.][\p{ID_Continue}.]*)[ \t]*(?:<-|=(?!=))/gmu)) add(fn[1]!, 'source("' + path + '")');
      break;
    case 'lua': {
      const returned = /\breturn\s+([A-Za-z_]\w*)\s*;?\s*$/.exec(text)?.[1];
      const load = 'require("' + local + '")';
      if (returned) {
        if (returned !== 'true' && returned !== 'false' && returned !== 'nil') {
          const base = /(\w+)\.lua$/.exec(path)?.[1];
          if (base && /^[A-Za-z_]/.test(base)) add(base, 'local ' + base + ' = ' + load);
        }
        for (const fn of text.matchAll(/^(?:function\s+)?(\w+)\.(\w+)\s*(?:\(|=)/gm)) {
          if (fn[1] === returned) add(fn[2]!, 'local ' + fn[2] + ' = ' + load + '.' + fn[2]);
        }
      }
      const table = /\breturn\s*\{([^{}]*)\}\s*;?\s*$/.exec(text)?.[1];
      if (table) for (const fn of table.matchAll(/(?:^|,)\s*([A-Za-z_]\w*)\s*=/g)) {
        add(fn[1]!, 'local ' + fn[1] + ' = ' + load + '.' + fn[1]);
      }
      break;
    }
    case 'sql':
      for (const table of text.matchAll(/\bCREATE\s+(?:TEMP(?:ORARY)?\s+)?(?:TABLE|VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_]\w*)/gi)) {
        add(table[1]!, '-- omi:include ' + local);
      }
  }
  return out;
}

export function localImports(request: ActionRequest, text: string, token: Token, std: boolean): Plan[] {
  const { files, action } = request;
  const { language, source, name: current } = files[0]!;
  if (language === 'sql' && !/\b(?:FROM|JOIN|INTO|UPDATE)\s+$/i.test(text.slice(0, token.start))) {
    return sqlAlias(text, token, action === 'suggest');
  }
  const start = position(language, source, text);
  if (start === undefined || start > token.start) return [];
  const block = importBlock(language, source, text, start, token.start);
  if (!block) return [];
  const { at } = block;
  const fold = (s: string) => ['sql', 'powershell', 'php'].includes(language) ? s.toLowerCase() : s;
  const word = fold(token.name);
  const known = new Set<string>(), conflicts = new Set<string>();
  const index = fileIndex(files);
  const loaded = loadedModules(files, index, token.start, undefined, block.at);
  const assigned = new Set<number>();
  for (const binding of loaded.values()) if (binding) assigned.add(binding.at);
  const words = language === 'powershell' ? /[\w-]+/g : language === 'r' ? /[\p{ID_Continue}.]+/gu : /[\p{ID_Continue}]+[!?]?/gu;
  for (const match of text.matchAll(words)) {
    if (match.index < at || match.index === token.start) continue;
    const key = fold(match[0]);
    known.add(key);
    // Previous uses of a receiver don't shadow its import binding.
    const end = match.index + match[0].length;
    if (!assigned.has(match.index) && text[end] !== '.' && !text.startsWith('::', end)) conflicts.add(key);
  }
  type Choice = { candidate: Candidate; provider: number };
  const choices = new Map<string, Map<string, Choice | null>>();
  function offer(key: string, candidate: Candidate, provider: number) {
    const group = choices.get(key) ?? new Map<string, Choice | null>();
    const previous = group.get(candidate.statement);
    if (previous === undefined) group.set(candidate.statement, { candidate, provider });
    // Several Go files can legitimately provide the same package name.
    // An identical directive for distinct declarations cannot disambiguate them.
    else if (previous && previous.provider !== provider && (language !== 'go' || candidate.replacement)) {
      group.set(candidate.statement, null);
    }
    choices.set(key, group);
  }
  const matches = (key: string) => !known.has(key) && (action === 'quick' ? key === word : key.startsWith(word));
  for (const candidate of standardImports[language] ?? []) {
    if (matches(candidate.name)) offer(candidate.name, std ? { ...candidate, replacement: candidate.name } : candidate, 0);
  }
  for (let i = 1; !std && i < files.length; i++) {
    const unit = files[i]!;
    const header = language === 'cpp' && unit.language === 'c' && unit.name.endsWith('.h');
    if ((!header && unit.language !== language) || !fits(unit.source)) continue;
    const path = localPath(current, unit.name);
    if (!path || index.lookup(unit.name).length !== 1 || ambiguousLiteral(unit.source, unit.language)) continue;
    const masked = mask(unit.source, unit.language);
    if (masked.unfinished) continue;
    for (const candidate of exportsOf(language, unit, path, masked.text, files, text)) {
      const key = fold(candidate.name);
      if (!matches(key)) continue;
      offer(key, candidate, i);
    }
  }
  const plans: Plan[] = [];
  const go = language === 'go' && choices.size ? goImports(source) : undefined;
  for (const group of choices.values()) {
    const multiple = group.size > 1;
    if (multiple && (action !== 'quick' || !request.includeAlternatives)) continue;
    for (const choice of group.values()) {
      if (!choice) continue;
      const { candidate, provider } = choice;
      const { name, statement, replacement = name } = candidate;
      if (statement.length > 512) continue;
      if (!go) {
        if (provider && loaded.has(provider)) {
          const binding = loaded.get(provider);
          if (language === 'lua' && binding && !conflicts.has(binding.name) && statement.endsWith(').' + name)) {
            const qualified = binding.name + '.' + name;
            const plan = importPlan(action === 'suggest', token, name, name + ' → ' + qualified, undefined, qualified);
            if (multiple) plan.provider = provider;
            plans.push(plan);
            if (plans.length === 100) return plans;
          }
          continue;
        }
        const plan = blockPlan(language, block, candidate, token, conflicts, action === 'suggest', source);
        if (!plan) continue;
        if (multiple) plan.provider = provider;
        plans.push(plan);
        if (plans.length === 100) return plans;
        continue;
      }
      const literal = statement.slice('import '.length);
      const existing = go.names.get(literal.slice(1, -1));
      let plan: Plan;
      if (existing !== undefined) {
        const pkg = existing || replacement.split('.')[0]!;
        if (!/^[A-Za-z_]\w*$/.test(pkg) || pkg === '_' || go.declared.has(pkg)) continue;
        const qualified = replacement === name ? pkg : pkg + '.' + name;
        if (qualified === token.name || qualified.length > 256) continue;
        plan = importPlan(action === 'suggest', token, name, name + ' → ' + qualified, undefined, qualified);
      } else {
        if (source.includes(literal)) continue;
        if (go.declared.has(replacement.split('.')[0]!)) continue;
        const prefix = at && source[at - 1] !== '\n' ? '\n' : '';
        const header = go.insert?.(literal) ||
          { index: 0, from: at, to: at, insert: prefix + statement + '\n' };
        if (header.from > token.start) continue;
        plan = importPlan(action === 'suggest', token, name, statement, header, replacement);
      }
      if (multiple) plan.provider = provider;
      plans.push(plan);
      if (plans.length === 100) return plans;
    }
  }
  return plans;
}
