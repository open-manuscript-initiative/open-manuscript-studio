// Explicit imports action only. Instrument a disposable copy of the active
// source. Record the argument before the loader sees it, even on failure.
// The caller chooses ranges, never a command, probe text or output path.
import { randomBytes } from 'node:crypto';
import { dirname, join, relative, sep } from 'node:path';
import { writeFileSync } from 'node:fs';
import { importName } from './importNames.mjs';
import { fileURLToPath } from 'node:url';

const unsupported = { status: 'unsupported' };
const scripts = ['javascript', 'typescript', 'jsx', 'tsx'];

function wrap(language, expr, id, fn, tag) {
  const prefix = `"\\n${tag}${id}:"`;
  switch (language) {
    case 'javascript': case 'typescript': case 'jsx': case 'tsx':
      return `((v)=>{if(typeof v==="string")process.stderr.write(${prefix}+v+"\\n");return v})(${expr})`;
    case 'python':
      return `(lambda v: (print(${prefix}+v,file=__import__("sys").stderr) if type(v) is str else None,v)[1])(${expr})`;
    case 'php':
      return `(static function($v){if(\\is_string($v))\\fwrite(\\STDERR,${prefix}.$v."\\n");return $v;})(${expr})`;
    case 'ruby':
      return `(->(v){::STDERR.puts(${prefix}+v) if ::String === v; v}).call(${expr})`;
    case 'lua':
      return `(function(v) if type(v)=="string" then io.stderr:write(${prefix},v,"\\n") end return v end)(${expr})`;
    case 'julia':
      return `((v)->begin; if v isa AbstractString; Base.println(Base.stderr,${prefix},v); end; v; end)(${expr})`;
    case 'r':
      return `(function(v){if(base::is.character(v)&&base::length(v)==1L)base::cat(${prefix},v,"\\n",sep="",file=base::stderr());v})(${expr})`;
    case 'powershell':
      return `(& {param($v) if($v -is [string]){[Console]::Error.WriteLine([char]10 + "${tag}${id}:" + $v)}; $v} (${expr}))`;
    case 'rust': {
      // Only borrow safe CString/CStr receivers. Never dereference a raw pointer.
      const recv = /^(.+)\.as_ptr\s*\(\s*\)$/.exec(expr);
      if (recv) return `(match &(${recv[1]}) { v => { if let Ok(s)=v.to_str() { eprintln!("{}{}",${prefix},s); } v.as_ptr() } })`;
      return `(match (${expr}) { v => { if let Some(s)=std::path::Path::new(&v).to_str() { eprintln!("{}{}",${prefix},s); } v } })`;
    }
    case 'sql': return `${fn}(${id},(${expr}))`;
    case 'go': return `${fn}(${prefix},${expr})`;
    case 'c': case 'cpp': return `${fn}(${prefix},(${expr}))`;
    case 'java': case 'csharp': return `${fn}.path(${prefix},${expr})`;
    default: throw Error('Unsupported expression');
  }
}

function instrument(language, source, sites, fn, tag) {
  if (!Array.isArray(sites) || !sites.length || sites.length > 64) return;
  let code = '', offset = 0;
  for (const [id, site] of sites.entries()) {
    const { from, to } = site;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < offset || from >= to ||
        to > source.length || to - from > 512 || /[\uDC00-\uDFFF]/.test(source.charAt(from) + source.charAt(to))) return;
    const expr = source.slice(from, to);
    const before = source.slice(offset, from);
    if (language === 'shell') {
      // Forward the expanded argument vector. Command substitutions in
      // the original expression must run exactly once.
      if (!/(?:^|[;&|\n])[ \t]*(?:source|\.)[ \t]+$/.test(before)) return;
      code += before.replace(/(?:source|\.)[ \t]+$/, fn + ' ' + id + ' ') + expr;
    } else code += before + wrap(language, expr, id, fn, tag);
    offset = to;
  }
  code += source.slice(offset);
  switch (language) {
    case 'shell':
      return `${fn}(){ printf '\\n${tag}%s:%s\\n' "$1" "$2" >&2; shift; builtin source "$@"; }\n` + code;
    case 'java':
      return code + `\nclass ${fn}{static String path(String p,String v){if(v!=null)System.err.println(p+v);return v;}}\n`;
    case 'csharp':
      return code + `\nstatic class ${fn}{public static T path<T>(string p,T v){
  string name = v switch { string s => s, global::System.Reflection.AssemblyName a => a.Name, _ => null };
  if(name!=null) global::System.Console.Error.WriteLine(p+name);
  return v;
}}\n`;
    case 'go':
      return code + `\nfunc ${fn}(p,s string) string { println(p+s); return s }\n`;
    case 'c': case 'cpp':
      return `static const char* ${fn}(const char*,const char*);\n` + code +
        `\n#include <stdio.h>\nstatic const char* ${fn}(const char* p,const char* s){if(s)fprintf(stderr,"%s%s\\n",p,s);return s;}\n`;
    default: return code;
  }
}

export async function observeImports({ language, files, sites }, root, paths, command, runProgram) {
  const fn = 'omi' + randomBytes(10).toString('hex');
  const tag = fn + ':';
  const code = instrument(language, files[0].source, sites, fn, tag);
  if (!code || Buffer.byteLength(code) > 327680) return unsupported;
  const entry = paths[0], dir = dirname(entry);
  const rows = new Map();
  let total = 0, truncated = false;
  function record(site, raw) {
    if (!Number.isInteger(site) || site < 0 || site >= sites.length || typeof raw !== 'string') return;
    if (++total > 256) { truncated = true; return; }
    const path = language === 'powershell' ? raw.replaceAll('\\', '/') : raw;
    const value = path.startsWith(root + sep) ? './' + relative(dir, path) : path;
    if (!importName(value)) { truncated = true; return; }
    const key = site + ':' + value;
    const row = rows.get(key);
    if (row) row.count++;
    else if (rows.size < 64) rows.set(key, { site, value, count: 1 });
    else truncated = true;
  }
  try {
    let result;
    const run = (program, args, cwd = dir) => command(program, args, cwd, true);
    if (language === 'sql') {
      writeFileSync(join(root, '.imports.json'), JSON.stringify({ fn,
        files: [{ ...files[0], source: code }, ...files.slice(1)] }), { flag: 'wx' });
      result = await run('node', [fileURLToPath(new URL('./import-sql.mjs', import.meta.url))], root);
    } else {
      writeFileSync(entry, code);
      if (scripts.includes(language)) {
        result = await run('node', ['--import', new URL('./import-script.mjs', import.meta.url).href, entry], root);
      } else if (language === 'python') result = await run('python3', ['-E', '-s', '-B', entry], root);
      else if (language === 'r') result = await run('Rscript', ['--vanilla', entry]);
      else if (language === 'lua') result = await run('lua5.4', ['-E', entry]);
      else result = await runProgram(language, root, paths, command);
    }
    const lines = result.output?.split(/\r?\n/) ?? [];
    lines.pop();
    for (const line of lines) {
      if (!line.startsWith(tag)) continue;
      const match = /^(\d{1,2}):(.*)$/.exec(line.slice(tag.length));
      if (match) record(Number(match[1]), match[2]);
    }
    return { status: result.status === 'done' ? 'done' : 'failed', samples: [...rows.values()],
      truncated: truncated || result.status === 'overflow' };
  } catch { return { status: 'failed', samples: [], truncated: false }; }
}
