import type { CodeLanguage } from '../../../model/codeFiles';

export const syntaxLanguages = [
  'javascript', 'typescript', 'jsx', 'tsx', 'python', 'lua', 'sql', 'json', 'xml',
  'html', 'css', 'php', 'yaml', 'c', 'cpp', 'rust', 'go', 'java',
] as const satisfies readonly CodeLanguage[];
export type SyntaxLanguage = typeof syntaxLanguages[number];
export function supportsSyntax(language: CodeLanguage): language is SyntaxLanguage {
  return syntaxLanguages.some(value => value === language);
}

export const checkLimit = 256 * 1024;
export const issueLimit = 50;
export const rules = [
  'syntax', 'incomplete', 'expression', 'string', 'colon', 'indent', 'closing', 'end',
  'tag', 'comma', 'json', 'sqlColumns', 'redeclared', 'returnOutside', 'semicolon',
  'conflict', 'duplicateKey', 'direction', 'debugger',
] as const;
export type Rule = typeof rules[number];
export type Issue = { from: number; to: number; rule: Rule };
export type CheckInput = { language: CodeLanguage; source: string };
export type Report = { issues: Issue[]; truncated: boolean };

export function severity(rule: Rule) {
  return rule === 'duplicateKey' || rule === 'direction' || rule === 'debugger' || rule === 'conflict'
    ? 'warning' : 'error';
}

// Only offsets and known message identifiers cross the worker boundary.
export function readReport(data: unknown, length: number): Report | undefined {
  if (!data || typeof data !== 'object') return;
  const { issues, truncated } = data as Partial<Report>;
  if (typeof truncated !== 'boolean' || !Array.isArray(issues) || issues.length > issueLimit ||
    !issues.every(item => item && rules.includes(item.rule) && Number.isInteger(item.from) &&
      Number.isInteger(item.to) && item.from >= 0 && item.from <= item.to && item.to <= length)) return;
  return { issues, truncated };
}
