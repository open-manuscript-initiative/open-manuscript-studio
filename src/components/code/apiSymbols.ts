import { StreamLanguage } from '@codemirror/language';
import { sql } from '@codemirror/lang-sql';
import { htmlLanguage } from '@codemirror/lang-html';
import { markdownLanguage } from '@codemirror/lang-markdown';
import { parser as cpp } from '@lezer/cpp';
import { parser as java } from '@lezer/java';
import { parser as go } from '@lezer/go';
import { parser as rust } from '@lezer/rust';
import { parser as php } from '@lezer/php';
import { parser as css } from '@lezer/css';
import { parser as xml } from '@lezer/xml';
import { parser as yaml } from '@lezer/yaml';
import { parser as json } from '@lezer/json';
import { csharp } from '@codemirror/legacy-modes/mode/clike';
import { julia } from '@codemirror/legacy-modes/mode/julia';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
import { r } from '@codemirror/legacy-modes/mode/r';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import type { SyntaxNode, Tree } from '@lezer/common';
import { sha256HexSync } from '../../model/stateDigest';
import type { SourceUnit } from '../../editor/codeDocument';
import { outline, grammars } from './checks/outline';
import { apiImports, type ApiImports } from './apiResolution';
import { apiSites, tokenMask, type ApiSite } from './apiExpansion';
import { checkLimit } from './checks/protocol';

export type DocSymbol = { projectedBy?: string; key: string; name: string; line: number; offset: number; signature: string; documentation?: string; visibility?: string; parameters?: string; result?: string; tags?: { name: string; text: string }[] };
export type ApiSymbols = { imports?: ApiImports; sites?: ApiSite[]; entries: DocSymbol[]; partial: boolean; coverage: 'syntax' | 'lexical' | 'document' };
const max = 4096;
const parsers = { ...grammars, c: cpp, cpp, java, go, rust, php, css, html: htmlLanguage.parser, xml, json, yaml, markdown: markdownLanguage.parser };
const streams = { csharp, julia, lua, powershell: powerShell, r, ruby, shell, latex: stex };
type Kind = 'function'|'method'|'class'|'type'|'field'|'constant'|'module'|'rule'|'element'|'property'|'heading'|'macro'|'table';
type Decl = { node: SyntaxNode; kind: Kind; scope?: boolean };
const child = (n: SyntaxNode, ...names: string[]) => names.map(name => n.getChild(name)).find(Boolean);
function declaration(n: SyntaxNode, language: string): Decl | undefined {
  let node: SyntaxNode | null | undefined;
  let kind: Kind = 'function', scope = false;
  switch (n.name) {
    // C/C++ declarators can be nested in pointer/reference declarators.
    case 'FunctionDefinition': case 'Declaration': case 'FieldDeclaration': {
      if (language === 'php' && n.name === 'FunctionDefinition') { node = child(n,'Name'); break; }
      if (language === 'rust' && n.name === 'FieldDeclaration') { node = child(n,'FieldIdentifier'); kind = 'field'; break; }
      if (!['c','cpp'].includes(language)) break;
      const decl = n.getChild('FunctionDeclarator');
      if (decl) node = child(decl, 'Identifier','FieldIdentifier','QualifiedIdentifier','DestructorName');
      else if (n.name === 'FieldDeclaration') { node = child(n,'FieldIdentifier'); kind = 'field'; }
      else if (n.name === 'Declaration' && n.parent?.name === 'Program') { node = child(n,'Identifier'); kind = 'constant'; }
      break;
    }
    case 'StructSpecifier': case 'ClassSpecifier': case 'UnionSpecifier': case 'EnumSpecifier':
      node = child(n,'TypeIdentifier'); kind = 'type'; scope = true; break;
    case 'TypeDefinition': if (language === 'c' || language === 'cpp') { node = child(n,'TypeIdentifier'); kind = 'type'; } break;
    case 'PreprocDef': case 'PreprocFunctionDef': case 'PreprocDirective': if (n.name !== 'PreprocDirective' || n.firstChild?.name === '#define') { node = child(n,'Identifier'); kind = 'macro'; } break;
    case 'ClassDeclaration': case 'InterfaceDeclaration': case 'EnumDeclaration': case 'RecordDeclaration': case 'TraitDeclaration':
      node = child(n,'Definition','Name'); kind = n.name === 'ClassDeclaration' ? 'class' : 'type'; scope = true; break;
    case 'MethodDeclaration': case 'ConstructorDeclaration':
      node = child(n,'Definition','Name'); kind = 'method'; break;
    case 'VariableDeclarator': if (language === 'java' && n.parent?.name === 'FieldDeclaration') { node = child(n,'Definition'); kind = 'field'; } break;
    case 'FunctionDecl': node = child(n,'DefName'); break;
    case 'MethodDecl': node = child(n,'FieldName'); kind = 'method'; break;
    case 'TypeSpec': node = child(n,'DefName'); kind = 'type'; scope = true; break;
    case 'FieldDecl': node = child(n,'FieldName'); kind = 'field'; break;
    case 'ConstSpec': case 'VarSpec': node = child(n,'DefName'); kind = 'constant'; break;
    case 'PackageClause': node = child(n,'DefName'); kind = 'module'; break;
    case 'MacroDefinition': node = child(n,'Identifier'); kind = 'macro'; break;
    case 'FunctionItem': node = child(n,'BoundIdentifier','Identifier'); break;
    case 'StructItem': case 'EnumItem': case 'TraitItem': case 'TypeItem': case 'ImplItem':
      node = child(n,'TypeIdentifier'); kind = 'type'; scope = true; break;
    case 'ConstItem': case 'StaticItem': node = child(n,'BoundIdentifier','Identifier'); kind = 'constant'; break;
    case 'NamespaceDefinition': node = child(n,'NamespaceName','Name','Identifier'); kind = 'module'; scope = true; break;
    case 'ConstDeclaration': node = child(n,'Name') ?? n.getChild('VariableDeclarator')?.getChild('Name'); kind = 'constant'; break;
    case 'PropertyDeclaration': node = child(n,'VariableName') ?? n.getChild('VariableDeclarator')?.getChild('VariableName'); kind = 'field'; break;
    case 'EnumVariant': node = child(n,'Identifier'); kind = 'constant'; break;
    case 'RuleSet': node = n.firstChild; kind = 'rule'; scope = true; break;
    case 'Element': {
      const tag = child(n,'OpenTag','SelfClosingTag');
      node = tag && child(tag,'TagName'); kind = 'element'; scope = true; break;
    }
    case 'Property': node = child(n,'PropertyName'); kind = 'property'; scope = true; break;
    case 'Pair': node = child(n,'Key'); kind = 'property'; scope = true; break;
    default:
      if (/^(?:ATXHeading[1-6]|SetextHeading[12])$/.test(n.name)) { node = n; kind = 'heading'; }
  }
  if (language === 'php' && n.name === 'FunctionDefinition') { node = child(n,'Name'); kind = 'function'; }
  if (language === 'rust' && n.name === 'FieldDeclaration') { node = child(n,'FieldIdentifier'); kind = 'field'; }
  if (!node) return;
  return { node, kind, scope };
}
const bodyNames = /^(?:Block|Body|Suite|CompoundStatement|ClassBody|DeclarationList|FieldDeclarationList|StructBody|EnumBody|InterfaceBody)$/;
function signature(text: string, n: SyntaxNode, offset: number): string {
  let end = n.to;
  for (let c = n.firstChild; c; c = c.nextSibling) {
    if (c.from > offset && bodyNames.test(c.name)) { end = c.from; break; }
    if (c.from <= offset && c.to > offset && c !== n && ['ExportDeclaration','DecoratedStatement'].includes(n.name)) {
      const inner = signature(text,c,offset); return (text.slice(n.from,c.from)+inner).trim().slice(0,1200);
    }
  }
  // Data values may contain credentials; document their shape/name only.
  if (['Property','Pair','Element'].includes(n.name)) {
    const name = n.name === 'Element' ? child(n,'OpenTag','SelfClosingTag')?.getChild('TagName') : child(n,'PropertyName','Key');
    return name ? text.slice(name.from,name.to).trim().slice(0,256) : '';
  }
  return text.slice(n.from,end).trim().slice(0,1200);
}
function commentBefore(text: string, offset: number) {
  const preceding = text.slice(Math.max(0, offset - 4096), offset).trimEnd();
  // Only a contiguous preceding documentation comment, not arbitrary prose
  // or a comment nested inside an earlier function body.
  const blockStart = preceding.lastIndexOf('/**');
  const block = blockStart >= 0 && preceding.endsWith('*/') ? preceding.slice(blockStart+3,-2) : undefined;
  if (block && !block.includes('*/')) return block.split('\n').map(line=>line.replace(/^\s*\*\s?/, '')).join('\n').trim().slice(0,2000) || undefined;
  const lines = preceding.split('\n'), collected: string[] = [];
  while (lines.length && /^\s*(?:\/\/\/|\/\/|#'|#|--|%)/.test(lines.at(-1)!))
    collected.unshift(lines.pop()!.replace(/^\s*(?:\/\/\/|\/\/|#'|#|--|%)\s?/, ''));
  return collected.join('\n').trim().slice(0,2000) || undefined;
}
function contract(result: DocSymbol, kind: Kind, n?: SyntaxNode, text?: string) {
  if (kind === 'function' || kind === 'method') {
    // Preserve the actual parameter declaration, including types and defaults.
    // No guessed type or fabricated return value is introduced.
    let parameterNode: SyntaxNode | null | undefined;
    if (n) {
      const declaration = child(n,'FunctionDeclarator') ?? n;
      parameterNode = child(declaration,'ParamList','ParameterList','FormalParameters','Parameters');
      if (!parameterNode && n.name==='ExportDeclaration' && n.lastChild) parameterNode = child(n.lastChild,'ParamList','ParameterList','FormalParameters','Parameters');
    }
    if (parameterNode && text) result.parameters = text.slice(parameterNode.from,parameterNode.to).slice(0,1000);
    else {
      const start = result.signature.indexOf('(');
      if (start >= 0) {
        let depth=0, quote='', escaped=false;
        for (let i=start;i<result.signature.length;i++) {
          const c=result.signature[i]!;
          if (quote) { if(escaped) escaped=false; else if(c==='\\') escaped=true; else if(c===quote) quote=''; continue; }
          if (c==='"'||c==="'"||c==='`') { quote=c; continue; }
          if (c==='(') depth++;
          if (c===')' && --depth===0) { result.parameters=result.signature.slice(start,i+1); break; }
        }
      }
    }
    if (result.parameters) {
      const after=result.signature.slice(result.signature.indexOf(result.parameters)+result.parameters.length).trim();
      const explicit=/^(?:->|:)\s*([^;{=]+?)(?:\s*\{|$)/.exec(after);
      if (explicit?.[1]) result.result=explicit[1].trim().slice(0,400);
      // A prefix return type, when a grammar explicitly identifies it.
      if (!result.result && n && text) {
        const returnType=child(n,'PrimitiveType','TypeName','NamedType','GenericType','ArrayType','VoidType');
        if (returnType && returnType.from< (parameterNode?.from ?? n.to)) result.result=text.slice(returnType.from,returnType.to).trim().slice(0,400);
      }
    }
  }
  if (result.documentation) {
    const tags=[...result.documentation.matchAll(/(?:^|\n)\s*@(param|parameter|return|returns|throws|exception|deprecated|example|since|see)\b\s*([^\n]*)/gi)]
      .slice(0,32).map(match=>({name:match[1]!.toLowerCase(),text:match[2]!.slice(0,400)}));
    if(tags.length) result.tags=tags;
  }
  return result;
}
function visibility(sig: string) { return /\b(public|private|protected|internal|pub|export|static)\b/.exec(sig)?.[1]; }
function lineLookup(text: string) {
  const starts=[0];
  for(let i=0;i<text.length;i++) if(text.charCodeAt(i)===10) starts.push(i+1);
  return (offset:number)=>{let lo=0,hi=starts.length;while(lo+1<hi){const mid=(lo+hi)>>1;if(starts[mid]!<=offset)lo=mid;else hi=mid;}return lo+1;};
}
function row(text: string, name: string, kind: Kind, offset: number, sig: string, start: number, lineAt: (offset:number)=>number): DocSymbol {
  const documentation = commentBefore(text, start);
  const access = visibility(sig);
  return { key: JSON.stringify([kind,name]), name, line: lineAt(offset), offset, signature: sig,
    ...(documentation ? { documentation } : {}), ...(access ? { visibility: access } : {}) };
}
function ast(file: SourceUnit, tree: Tree): ApiSymbols {
  const text = file.source, language = file.language, entries: DocSymbol[] = [], lineAt=lineLookup(text);
  let partial = false;
  if (Object.hasOwn(grammars, language)) {
    const indexed = outline([file]);
    partial = !indexed || indexed.partial;
    for (const item of indexed?.items ?? []) {
      const name = [item.owner,text.slice(item.from,item.to)].filter(Boolean).join('.');
      let n = tree.resolveInner(item.from, 1);
      while (n.parent && !/^(?:FunctionDefinition|FunctionDeclaration|ClassDefinition|ClassDeclaration|MethodDeclaration|MethodType|InterfaceDeclaration|TypeAliasDeclaration|EnumDeclaration|NamespaceDeclaration|VariableDeclaration|VariableDefinition|PropertyDefinition)$/.test(n.name)) n = n.parent;
      if (n.name === 'VariableDefinition' && n.parent) n = n.parent;
      if (n.parent?.name === 'ExportDeclaration' || n.parent?.name === 'DecoratedStatement') n = n.parent;
      const sig = signature(text,n,item.from);
      const result = row(text,name,item.kind,item.from,sig,n.from,lineAt);
      if (language === 'python') {
        const body = n.getChild('Body') ?? n.getChild('Suite');
        const literal = body && /^\s*:\s*(?:"""([\s\S]*?)"""|'''([\s\S]*?)''')/.exec(text.slice(body.from,body.to));
        if (literal) result.documentation = (literal[1] ?? literal[2])?.slice(0,2000);
      }
      entries.push(contract(result,item.kind,n,text));
    }
    // Static module constants, class fields, exported aliases and overloads.
    // Avoid local assignments inside callable bodies.
    tree.iterate({ enter(ref) {
      if (entries.length >= max) { partial = true; return false; }
      const n = ref.node;
      let id: SyntaxNode | null = null;
      let kind: Kind = 'constant';
      if (language === 'python' && n.name === 'AssignStatement' && n.firstChild?.name === 'VariableName') id = n.firstChild;
      if (language !== 'python' && n.name === 'VariableDeclaration') id = n.getChild('VariableDefinition');
      if (language !== 'python' && n.name === 'PropertyDeclaration') { id = n.getChild('PropertyDefinition'); kind = 'field'; }
      if (!id || entries.some(entry=>entry.offset===id!.from)) return;
      const scope: string[] = [];
      for (let parent = n.parent; parent; parent = parent.parent) {
        if (/^(?:FunctionDefinition|FunctionDeclaration|MethodDeclaration|ArrowFunction|FunctionExpression)$/.test(parent.name)) return;
        if (/^(?:ClassDefinition|ClassDeclaration|NamespaceDeclaration)$/.test(parent.name)) {
          const owner = child(parent,'VariableName','VariableDefinition');
          if (owner) scope.unshift(text.slice(owner.from,owner.to));
          kind='field';
        }
      }
      const name = [...scope,text.slice(id.from,id.to)].join('.');
      const wrapper = n.parent?.name==='ExportDeclaration' ? n.parent : n;
      // Do not expose literal initializer values in generated API docs.
      const end = n.getChild('Equals')?.from ?? n.getChild('AssignOp')?.from ?? n.to;
      entries.push(row(text,name,kind,id.from,text.slice(wrapper.from,end).trim().slice(0,1200),wrapper.from,lineAt));
    } });
    entries.sort((a,b)=>a.offset-b.offset);
    return { entries, partial, coverage: 'syntax' };
  }
  const parents: { name: string; end: number }[] = [];
  tree.iterate({ enter(ref) {
    if (ref.type.isError) partial = true;
    if (entries.length >= max) { partial = true; return false; }
    while (parents.length && parents.at(-1)!.end <= ref.from) parents.pop();
    const d = declaration(ref.node,language);
    if (!d) return;
    if (d.node.to - d.node.from > 256) { partial = true; return; }
    const local = text.slice(d.node.from,d.node.to).trim();
    if (!local) return;
    const name = [...parents.slice(-4).map(p=>p.name),local].join('.');
    const sig = signature(text,ref.node,d.node.from);
    entries.push(contract(row(text,name,d.kind,d.node.from,sig,ref.from,lineAt),d.kind,ref.node,text));
    if (d.scope && ref.to > d.node.to) parents.push({ name: local, end: ref.to });
  } });
  return { entries, partial, coverage: ['json','yaml','markdown','html','xml','css'].includes(language) ? 'document' : 'syntax' };
}

// Token-aware fallbacks for languages without a full grammar bundled in Studio.
// Never treat these results as exhaustively resolved semantic APIs.
const rules: Record<string, [Kind, RegExp][]> = {
  csharp: [['type',/\b(?:class|struct|interface|enum|record)\s+([\w]+)(?:\s*<[^>{}]+>)?/g],['method',/(?:^|[;{}\n])\s*(?:(?:public|private|protected|internal|static|virtual|override|async|sealed|new|partial)\s+)*(?:[\w][\w.<>,?[\] ]*?)\s+([A-Za-z_]\w*)\s*\([^;{}\n]*\)\s*(?:=>|\{|;)/g]],
  julia: [['function',/^\s*(?:function\s+)?([\w!]+)\s*\([^\n]*?\)(?:\s*where[^\n]*?)?\s*(?==|$)/gm],['type',/^\s*(?:mutable\s+)?(?:struct|abstract\s+type|primitive\s+type)\s+(\w+)/gm]],
  lua: [['function',/\b(?:local\s+)?function\s+([\w.:]+)\s*\([^\n]*?\)/g],['function',/\b([\w.]+)\s*=\s*function\s*\([^\n]*?\)/g]],
  powershell: [['function',/^\s*(?:function|filter)\s+([\w:-]+)(?:\s*\([^\n]*?\))?/gmi],['type',/^\s*(?:class|enum)\s+(\w+)/gmi]],
  r: [['function',/^\s*([\w.]+)\s*(?:<-|=)\s*function\s*\([^\n]*?\)/gm],['function',/^\s*([\w.]+)\s*(?:<-|=)\s*\\\s*\([^\n]*?\)/gm]],
  ruby: [['method',/^\s*def\s+([\w.?!:=]+)(?:\s*\([^\n]*?\))?/gm],['type',/^\s*(?:class|module)\s+([\w:]+)/gm]],
  shell: [['function',/^\s*(?:function\s+)?([\w-]+)\s*\(\s*\)\s*\{/gm],['function',/^\s*function\s+([\w-]+)\s*\{/gm]],
  latex: [['macro',/\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand|NewDocumentCommand|RenewDocumentCommand)\*?\s*\{?\s*(\\[A-Za-z@]+)\s*\}?[^\n{}]*/g],['macro',/\\(?:def|gdef|edef|xdef)\s*(\\[A-Za-z@]+)[^\n{}]*/g],['macro',/\\(?:newenvironment|renewenvironment|NewDocumentEnvironment)\*?\s*\{([\w*-]+)\}[^\n{}]*/g]],
  sql: [['table',/\bcreate\s+(?:or\s+replace\s+)?(?:temporary\s+)?(?:table|view)\s+(?:if\s+not\s+exists\s+)?([\w.]+)/gi],['function',/\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure|trigger)\s+([\w.]+)(?:\s*\([^\n]*?\))?/gi]],
};
function lexical(file: SourceUnit, masked: string): ApiSymbols {
  const text = file.source, entries: DocSymbol[] = [], lineAt=lineLookup(text);
  const clean = masked.replace(/~/g,' ');
  for (const [kind, pattern] of rules[file.language] ?? []) {
    for (const m of clean.matchAll(pattern)) {
      const local = m[1]!, start = m.index! + m[0].indexOf(local);
      if (entries.length >= max) return { entries, partial: true, coverage:'lexical' };
      if (file.language === 'latex' && local === '\\csname') continue;
      const raw = text.slice(m.index!, m.index!+m[0].length), sig = raw.replace(/^[;{}\s]+/,'').trim().slice(0,1200);
      const declarationStart = m.index! + raw.length - raw.replace(/^[;{}\s]+/,'').length;
      if (!entries.some(r=>r.offset===start && r.name===local)) entries.push(contract(row(text,local,kind,start,sig,declarationStart,lineAt),kind));
    }
  }
  entries.sort((a,b)=>a.offset-b.offset);
  return { entries, partial:false, coverage:'lexical' };
}
function overloadKeys(report: ApiSymbols): ApiSymbols {
  const count = new Map<string,number>();
  for (const entry of report.entries) count.set(entry.key,(count.get(entry.key)??0)+1);
  // Different static overload signatures are selectable, while truly
  // duplicate declarations remain ambiguous. Unchanged unique keys stay
  // compatible with persisted documentation links.
  for(const entry of report.entries) if((count.get(entry.key)??0)>1) {
    const key=JSON.parse(entry.key) as string[];
    entry.key=JSON.stringify([...key,sha256HexSync(new TextEncoder().encode(entry.signature))]);
  }
  return report;
}
export function analyzeApi(file: SourceUnit): ApiSymbols {
  if (file.source.length > checkLimit || new TextEncoder().encode(file.source).length > checkLimit) return { entries:[],partial:true,coverage:'syntax' };
  const syntax = Object.hasOwn(parsers,file.language);
  const parser = syntax ? parsers[file.language as keyof typeof parsers] :
    file.language === 'sql' ? sql().language.parser : Object.hasOwn(streams,file.language)
      ? StreamLanguage.define(streams[file.language as keyof typeof streams]).parser : undefined;
  if (!parser) return { entries:[],partial:false,coverage:'document' };
  const tree = parser.parse(file.source);
  const clean = tokenMask(file.source,tree);
  const report = syntax ? ast(file,tree) : lexical(file,clean);
  if (!report.partial && report.coverage !== 'document') {
    try {
      const lineAt = lineLookup(file.source);
      report.imports = apiImports(file,tree);
      report.sites = apiSites(file,tree,clean);
      for (const site of report.sites) {
        if (site.kind !== 'definition' || site.names.length !== 1) continue;
        const name = site.names[0]!;
        report.entries.push({ name, key: JSON.stringify(['projected',name,site.mechanism]),
          offset: site.from, line: lineAt(site.from), signature: site.mechanism+' → '+name, projectedBy: site.mechanism });
      }
      report.entries.sort((a,b)=>a.offset-b.offset);
      if (report.entries.length > max) report.partial = true;
    } catch { report.partial = true; }
  }
  return overloadKeys(report);
}
