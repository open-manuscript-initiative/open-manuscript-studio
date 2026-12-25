import type { CodeLanguage } from '../../../model/codeFiles';

export type Call = {
  name: string; owner?: string; start: number; args: string[]; named?: string; command?: boolean;
};

// Retain UTF-16 offsets while hiding delimiters inside strings and comments.
// This runs in a bounded worker and also handles an unfinished final argument.
export function mask(source: string, language: CodeLanguage, protect?: (from: number, to: number) => void) {
  const hash = ['python', 'php', 'r', 'ruby', 'powershell', 'shell', 'julia'].includes(language);
  const slash = ['javascript', 'typescript', 'jsx', 'tsx', 'java', 'c', 'cpp', 'csharp', 'go', 'rust', 'php'].includes(language);
  const dash = language === 'sql' || language === 'lua';
  const lines = [];
  let previous = 0, comment = false, unfinished = false;
  for (let i = 0; i < source.length;) {
    const start = i;
    const c = source[i]!;
    const pair = source.slice(i, i + 2);
    const block = pair === '/*' && (slash || language === 'sql') ? '*/' :
      pair === '<#' && language === 'powershell' ? '#>' : pair === '#=' && language === 'julia' ? '=#' :
        language === 'lua' && source.startsWith('--[[', i) ? ']]' : '';
    const line = (slash && pair === '//') || (dash && pair === '--') ||
      (hash && c === '#' && !(language === 'php' && pair === '#['));
    if (block) {
      const end = source.indexOf(block, i + 2);
      i = end < 0 ? source.length : end + 2;
      unfinished = comment = end < 0;
    } else if (line) {
      const end = source.indexOf('\n', i + 1);
      i = end < 0 ? source.length : end;
      comment = end < 0;
    } else if (c === '"' || c === "'" || c === '\x60' || (language === 'lua' && pair === '[[')) {
      if (language === 'rust' && c === "'" && source[i + 2] !== "'") { i++; continue; }
      const close = pair === '[[' ? ']]' : source.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      i += close.length;
      unfinished = true;
      while (i < source.length) {
        if (source.startsWith(close, i)) { i += close.length; unfinished = false; break; }
        if (source[i] === '\\' && language !== 'sql' && language !== 'powershell') i++;
        i++;
      }
      i = Math.min(i, source.length);
    } else { i++; continue; }
    protect?.(start, i);
    lines.push(source.slice(previous, start), source.slice(start, i).replace(/[^\r\n]/g, block || line ? ' ' : '~'));
    previous = i;
  }
  return { text: lines.join('') + source.slice(previous), comment, unfinished };
}

function opening(c: string, text: string, i: number, generics: boolean) {
  if (c === '(') return ')';
  if (c === '[') return ']';
  if (c === '{') return '}';
  if (generics && c === '<' && /[\w>]/.test(text.charAt(i - 1)) && /[\w?]/.test(text.charAt(i + 1)) &&
      /^[^;(){}]*>/.test(text.slice(i, i + 512))) return '>';
}

// Split a declaration including defaults, attributes and nested types. Do
// not treat a comma in a tuple, callback or default expression as a separator.
export function parameters(source: string, text: string, open: number, generics = false) {
  const parts: string[] = [], stack: string[] = [];
  let start = open + 1;
  for (let i = start; i < Math.min(text.length, open + 8192); i++) {
    const c = text[i]!;
    if (stack.length === 0 && (c === ',' || c === ')' || c === ';')) {
      const part = source.slice(start, i).trim();
      if (part) parts.push(part);
      if (c === ')') return { parts, end: i + 1 };
      start = i + 1;
    } else if (stack.at(-1) === c) stack.pop();
    else {
      const close = opening(c, text, i, generics);
      if (close) stack.push(close);
    }
  }
}

function commandCall(text: string, language: CodeLanguage): Call | undefined {
  const ps = language === 'powershell';
  const start = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('|'), text.lastIndexOf(';'), text.lastIndexOf('{')) + 1;
  const line = text.slice(start);
  const command = /^\s*(?:&\s*)?([\p{ID_Start}_][\p{ID_Continue}_.-]*)[ \t]+(.*)$/u.exec(line);
  if (!command || /^(function|if|for|while|return|def|class)$/i.test(command[1]!)) return;
  const args = command[2]!.split(/[ \t]+/);
  if (args.length > 64) return;
  let named: string | undefined;
  if (ps) {
    let flag = args.length - 1;
    while (flag >= 0 && !/^-[a-z_]\w*$/i.test(args[flag]!)) flag--;
    if (flag >= 0 && args.length <= flag + 2) named = args[flag]!.slice(1);
  }
  return { name: command[1]!, start: start + line.indexOf(command[1]!), args, command: true, named };
}

// Use the same identifier rules for the bounded editor hit test and
// the worker's masked source, including punctuation in command names.
export function nameAt(text: string, position: number, language: CodeLanguage, side = 0) {
  const pattern = language === 'shell' || language === 'powershell' ? /[\p{ID_Continue}_.-]+/gu :
    language === 'r' ? /[\p{ID_Continue}.]+/gu : /[\p{ID_Continue}]+[!?]?/gu;
  const offset = Math.max(0, position - 129);
  for (const match of text.slice(offset, position + 129).matchAll(pattern)) {
    const start = offset + match.index;
    const name = match[0], end = start + name.length;
    if (start > position) break;
    if (end < position || (side < 0 && start === position) || (side > 0 && end === position)) continue;
    if (name.length <= 128 && /[\p{ID_Start}_]/u.test(name)) return { name, start, end };
  }
}

function receiver(prefix: string) {
  return /([\p{ID_Continue}]+)(?:\.|::|->|:|\$)$/u.exec(prefix)?.[1];
}

// Hover describes the name under the pointer, never the outer argument
// list. A bare name is only eligible if it is itself a declaration.
export function infoContext(source: string, position: number, language: CodeLanguage) {
  const { text } = mask(source, language);
  const token = nameAt(text, position, language);
  if (!token) return;
  const { start, end, name } = token;
  const command = language === 'shell' || language === 'powershell';
  const after = text.slice(end, end + 512).trimStart();
  const callable = command ? commandCall(text.slice(0, end) + ' ', language)?.start === start :
    after.startsWith('(') || (['java', 'cpp', 'csharp', 'rust'].includes(language) && /^(?:::)?<[^<>]{1,200}>\s*\(/.test(after));
  const owner = receiver(text.slice(Math.max(0, start - 256), start));
  return { name, start, owner, command, callable, args: [] };
}

export function callContext(source: string, position: number, language: CodeLanguage): Call | undefined {
  const { text, comment } = mask(source.slice(0, position), language);
  if (comment) return;
  const generic = ['cpp', 'java', 'csharp', 'rust'].includes(language);
  const stack: { close: string; at: number; commas: number[] }[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!, top = stack.at(-1);
    if (top?.close === c) { stack.pop(); continue; }
    const close = opening(c, text, i, generic);
    if (close) stack.push({ at: i, close, commas: [] });
    else if (top && (c === ',' || (language === 'julia' && c === ';'))) top.commas.push(i);
    else if (c === ';' && top?.close === ')') stack.pop();
    if (stack.length > 256) return;
  }
  for (let i = stack.length - 1; i >= 0; i--) {
    const { close, at, commas } = stack[i]!;
    if (close !== ')' || commas.length >= 64) continue;
    const window = text.slice(Math.max(0, at - 512), at);
    const before = window.trimEnd();
    const id = language === 'r' ? /[\p{ID_Continue}.]+$/u :
      language === 'powershell' ? /[\p{ID_Continue}-]+$/u : /[\p{ID_Continue}]+[?!]?$/u;
    const head = generic ? before.replace(/(?:::)?<[^<>]{1,200}>$/, '') : before;
    const name = id.exec(head)?.[0];
    if (!name || name.length > 128 || /^(?:if|while|for|switch|catch|return|function|param|sizeof|typeof|new)$/i.test(name)) continue;
    const prefix = head.slice(0, -name.length);
    if (/\b(?:def|fn|func|function|class|sub|new\s+class)\s+$/i.test(prefix)) return;
    const owner = receiver(prefix);
    const args = [at, ...commas].map((p, index) => source.slice(p + 1, commas[index] ?? position).trim());
    const named = /^(?:\$)?([\p{ID_Start}_][\p{ID_Continue}.]*)\s*(?::(?!:)|=(?!=))/u.exec(args.at(-1)!)?.[1];
    return { name, owner, start: at - window.length + head.length - name.length, args, named };
  }
  if (language === 'shell' || language === 'powershell') return commandCall(text, language);
}

// These delimiters need a language-specific lexer. Decline edits rather
// than treating the bodies as declarations or executable references.
export function ambiguousLiteral(source: string, language: CodeLanguage) {
  switch (language) {
    case 'shell': return /<</.test(source);
    case 'ruby': return /<<|^=begin|^__END__|%[qQrRwWiIxXs]\W/m.test(source);
    case 'php': return /<<</.test(source);
    case 'powershell': return /[\x60]|@["']/.test(source);
    case 'lua': return /\[=+\[/.test(source);
    case 'rust': return /r#+"|\/\*.*\/\*/.test(source);
    case 'cpp': return /R"/.test(source);
    default: return false;
  }
}
