// Loaded only by the explicit observation action in the disposable guest.
// Locate a standalone statement, never evaluate a cursor expression twice.
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { includeSql } from './includeSql.mjs';
import { dirname } from 'node:path';
import { runners } from '../runners.mjs';

const identifier = /^[\p{L}_][\p{L}\p{M}\p{N}_]{0,95}$/u;
const typeName = /^[\p{L}_][\p{L}\p{M}\p{N}_.\\:{}[\]@` ,?+!-]{0,95}$/u;
const unsupported = { status: 'unsupported' };

function assignment(language, node, position) {
  let statement = node;
  let left = node.firstNamedChild;
  switch (language) {
    case 'php':
      if (node.type !== 'assignment_expression' || left?.type !== 'variable_name' ||
          node.parent?.type !== 'expression_statement') return;
      statement = node.parent;
      if (!['program', 'compound_statement'].includes(statement.parent?.type)) return;
      break;
    case 'powershell':
      if (node.type !== 'assignment_expression' || node.parent?.type !== 'pipeline' ||
          node.parent.parent?.type !== 'statement_list' || node.namedChild(1)?.text !== '=') return;
      statement = node.parent;
      if (/^\$(?:null|true|false)$/i.test(left.text)) return;
      break;
    case 'ruby':
      if (node.type !== 'assignment' || left?.type !== 'identifier' ||
          !['program', 'body_statement', 'block_body', 'then', 'else'].includes(node.parent?.type)) return;
      break;
    case 'julia':
      if (node.type !== 'assignment' || left?.type !== 'identifier' ||
          !['source_file', 'function_definition', 'for_statement', 'while_statement', 'if_statement',
            'else_clause', 'elseif_clause', 'compound_statement'].includes(node.parent?.type)) return;
      break;
    case 'r':
      if (node.type !== 'binary_operator' || left?.type !== 'identifier' ||
          !['<-', '='].includes(node.childForFieldName('operator')?.text) ||
          !['program', 'braced_expression'].includes(node.parent?.type)) return;
      break;
    case 'lua':
      if (node.type !== 'assignment_statement' || left?.type !== 'variable_list' ||
          left.namedChildCount > 64 || !left.namedChildren.every(child => child.type === 'identifier')) return;
      left = left.namedChildren.find(child => position >= child.startIndex && position <= child.endIndex);
      if (!left) return;
      if (node.parent?.type === 'variable_declaration') statement = node.parent;
      if (!['chunk', 'block'].includes(statement.parent?.type)) return;
      break;
    default: return;
  }
  const name = left.text;
  const dollar = language === 'php' || language === 'powershell';
  if (dollar && !name.startsWith('$')) return;
  if (!identifier.test(dollar ? name.slice(1) : name)) return;
  const block = statement.parent;
  // Tree-sitter excludes the closing delimiter from a Lua block, a Ruby
  // body or a PowerShell statement list. Include trailing space for typing.
  const scope = ['block', 'statement_list', 'body_statement', 'block_body', 'then'].includes(block.type)
    ? block.parent : block;
  return { name, position: left.startIndex, end: statement.endIndex, until: !scope.parent ? scope.endIndex :
    ['}', 'end'].includes(scope.lastChild?.type) ? scope.lastChild.startIndex : scope.endIndex };
}

function projection(term) {
  const list = term.parent;
  if (list?.type !== 'select_expression' || list.parent?.type !== 'select') return;
  let statement = list.parent.parent;
  if (statement?.type === 'set_operation' && statement.firstNamedChild.id === list.parent.id) statement = statement.parent;
  if (statement?.type !== 'statement' || statement.parent?.type !== 'program') return;
  const terms = list.namedChildren.filter(t => t.type === 'term');
  const index = terms.findIndex(t => t.id === term.id);
  if (index < 0 || terms.some(t => t.childForFieldName('value')?.type === 'all_fields')) return;
  const value = term.childForFieldName('value');
  const label = term.childForFieldName('alias') ?? (value?.type === 'field' && value.childForFieldName('name'));
  if (!label || !identifier.test(label.text)) return;
  const last = statement.lastNamedChild;
  const order = last?.type === 'from' ? last.namedChildren.find(n => n.type === 'order_by') : undefined;
  return { name: label.text, position: label.startIndex, index, width: terms.length,
    start: statement.startIndex, order: order?.startIndex };
}

async function locate(language, source, position) {
  if (!Number.isSafeInteger(position) || position < 0 || position > source.length ||
      /[\uDC00-\uDFFF]/.test(source.charAt(position))) return;
  const { createParser } = await import('./index.mjs');
  const parser = await createParser(language);
  let tree;
  try {
    tree = parser.parse(source);
    if (!tree) return;
    for (const offset of [position, position - 1]) {
      if (offset < 0 || offset >= source.length) continue;
      let node = tree.rootNode.descendantForIndex(offset, offset + 1);
      for (let depth = 0; node && depth < 128; depth++, node = node.parent) {
        if (node.hasError || /comment|string|heredoc/.test(node.type)) break;
        const target = language === 'sql' ? node.type === 'term' && projection(node) : assignment(language, node, position);
        if (target && position >= target.position && position <= target.position + target.name.length) return target;
      }
    }
  } finally { tree?.delete(); parser.delete(); }
}

// Separate the two large WASM grammars from their native runtimes. Wait for
// the parser to exit successfully and release its memory before starting the
// interpreter. Only the original buffer goes over stdin, never the command line.
if (import.meta.main) {
  const { language, source, position } = JSON.parse(readFileSync(0, 'utf8'));
  const target = await locate(language, source, position);
  process.stdout.write(JSON.stringify(target ?? null));
}

async function locateTarget(language, source, position) {
  if (language !== 'powershell' && language !== 'julia') return locate(language, source, position);
  // Use V8's baseline Wasm compiler only for this short-lived parser.
  // Optimizing large Tree-sitter tables can exhaust the 1 GiB job budget
  // even after parsing has finished (nodejs/node#63421).
  const output = execFileSync(process.execPath, ['--liftoff-only', import.meta.filename], {
    input: JSON.stringify({ language, source, position }), encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'], timeout: 10000, killSignal: 'SIGKILL', maxBuffer: 4096,
  });
  return JSON.parse(output);
}

// Preserve implicit function returns. Emit measurement metadata on stderr using
// a fresh delimiter to separate probes from normal program output and warnings.
// The completion request may also collect bounded identifier names. Never
// stringify a property value or call a getter to discover its type.
function probe(language, name, mark, completion) {
  const prefix = '"\\n' + mark + '"';
  switch (language) {
    case 'php': {
      const fields = completion ? '.(static function($v){if(!\\is_object($v))return "";' +
        '$c=new \\ReflectionObject($v);$s="";$n=0;' +
        'foreach([$c->getProperties(\\ReflectionProperty::IS_PUBLIC),$c->getMethods(\\ReflectionMethod::IS_PUBLIC)] as $group)foreach($group as $m){' +
        'if(++$n>48)break 2;if(!$m->isStatic() && \\preg_match("/^[a-zA-Z_][a-zA-Z_0-9]{0,63}$/D",$m->name))$s.="\\t".$m->name;}' +
        'return $s;})(' + name + ')' : '';
      return ';\\fwrite(\\STDERR,' + prefix + '.\\get_debug_type(' + name + ')' + fields + '."\\n");';
    }
    case 'ruby': {
      const fields = completion ? '+ k.public_instance_methods(false).take(48).map(&:to_s)' +
        '.grep(/\\A[A-Za-z_]\\w{0,62}[?!]?\\z/).map{|m| "\\t"+m}.join' : '';
      return ';::STDERR.puts(' + prefix + '+(->(k){(k.name || "anonymous")' + fields +
        '}).call(::Object.instance_method(:class).bind_call(' + name + ')));' + name;
    }
    case 'lua': {
      const fields = completion ? ',(function(t) local s="" if type(t)=="table" then local n=0 for k in next,t do ' +
        'n=n+1 if n>48 then break end if type(k)=="string" and #k<=64 and k:match("^[%a_][%w_]*$") then ' +
        's=s.."\\t"..k end end end return s end)(' + name + ')' : '';
      return ';io.stderr:write(' + prefix + ',type(' + name + ')' + fields + ',"\\n");';
    }
    case 'r': {
      const fields = completion ? ',(function(x){n<-base::attr(x,"names",exact=TRUE);' +
        'if(base::is.null(n))return("");n<-n[base::seq_len(base::min(48L,base::length(n)))];' +
        'base::paste0("\\t",base::grep("^[[:alpha:]_][[:alnum:]_.]{0,63}$",n,value=TRUE),collapse="")})(' + name + ')' : '';
      return ';base::cat(' + prefix + ',if(base::is.object(' + name + ')) base::class(' + name +
        ')[1L] else base::typeof(' + name + ')' + fields + ',"\\n",sep="",file=base::stderr());base::invisible(' + name + ')';
    }
    case 'julia': {
      const fields = completion ? ',(T -> (Base.isstructtype(T) && !(T <: Base.AbstractArray) && !(T <: Base.AbstractString) ? ' +
        'Base.join(("\\t"*Base.string(k) for k in Base.Iterators.take(Base.fieldnames(T),48) if ' +
        'Base.isidentifier(Base.string(k)))) : ""))(Base.typeof(' + name + '))' : '';
      return ';Base.println(Base.stderr,' + prefix + ',Base.nameof(Base.typeof(' + name + '))' + fields + ');' + name;
    }
    case 'powershell': {
      const fields = completion ? '+$(if(' + name + ' -is [System.Management.Automation.PSCustomObject]){' +
        '[char]9 + ((' + name + '.PSObject.Properties.Name | Microsoft.PowerShell.Utility\\Select-Object -First 48 | ' +
        'Microsoft.PowerShell.Core\\Where-Object {$_ -cmatch "^[a-zA-Z_][a-zA-Z0-9_]{0,63}$"}) -join [char]9)}else{""})' : '';
      return ';if($null -eq ' + name + '){[Console]::Error.WriteLine([Environment]::NewLine+"' + mark +
        'null")}else{[Console]::Error.WriteLine([Environment]::NewLine+"' + mark + '"+' + name + '.GetType().Name' + fields + ')};';
    }
    default: throw Error('Unsupported runtime');
  }
}

async function sqlRows(files, target, record) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:', { allowExtension: false });
  try {
    includeSql(db, files);
    const source = files[0].source;
    db.exec(source.slice(0, target.start));
    // SQLite compiles only the first statement. Its grammar also accepts
    // tails (e.g. WHERE without FROM) the generic SQL parser may split off.
    const stmt = db.prepare(source.slice(target.start));
    target.until = target.start + stmt.sourceSQL.replace(/;$/, '').length;
    stmt.setReadBigInts(true);
    stmt.setReturnArrays(true);
    // Edits to FROM, joins or predicates invalidate the observed projection.
    target.after = target.order ?? target.until;
    if (stmt.columns().length !== target.width) throw Error('Ambiguous projection');
    for (const row of stmt.iterate()) {
      const v = row[target.index];
      if (!record(v === null ? 'NULL' : typeof v === 'bigint' ? 'INTEGER' :
        typeof v === 'number' ? 'REAL' : typeof v === 'string' ? 'TEXT' : 'BLOB')) break;
    }
  } finally { db.close(); }
}

export async function observe({ language, files, position, completion }, root, entry, command) {
  const source = files[0].source;
  let target;
  try { target = await locateTarget(language, source, position); }
  catch { return { status: 'failed' }; }
  if (!target) return unsupported;
  const counts = new Map();
  let total = 0, truncated = false;
  let shared;
  function record(type, fields = []) {
    if (!typeName.test(type) || total >= 256 || (!counts.has(type) && counts.size >= 16)) {
      truncated = true;
      return false;
    }
    if (completion === true) {
      // Intersect across samples, even if the runtime class label never changes.
      const names = new Set(fields.slice(0, 48).filter(field => field.length <= 64 &&
        (identifier.test(field) || (language === 'ruby' && /^[a-zA-Z_]\w*[?!]$/.test(field)) ||
          (language === 'r' && /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(field)))));
      shared = shared ? shared.filter(member => names.has(member)) : [...names];
    }
    total++;
    counts.set(type, (counts.get(type) ?? 0) + 1);
    return true;
  }
  try {
    if (language === 'sql') await sqlRows(files, target, record);
    else {
      const mark = 'OMI' + randomBytes(12).toString('hex') + ':';
      const code = probe(language, target.name, mark, completion === true);
      writeFileSync(entry, source.slice(0, target.end) + code + source.slice(target.end));
      const run = (program, args, cwd) => command(program, args, cwd, true);
      const result = language === 'julia' ? await run('julia', ['--startup-file=no', '--history-file=no', entry], root) :
        language === 'r' ? await run('Rscript', ['--vanilla', entry], dirname(entry)) :
        language === 'lua' ? await run('lua5.4', ['-E', entry], dirname(entry)) :
        await runners[language](root, [entry], run);
      if (result.status !== 'done' && result.status !== 'overflow') return { status: 'failed' };
      const lines = result.output.split(/\r?\n/);
      lines.pop(); // ignore an incomplete final line on overflow
      for (const line of lines) {
        if (!line.startsWith(mark)) continue;
        const [type, ...fields] = line.slice(mark.length).split('\t');
        if (!record(type, fields)) break;
      }
      if (result.status === 'overflow') truncated = true;
    }
    return { status: 'done', name: target.name, position: target.position, truncated,
      ...(completion === true && total && !truncated && { hints: {
        after: target.after ?? target.end, until: target.until, members: shared,
      } }),
      types: [...counts].map(([name, count]) => ({ name, count })) };
  } catch { return { status: 'failed' }; }
}
