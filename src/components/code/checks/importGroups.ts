import { parser as go } from '@lezer/go';
import type { SyntaxNode, Tree } from '@lezer/common';
import { scriptKey, type fileIndex } from '../../../model/codeFiles';
import type { Edit, Plan } from './actionProtocol';
import type { ProjectFile } from './project';

type Binding = { name: string; at: number };
type ImportSite = {
  namespace?: Binding; defaultBinding?: Binding; specifier?: string;
  insert?: (name: string) => Edit; aliases: Map<string, Binding>;
};

// Insert immediately before the first item, preserving comments, existing
// aliases, trailing commas, indentation and the original module specifier.
function before(source: string, first: SyntaxNode) {
  const pos = first.from, start = source.lastIndexOf('\n', pos - 1) + 1;
  const indent = source.slice(start, pos);
  const separator = /^\s*$/.test(indent) ? ',\n' + indent : ', ';
  return (name: string): Edit => ({ index: 0, from: pos, to: pos, insert: name + separator });
}

// Use the same logical paths and exact version selection as project analysis.
// Only inspect top-level imports preceding the reference.
export function importSites(tree: Tree, file: ProjectFile, index: ReturnType<typeof fileIndex>, limit: number) {
  const sites = new Map<number, ImportSite>();
  const { source } = file;
  const text = (node: SyntaxNode) => source.slice(node.from, node.to);
  for (let node = tree.topNode.firstChild; node && node.to <= limit; node = node.nextSibling) {
    let targets: number[], first: SyntaxNode | null = null, namespace: Binding | undefined;
    if (node.name === 'ImportStatement') {
      const match = /^(?:from\s+([\w.]+)\s+import\b|import\s+(\w+)(?:\s+as\s+(\w+))?$)/.exec(text(node));
      if (!match) continue;
      targets = index.python((match[1] ?? match[2]!).replaceAll('.', '/') + '.py');
      if (match[2]) namespace = { name: match[3] ?? match[2], at: node.lastChild!.from };
      if (match[1]) first = node.getChild('import')?.nextSibling ?? null;
    } else if (node.name === 'ImportDeclaration' && !node.getChild('type')) {
      const spec = node.getChild('String');
      if (!spec) continue;
      const key = scriptKey(file.name, text(spec).slice(1, -1));
      if (!key) continue;
      targets = index.script(key);
      const alias = node.getChild('Star')?.nextSibling?.nextSibling;
      if (alias?.name === 'VariableDefinition') namespace = { name: text(alias), at: alias.from };
      first = node.getChild('ImportGroup')?.firstChild?.nextSibling ?? null;
    } else continue;
    if (targets.length !== 1 || !targets[0]) continue;
    const site: ImportSite = sites.get(targets[0]) ?? { aliases: new Map() };
    if (namespace) site.namespace = namespace;
    if (node.name === 'ImportDeclaration') {
      const def = node.getChild('import')?.nextSibling;
      if (def?.name === 'VariableDefinition') site.defaultBinding = { name: text(def), at: def.from };
      if (first && !site.insert) site.specifier = text(node.getChild('String')!);
    }
    if (first?.name === '(') first = first.nextSibling;
    if (first && ['VariableName', 'VariableDefinition'].includes(first.name)) {
      site.insert ??= before(source, first);
      for (let item: SyntaxNode | null = first; item; item = item.nextSibling) {
        const alias = item.nextSibling?.name === 'as' && item.nextSibling.nextSibling;
        if (alias && item.name === 'VariableName' && item.prevSibling?.name !== 'type') site.aliases.set(text(item), { name: text(alias), at: alias.from });
      }
    }
    sites.set(targets[0], site);
  }
  return sites;
}

export function importPlan(suggest: boolean, token: { start: number; end: number; name?: string }, name: string,
  detail: string, header?: Edit, replacement = name): Plan {
  const edits: Edit[] = header ? [header] : [];
  if (suggest || !header || replacement !== (token.name ?? name)) edits.push({ index: 0, from: token.start, to: token.end, insert: replacement });
  return suggest ? { title: name, detail, edits } : { title: detail, edits };
}

// A grouped Go import contains one spec per line. Do not separate a
// comment from the spec it describes or reuse dot/side-effect imports.
export function goImports(source: string) {
  const tree = go.parse(source);
  const names = new Map<string, string>();
  const declared = new Set<string>();
  let insert: ((literal: string) => Edit) | undefined;
  tree.iterate({ enter(node) {
    if (node.name === 'DefName' && node.node.parent?.name !== 'ImportSpec') {
      declared.add(source.slice(node.from, node.to));
    }
    if (node.name !== 'ImportDecl') return;
    const group = node.node.getChild('SpecList');
    const specs = (group ?? node.node).getChildren('ImportSpec');
    for (const spec of specs) {
      const literal = spec.getChild('String');
      if (!literal) continue;
      const path = source.slice(literal.from + 1, literal.to - 1);
      const alias = source.slice(spec.from, literal.from).trim();
      names.set(path, names.has(path) || alias === '.' ? '_' : alias);
    }
    const first = specs[0];
    if (group && first && !insert && group.lastChild?.name === ')' &&
        !source.slice(group.from, group.to).includes('"C"')) {
      const gap = source.slice(group.from + 1, first.from);
      if (/^\s*\n[ \t]*$/.test(gap)) {
        const indent = gap.slice(gap.lastIndexOf('\n') + 1);
        insert = literal => ({ index: 0, from: first.from, to: first.from, insert: literal + '\n' + indent });
      }
    }
    return false;
  } });
  return { names, declared, insert };
}
