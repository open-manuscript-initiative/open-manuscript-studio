import { ambiguousLiteral, mask, nameAt } from './callContext';
import { localImports } from './localImports';
import { fits } from './project';
import type { ActionRequest, Plan } from './actionProtocol';
import type { CodeLanguage } from '../../../model/codeFiles';

// A single closing token is only proposed at the end of the draft, with
// exactly one open delimiter. Do not repair inside a comment or literal.
function closing(source: string, text: string, language: CodeLanguage, from: number) {
  const pos = source.trimEnd().length;
  if (from < source.lastIndexOf('\n', pos - 1) + 1 || !pos || /[=,+*/-]$/.test(text.trimEnd())) return;
  if ((language === 'shell' && /<<|\$\(|\\/.test(text)) ||
      (language === 'ruby' && /<<|%|\/|^=begin/m.test(text)) ||
      (language === 'powershell' && /[\x60]|@["']/.test(source))) return;
  const stack: string[] = [];
  for (const c of text) {
    if (c === '(') stack.push(')');
    if (c === '[') stack.push(']');
    if (c === '{') stack.push('}');
    if (')]}'.includes(c) && stack.pop() !== c) return;
    if (stack.length > 128) return;
  }
  if (stack.length === 1) return stack[0];
  if (stack.length) return;
  if (language === 'shell' && /^\s*if\b[^;]*;\s*then\b/.test(text) && !/\bfi\b/.test(text)) return '\nfi';
  if ((language === 'ruby' || language === 'julia' || language === 'lua') &&
      /^\s*(?:def|function|class|if|while|for)\s/.test(text) && !/\bend\b/.test(text)) return '\nend';
  if (['java', 'c', 'cpp', 'csharp', 'php'].includes(language) &&
      /^(?:return\s+|(?:[\w$]+\s+)?[\w$]+\s*=\s*|(?:[\w$]+\.)*[\w$]+\()[^;{}]*[\w~)\]]$/.test(text.trimEnd().split('\n').at(-1)!.trim())) return ';';
}

const literals: Partial<Record<CodeLanguage, string[]>> = {
  sql: ['TRUE', 'FALSE', 'NULL'], r: ['TRUE', 'FALSE', 'NULL'], powershell: ['$true', '$false', '$null'],
  ruby: ['true', 'false', 'nil'], lua: ['true', 'false', 'nil'], julia: ['true', 'false', 'nothing'],
  go: ['true', 'false', 'nil'], rust: ['true', 'false'], java: ['true', 'false', 'null'],
  csharp: ['true', 'false', 'null'], cpp: ['true', 'false', 'nullptr'], php: ['true', 'false', 'null'],
};

export function localFixes(request: ActionRequest): Plan[] {
  const { action, files, from } = request;
  const { language, source } = files[0]!;
  if (!fits(source) || ambiguousLiteral(source, language) || (action !== 'quick' && action !== 'suggest')) return [];
  let protectedAt = false;
  const { text, comment, unfinished } = mask(source, language, (start, end) => {
    if (start <= from && from < end) protectedAt = true;
  });
  if (protectedAt || unfinished) return [];
  const plans: Plan[] = [];
  if (action === 'quick' && !comment) {
    const insert = closing(source, text, language, from);
    const pos = source.trimEnd().length;
    if (insert && text[pos - 1] !== ' ') plans.push({
      title: source.slice(Math.max(0, pos - 50), pos).split('\n').at(-1)!.trim() + insert,
      edits: [{ index: 0, from: pos, to: pos, insert }],
    });
  }
  const token = nameAt(text, from, language);
  if (!token || (action === 'suggest' && (token.start !== from || token.end !== request.to))) return plans;
  const { name, start, end } = token;
  const left = text.slice(0, start);
  const std = language === 'cpp' && /\bstd::$/.test(left);
  if (!std && (/[.$@:\\]/.test(text.charAt(start - 1)) || /(?:->|::)\s*$/.test(left))) return plans;
  if (/\b(?:class|struct|interface|def|function|fn|func|let|var|const|local|import|using|mod|namespace|package)\s+$/i.test(left)
      || /^\s*(?:=(?!=|>)|<-|:=)/.test(text.slice(end))) return plans;
  if (action === 'quick') {
    const idx = ['True', 'False', 'None'].indexOf(name);
    const fixed = literals[language]?.[idx];
    if (fixed && !/^\s*[=(]/.test(text.slice(end))) {
      plans.push({ title: name + ' → ' + fixed, edits: [{ index: 0, from: start, to: end, insert: fixed }] });
    }
  }
  return [...plans, ...localImports(request, text, token, std)].slice(0, 100);
}
