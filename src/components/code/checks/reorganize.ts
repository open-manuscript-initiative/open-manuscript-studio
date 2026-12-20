import type { SyntaxNode, Tree } from '@lezer/common';
import type { ActionRequest, Edit, Plan } from './actionProtocol';
import type { SymbolRequest } from './symbols';
import type { SearchReport } from '../../../model/projectSearch';
import { grammars } from './outline';

export type References = (request: SymbolRequest) => SearchReport | object | undefined;

function children(node: SyntaxNode) {
  const list: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) list.push(child);
  return list;
}

// Only move complete, adjacent, single-line declarations. Leave comments,
// future directives, blank lines and side-effect imports as ordering barriers.
export function organize(tree: Tree, source: string): Plan | undefined {
  const edits: Edit[] = [];
  let group: SyntaxNode[] = [];
  const text = (node: SyntaxNode) => source.slice(node.from, node.to);
  function flush() {
    if (group.length > 1) {
      const from = group[0]!.from, to = group.at(-1)!.to;
      const key = (s: string) => s.match(/\bfrom\s+["']([^"']+)/)?.[1] ?? s.replace(/^(import|from)\s+/, '');
      const insert = group.map(text).sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0).join('\n');
      if (insert !== source.slice(from, to)) edits.push({ index: 0, from, to, insert });
    }
    group = [];
  }
  for (const node of children(tree.topNode)) {
    if (!['ImportStatement', 'ImportDeclaration'].includes(node.name) || /\n|\/\*|^from\s+__future__|^import\s*["']/.test(text(node)) ||
        (node.from && source[node.from - 1] !== '\n') || (node.to < source.length && source[node.to] !== '\n')) {
      flush(); continue;
    }
    if (group.length && group.at(-1)!.to + 1 !== node.from) flush();
    group.push(node);
  }
  flush();
  if (edits.length) return { title: 'imports', edits };
}

// Conservative name counts across the project. Display candidates only, never
// delete an initializer or import whose evaluation could have side effects.
export function unused(request: ActionRequest, tree: Tree) {
  const counts = new Map<string, number>();
  for (const file of request.files) {
    for (const match of file.source.matchAll(/[$_\p{ID_Start}][$\p{ID_Continue}]*/gu)) {
      counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
    }
  }
  const plans: Plan[] = [];
  const source = request.files[0]!.source;
  tree.iterate({ enter(node) {
    if (plans.length >= 100 || !['VariableName', 'VariableDefinition'].includes(node.name)) return;
    const { from, to } = node, parent = node.node.parent;
    if (!parent || parent.parent?.name === 'ExportDeclaration') return;
    if (node.name === 'VariableName' && !(
      (['FunctionDefinition', 'ClassDefinition', 'AssignStatement'].includes(parent.name) &&
        parent.getChild('VariableName')?.from === from && (parent.name !== 'AssignStatement' || parent.firstChild?.from === from)) ||
      (parent.name === 'ParamList' && ['(', ','].includes(node.node.prevSibling?.name ?? '')) ||
      (parent.name === 'ImportStatement' && ['as', 'import', ','].includes(node.node.prevSibling?.name ?? '') &&
        !['as', '.'].includes(node.node.nextSibling?.name ?? '')))) return;
    const title = source.slice(from, to);
    if (counts.get(title) === 1 && title.length <= 128 && !/^(_|self|cls|__.*__)$/.test(title)) {
      plans.push({ title, edits: [{ index: 0, from, to, insert: title }] });
    }
  } });
  return plans;
}

export function reorder(request: ActionRequest, tree: Tree, resolve: References, valid: (name: string) => boolean): Plan | undefined {
  const { files, from } = request;
  const entry = files[0]!;
  const py = entry.language === 'python';
  let fn: SyntaxNode | null = tree.resolveInner(from, 1);
  while (fn && !['FunctionDeclaration', 'FunctionDefinition'].includes(fn.name)) fn = fn.parent;
  if (!fn || !['Script', 'ExportDeclaration'].includes(fn.parent?.name ?? '')) return;
  const id = fn.getChild(py ? 'VariableName' : 'VariableDefinition'), params = fn.getChild('ParamList');
  if (!id || !params || (!py && /\barguments\b/.test(entry.source.slice(fn.from, fn.to)))) return;
  const raw = entry.source.slice(params.from + 1, params.to - 1);
  const items = raw.split(',').map(p => p.trim());
  if (items.some(p => !/^[$_\p{ID_Start}][$\p{ID_Continue}]*(?:\s*:\s*[\w.]+)?$/u.test(p))) return;
  const names = items.map(s => s.split(/\s*:/)[0]!);
  // Every existing parameter must be accounted for. Removing one is explicit
  // and requires that its name never occurs in the function body.
  const body = entry.source.slice(params.to, fn.to);
  const words = new Set(body.match(/[$_\p{ID_Start}][$\p{ID_Continue}]*/gu));
  const order: number[] = [], removed = new Set<number>();
  const extra = new Map<string, string>();
  for (const rawPart of request.name?.split(',') ?? []) {
    const part = rawPart.trim();
    const item = /^([^=\s]+)\s*=\s*(-?(?:0|[1-9]\d*)(?:\.\d+)?)$/.exec(part);
    if (item) {
      const [, key, value] = item;
      if (!valid(key!) || names.includes(key!) || words.has(key!) || key === entry.source.slice(id.from, id.to) ||
          extra.has(key!) || !Number.isFinite(Number(value))) return;
      extra.set(key!, value!);
      continue;
    }
    const drop = part.startsWith('-');
    const index = names.indexOf(drop ? part.slice(1) : part);
    if (index < 0 || removed.has(index) || order.includes(index)) return;
    if (drop) {
      if (words.has(names[index]!)) return;
      removed.add(index);
    } else {
      if (extra.size) return;
      order.push(index);
    }
  }
  if (order.length + removed.size !== names.length ||
      (!removed.size && !extra.size && order.every((n, i) => n === i))) return;
  if (order.length + extra.size > 64 || words.has('eval') || words.has('locals')) return;
  const refs = resolve({ files, mode: 'references', position: id.from });
  if (!refs || !('hits' in refs) || refs.truncated || !refs.hits.length) return;
  const edits: Edit[] = [];
  const add = (index: number, list: SyntaxNode, values: string[], declaration = false) => edits.push({
    index, from: list.from + 1, to: list.to - 1, insert: [
      ...order.map(i => values[i]), ...Array.from(extra, ([key, value]) => declaration ? key + ' = ' + value : value),
    ].join(', '),
  });
  add(0, params, items, true);
  const trees = new Map([[0, tree]]);
  for (const hit of refs.hits) {
    if (!hit.index && hit.from === id.from) continue;
    const file = files[hit.index]!;
    if (!trees.has(hit.index)) trees.set(hit.index, grammars[file.language as keyof typeof grammars].parse(file.source));
    const name = trees.get(hit.index)!.resolveInner(hit.from, 1);
    let parent = name.parent;
    if (['ImportStatement', 'ImportDeclaration', 'ImportGroup'].includes(parent?.name ?? '')) continue;
    if (parent?.name === 'MemberExpression' && parent.lastChild?.from === hit.from) parent = parent.parent;
    if (parent?.name !== 'CallExpression' || parent.firstChild?.to !== hit.to) return;
    const args = parent.getChild('ArgList');
    if (!args) return;
    const values: string[] = [];
    let comma = false;
    for (const arg of children(args).slice(1, -1)) {
      if (comma ? arg.name !== ',' : !['VariableName', 'Number', 'String', 'Boolean', 'None', 'null'].includes(arg.name)) return;
      if (!comma && removed.has(values.length) && arg.name === 'VariableName') return;
      if (!comma) values.push(file.source.slice(arg.from, arg.to));
      comma = !comma;
    }
    if (values.length !== names.length) return;
    add(hit.index, args, values);
  }
  if (edits.length > 256) return;
  return { title: names.join(', '), edits: edits.sort((a, b) => a.index - b.index || a.from - b.from) };
}
