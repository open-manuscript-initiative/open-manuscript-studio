import { parse } from 'sqlite3-parser';
import { fileIndex, relativePath } from '../../../model/codeFiles';
import { fits, withinBudget, type ProjectFile } from './project';
import { parseR } from './rSyntax';
import { sqlIncludes } from './sqlIncludes';

export type DataQuery = { files: ProjectFile[]; position: number };
export type DataSymbol = { label: string; type: 'function' | 'variable' | 'property' | 'class'; detail: string; apply?: string };
type Add = (label: string, type: DataSymbol['type'], detail: string, apply?: string) => void;

const rName = /^(?:\p{L}|\.(?!\d))[\p{L}\p{N}_.]*$/u;
const functions = 'print cat c source omi.data data.frame write.csv mean sd var median sum prod min max length abs sqrt floor ceiling exp log log10 sin cos tan seq rep round cor cov as.numeric sort rev unique return'.split(' ');

// Only walk literal source()/include edges. Never run a statement to discover
// its names. Discard ambiguous paths and stop cycles at the first visit.
export function dataSymbols({ files, position }: DataQuery): DataSymbol[] {
  if (!withinBudget(files)) return [];
  const { source, language } = files[0]!;
  if (!fits(source) || position < 0 || position > source.length) return [];
  const index = fileIndex(files);
  function lookup(path?: string) {
    if (!path) return;
    const ids = index.lookup(path);
    if (ids.length === 1 && fits(files[ids[0]!]!.source)) return files[ids[0]!]!;
  }
  const symbols = new Map<string, DataSymbol>();
  const add: Add = (label, type, detail, apply) => {
    if (label && label.length <= 128 && !/[\r\n\0]/.test(label) && symbols.size < 512) {
      symbols.set(label, { label, type, detail: detail.slice(0, 256), ...(apply && { apply }) });
    }
  };
  const seen = new Set<ProjectFile>();
  const prefix = source.slice(0, position);
  if (language === 'r') {
    const member = /([\p{L}\p{N}_.]+)\$[\p{L}\p{N}_.]*$/u.exec(prefix)?.[1];
    const fields = new Map<string, string[]>();
    const signatures = new Map<string, string[]>();
    if (!member) for (const fn of functions) add(fn, 'function', 'R');
    function inspect(file: ProjectFile, text: string) {
      if (seen.has(file)) return;
      seen.add(file);
      let rows;
      try { rows = parseR(text); } catch { return; }
      for (const row of rows) {
        const assignment = row[0] === 'set';
        const expr = (assignment ? row[2] : row) as unknown[];
        const name = String(row[1]);
        const args = expr[2] as [string, unknown[]][];
        const arg = expr[0] === 'call' ? args[0]?.[1] : undefined;
        const path = arg?.[0] === 'string' ? String(arg[1]).slice(1, -1) : '';
        if (expr[0] === 'call' && expr[1] === 'source' && path) {
          const dep = lookup(relativePath(file.name, path));
          if (dep?.language === 'r') inspect(dep, dep.source);
        }
        if (!assignment) continue;
        fields.delete(name);
        signatures.delete(name);
        if (expr[0] === 'fn') signatures.set(name, expr[2] as string[]);
        if (expr[0] === 'call' && expr[1] === 'data.frame') fields.set(name, args.map(([label]) => label));
        if (expr[0] === 'var') {
          fields.set(name, fields.get(String(expr[1])) ?? []);
          const signature = signatures.get(String(expr[1]));
          if (signature) signatures.set(name, signature);
        }
        if (expr[0] === 'call' && expr[1] === 'omi.data') {
          const data = lookup(path);
          if (data?.language === 'json') try {
            const value = JSON.parse(data.source);
            if (value && typeof value === 'object') fields.set(name, Array.isArray(value)
              ? Array.isArray(value[0]) ? value[0].filter((v: unknown) => typeof v === 'string') : [] : Object.keys(value));
          } catch { /* An incomplete JSON draft has no reliable schema. */ }
        }
        const params = signatures.get(name);
        if (!member) add(name, params ? 'function' : 'variable',
          params ? '(' + params.join(', ') + ') · ' + file.name : file.name);
      }
    }
    const before = prefix.slice(0, Math.max(prefix.lastIndexOf('\n'), prefix.lastIndexOf(';')) + 1);
    inspect(files[0]!, before);
    if (member) {
      for (const key of fields.get(member) ?? []) if (rName.test(key)) add(key, 'property', member);
    } else {
      const call = /([\p{L}_.][\p{L}\p{N}_.]*)\([^()]*$/u.exec(prefix)?.[1];
      if (call) for (const param of signatures.get(call) ?? []) add(param, 'property', call + '(…)', param + ' = ');
    }
  } else if (language === 'sql') {
    const tables = new Map<string, { name: string; columns: [string, string][] }>();
    const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
    // Mask literals and comments when finding the current statement and its
    // table aliases. Preserve offsets for the parser and the completion range.
    const masked = source.replace(/--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*(?:'|$)/g, s => ' '.repeat(s.length));
    const start = masked.lastIndexOf(';', position - 1) + 1;
    const end = masked.indexOf(';', position);
    const statement = masked.slice(start, end < 0 ? undefined : end);
    function schema(file: ProjectFile, text: string) {
      if (seen.has(file)) return;
      seen.add(file);
      sqlIncludes(file.source, ref => {
        const dep = lookup(relativePath(file.name, ref.name));
        if (dep?.language === 'sql') schema(dep, dep.source);
      });
      if (!text.trim()) return;
      const parsed = parse(text);
      if (parsed.status !== 'ok') return;
      for (const cmd of parsed.root.cmds) {
        if (cmd.type !== 'CreateTableStmt' || cmd.body.type !== 'ColumnsAndConstraintsCreateTableBody') continue;
        const name = cmd.tblName.objName.text;
        tables.set(name.toLowerCase(), { name,
          columns: cmd.body.columns.map(c => [c.colName.text, c.colType?.name ?? '']) });
      }
    }
    schema(files[0]!, source.slice(0, start));
    const aliases = new Map<string, string>();
    const used = new Set<string>();
    for (const m of statement.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+("(?:[^"]|"")+"|[\p{L}_][\p{L}\p{N}_]*)(?:\s+(?:AS\s+)?(?!(?:WHERE|JOIN|LEFT|INNER|RIGHT|FULL|CROSS|ON|GROUP|ORDER|LIMIT|SET|UNION)\b)([\p{L}_][\p{L}\p{N}_]*))?/giu)) {
      const table = m[1]!.replace(/^"|"$/g, '').replaceAll('""', '"').toLowerCase();
      used.add(table);
      if (m[2]) aliases.set(m[2].toLowerCase(), table);
    }
    const qualifier = /([\p{L}\p{N}_]+)\.[\p{L}\p{N}_]*$/u.exec(prefix)?.[1]?.toLowerCase();
    const target = qualifier && (aliases.get(qualifier) ?? qualifier);
    for (const [key, table] of tables) {
      if (!target) add(table.name, 'class', 'SQLite', quote(table.name));
      if (target ? key !== target : !used.has(key)) continue;
      for (const [column, type] of table.columns) add(column, 'property', table.name + ' · ' + type, quote(column));
    }
  }
  return [...symbols.values()];
}
