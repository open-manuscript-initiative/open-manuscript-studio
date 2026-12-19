import type { Collect } from './dependencies';

// Only a leading block of line comments can declare dependencies. SQL
// strings, trigger bodies and SQLite shell commands never become directives.
export function sqlIncludes(source: string, collect: Collect) {
  let offset = 0;
  for (const line of source.split('\n')) {
    if (line.trim() && !line.trimStart().startsWith('--')) break;
    const match = /^\s*--\s*omi:include\s+(.+?)\s*$/i.exec(line);
    if (match) {
      const name = match[1]!;
      const from = offset + line.lastIndexOf(name);
      collect({ name, kind: 'file', from, to: from + name.length });
    }
    offset += line.length + 1;
  }
}
