import { scriptReference, type Collect } from './dependencies';
import type { Node } from '@babel/types';
import type { SyntaxNodeRef } from '@lezer/common';
import type { Rule } from './protocol';

type Add = (rule: Rule, from: number, to?: number) => void;

function isNode(value: unknown): value is Node {
  return !!value && typeof value === 'object' && 'type' in value && typeof value.type === 'string';
}

// Traverse real expressions (including nested function bodies), never search
// source strings for operators. A second pair of parens signals intentional assignment.
export function checkLogic(root: Node, add: Add, collect?: Collect) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if (collect) scriptReference(node, collect);
    if (node.type === 'DebuggerStatement' && node.start != null) add('debugger', node.start, node.start + 8);
    if (node.type === 'IfStatement' || node.type === 'WhileStatement' || node.type === 'DoWhileStatement' ||
        node.type === 'ForStatement' || node.type === 'ConditionalExpression') {
      const test = node.test;
      if (test?.type === 'AssignmentExpression' && test.operator === '=' && !test.extra?.parenthesized &&
          test.start != null && test.end != null) add('assignment', test.start, test.end);
    }
    if (node.type === 'BinaryExpression' && (node.operator === '/' || node.operator === '%')) {
      const divisor = node.right;
      if (divisor.type === 'NumericLiteral' && divisor.value === 0 && divisor.start != null && divisor.end != null) {
        add('divideZero', divisor.start, divisor.end);
      }
    }
    if (node.type === 'BlockStatement') {
      let terminated = false;
      for (const statement of node.body) {
        if (terminated && statement.start != null && statement.type !== 'FunctionDeclaration' &&
          statement.type !== 'EmptyStatement') {
          add('unreachable', statement.start);
          break;
        }
        if (['ReturnStatement', 'ThrowStatement', 'BreakStatement', 'ContinueStatement'].includes(statement.type)) {
          terminated = true;
        }
      }
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (let i = child.length - 1; i >= 0; i--) if (isNode(child[i])) stack.push(child[i]);
      } else if (isNode(child)) stack.push(child);
    }
  }
}

export function checkPythonLogic(node: SyntaxNodeRef, source: string, add: Add) {
  if (node.name === 'BinaryExpression') {
    const right = node.node.lastChild;
    const operator = right?.prevSibling;
    if (operator?.name === 'ArithOp' && right?.name === 'Number' &&
      ['/', '//'].includes(source.slice(operator.from, operator.to)) &&
      Number(source.slice(right.from, right.to).replaceAll('_', '')) === 0) add('divideZero', right.from, right.to);
  }
  if (node.name !== 'Body') return;
  let terminated = false;
  for (let child = node.node.firstChild; child; child = child.nextSibling) {
    if (child.name === 'Comment' || child.name === ';') continue;
    if (terminated) {
      if (!child.type.isError) add('unreachable', child.from);
      break;
    }
    terminated = ['ReturnStatement', 'RaiseStatement', 'BreakStatement', 'ContinueStatement'].includes(child.name);
  }
}
