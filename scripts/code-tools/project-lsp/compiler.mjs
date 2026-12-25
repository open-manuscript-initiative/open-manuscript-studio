import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const execute = promisify(execFile);
const bin = fileURLToPath(new URL('./compiler/bin/', import.meta.url));
const pyright = fileURLToPath(new URL('./node_modules/pyright/langserver.index.js', import.meta.url));
const commands = {
  java: ['java', '-Xmx384m', '-cp', bin, 'Types'],
  csharp: ['dotnet', join(bin, 'Types.dll')],
};
export function installed() {
  return [
    ...(existsSync(join(bin, 'Types.class')) ? ['java'] : []),
    ...(existsSync(join(bin, 'Types.dll')) ? ['csharp'] : []),
    ...(existsSync(pyright) ? ['python'] : []),
  ];
}

function point(source, offset) {
  const lines = source.slice(0, offset).split('\n');
  return { line: lines.length - 1, character: lines.at(-1).length };
}

// javac locates a declaration tree, not the name within it. Restrict
// Tree-sitter's name lookup to that exact node and reject ambiguous fields.
async function javaName(source, start, end) {
  const { createParser } = await import('./index.mjs');
  const parser = await createParser('java');
  const tree = parser.parse(source);
  try {
    let node = tree.rootNode.descendantForIndex(start, end);
    if (node.type === 'field_declaration' || node.type === 'local_variable_declaration') {
      const fields = node.namedChildren.filter(n => n.type === 'variable_declarator');
      if (fields.length !== 1) throw RangeError();
      node = fields[0];
    }
    const name = node.childForFieldName('name');
    if (!name || name.startIndex < start || name.endIndex > end) throw RangeError();
    return [name.startIndex, name.endIndex];
  } finally { tree.delete(); parser.delete(); }
}

export async function analyze(job, root, inspect) {
  const { files, language, position, action } = job;
  if (language === 'python') {
    // The guest stages only Python buffers here, never a project-supplied
    // pyrightconfig.json, virtual environment, build script or editor settings.
    return inspect([process.execPath, pyright, '--stdio'], root, job);
  }
  const suffix = language === 'java' ? '.java' : '.cs';
  const indices = files.flatMap((f, i) => !i || f.name.toLowerCase().endsWith(suffix) ? [i] : []);
  const [cmd, ...args] = commands[language];
  const { stdout } = await execute(cmd, [...args, String(position), action, ...indices.map(i => join(root, files[i].name))],
    { timeout: 24000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024, cwd: bin });
  if (action === 'references' || action === 'rename') {
    const references = [];
    for (const row of stdout.split('\n')) {
      if (!row) continue;
      const [kind, file, a, b] = row.split('\t');
      if (action === 'references' && kind !== 'reference') continue;
      if (indices[file] === undefined || !['reference', 'declaration'].includes(kind)) throw RangeError();
      const index = indices[file], source = files[index].source;
      if (!(+a >= 0 && +b > +a && +b <= source.length)) throw RangeError();
      const [start, end] = kind === 'declaration' ? await javaName(source, +a, +b) : [+a, +b];
      if (references.length === 128) return { status: 'done', references, truncated: true };
      references.push({ index, position: point(source, +start), end: point(source, +end) });
    }
    return { status: 'done', references, truncated: false };
  }
  const result = { hover: '', diagnostics: [], ranges: [], items: [] };
  for (const row of stdout.split('\n')) {
    const [kind, a, b, text] = row.split('\t');
    if (!text) continue;
    if (kind === 'type') result.hover = text;
    if (kind === 'error' && +a >= 0 && +a <= files[0].source.length) {
      result.diagnostics.push({ message: text, position: point(files[0].source, +a), severity: 1 });
    }
    if (kind === 'definition' && indices[a] !== undefined) {
      const index = indices[a];
      result.ranges.push({ index, start: +b, end: +text });
    }
    if (kind === 'member') {
      const label = text.split(' ')[0];
      if (/^[\p{ID_Start}_$][\p{ID_Continue}$]{0,127}$/u.test(label)) {
        result.items.push({ label, insert: label, detail: text.slice(label.length + 1, label.length + 193) });
      }
    }
  }
  return result;
}

export function combine(base, semantic, { language, files, action }) {
  if (action === 'complete') {
    if (!semantic?.items?.length) return base;
    const items = new Map(semantic.items.map(item => [item.label, item]));
    return { status: 'done', items: [...items.values()].slice(0, 128) };
  }
  const engine = { java: 'javac', csharp: 'Roslyn', python: 'Pyright' }[language];
  if (!semantic) return { ...base, hover: [base.hover, engine + ' · unavailable'].filter(Boolean).join('\n') };
  let links = semantic.definitions ?? [];
  if (semantic.ranges?.length) {
    // javac reports the declaration span, Roslyn the name span. Prefer
    // exact source-name locations from the project index within those spans.
    links = semantic.ranges.flatMap(({ index, start, end }) => {
      const source = files[index].source;
      const matches = base.definitions.filter(d => {
        if (d.index !== index) return false;
        const lines = source.split('\n');
        const offset = lines.slice(0, d.position.line).reduce((n, s) => n + s.length + 1, d.position.character);
        return start <= offset && offset < end;
      });
      return matches.length ? matches : [{ index, position: point(source, start) }];
    });
  }
  const info = semantic.hover && !/: Unknown$/.test(semantic.hover) ? engine + ' · ' + semantic.hover : '';
  return { ...base, definitions: links.length ? links.slice(0, 32) : base.definitions,
    hover: [info, base.definitions.length <= 1 || !info ? base.hover : ''].filter(Boolean).join('\n').slice(0, 4096),
    diagnostics: [...semantic.diagnostics, ...base.diagnostics].slice(0, 64) };
}
