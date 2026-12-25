import { parser as rust } from '@lezer/rust';
import type { CodeLanguage } from '../../../model/codeFiles';
import { mask } from './callContext';
import { parseR } from './rSyntax';

// Keep line boundaries. Never adjust indentation inside literal bodies or
// reinterpret whitespace-sensitive macro, heredoc and continuation syntax.
function syntax(source: string, language: CodeLanguage) {
  if (language === 'r') return JSON.stringify(parseR(source));
  if (language !== 'rust') return;
  const nodes: string[] = [];
  rust.parse(source).iterate({ enter(node) {
    if (node.type.isError) throw new SyntaxError();
    nodes.push(node.name);
    if (!node.node.firstChild) nodes.push(source.slice(node.from, node.to));
  } });
  return JSON.stringify(nodes);
}

export function formatBlocks(source: string, language: CodeLanguage, indent: string) {
  const before = syntax(source, language);
  const { text, unfinished } = mask(source, language, (start, end) => {
    if (source.slice(start, end).includes('\n')) throw new SyntaxError();
  });
  const ruby = language === 'ruby', julia = language === 'julia', ps = language === 'powershell';
  if (unfinished || (ruby && /<<|%[a-zA-Z]?\W|\/|^=begin|^__END__/m.test(text)) ||
      (ps && /[\x60]|@["']/.test(source)) || (julia && /@|#=/.test(text)) ||
      (language === 'rust' && /macro_rules!|r#+"|\/\*.*\/\*/.test(source))) throw new SyntaxError();

  const stack: string[] = [];
  const pairs = new Map([['(', ')'], ['[', ']'], ['{', '}']]);
  const lines = source.split('\n'), masked = text.split('\n');
  const output: string[] = [];
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) { output.push(''); continue; }
    const code = masked[i]!;
    const start = line.length - line.trimStart().length;
    const trimmed = code.slice(start);
    const branch = (ruby || julia) && /^(?:else|elsif|elseif|when|ensure|rescue|catch|finally)\b/.test(trimmed);
    const outdent = branch || /^(?:[)}\]]|end\b)/.test(trimmed);
    let rendered = indent.repeat(Math.max(0, stack.length - Number(outdent)));
    const words = ruby || julia;
    const openBlock = ruby ? /^(?:class|module|def|begin|if|unless|case|while|until|for)\b/ :
      /^(?:function|module|baremodule|macro|struct|mutable\s+struct|begin|if|try|let|while|for|quote)\b/;
    if (words && (openBlock.test(trimmed) || /\bdo(?:\s*\|[^|]*\|)?\s*$/.test(trimmed)) &&
        !/\bend\s*$/.test(trimmed) && !(ruby && /^def\s+\w+(?:\([^)]*\))?\s+=\s/.test(trimmed))) stack.push('end');
    else if (words && /^end\b/.test(trimmed) && stack.pop() !== 'end') throw new SyntaxError();

    for (let j = start; j < line.length; j++) {
      const c = code[j]!;
      const close = pairs.get(c);
      if (close) stack.push(close);
      if (')]}'.includes(c) && stack.pop() !== c) throw new SyntaxError();
      if (stack.length > 128) throw new RangeError();
      // Insert spaces only between existing tokens. Preserve unary and
      // compound operators, macro punctuation, and PowerShell command args.
      const prev = code.charAt(j - 1), next = code.charAt(j + 1);
      const assign = c === '=' && /[\w)\]]/.test(prev) && /[\w~($@[]/.test(next) &&
        (!ps || /^\s*\$\w+$/.test(code.slice(0, j))) && !(ruby && /^def\b/.test(trimmed));
      const arrow = language === 'r' && c === '<' && next === '-' && /\S/.test(prev) && /\S/.test(code.charAt(j + 2));
      if (assign) rendered += ' = ';
      else if (arrow) { rendered += ' <- '; j++; }
      else {
        if (c === '{' && /[\w)]/.test(prev) && !julia && !ruby) rendered += ' ';
        rendered += line[j];
        if (!ps && c === ',' && /[^\s,)\]}]/.test(next)) rendered += ' ';
      }
    }
    output.push(rendered.trimEnd());
  }
  if (stack.length) throw new SyntaxError();
  const result = output.join('\n');
  if (syntax(result, language) !== before) throw new SyntaxError();
  return result;
}
