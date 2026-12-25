import type { CodeLanguage } from '../../../model/codeFiles';

// A hole represents one unknown path fragment, never a string to execute.
// Bound the intermediate products too, including nested conditional paths.
export const hole = '\0';
type Values = string[];
const maxLength = 512;
function combine(parts: Values[], separator = ''): Values {
  let out = [''];
  for (const [i, values] of parts.entries()) {
    if (out.length * values.length > 8) return [hole];
    out = out.flatMap(prefix => values.map(value => prefix + (i ? separator : '') + value));
    if (out.some(s => s.length > maxLength)) return [hole];
  }
  return [...new Set(out)];
}

// Split only at the outer level. An unterminated string or nested construct
// never becomes a shorter, apparently valid, import.
function split(value: string, separator: string) {
  const parts: string[] = [];
  let depth = 0, quote = '', start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (quote === c) quote = '';
    } else if (c === '"' || c === "'" || c === '\x60') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (!depth && value.startsWith(separator, i)) {
      parts.push(value.slice(start, i).trim());
      i += separator.length - 1;
      start = i + 1;
    }
    if (depth < 0 || depth > 12 || parts.length > 24) return [];
  }
  if (depth || quote) return [];
  parts.push(value.slice(start).trim());
  return parts;
}

const assignment: Partial<Record<CodeLanguage, RegExp>> = {
  ruby: /^(\w+)\s*=\s*(?!=)/,
  c: /^#\s*define\s+(\w+)\s+/, cpp: /^#\s*define\s+(\w+)\s+/,
  php: /^(?:const\s+|\$)(\w+)\s*=\s*(?!=)/i,
  shell: /^(?:(?:readonly|export)\s+)?(\w+)=/,
  powershell: /^\$(\w+)\s*=\s*(?!=)/,
  lua: /^(?:local\s+)?(\w+)\s*=\s*(?!=)/,
  r: /^([\w.]+)\s*(?:<-|=(?!=))\s*/,
  julia: /^(?:const\s+)?(\w+)\s*=\s*(?!=)/,
  java: /^(?:(?:public|static|private|final)\s+)*String\s+(\w+)\s*=\s*/,
  csharp: /^(?:(?:public|static|private|const|readonly)\s+)*(?:string|var)\s+(\w+)\s*=\s*/,
  go: /^(?:const\s+|var\s+)?(\w+)\s*(?::=|=(?!=))\s*/,
  rust: /^(?:let|const)\s+(\w+)(?:\s*:\s*&str)?\s*=\s*/,
};

export function expressionReader(language: CodeLanguage, source: string, masked: string) {
  const definitions = new Map<string, { at: number; value: string } | null>();
  const fold = (s: string) => language === 'powershell' ? s.toLowerCase() : s;
  function define(name: string, at: number, value: string) {
    const key = fold(name);
    if (definitions.size < 512 || definitions.has(key)) {
      definitions.set(key, definitions.has(key) || value.length > maxLength ? null : { at, value });
    }
  }
  const rule = assignment[language];
  if (rule) for (const line of masked.matchAll(/[^;\n]+/g)) {
    const text = line[0].trim();
    const match = rule.exec(text);
    if (!match) continue;
    const at = line.index + line[0].indexOf(text);
    define(match[1]!, at, source.slice(at + match[0].length, at + text.length));
  }

  const js = ['javascript', 'typescript', 'jsx', 'tsx'].includes(language);
  function read(expression: string, position: number): Values {
    let budget = 96;
    function evaluate(input: string, at: number, depth: number): Values {
      const value = input.trim();
      if (--budget < 0 || depth > 10 || !value || value.length > maxLength || value.includes(hole)) return [hole];
      const next = (part: string) => evaluate(part, at, depth + 1);
      const lookup = (name: string): Values => {
        if (language === 'powershell' && name.toLowerCase() === 'psscriptroot') return ['.'];
        const entry = definitions.get(fold(name));
        return entry && entry.at < at ? evaluate(entry.value, entry.at, depth + 1) : [hole];
      };
      if (language === 'php' && value === '__DIR__' || language === 'julia' && value === '@__DIR__' ||
          language === 'ruby' && value === '__dir__') return ['.'];
      if (language === 'powershell' && /^Join-Path\s/i.test(value)) {
        const join = /^Join-Path\s+(\$\w+)\s+(.+)$/i.exec(value);
        return join ? combine([next(join[1]!), next(join[2]!)], '/') : [hole];
      }
      const conditional = split(value, language === 'python' ? ' if ' : '?');
      if (conditional.length === 2 && (js || ['python', 'java', 'csharp', 'php', 'julia', 'ruby'].includes(language))) {
        const branches = split(conditional[1]!, language === 'python' ? ' else ' : ':');
        if (branches.length !== 2) return [hole];
        const choices = [...new Set([...next(language === 'python' ? conditional[0]! : branches[0]!), ...next(branches[1]!)])];
        return choices.length > 8 ? [hole] : choices;
      }
      const op = language === 'lua' ? '..' : language === 'php' ? '.' : language === 'julia' ? '*' :
        language === 'sql' ? '||' : '+';
      const terms = split(value, op);
      if (terms.length > 1 && language !== 'shell') return combine(terms.map(next));
      if (!terms.length) return [hole];
      if (value.startsWith('(') && value.endsWith(')')) return next(value.slice(1, -1));
      const call = /^([\w.!]+)\(([\s\S]*)\)$/.exec(value);
      if (call) {
        const fn = call[1]!, args = split(call[2]!, ',');
        if (!args.length || args.some(part => !part)) return [hole];
        if ((language === 'r' && fn === 'paste0') || (language === 'rust' && fn === 'concat!') ||
            (language === 'julia' && fn === 'string') || (language === 'go' && fn === 'fmt.Sprint')) return combine(args.map(next));
        if ((language === 'r' && fn === 'file.path') || (language === 'julia' && fn === 'joinpath') ||
            (language === 'ruby' && fn === 'File.join') || (language === 'go' && ['path.Join', 'filepath.Join'].includes(fn))) {
          return combine(args.map(next), '/');
        }
        return [hole];
      }
      const literal = /^([fF$]?)(["'\x60])([\s\S]*)\2$/.exec(value);
      const bare = language === 'shell' && !literal;
      if (!literal && !bare) return /^\$?[\w.]+$/.test(value) ? lookup(value.replace(/^\$/, '')) : [hole];
      const body = bare ? value : literal![3]!, quote = literal?.[2];
      if (quote === '\x60' && !js && language !== 'go') return [hole];
      if (quote && body.includes(quote) || (body.includes('\\') && language !== 'powershell')) return [hole];
      const pattern = js && quote === '\x60' ? /\$\{(\w+)\}/g :
        (language === 'python' && literal?.[1] || language === 'csharp' && literal?.[1]) ? /\{(\w+)\}/g :
        language === 'ruby' && quote === '"' ? /#\{(\w+)\}/g :
        ['shell', 'powershell', 'julia', 'php'].includes(language) && quote !== "'" ?
          /\$\{(\w+)\}|\$\((\w+)\)|\$(\w+)/g : undefined;
      const clean = (s: string) => language === 'powershell' ? s.replaceAll('\\', '/') : s;
      if (!pattern) return [clean(body)];
      const parts: Values[] = [];
      let start = 0;
      for (const m of body.matchAll(pattern)) {
        if (m[2] && language !== 'julia') return [hole];
        parts.push([clean(body.slice(start, m.index))], lookup((m[1] ?? m[2] ?? m[3])!));
        start = m.index + m[0].length;
      }
      parts.push([clean(body.slice(start))]);
      if (parts.some((part, i) => i % 2 === 0 && /\$|#\{|\{/.test(part[0]!))) return [hole];
      return combine(parts);
    }
    return evaluate(expression, position, 0);
  }
  return { read, define };
}
