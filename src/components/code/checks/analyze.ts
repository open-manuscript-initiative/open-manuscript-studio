import { latexIssues } from '../latex/language';
import { parseR, RSyntaxError } from './rSyntax';
import { checkPythonTypes } from './pythonSymbols';
import { sqlIncludes } from './sqlIncludes';
import { grammarReference, type Collect } from './dependencies';
import { parse as parseScript, type ParseError } from '@babel/parser';
import { parse as parseSql } from 'sqlite3-parser';
import lua from 'luaparse';
import type { SyntaxNodeRef } from '@lezer/common';
import { parser as python } from '@lezer/python';
import { parser as json } from '@lezer/json';
import { parser as xml } from '@lezer/xml';
import { parser as html } from '@lezer/html';
import { parser as css } from '@lezer/css';
import { parser as php } from '@lezer/php';
import { parser as yaml } from '@lezer/yaml';
import { parser as cpp } from '@lezer/cpp';
import { parser as rust } from '@lezer/rust';
import { parser as go } from '@lezer/go';
import { parser as java } from '@lezer/java';
import { checkLogic, checkPythonLogic } from './logic';
import { checkLimit, issueLimit, supportsSyntax, type CheckInput, type Issue, type Report, type Rule } from './protocol';

const grammars = { python, json, xml, html, css, php, yaml, c: cpp, cpp, rust, go, java };
type Grammar = keyof typeof grammars;
type Add = (rule: Rule, from: number, to?: number) => void;

function scriptError(error: ParseError, source: string, add: Add) {
  const pos = error.pos;
  switch (error.reasonCode) {
    case 'VarRedeclaration': return add('redeclared', pos);
    case 'IllegalReturn': return add('returnOutside', pos);
    case 'MissingSemicolon': return add('semicolon', pos);
    case 'UnterminatedString': case 'UnterminatedTemplate': return add('string', pos);
    case 'UnexpectedToken':
      if (/expected "[)\]}]"/.test(error.message)) return add('closing', pos);
      if (/=\s*$/.test(source.slice(Math.max(0, pos - 80), pos))) return add('expression', pos);
  }
  add(pos === source.length ? 'incomplete' : 'syntax', pos);
}

function checkScript(language: string, source: string, add: Add, collect?: Collect) {
  try {
    const ast = parseScript(source, {
      sourceType: 'unambiguous', errorRecovery: true, attachComment: false,
      plugins: language === 'tsx' ? ['typescript', 'jsx'] : language === 'jsx' ? ['jsx']
        : language === 'typescript' ? ['typescript'] : [],
    });
    for (const error of ast.errors ?? []) scriptError(error, source, add);
    if (!ast.errors?.length) checkLogic(ast.program, add, collect);
  } catch (error) {
    if (!(error instanceof SyntaxError) || !('pos' in error)) throw error;
    scriptError(error as ParseError, source, add);
  }
}

function checkLua(source: string, add: Add, collect?: Collect) {
  try {
    lua.parse(source, { luaVersion: '5.3', comments: false, ranges: !!collect,
      onCreateNode(node) {
        if (!collect || (node.type !== 'CallExpression' && node.type !== 'StringCallExpression') ||
          node.base.type !== 'Identifier' || node.base.name !== 'require') return;
        const arg = node.type === 'CallExpression' ? node.arguments[0] : node.argument;
        if (arg?.type !== 'StringLiteral' || !/^['"]/.test(arg.raw)) return;
        const [from, to] = (arg as typeof arg & { range: [number, number] }).range;
        const value = arg.raw.slice(1, -1);
        collect({ from, to, name: value.endsWith('.lua') ? value : value + '.lua',
          kind: value.startsWith('.') ? 'relative' : 'module' });
      },
    });
  }
  catch (error) {
    if (!(error instanceof SyntaxError) || !('index' in error) || typeof error.index !== 'number') throw error;
    const message = error.message;
    add(message.includes("'end' expected") ? 'end' : message.includes('<expression> expected') ? 'expression'
      : /'[)\]}]' expected/.test(message) ? 'closing' : message.includes('unfinished string') ? 'string'
      : error.index === source.length ? 'incomplete' : 'syntax', error.index);
  }
}

function grammarError(language: Grammar, node: SyntaxNodeRef, source: string): Rule {
  const parent = node.node.parent?.name;
  const previous = node.node.prevSibling?.name;
  if (parent === 'String' || parent === 'FormatString') return 'string';
  if (language === 'python') {
    if (parent === 'Body') return previous === ':' ? 'indent' : 'colon';
    if (parent && /^(If|While|For|With|Match)Statement$/.test(parent) &&
      (node.from === source.length || source[node.from] === '\n')) return 'colon';
  }
  if (language === 'json' && previous === ',' && /[}\]]/.test(source[node.from] ?? '')) return 'comma';
  if (previous === 'AssignOp' || previous === ':') return 'expression';
  if (parent === 'Element') return 'tag';
  if (node.from === node.to && parent && /^(ArgList|ParamList|ArrayExpression|TupleExpression|Block|Object|Array|DictionaryExpression)$/.test(parent)) return 'closing';
  return node.from === source.length ? 'incomplete' : 'syntax';
}

function checkGrammar(language: Grammar, source: string, add: Add, collect?: Collect) {
  const parser = language === 'php' ? php.configure({ top: /<\?(?:php|=)/i.test(source) ? 'Template' : 'Program' })
    : grammars[language];
  const tree = parser.parse(source);
  const keys: Set<string>[] = [];
  let errors = 0;
  let previous = -1;
  tree.iterate({
    enter(node) {
      if (node.name === 'MismatchedCloseTag' || node.name === 'MissingCloseTag') {
        add('tag', node.from, node.to);
        previous = node.to;
        return false;
      }
      if (node.type.isError) {
        if (previous !== node.from) add(grammarError(language, node, source), node.from, node.to);
        errors++;
        previous = node.from;
        return false;
      }
      if (collect) grammarReference(language, node, source, collect);
      if (language === 'python') checkPythonLogic(node, source, add);
      if (language !== 'json') return;
      if (node.name === 'Object') keys.push(new Set());
      if (node.name === 'PropertyName') {
        const scope = keys.at(-1);
        let key;
        try { key = JSON.parse(source.slice(node.from, node.to)); } catch { return; }
        if (scope?.has(key)) add('duplicateKey', node.from, node.to);
        scope?.add(key);
      }
    },
    leave(node) { if (language === 'json' && node.name === 'Object') keys.pop(); },
  });
  // The editing grammar recovers from some invalid JSON escapes and numbers.
  if (language === 'json' && !errors) {
    try { JSON.parse(source); }
    catch (error) {
      const match = error instanceof Error && /position (\d+)/.exec(error.message);
      add('json', match ? Number(match[1]) : 0);
    }
  }
}

export function analyze({ language, source, pythonTypes = true }: CheckInput, collect?: Collect): Report {
  if (source.length > checkLimit || new TextEncoder().encode(source).length > checkLimit) throw new RangeError();
  const issues: Issue[] = [];
  const full = Symbol();
  const add: Add = (rule, from, to = from) => {
    if (issues.length === issueLimit) throw full;
    // Keep end-of-input diagnostics at the actual insertion point. Mark a
    // complete code point when the parser only supplied a start offset.
    if (from === to && from < source.length && source[from] !== '\n') to += source.codePointAt(from)! > 0xffff ? 2 : 1;
    issues.push({ rule, from, to });
  };
  if (!source.trim() || (language === 'text' && !collect)) return { issues, truncated: false };
  let truncated = false;
  try {
    if (supportsSyntax(language)) {
      switch (language) {
        case 'javascript': case 'typescript': case 'jsx': case 'tsx': checkScript(language, source, add, collect); break;
        case 'r':
          try { parseR(source, collect); }
          catch (error) {
            if (!(error instanceof RSyntaxError)) throw error;
            add(error.at === source.length ? 'incomplete' : 'syntax', error.at);
          }
          break;
        case 'latex': for (const at of latexIssues(source)) add('syntax', at); break;
        case 'lua': checkLua(source, add, collect); break;
        case 'sql': {
          if (collect) sqlIncludes(source, collect);
          const result = parseSql(source);
          if (result.status === 'error') for (const { span, hints } of result.errors) {
            const hint = hints?.[0]?.message ?? '';
            add(/result expression before FROM/.test(hint) ? 'sqlColumns' : /unterminated string/.test(hint) ? 'string'
              : !span.length ? 'incomplete' : 'syntax', span.offset, span.offset + span.length);
          }
          break;
        }
        default: checkGrammar(language, source, add, collect);
      }
    }
    for (const match of source.matchAll(/^(?:<{7}|>{7}|\|{7})(?=[ \t]|$)|[\u202A-\u202E\u2066-\u2069]/gm)) {
      add(match[0].length === 1 ? 'direction' : 'conflict', match.index, match.index + match[0].length);
    }
  } catch (error) {
    if (error !== full) throw error;
    truncated = true;
  }
  if (pythonTypes && !collect && language === 'python' && !issues.length) {
    const report = { issues, truncated };
    checkPythonTypes([{ name: 'main.py', language, source }], [report]);
    truncated = report.truncated;
  }
  issues.sort((a, b) => a.from - b.from || a.to - b.to);
  return { issues, truncated };
}
