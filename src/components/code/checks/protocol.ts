import type { CodeLanguage } from '../../../model/codeFiles';

export const syntaxLanguages = [
  'javascript', 'typescript', 'jsx', 'tsx', 'python', 'r', 'lua', 'sql', 'json', 'xml',
  'html', 'css', 'latex', 'php', 'yaml', 'c', 'cpp', 'rust', 'go', 'java',
] as const satisfies readonly CodeLanguage[];
export type SyntaxLanguage = typeof syntaxLanguages[number];
export function supportsSyntax(language: CodeLanguage): language is SyntaxLanguage {
  return syntaxLanguages.some(value => value === language);
}

export const checkLimit = 256 * 1024;
export const issueLimit = 50;
export const typeRules = ['typeMismatch', 'property', 'unknownName', 'arguments', 'nullish', 'external', 'typeOther'] as const;
export type TypeRule = typeof typeRules[number];
export const rules = [
  'pyAssignment', 'pyReturn', 'pyArgument', 'pyCall',
  'duplicateFile', 'ambiguous', 'missing', 'cycle', 'outside',
  ...typeRules, 'assignment', 'divideZero', 'unreachable',
  'syntax', 'incomplete', 'expression', 'string', 'colon', 'indent', 'closing', 'end',
  'tag', 'comma', 'json', 'sqlColumns', 'redeclared', 'returnOutside', 'semicolon',
  'conflict', 'duplicateKey', 'direction', 'debugger',
] as const;
export type Rule = typeof rules[number];
export type Issue = { computed?: true; pythonBinding?: 'implicit' | 'nested'; from: number; to: number; rule: Rule; code?: number; detail?: string };
export type CheckInput = { pythonTypes?: boolean; language: CodeLanguage; source: string };
export type Report = { issues: Issue[]; truncated: boolean };

export function severity(rule: Rule) {
  return rule === 'cycle' || rule === 'outside' || rule === 'assignment' || rule === 'divideZero' || rule === 'unreachable' || rule === 'external' ||
    rule === 'duplicateKey' || rule === 'direction' || rule === 'debugger' || rule === 'conflict'
    ? 'warning' : 'error';
}

// Python imports may carry binding information for draft repairs.
// Type checks can attach a bounded explanation and a diagnostic number.
export function readReport(data: unknown, length: number, types = false): Report | undefined {
  if (!data || typeof data !== 'object') return;
  const { issues, truncated } = data as Partial<Report>;
  if (typeof truncated !== 'boolean' || !Array.isArray(issues) || issues.length > issueLimit ||
    !issues.every(item => item && rules.includes(item.rule) &&
      (types ? typeRules.some(rule => rule === item.rule) && Number.isSafeInteger(item.code) && item.code! > 0 &&
        item.code! <= 99999 && typeof item.detail === 'string' && item.detail.length <= 320
        : !typeRules.some(rule => rule === item.rule) && item.code === undefined &&
          (item.rule.startsWith('py') ? typeof item.detail === 'string' && item.detail.length <= 160 : item.detail === undefined)) &&
      (item.computed === undefined || item.computed === true && item.rule === 'cycle') &&
      (item.pythonBinding === undefined || (!types && (item.rule === 'missing' || item.rule === 'cycle') &&
        (item.pythonBinding === 'implicit' || item.pythonBinding === 'nested'))) &&
      Number.isInteger(item.from) &&
      Number.isInteger(item.to) && item.from >= 0 && item.from <= item.to && item.to <= length)) return;
  return { issues, truncated };
}

export function combineReports(syntax: Report, types: Report): Report {
  const all = [...syntax.issues, ...types.issues].sort((a, b) => a.from - b.from || a.to - b.to);
  return { issues: all.slice(0, issueLimit), truncated: syntax.truncated || types.truncated || all.length > issueLimit };
}
