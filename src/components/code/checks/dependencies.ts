import { parser as css } from '@lezer/css';
import { validProjectPath, relativePath, scriptKey, type fileIndex } from '../../../model/codeFiles';
import type { Node } from '@babel/types';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';

export type Reference = { pythonBinding?: 'implicit' | 'nested'; typeOnly?: boolean; commonJS?: boolean; from: number; to: number; name: string; kind: 'data' | 'script' | 'file' | 'module' | 'relative' };
export type Collect = (ref: Reference) => void;

export function referenceKey(from: string, language: string, ref: Reference) {
  if (ref.kind === 'data') return validProjectPath(ref.name) && ref.name.endsWith('.json') ? ref.name : undefined;
  if (ref.kind === 'script') return scriptKey(from, ref.name);
  const path = language === 'html' || language === 'css' ? ref.name.split(/[?#]/, 1)[0]! : ref.name;
  return relativePath(ref.kind === 'module' ? '' : from, path);
}

export function resolveReference(index: ReturnType<typeof fileIndex>, language: string, ref: Reference, from: string) {
  if (language === 'python') {
    const key = referenceKey(index.pythonPath(from) ?? from, language, ref);
    return key ? ref.kind === 'data' ? index.lookup(key) : index.python(key) : [];
  }
  const key = referenceKey(from, language, ref);
  return !key ? [] : ref.kind === 'script' ? index.script(key) : index.lookup(key);
}

export function scriptReference(node: Node, collect: Collect) {
  const literal = node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' ||
      node.type === 'ExportAllDeclaration' || node.type === 'ImportExpression' ? node.source
    : node.type === 'TSImportType' ? node.argument
    : node.type === 'TSExternalModuleReference' ? node.expression
    : node.type === 'CallExpression' && (node.callee.type === 'Import' ||
      (node.callee.type === 'Identifier' && node.callee.name === 'require')) ? node.arguments[0] : null;
  if (literal?.type === 'StringLiteral' && literal.start != null && literal.end != null) {
    const typeOnly = node.type === 'TSImportType' ||
      (node.type === 'ImportDeclaration' && (node.importKind === 'type' || (node.specifiers.length > 0 &&
        node.specifiers.every(s => s.type === 'ImportSpecifier' && s.importKind === 'type')))) ||
      ((node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.exportKind === 'type');
    const commonJS = node.type === 'TSExternalModuleReference' ||
      (node.type === 'CallExpression' && node.callee.type === 'Identifier');
    collect({ from: literal.start, to: literal.end, name: literal.value, kind: 'script', typeOnly, commonJS });
  }
}

function children(node: SyntaxNode) {
  const result: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) result.push(child);
  return result;
}

export function grammarReference(language: string, ref: SyntaxNodeRef, source: string, collect: Collect) {
  const text = (node: SyntaxNode) => source.slice(node.from, node.to);
  const unquote = (node: SyntaxNode) => text(node).replace(/^(['"])(.*)\1$/, '$2');
  const file = (node?: SyntaxNode | null) => {
    if (!node) return;
    const name = unquote(node);
    if (name && !/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(name)) {
      collect({ from: node.from, to: node.to, name, kind: 'file' });
    }
  };
  if (language === 'python' && ref.name === 'CallExpression') {
    const target = ref.node.firstChild;
    const args = ref.node.getChild('ArgList');
    const literal = args?.getChild('String');
    if (target && text(target) === 'omi.data' && literal && args?.firstChild?.nextSibling?.from === literal.from &&
        /^(['"])[^'"]+\1$/.test(text(literal))) {
      collect({ from: literal.from, to: literal.to, name: unquote(literal), kind: 'data' });
    }
  }
  if (language === 'python' && ref.name === 'ImportStatement') {
    const nodes = children(ref.node);
    const from = nodes[0]?.name === 'from';
    const start = nodes.findIndex(n => n.name === 'import');
    if (start < 0) return;
    const relative = from && nodes[1]?.name === '.';
    const imported = (node: SyntaxNode, bind = false) => {
      const parts = [text(node)];
      let last = node;
      while (last.nextSibling?.name === '.' && last.nextSibling.nextSibling?.name === 'VariableName') {
        last = last.nextSibling.nextSibling;
        parts.push(text(last));
      }
      const levels = relative ? nodes.slice(1, start).filter(n => n.name === '.').length - 1 : 0;
      collect({ from: node.from, to: last.to,
        pythonBinding: levels || parts.length > 1 ? 'nested' : bind && last.nextSibling?.name !== 'as' ? 'implicit' : undefined,
        name: '../'.repeat(levels) + parts.join('/') + '.py', kind: relative ? 'relative' : 'module' });
    };
    if (from && start > 1) {
      const module = nodes.slice(1, start).find(n => n.name === 'VariableName');
      if (module) { imported(module); return; }
    }
    for (let i = start + 1; i < nodes.length; i++) {
      const item = nodes[i]!;
      if (item.name === 'VariableName' && ['import', ',', '('].includes(nodes[i - 1]!.name)) imported(item, true);
    }
  } else if ((language === 'cpp' || language === 'c') && ref.name === 'PreprocDirective' &&
    ref.node.firstChild?.name === '#include') file(ref.node.getChild('String'));
  else if (language === 'rust' && ref.name === 'ModItem' && ref.node.lastChild?.name === ';') {
    const mod = ref.node.getChild('BoundIdentifier');
    if (mod) collect({ from: mod.from, to: mod.to, name: text(mod) + '.rs', kind: 'file' });
  } else if (language === 'css' && ref.name === 'ImportStatement') {
    const call = ref.node.getChild('CallLiteral');
    file(ref.node.getChild('StringLiteral') ?? call?.getChild('StringLiteral') ?? call?.getChild('ParenthesizedContent'));
  } else if (language === 'php' && ['IncludeExpression', 'RequireExpression'].includes(ref.name)) {
    const expr = ref.node.lastChild;
    const path = expr?.name === 'ParenthesizedExpression' ? expr.getChild('String') : expr;
    if (path?.name === 'String' && !text(path).includes('$')) file(path);
  } else if (language === 'html' && ref.name === 'StyleText') {
    const body = text(ref.node);
    css.parse(body).iterate({ enter(child) {
      grammarReference('css', child, body, item => collect({ ...item, from: ref.from + item.from, to: ref.from + item.to }));
    } });
  } else if (language === 'html' && ['OpenTag', 'SelfClosingTag'].includes(ref.name)) {
    const tag = ref.node.getChild('TagName');
    if (!tag) return;
    const name = text(tag).toLowerCase();
    if (name !== 'script' && name !== 'link') return;
    const attrs = new Map<string, SyntaxNode>();
    for (const attr of ref.node.getChildren('Attribute')) {
      const key = attr.getChild('AttributeName');
      const value = attr.getChild('AttributeValue') ?? attr.getChild('UnquotedAttributeValue');
      if (key && value) attrs.set(text(key).toLowerCase(), value);
    }
    const rel = attrs.get('rel');
    if (name === 'script') file(attrs.get('src'));
    else if (rel && unquote(rel).toLowerCase().split(/\s+/).includes('stylesheet')) file(attrs.get('href'));
  }
}
