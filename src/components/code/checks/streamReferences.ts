import { StringStream } from '@codemirror/streamparser';
import { r } from '@codemirror/legacy-modes/mode/r';
import { julia } from '@codemirror/legacy-modes/mode/julia';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
import type { Collect } from './dependencies';
import type { CheckInput } from './protocol';

const modes = { r, julia, ruby, latex: stex, shell, powershell: powerShell };

// Only accept commands at token boundaries, never matches in examples or
// comments. Computed expressions, interpolations and multi-line calls are skipped.
export function streamReferences({ language, source }: CheckInput, collect: Collect) {
  if (!Object.hasOwn(modes, language)) return;
  const mode = modes[language as keyof typeof modes];
  const state = mode.startState?.(4) ?? {};
  let offset = 0;
  for (const line of source.split('\n')) {
    const stream = new StringStream(line, 4, 4);
    while (!stream.eol()) {
      stream.start = stream.pos;
      const style = mode.token(stream, state) ?? '';
      if (stream.pos <= stream.start) { stream.next(); continue; }
      if (/comment|string/.test(style)) continue;
      const token = stream.current();
      let match: RegExpExecArray | null = null;
      let extension = '';
      if ((language === 'r' && token === 'source') || (language === 'julia' && token === 'include')) {
        match = /^\s*\(\s*["']([^"'$\\]+)["']\s*[,)]/.exec(line.slice(stream.pos));
      } else if (language === 'ruby' && token === 'require_relative') {
        match = /^\s*\(?\s*["']([^"'#\\]+)["']\s*(?:\)|;|#|$)/.exec(line.slice(stream.pos));
        extension = '.rb';
      } else if (language === 'latex' && (token === '\\input' || token === '\\include')) {
        match = /^\s*\{([^{}\\%]+)\}/.exec(line.slice(stream.pos));
        extension = '.tex';
      } else if (((language === 'shell' && token === 'source') ||
        (['shell', 'powershell'].includes(language) && token === '.')) &&
        /(?:^|[;|&])\s*$/.test(line.slice(0, stream.start))) {
        match = /^\s+["']?([\w./-]+)["']?(?=\s|;|$)/u.exec(line.slice(stream.pos));
      }
      if (!match) continue;
      const literal = match[1]!;
      if (/^[a-z][\w+.-]*:/i.test(literal)) continue;
      const from = offset + stream.pos + match[0].indexOf(literal);
      const name = literal.endsWith(extension) ? literal : literal + extension;
      collect({ from, to: from + literal.length, name, kind: 'file' });
    }
    offset += line.length + 1;
  }
}
