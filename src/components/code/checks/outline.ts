import { javascriptLanguage, jsxLanguage, tsxLanguage, typescriptLanguage } from '@codemirror/lang-javascript';
import { parser as python } from '@lezer/python';
import type { SyntaxNode } from '@lezer/common';
import { fits, withinBudget, type ProjectFile } from './project';
import { outlineLimit, type Outline, type SymbolKind } from '../navigation';

export const grammars = {
  python, javascript: javascriptLanguage.parser, jsx: jsxLanguage.parser,
  typescript: typescriptLanguage.parser, tsx: tsxLanguage.parser,
};

function declaration(node: SyntaxNode): [SyntaxNode | null, SymbolKind] | undefined {
  switch (node.name) {
    case 'FunctionDefinition': return [node.getChild('VariableName'), 'function'];
    case 'ClassDefinition': return [node.getChild('VariableName'), 'class'];
    case 'FunctionDeclaration': return [node.getChild('VariableDefinition'), 'function'];
    case 'ClassDeclaration': return [node.getChild('VariableDefinition'), 'class'];
    case 'MethodDeclaration':
    case 'MethodType': return [node.getChild('PropertyDefinition'), 'method'];
    case 'InterfaceDeclaration':
    case 'TypeAliasDeclaration':
    case 'EnumDeclaration': return [node.getChild('TypeDefinition'), 'type'];
    case 'NamespaceDeclaration': return [node.getChild('VariableDefinition'), 'type'];
    case 'VariableDefinition':
    case 'PropertyDefinition': {
      let next = node.nextSibling;
      if (next?.name === 'TypeAnnotation') next = next.nextSibling;
      if (next?.name === 'Equals' && ['ArrowFunction', 'FunctionExpression'].includes(next.nextSibling?.name ?? '')) {
        return [node, node.name === 'PropertyDefinition' ? 'method' : 'function'];
      }
    }
  }
}

// Traverse actual declaration nodes, including unsaved, partially typed files.
// No evaluation, import resolution or text matches in comments and strings.
export function outline(files: ProjectFile[]): Outline | undefined {
  if (!withinBudget(files)) return;
  const result: Outline = { items: [], partial: false };
  for (const [index, { source, language }] of files.entries()) {
    if (!Object.hasOwn(grammars, language)) continue;
    if (!fits(source)) { result.partial = true; continue; }
    const parser = grammars[language as keyof typeof grammars];
    const parents: { name: string; kind: SymbolKind; end: number }[] = [];
    let line = 1, offset = 0;
    parser.parse(source).iterate({ enter(ref) {
      if (ref.type.isError) result.partial = true;
      if (result.items.length >= outlineLimit) { result.partial = true; return false; }
      const entry = declaration(ref.node);
      if (!entry || !entry[0]) return;
      const [id, kind] = entry;
      const { from, to } = id;
      if (to <= from || to - from > 256) { result.partial = true; return; }
      while (parents.length && parents.at(-1)!.end <= from) parents.pop();
      while (offset < from) if (source.charCodeAt(offset++) === 10) line++;
      const owner = parents.slice(-4).map(p => p.name).join('.');
      const method = ref.name === 'FunctionDefinition' && parents.at(-1)?.kind === 'class';
      result.items.push({ index, from, to, line, owner, kind: method ? 'method' : kind });
      // A function assigned to a name ends at its initializer, before the
      // next declarator in the same statement.
      const arrow = ref.name === 'VariableDefinition' || ref.name === 'PropertyDefinition';
      const next = id.nextSibling;
      const end = arrow ? (next?.name === 'TypeAnnotation' ? next.nextSibling : next)?.nextSibling?.to : ref.to;
      if (end && end > to) parents.push({ name: source.slice(from, to), kind, end });
    } });
    if (result.items.length >= outlineLimit) { result.partial = true; break; }
  }
  return result;
}
