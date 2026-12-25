import { parser as cpp } from '@lezer/cpp';
import { parser as java } from '@lezer/java';
import { parser as go } from '@lezer/go';
import { parser as rust } from '@lezer/rust';
import { parser as php } from '@lezer/php';
import type { SyntaxNode } from '@lezer/common';
import type { ProjectFile } from './project';
import { mask, parameters, type Call } from './callContext';

export type Declaration = {
  name: string; owner?: string; start: number; parameters: string[]; documentation: string; suffix?: string;
};

function docs(source: string, start: number) {
  const prior = source.slice(Math.max(0, start - 4096), start).trimEnd();
  let block = '';
  for (const [open, close] of [['/*', '*/'], ['<#', '#>'], ['"""', '"""'], ['--[[', ']]']] as const) {
    if (!prior.endsWith(close)) continue;
    const at = prior.lastIndexOf(open, prior.length - close.length - 1);
    if (at >= 0) block = prior.slice(at + open.length, -close.length).replace(/^\s*\*+ ?/gm, '');
  }
  if (!block) {
    const lines = prior.split('\n'), comments = [];
    for (let i = lines.length - 1; i >= 0; --i) {
      const match = /^\s*(?:\/{2,}!?|#+['!]?|-{2,})\s?(.*)/.exec(lines[i]!);
      if (!match) break;
      comments.unshift(match[1]);
    }
    block = comments.join('\n');
  }
  return block.replace(/<param\s+name=["']([^"']+)["']\s*>/gi, '$1 – ')
    .replace(/<\/?(?:summary|param|returns|remarks)>/gi, '').trim().slice(0, 2048);
}

function container(node: SyntaxNode, source: string) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (!/^(?:ClassDeclaration|InterfaceDeclaration|ClassSpecifier|StructSpecifier|NamespaceDefinition|ImplItem|TraitItem)$/.test(parent.name)) continue;
    const name = parent.getChild('Definition') ?? parent.getChild('TypeIdentifier') ??
      parent.getChild('Identifier') ?? parent.getChild('Name');
    if (name) return source.slice(name.from, name.to);
  }
}

// Take names and parameter boundaries from the same grammars as code checks.
// A comma inside a generic, callback, annotation or default is not a sibling.
function parsed(file: ProjectFile, call: Call) {
  const { language, source } = file;
  const parser = { c: cpp, cpp, java, rust, go, php }[language as 'c' | 'cpp' | 'java' | 'rust' | 'go' | 'php'];
  if (!parser) return;
  const tree = parser.parse(source), result: Declaration[] = [];
  const text = (node: SyntaxNode) => source.slice(node.from, node.to);
  tree.iterate({ enter(ref) {
    if (!/^(?:FunctionDeclarator|MethodDeclaration|ConstructorDeclaration|FunctionDecl|MethodDecl|FunctionItem|FunctionDefinition)$/.test(ref.name)) return;
    if (result.length >= 32) return false;
    const node = ref.node;
    const list = node.getChild('ParameterList') ?? node.getChild('FormalParameters') ??
      node.getChild('ParamList') ?? node.getChildren('Parameters').at(-1);
    if (!list || list.to - list.from > 8192 || list.lastChild?.name !== ')') return;
    const nameNode = list.prevSibling;
    const id = nameNode?.name === 'ScopedIdentifier' ? nameNode.lastChild :
      node.getChild('Definition') ?? node.getChild('DefName') ?? node.getChild('FieldName') ??
      node.getChild('BoundIdentifier') ?? node.getChild('Name') ?? nameNode;
    if (!id) return;
    const name = text(id);
    if (language === 'php' ? name.toLowerCase() !== call.name.toLowerCase() : name !== call.name) return;
    const declaration = node.name === 'FunctionDeclarator' ? node.parent! : node;
    const parts: string[] = [];
    for (let child = list.firstChild; child; child = child.nextSibling) {
      if (/^(?:\(|\)|,|LineComment|BlockComment)$/.test(child.name)) continue;
      if (child.name === 'SelfParameter' && call.owner) continue;
      const label = text(child);
      if (label === 'void' && (language === 'c' || language === 'cpp')) continue;
      if (language === 'go' && child.name === 'Parameter') {
        const ids = child.getChildren('DefName');
        if (ids.length > 1) {
          const type = source.slice(ids.at(-1)!.to, child.to);
          for (const param of ids) parts.push(text(param) + type);
          continue;
        }
      }
      parts.push(label);
    }
    let suffix = '';
    if (language === 'rust' || language === 'go' || language === 'php') {
      const body = node.getChild('Block');
      if (body && body.from - list.to <= 192) suffix = source.slice(list.to, body.from).trim();
    } else if (node.name !== 'ConstructorDeclaration') {
      const type = source.slice(declaration.from, node.name === 'FunctionDeclarator' ? node.from : id.from)
        .replace(/\b(?:public|private|protected|static|final|inline|virtual|abstract|extern|synchronized)\s+/g, '').trim();
      if (type && type.length <= 128) suffix = '→ ' + type;
    }
    result.push({ name, start: id.from, parameters: parts, documentation: docs(source, declaration.from), suffix,
      owner: nameNode?.name === 'ScopedIdentifier' ? text(nameNode.firstChild!) : container(node, source) });
  } });
  return result;
}

function shellParams(source: string, documentation: string) {
  const args = new Map<number, string>();
  let count = 0;
  for (const match of documentation.matchAll(/@param\s+([\w-]+)/g)) args.set(++count, match[1]!);
  for (const match of source.matchAll(/(?:\b(\w+)=["']?)?\$\{?([1-9]\d?)(?!\d)/g)) {
    const index = Number(match[2]);
    if (match[1] && !args.has(index)) args.set(index, match[1]);
    count = Math.max(count, index);
  }
  return Array.from({ length: Math.min(count, 64) }, (_, index) => args.get(index + 1) ?? '$' + (index + 1));
}

// YARD and LuaLS can describe several public call shapes above a single
// implementation that accepts a rest parameter.
function annotated(item: Declaration, language: 'ruby' | 'lua') {
  const variants: Declaration[] = [];
  const notes: string[] = [];
  for (const line of item.documentation.split('\n')) {
    const tag = /^@overload\s+([^\s(]+)\s*\(/.exec(line);
    if (!tag || tag[1] !== (language === 'lua' ? 'fun' : item.name)) {
      notes.push(line);
      continue;
    }
    const list = parameters(line, mask(line, language).text, tag[0].length - 1, true);
    if (!list || variants.length >= 12) continue;
    variants.push({ ...item, parameters: list.parts, suffix: line.slice(list.end).trim() });
  }
  const documentation = notes.join('\n').trim();
  return variants.length ? variants.map(v => ({ ...v, documentation })) : [item];
}

function scan(file: ProjectFile, call: Call) {
  const { language, source } = file;
  const { text } = mask(source, language);
  const result: Declaration[] = [];
  const insensitive = language === 'powershell' || language === 'sql';
  const word = language === 'powershell' || language === 'shell' ? /[\p{ID_Continue}-]+/gu :
    language === 'r' ? /[\p{ID_Continue}.]+/gu : /[\p{ID_Continue}]+[!?]?/gu;
  for (const match of text.matchAll(word)) {
    const name = match[0], start = match.index;
    if (insensitive ? name.toLowerCase() !== call.name.toLowerCase() : name !== call.name) continue;
    const left = text.slice(Math.max(0, start - 512), start);
    const before = left.slice(Math.max(left.lastIndexOf('\n'), left.lastIndexOf(';'), left.lastIndexOf('{'), left.lastIndexOf('}')) + 1);
    const at = start + name.length;
    const after = text.slice(at, at + 512);
    let offset = /^\s*/.exec(after)![0].length;
    let owner: string | undefined, suffix: string | undefined;
    const documentation = () => docs(source, start - before.length);
    let parts: string[] | undefined;
    switch (language) {
      case 'csharp': {
        const type = before.trim().replace(/^(?:(?:public|static|private|protected|internal|async|virtual|override|sealed|abstract|partial|extern|new)\s+)+/, '');
        if (!/^[\w.<>?,[\] ]+$/u.test(type) || /^(?:return|throw|await|new|yield)\b/.test(type) || !/\s$/.test(before)) continue;
        suffix = '→ ' + type;
        owner = [...text.slice(Math.max(0, start - 8192), start).matchAll(/\b(?:class|struct|interface|record)\s+(\w+)/g)].at(-1)?.[1];
        offset = /^\s*(?:<[^<>]+>\s*)?/.exec(after)![0].length;
        break;
      }
      case 'r': {
        const assign = /^\s*(?:<-|=)\s*function\s*/.exec(after);
        if (!assign) continue;
        offset = assign[0].length;
        break;
      }
      case 'julia':
        if (!/\bfunction\s+$/.test(before) && after[offset] !== '(') continue;
        break;
      case 'ruby':
        if (!/\bdef\s+(?:\w+\.)?$/.test(before)) continue;
        if (after[offset] !== '(') parts = after.split(/[\n;]/, 1)[0]!.trim().split(/\s*,\s*/).filter(Boolean);
        break;
      case 'lua': {
        const fn = /\bfunction\s+(?:(\w+)[.:])?$/.exec(before);
        const assign = /^\s*=\s*function\s*/.exec(after);
        if (!fn && !assign) continue;
        owner = fn?.[1];
        if (assign) offset = assign[0].length;
        break;
      }
      case 'sql':
        if (!/\b(?:function|procedure)\s+(?:\w+\.)?$/i.test(before)) continue;
        break;
      case 'powershell': {
        if (!/\b(?:function|filter)\s+$/i.test(before)) continue;
        const param = /^\s*\{\s*param\s*/i.exec(after);
        if (param) offset = param[0].length;
        else if (after[offset] === '{') parts = [];
        break;
      }
      case 'shell': {
        const body = /^\s*(?:\(\s*\)\s*)?\{/.exec(after);
        if (!body || (!/\bfunction\s+$/.test(before) && (!/^\s*$/.test(before) || !body[0].includes('(')))) continue;
        const begin = at + body[0].length;
        const end = text.indexOf('}', begin);
        parts = shellParams(source.slice(begin, Math.min(begin + 8192, end < 0 ? text.length : end)), documentation());
        break;
      }
      default: continue;
    }
    if (!parts) {
      if (after[offset] !== '(') continue;
      const list = parameters(source, text, at + offset, language === 'csharp');
      if (!list) continue;
      if (language === 'julia' && !/\bfunction\s+$/.test(before) &&
          !/^\s*(?:::\w+\s*)?=(?!=)/.test(text.slice(list.end, list.end + 128))) continue;
      parts = list.parts;
    }
    const item = { name, owner, start, parameters: parts, documentation: documentation(), suffix };
    if (language === 'lua' || language === 'ruby') result.push(...annotated(item, language));
    else result.push(item);
    if (result.length >= 32) break;
  }
  return result;
}

export function declarations(file: ProjectFile, call: Call): Declaration[] {
  return parsed(file, call) ?? scan(file, call);
}
