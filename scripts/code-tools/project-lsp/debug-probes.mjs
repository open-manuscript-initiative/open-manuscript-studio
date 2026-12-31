// Only loaded in the guest. Place checkpoints at parsed statement boundaries
// and keep a separate location table for the unmodified editor buffers.
import { bundled, debugFile } from '../debug-modes.mjs';
import { createParser } from './index.mjs';

const containers = {
  javascript: ['program', 'statement_block'], php: ['program', 'compound_statement'],
  shell: ['program', 'compound_statement', 'do_group'], powershell: ['statement_list'],
  ruby: ['program', 'body_statement', 'then', 'else', 'do', 'block_body'],
  lua: ['chunk', 'block'], r: ['program', 'braced_expression'], julia: ['source_file', 'function_definition', 'compound_statement'],
  c: ['compound_statement'], cpp: ['compound_statement'], rust: ['block'], go: ['statement_list'],
  java: ['block', 'constructor_body'], csharp: ['block', 'compilation_unit'],
};

function executable(lang, node) {
  const type = node.type;
  if (!node.isNamed || !containers[lang].includes(node.parent?.type) ||
      /comment|^preproc|^hash_bang|^attribute|^ERROR|^empty_statement/.test(type)) return false;
  if (lang === 'javascript' && type === 'export_statement' && /^(function|class|type|interface)/.test(node.firstNamedChild?.type)) return false;
  if (lang === 'javascript') return /^(lexical_declaration|variable_declaration|export_statement|.*_statement)$/.test(type) &&
    !['import_statement', 'empty_statement'].includes(type) && node.firstNamedChild?.type !== 'string';
  if (lang === 'csharp' && node.parent.type === 'compilation_unit') return type === 'global_statement';
  if (lang === 'php') return /_statement$/.test(type) && !/^(declare|namespace|use)/.test(type);
  if (lang === 'shell') return /^(variable_assignment|command|declaration_command|arithmetic_command|for_statement|while_statement|if_statement)$/.test(type);
  if (lang === 'powershell') return type !== 'function_statement' && type !== 'using_statement';
  if (lang === 'ruby') return !['method', 'singleton_method', 'module', 'class'].includes(type);
  if (lang === 'julia') return !/^(signature|function_definition|module_definition|using_statement|import_statement|struct_definition)/.test(type);
  if (lang === 'rust') return !/(_item|attribute_item|use_declaration)$/.test(type);
  return !/^(function_declaration|function_definition|explicit_constructor_invocation|label_statement|case_statement|labeled_statement)$/.test(type);
}

const bindings = {
  javascript: /^(?:export\s+)?(?:let|var|const)\s+(\w+)(?:\s*:[^=]+)?\s*=/,
  c: /^(?:(?:const|unsigned|signed|long|short)\s+)*(?:int|long|short|char|double|float|bool)\s+(\w+)\s*=/,
  java: /^(?:final\s+)?(?:int|double|long|byte|short|float|boolean|String|char)\s+(\w+)\s*=/,
  csharp: /^(?:int|long|double|float|bool|string|char|decimal)\s+(\w+)\s*=/,
  go: /^(?:var\s+)?(\w+)\s*(?::=|=)\s*[-+]?[\d"]/,
  rust: /^let\s+(?:mut\s+)?(\w+)(?:\s*:\s*[iuf]\d+)?\s*=\s*[-+]?[\d"]/,
  r: /^(\w+)\s*(?:<-|=)/, julia: /^(\w+)\s*=/, lua: /^(?:local\s+)?(\w+)\s*=/,
  php: /^(\$\w+)\s*=/, powershell: /^(\$\w+)\s*=/, ruby: /^([a-z_]\w*)\s*=/, shell: /^(\w+)=/,
};

const identifier = /^\$?[a-zA-Z_]\w{0,62}$/;
const callable = /^(function_definition|function_item|function_declaration|method|method_declaration|method_definition|function_expression|function_statement|arrow_function)$/;

function parameters(node, lang) {
  const declaration = node.childForFieldName('declarator');
  const signature = lang === 'julia' ? node.firstNamedChild?.firstNamedChild : undefined;
  const args = node.childForFieldName('parameters') ?? declaration?.childForFieldName('parameters') ??
    signature?.namedChildren.find(child => child.type === 'argument_list');
  const names = new Set();
  for (const arg of args?.namedChildren ?? []) {
    const type = arg.childForFieldName('type')?.text;
    if (['c', 'cpp', 'csharp', 'java', 'rust', 'go'].includes(lang) &&
        !/^(?:int|short|long|unsigned|char|double|float|byte|bool|boolean|[iuf]\d+)$/.test(type)) continue;
    const candidate = arg.childForFieldName('name') ?? arg.childForFieldName('pattern') ??
      arg.childForFieldName('declarator') ?? arg.childForFieldName('left') ?? arg;
    if (!['identifier', 'variable_name'].includes(candidate.type)) continue;
    const name = candidate.text;
    if (name !== '_' && identifier.test(name)) names.add(name);
  }
  const single = node.childForFieldName('parameter');
  if (single?.type === 'identifier' && identifier.test(single.text)) names.add(single.text);
  const name = node.childForFieldName('name') ?? declaration?.childForFieldName('declarator') ?? signature?.firstNamedChild;
  return { name: name?.text ?? '<function>', names: new Map([...names].map(key => [key, node.startIndex])), end: node.endIndex };
}

// Only lexical identifiers enter templates. No expressions from the client.
// Fields are positional, delimited by tabs, and never interpreted as commands.
function probe(lang, id, names, helper) {
  const fields = fn => names.map(fn).join('');
  const head = '\\nOMI:' + id + ':';
  switch (lang) {
    case 'javascript':
      return `{const __omi_fs=require("node:fs"),__limit=Error.stackTraceLimit;Error.stackTraceLimit=64;__omi_fs.writeSync(2,"${head}"+new Error().stack.split("\\n").length${fields(n => `+"\\t"+(typeof ${n}==="object"?"[object]":String(${n}).replace(/[\\r\\n\\t]/g," ").slice(0,512))`)}+"\\n");Error.stackTraceLimit=__limit;__omi_fs.readSync(0,Buffer.alloc(1),0,1,null);}`;
    case 'c': case 'cpp':
      return `{void* __omi_bt[64];fprintf(stderr,"${head}%d${fields(() => '\\t%Lg')}\\n",backtrace(__omi_bt,64)${fields(n => ',(long double)'+n)});fflush(stderr);getchar();}`;
    case 'java':
      return `System.err.println("${head}"+Thread.currentThread().getStackTrace().length${fields(n => '+"\\t"+'+n)});try{System.in.read();}catch(java.io.IOException __omi_e){throw new RuntimeException(__omi_e);}`;
    case 'csharp':
      return `System.Console.Error.WriteLine("${head}"+new System.Diagnostics.StackTrace().FrameCount${fields(n => '+"\\t"+'+n)});System.Console.ReadLine();`;
    case 'rust':
      return `eprintln!("${head}{}${fields(() => '\\t{:?}')}",std::backtrace::Backtrace::force_capture().to_string().lines().count()${fields(n => ',&'+n)});let _=std::io::stdin().read_line(&mut String::new());`;
    case 'go':
      return `${helper}(${id}${fields(n => ','+n)});`;
    case 'php':
      return `fwrite(STDERR,"${head}".count(debug_backtrace(DEBUG_BACKTRACE_IGNORE_ARGS))${fields(n => '."\\t".(is_scalar('+n+')?'+n+':"[value]")')}."\\n");fgets(STDIN);`;
    case 'ruby':
      return `STDERR.puts("${head}"+caller.length.to_s${fields(n => '+"\\t"+'+n+'.inspect')});STDIN.gets;`;
    case 'shell':
      return `printf '${head}%s${fields(() => '\\t%s')}\\n' "${'${#FUNCNAME[@]}'}"${fields(n => ' "${'+n+'-}"')} >&2; IFS= read -r __omi_line; `;
    case 'powershell':
      return `[Console]::Error.WriteLine([Environment]::NewLine+"OMI:${id}:"+@(Get-PSCallStack).Count${fields(n => '+[char]9+'+n)});[void][Console]::ReadLine(); `;
    case 'lua':
      return `do local __omi_d=1;while debug.getinfo(__omi_d,"f") do __omi_d=__omi_d+1 end;io.stderr:write("${head}",__omi_d${fields(n => ',"\\t",tostring('+n+')')},"\\n");io.stderr:flush();io.read("*l");end;`;
    case 'julia':
      return `println(stderr,"${head}",length(stacktrace())${fields(n => ',"\\t",repr('+n+')')});flush(stderr);readline(stdin);`;
    case 'r':
      return `cat("${head}",sys.nframe()${fields(n => ',"\\t",if(is.atomic('+n+')) as.character('+n+')[1] else "[value]"')},"\\n",file=stderr(),sep="");invisible(readLines(.omi_input,n=1L));`;
    default: throw Error('Unsupported language');
  }
}

function instrument(tree, source, file, lang, sites, index) {
  const inserts = [], scopes = [], lines = new Set();
  let generated = 0;
  const helper = '__omi_checkpoint' + index;
  const cursor = tree.walk();
  let budget = 200000;
  try {
    for (;;) {
      if (--budget < 0 || sites.length >= 8192) throw Error('Too many debug locations');
      const node = cursor.currentNode;
      while (scopes.length && scopes.at(-1).end <= node.startIndex) scopes.pop();
      if (lang === 'go' && node.type === 'package_clause') {
        inserts.push([node.endIndex, '\nimport (__omi_fmt "fmt";__omi_os "os";__omi_runtime "runtime")\n']);
      }
      if (executable(lang, node)) {
        const line = node.startPosition.row + 1;
        if (!lines.has(line)) {
          lines.add(line);
          // Do not reference the caller's locals or a binding still in its initializer.
          const names = new Set();
          for (let i = scopes.length - 1; i >= 0 && names.size < 12; i--) {
            const scope = scopes[i];
            for (const [key, after] of scope.names) {
              if (after <= node.startIndex) names.add(key);
              if (names.size === 12) break;
            }
            if (scope.name) break;
          }
          const visible = [...names];
          const name = scopes.findLast(scope => scope.name)?.name ?? '<main>';
          const id = sites.push({ file, line, name: name.slice(0, 128), names: visible }) - 1;
          const code = probe(lang, id, visible, helper);
          generated += code.length;
          if (generated > 4 * 1024 * 1024) throw Error('Debug source too large');
          inserts.push([node.startIndex, code]);
        }
        const variable = bindings[lang === 'cpp' ? 'c' : lang]?.exec(source.slice(node.startIndex, Math.min(node.endIndex, node.startIndex + 200)))?.[1];
        if (variable && identifier.test(variable) && variable !== '_' && scopes.length)
          scopes.at(-1).names.set(variable, node.endIndex);
      }
      if (callable.test(node.type)) scopes.push(parameters(node, lang));
      else if (containers[lang].includes(node.type)) scopes.push({ end: node.endIndex, names: new Map() });
      if (cursor.gotoFirstChild()) continue;
      while (!cursor.gotoNextSibling()) if (!cursor.gotoParent()) return render();
    }
  } finally { cursor.delete(); }

  function render() {
    let output = '', at = 0;
    for (const [pos, text] of inserts) {
      output += source.slice(at, pos) + text;
      at = pos;
    }
    output += source.slice(at);
    if (lang === 'go' && inserts.length) output += `
func ${helper}(id int, values ...any) {
  var pcs [64]uintptr
  __omi_fmt.Fprintf(__omi_os.Stderr, "\\nOMI:%d:%d", id, __omi_runtime.Callers(0,pcs[:]))
  for _,v := range values { __omi_fmt.Fprintf(__omi_os.Stderr,"\\t%v",v) }
  __omi_fmt.Fprintln(__omi_os.Stderr)
  __omi_os.Stdin.Read(make([]byte,1))
}
`;
    if (lang === 'r' && !index) output = '.omi_input <- file("stdin","r")\n' + output;
    return output;
  }
}

export async function checkpoints(language, files, sites) {
  const parsers = new Map(), result = [];
  try {
    for (const [i, file] of files.entries()) {
      if (!debugFile(language, file.name)) continue;
      const lang = bundled.includes(language) ? 'javascript' : language;
      const grammar = lang === 'shell' ? 'bash' : lang !== 'javascript' ? lang :
        /\.tsx$/i.test(file.name) ? 'tsx' : /\.[mc]?ts$/i.test(file.name) ? 'typescript' : 'javascript';
      if (!parsers.has(grammar)) parsers.set(grammar, await createParser(grammar));
      const tree = parsers.get(grammar).parse(file.source);
      if (!tree) throw Error('Parser unavailable');
      try {
        result.push({ name: file.name, source: instrument(tree, file.source, file.name, lang, sites, i) });
      } finally { tree.delete(); }
    }
    return result;
  } finally { for (const parser of parsers.values()) parser.delete(); }
}
