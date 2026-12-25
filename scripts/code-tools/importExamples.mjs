// Each sample computes the loader argument at runtime. The expected range
// also checks the editor/guest UTF-16 boundary in the continuous tests.
export const importExamples = {
  ...Object.fromEntries(['javascript', 'typescript', 'jsx', 'tsx'].map((lang, i) => [lang, [
    'main.' + ['js', 'ts', 'jsx', 'tsx'][i],
    'const letters = ["ca","lc"]; const name = "./" + letters.join("") + ".js";\n' +
    'for(let i=0;i<2;i++) await import(name);', 'name', './calc.js', ['calc.js', 'export const n = 1;'],
  ]])),
  python: ['app.py', 'import importlib\nparts = ["ca","lc"]\nimportlib.import_module("".join(parts))', '"".join(parts)', 'calc', ['calc.py', 'n=1']],
  c: ['main.c', '#include <dlfcn.h>\nint main(void){ char p[]="libm.so.6"; return dlopen(p,RTLD_LAZY)==0; }', 'p', 'libm.so.6'],
  cpp: ['main.cpp', '#include <dlfcn.h>\n#include <string>\nint main(){ std::string p="libm.so.6"; return !dlopen(p.c_str(),RTLD_LAZY); }', 'p.c_str()', 'libm.so.6'],
  rust: ['main.rs', 'use std::ffi::{CString,c_char,c_void};\nextern "C"{fn dlopen(p:*const c_char, flags:i32)->*mut c_void;}\nfn main(){let p=CString::new(["libm",".so.6"].concat()).unwrap(); unsafe{dlopen(p.as_ptr(),1);}}', 'p.as_ptr()', 'libm.so.6'],
  go: ['main.go', 'package main\nimport ("plugin"; "strings")\nfunc main(){p:=strings.Join([]string{"calc","so"},"."); _,_=plugin.Open(p)}', 'p', 'calc.so'],
  java: ['Main.java', 'class Main {public static void main(String[] args) throws Exception {String p=String.join(".","demo","Calc"); Class.forName(p);}}', 'p', 'demo.Calc', ['Calc.java', 'package demo; public class Calc {}']],
  csharp: ['Main.cs', 'string p=string.Join(".", "System","String"); System.Type.GetType(p);', 'p', 'System.String'],
  ruby: ['main.rb', 'p = ["ca","lc"].join\nrequire_relative p', 'p', 'calc', ['calc.rb', 'n=1']],
  php: ['main.php', '<?php\n$p=implode("",["ca","lc.php"]);\nrequire_once $p;', '$p', 'calc.php', ['calc.php', '<?php $n=1;']],
  shell: ['main.sh', 'p=$(printf calc.sh)\nsource "$p"', '"$p"', 'calc.sh', ['calc.sh', 'n=1']],
  powershell: ['main.ps1', '$p="./" + ("ca","lc.ps1" -join "")\n. $p', '$p', './calc.ps1', ['calc.ps1', '$n=1']],
  julia: ['main.jl', 'p=join(["ca","lc.jl"])\ninclude(p)', 'p', 'calc.jl', ['calc.jl','n=1']],
  r: ['main.r', 'p <- sprintf("%s.r","calc")\nsource(p)', 'p', 'calc.r', ['calc.r', 'n <- 1']],
  lua: ['main.lua', 'local p=table.concat({"ca","lc"})\nrequire(p)', 'p', 'calc', ['calc.lua', 'return {}']],
  sql: ['main.sql', "ATTACH DATABASE lower('CALC.DB') AS other;", "lower('CALC.DB')", 'calc.db'],
};

// These exercise argument selection as well as execution. Keep the tests
// independent of optional project packages and external data.
export const extendedImports = {
  csharp: ['Main.cs', 'using System.Reflection;\nvar name = new AssemblyName(string.Join(".", "System","Runtime"));\nif (Assembly.Load(assemblyRef: name).GetName().Name != "System.Runtime") throw new System.Exception();',
    'name', 'System.Runtime'],
  rust: ['main.rs', 'use std::ffi::{CString,c_char,c_void};\nextern "C"{fn dlmopen(ns:isize,p:*const c_char,f:i32)->*mut c_void;}\nfn main(){let lib=CString::new(["libm",".so.6"].concat()).unwrap();assert!(!unsafe{dlmopen(0,lib.as_ptr(),1)}.is_null());}',
    'lib.as_ptr()', 'libm.so.6'],
  go: ['main.go', 'package main\nimport (\n  plug "plugin"\n  "strings"\n)\nfunc main(){name := strings.Join([]string{"local","so"},"."); _,_=plug.Open(name)}',
    'name', 'local.so'],
  ruby: ['main.rb', 'path = ["./lib", "calc.rb"].join("/")\nKernel.load(path, true) if true\nraise unless $answer == 42',
    'path', './lib/calc.rb', ['lib/calc.rb', '$answer = 42']],
  php: ['main.php', '<?php\n$paths = ["calc.php"];\n$i=0;\nif ((include($paths[$i++])) !== 42 || $i !== 1) exit(1);',
    '$paths[$i++]', 'calc.php', ['calc.php', '<?php return 42;']],
  r: ['main.r', 'parts <- c("calc.r", "other.r")\nx <- base::source(local=TRUE, file=parts[1], echo=FALSE)\nstopifnot(x$value == 42)',
    'parts[1]', 'calc.r', ['calc.r', '42']],
  julia: ['main.jl', 'files=["calc.jl"]\nresult = Base.include(@__MODULE__, files[1])\n@assert result == 42',
    'files[1]', 'calc.jl', ['calc.jl','42']],
  powershell: ['main.ps1', '$p="./" + ("Calc","psm1" -join ".")\nImport-Module -Name $p -Force -ErrorAction Stop\nif ((Get-Calc) -ne 42) { throw "missing" }',
    '$p', './Calc.psm1', ['Calc.psm1', 'function Get-Calc { 42 }']],
};

export function exampleJob(language, examples = importExamples) {
  const [name, source, argument, expected, target] = examples[language];
  const from = source.lastIndexOf(argument);
  const files = [{ name, source }];
  if (target) files.push({ name: target[0], source: target[1] });
  const count = ['javascript', 'typescript', 'jsx', 'tsx'].includes(language) ? 2 : 1;
  return { job: { language, action: 'imports', files, sites: [{ from, to: from + argument.length }] }, expected, count };
}
