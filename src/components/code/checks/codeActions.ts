import { importPlan, importSites } from './importGroups';
import { loadedModules } from './importDiscovery';
import { projectModes } from './editingModes';
import { localFixes } from './localFixes';
import { literalRepair } from './literalRepair';
import { organize, reorder, unused, type References } from './reorganize';
import { checkPythonTypes, pythonSymbols } from './pythonSymbols';
import type { Report } from './protocol';
import type { SyntaxNode, Tree } from '@lezer/common';
import { fileIndex, validProjectPath } from '../../../model/codeFiles';
import { fits, scripts, withinBudget, type ProjectFile } from './project';
import { grammars } from './outline';
import { editedSource, type ActionRequest, type Edit, type Plan } from './actionProtocol';

const identifier = /^[_\p{ID_Start}][\p{ID_Continue}]*$/u;
const reserved = new Set(('False None True and as assert async await break class continue def del elif else except finally for from global if ' +
  'import in is lambda nonlocal not or pass raise return try while with yield __debug__ abstract arguments case catch const debugger ' +
  'default delete do enum eval export extends false function implements instanceof interface let new null package private protected ' +
  'public static super switch this throw true typeof var void debugger').split(' '));
const valid = (name: string) => name.length <= 128 && identifier.test(name) && !reserved.has(name) && name.normalize('NFKC') === name;
const slice = (s: string, n: SyntaxNode) => s.slice(n.from, n.to);
const matches = (name: string, source: string) => source.match(/[\p{ID_Continue}$]+/gu)?.includes(name);
const replace = (n: SyntaxNode, insert: string): Edit => ({ index: 0, from: n.from, to: n.to, insert });
function parse(file: ProjectFile) {
  if (!Object.hasOwn(grammars, file.language) || !fits(file.source)) return;
  return grammars[file.language as keyof typeof grammars].parse(file.source);
}
function broken(tree: Tree) {
  let error = false;
  tree.iterate({ enter(node) { if (node.type.isError) error = true; if (error) return false; } });
  return error;
}

function importText(from: ProjectFile, target: ProjectFile, name: string, specifier?: string) {
  if (!validProjectPath(target.name) || !validProjectPath(from.name)) return;
  if (from.language === 'python') {
    const path = target.name.replace(/\.py$/, '').split('/');
    if (!target.name.endsWith('.py') || !path.every(valid) || path.includes('__init__')) return;
    return 'from ' + path.join('.') + ' import ' + name;
  }
  const base = from.name.split('/').slice(0, -1), path = target.name.split('/');
  while (base.length && base[0] === path[0]) { base.shift(); path.shift(); }
  const spec = (base.length ? '../'.repeat(base.length) : './') + path.join('/');
  return 'import { ' + name + ' } from ' + (specifier ?? JSON.stringify(spec)) + ';';
}

// Keep shebangs, Python module docstrings, future imports and JS directives first.
function insertion(tree: Tree, source: string) {
  let pos = 0;
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) {
    if (!['Hashbang', 'Comment', 'LineComment', 'BlockComment', 'ImportDeclaration', 'ImportStatement'].includes(n.name) &&
        !(n.name === 'ExpressionStatement' && n.firstChild?.name === 'String')) break;
    const end = source.indexOf('\n', n.to);
    if (end < 0 || !/^\s*(?:#.*|\/\/.*)?$/.test(source.slice(n.to, end))) return;
    pos = end + 1;
  }
  return pos;
}

function bound(tree: Tree, name: string, source: string, except = -1) {
  let found = false;
  tree.iterate({ enter(ref) {
    if (found) return false;
    const n = ref.node;
    if (n.name === 'ImportStatement' && n.getChild('*')) found = true;
    if (n.from === except || n.to - n.from !== name.length || slice(source, n) !== name) return;
    if (n.nextSibling?.name === 'as' && ['ImportStatement', 'ImportGroup'].includes(n.parent?.name ?? '')) return;
    const parent = n.parent;
    if (/^(VariableDefinition|TypeDefinition)$/.test(n.name) || parent && (
        ['ParamList', 'FunctionDefinition', 'ClassDefinition', 'ImportStatement', 'ImportDeclaration', 'ImportGroup'].includes(parent.name) ||
        parent.name === 'AssignStatement' && n.from < (parent.getChild('AssignOp')?.from ?? parent.to) ||
        parent.name === 'ForStatement' && n.from < (parent.getChild('in')?.from ?? parent.to) ||
        n.prevSibling?.name === 'as')) found = true;
  } });
  return found;
}

function quick(request: ActionRequest, tree: Tree) {
  const { files, from, action } = request;
  const file = files[0]!, { source } = file;
  const py = file.language === 'python';
  if (py && action === 'quick') {
    const start = source.lastIndexOf('\n', from - 1) + 1;
    const end = source.indexOf('\n', from);
    const line = source.slice(start, end === -1 ? source.length : end).trimEnd();
    if (/^\s*(?:(?:async\s+)?(?:def|class|if|elif|for|while|with|except)\s+|(?:else|try|finally)$)/.test(line) &&
        !line.includes('#') && !line.endsWith(':') && broken(tree)) {
      const pos = start + line.length;
      const fixed = source.slice(0, pos) + ':' + source.slice(pos);
      if (!broken(grammars.python.parse(fixed))) return [{ title: line.trim().slice(0, 128) + ':',
        edits: [{ index: 0, from: pos, to: pos, insert: ':' }] }];
    }
    const reports: Report[] = files.map(() => ({ issues: [], truncated: false }));
    checkPythonTypes(files, reports);
    for (const issue of reports[0]!.issues) {
      if (issue.from > from || issue.to < from || issue.rule === 'pyCall') continue;
      const repair = literalRepair(source, issue);
      if (!repair) continue;
      const { before: value, after: fixed } = repair;
      if (fixed && value.length < 100) return [{ title: value + ' → ' + fixed,
        edits: [{ index: 0, from: issue.from, to: issue.to, insert: fixed }] }];
    }
  }
  let token = tree.resolveInner(from, 1);
  if (token.name !== 'VariableName') token = tree.resolveInner(from, -1);
  if (token.name !== 'VariableName' || token.prevSibling?.name === '.' ||
      token.parent?.name === 'ArgList' && token.nextSibling?.name === 'AssignOp') return [];
  const word = slice(source, token);
  if (!identifier.test(word) || bound(tree, word, source) || token.parent?.name === 'TypeDef') return [];
  const plans: Plan[] = [];
  if (action === 'quick') {
    const literal = new Map(py ? [['true','True'], ['false','False'], ['null','None']] :
      [['True','true'], ['False','false'], ['None','null']]).get(word);
    if (literal) plans.push({ title: word + ' → ' + literal, edits: [replace(token, literal)] });
  }
  if (!valid(word)) return plans;
  const pos = insertion(tree, source);
  if (pos === undefined || pos > token.from) return plans;
  const index = fileIndex(files);
  const sites = importSites(tree, file, index, pos);
  const loaded = loadedModules(files, index, token.from, tree);
  const packages = new Map<number, string>();
  if (!py) for (const key of index.pins?.keys() ?? []) {
    const targets = index.script(key);
    if (targets.length === 1) packages.set(targets[0]!, JSON.stringify(key));
  }
  const candidates = new Map<string, Map<number, 'named' | 'default' | 'duplicate'>>();
  files.forEach((unit, i) => {
    if (!i || (py ? unit.language !== 'python' : !scripts.includes(unit.language)) ||
        index.lookup(unit.name).length !== 1 || !unit.source.includes(word)) return;
    if (py) {
      const key = index.pythonPath(unit.name);
      if (!key || index.python(key).length !== 1) return;
    } else if (unit.name.startsWith('vendor/') && !packages.has(i)) return;
    const other = parse(unit);
    if (!other || broken(other)) return;
    function add(id: SyntaxNode, kind: 'named' | 'default') {
      const name = slice(unit.source, id);
      if (!valid(name) || !(action === 'quick' ? name === word : name.startsWith(word))) return;
      const hits = candidates.get(name) ?? new Map<number, 'named' | 'default' | 'duplicate'>();
      hits.set(i, hits.has(i) ? 'duplicate' : kind);
      candidates.set(name, hits);
    }
    for (let root = other.topNode.firstChild; root; root = root.nextSibling) {
      if (!py && root.name !== 'ExportDeclaration') continue;
      const group = !py && !root.getChild('type') && root.getChild('ExportGroup');
      if (group && !root.getChild('from')) {
        for (const id of group.getChildren('VariableName')) {
          if (id.nextSibling?.name !== 'as' && id.prevSibling?.name !== 'type' &&
              id.prevSibling?.prevSibling?.prevSibling?.name !== 'type') add(id, 'named');
        }
        continue;
      }
      const decl = py ? root : root.lastChild;
      if (!decl || !['ClassDefinition','FunctionDefinition','FunctionDeclaration','ClassDeclaration','VariableDeclaration'].includes(decl.name)) continue;
      for (const id of decl.getChildren(py ? 'VariableName' : 'VariableDefinition')) {
        add(id, root.getChild('default') ? 'default' : 'named');
      }
    }
  });
  const suggest = action === 'suggest';
  for (const [name, hits] of candidates) {
    if ((hits.size > 1 && (suggest || !request.includeAlternatives)) || (word !== name && bound(tree, name, source))) continue;
    for (const [i, kind] of hits) {
      if (plans.length >= 100) return plans;
      if (kind === 'duplicate') continue;
      const unit = files[i]!, site = sites.get(i);
      const statement = importText(file, py ? { ...unit, name: index.pythonPath(unit.name)! } : unit,
        name, site?.specifier ?? packages.get(i));
      if (!statement || statement.length > 512) continue;
      const alias = kind === 'named' ? site?.aliases.get(name) : site?.defaultBinding;
      const binding = alias || site?.namespace || loaded.get(i);
      if (binding === null) continue;
      const range = { start: token.from, end: token.to };
      let plan: Plan;
      if (binding) {
        if (bound(tree, binding.name, source, binding.at)) continue;
        const qualified = alias ? alias.name : binding.name + '.' + (kind === 'default' ? 'default' : name);
        if (qualified.length > 256) continue;
        plan = importPlan(suggest, range, name, name + ' → ' + qualified, undefined, qualified);
      } else {
        const detail = kind === 'default' ? statement.replace('{ ' + name + ' }', name) : statement;
        const header = (kind === 'named' && site?.insert?.(name)) ||
          { index: 0, from: pos, to: pos, insert: detail + '\n' };
        plan = importPlan(suggest, range, name, detail, header);
      }
      if (hits.size > 1) plan.provider = i;
      plans.push(plan);
    }
  }
  return plans;
}

function extract(request: ActionRequest, tree: Tree): Plan | undefined {
  const { from, to, action, name } = request;
  const { language, source } = request.files[0]!;
  if (!name || !valid(name) || matches(name, source) || from === to) return;
  const py = language === 'python';
  const expr = source.slice(from, to);
  if (expr.includes('\n') || /\b(await|yield|super|eval|locals|globals|arguments)\b|:=/.test(expr)) return;
  const node = tree.resolveInner(from, 1);
  let selection: SyntaxNode | null = node;
  while (selection && selection.to < to) selection = selection.parent;
  if (!selection || selection.from !== from || selection.to !== to ||
      !/^(?:\w+Expression|VariableName|Number|String|Boolean|None|Null)$/.test(selection.name)) return;
  // Do not hoist out of a conditional, a loop guard, a short-circuit branch
  // or past another evaluation. Only a complete RHS / return value qualifies.
  const statement = selection.parent;
  if (!statement || !['Script', 'Block', 'Body'].includes(statement.parent?.name ?? '')) return;
  if (statement.name === 'ReturnStatement') {
    if (selection.prevSibling?.name !== 'return' || statement.getChild(',')) return;
  } else if (statement.name === 'VariableDeclaration' || statement.name === 'AssignStatement') {
    if (!['AssignOp', 'Equals'].includes(selection.prevSibling?.name ?? '') || statement.getChild(',') ||
        (py ? statement.firstChild?.name !== 'VariableName' : !statement.getChild('VariableDefinition'))) return;
  } else return;
  const line = source.lastIndexOf('\n', statement.from - 1) + 1;
  const indent = source.slice(line, statement.from);
  if (!/^[ \t]*$/.test(indent)) return;
  if (py && statement.parent?.parent?.name === 'ClassDefinition' && action === 'function') return;
  const fn = action === 'function';
  const insert = py ? fn ? 'def ' + name + '():\n' + indent + (indent.includes('\t') ? '\t' : '    ') + 'return ' + expr
    : name + ' = ' + expr : 'const ' + name + ' = ' + (fn ? '() => (' + expr + ')' : expr) + ';';
  return { title: name, edits: [{ index: 0, from: statement.from, to: statement.from, insert: insert + '\n' + indent },
    replace(selection, name + (fn ? '()' : ''))] };
}

// Move only a self-contained top-level function. Keep its old import path
// working by importing (and, for JS modules, re-exporting) the original name.
function move(request: ActionRequest, tree: Tree): Plan | undefined {
  const { files, target, from } = request;
  if (!target || !files[target]) return;
  const file = files[0]!, other = files[target]!;
  if (file.language !== other.language || fileIndex(files).lookup(other.name).length !== 1) return;
  const py = file.language === 'python';
  let fn: SyntaxNode | null = tree.resolveInner(from, 1);
  while (fn && !['FunctionDeclaration', 'FunctionDefinition'].includes(fn.name)) fn = fn.parent;
  if (!fn) return;
  const block = fn.parent?.name === 'ExportDeclaration' ? fn.parent : fn;
  if (block.parent?.name !== 'Script' || block.getChild('default')) return;
  const id = fn.getChild(py ? 'VariableName' : 'VariableDefinition');
  const args = fn.getChild('ParamList');
  if (!id || !args) return;
  const name = slice(file.source, id), body = slice(file.source, block);
  const statement = importText(file, other, name);
  if (!valid(name) || !statement || matches(name, other.source) || files.filter(unit => unit.name === file.name).length !== 1) return;
  const dest = parse(other);
  if (!dest || broken(dest)) return;
  // A destination with its own imports can introduce a new transitive cycle.
  if (dest.topNode.getChild('ImportStatement') || dest.topNode.getChild('ImportDeclaration') ||
      /\b(require|import|from)\b/.test(other.source)) return;
  const allowed = new Set([name]);
  const simpleTypes = new Set(['int','str','float','bool','list','dict','tuple','set','bytes','number','string','boolean','void']);
  for (const param of args.getChildren(py ? 'VariableName' : 'VariableDefinition')) {
    if (py && !['(', ',', '*', '**'].includes(param.prevSibling?.name ?? '')) return;
    allowed.add(slice(file.source, param));
  }
  let unsafe = false;
  tree.iterate({ from: fn.from, to: fn.to, enter(ref) {
    if (ref.from < fn!.from || ref.to > fn!.to) return;
    const token = file.source.slice(ref.from, ref.to);
    if (['VariableName','TypeName','VariableDefinition'].includes(ref.name) && !allowed.has(token) &&
        !(simpleTypes.has(token) && ['TypeDef','TypeAnnotation'].includes(ref.node.parent?.name ?? '') && !matches(token, other.source))) unsafe = true;
    if (['ImportStatement','ImportExpression','ScopeStatement','Decorator','This','JSXElement','NamedExpression'].includes(ref.name)) unsafe = true;
  } });
  if (py && /^(?:from __future__ import|.*__all__\s*=)/m.test(file.source)) return;
  if (unsafe || /\b(?:this|super|arguments|eval|require|import|globals|locals)\b/.test(body) ||
      /\S/.test(file.source.slice(file.source.lastIndexOf('\n', block.from - 1) + 1, block.from))) return;
  const exported = !py && block !== fn;
  const next = (other.source.trim() ? '\n\n' : '') + (!py && !exported ? 'export ' : '') + body + '\n';
  return { title: name, edits: [replace(block, statement + (exported ? '\nexport { ' + name + ' };' : '')),
    { index: target, from: other.source.length, to: other.source.length, insert: next }] };
}

export function codeActions(request: ActionRequest, resolve: References = pythonSymbols): Plan[] {
  const { files, action, from, to } = request;
  if (!withinBudget(files) || from < 0 || to < from || to > files[0]!.source.length) return [];
  if (projectModes.includes(files[0]!.language)) return localFixes(request);
  const tree = parse(files[0]!);
  if (!tree) return [];
  if (action === 'quick' || action === 'suggest') return quick(request, tree);
  if (broken(tree)) return [];
  if (action === 'unused') return unused(request, tree);
  const plan = action === 'imports' ? organize(tree, files[0]!.source) :
    action === 'parameters' ? reorder(request, tree, resolve, valid) : action === 'move' ? move(request, tree) : extract(request, tree);
  if (!plan) return [];
  for (const index of new Set(plan.edits.map(e => e.index))) {
    const file = files[index]!;
    const source = editedSource(file.source, plan.edits.filter(edit => edit.index === index));
    const updated = parse({ ...file, source });
    if (!updated || broken(updated)) return [];
  }
  return [plan];
}
