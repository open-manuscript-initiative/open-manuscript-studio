import type { CodeLanguage } from '../editor/codeDocument';

export const languageNames: Record<CodeLanguage, string> = {
  text: 'Text', javascript: 'JavaScript', typescript: 'TypeScript', jsx: 'JSX', tsx: 'TSX',
  python: 'Python', php: 'PHP', html: 'HTML', xml: 'XML / JATS / TEI', json: 'JSON', css: 'CSS',
  markdown: 'Markdown', sql: 'SQL', c: 'C', cpp: 'C++', csharp: 'C#', java: 'Java', go: 'Go',
  julia: 'Julia', lua: 'Lua', powershell: 'PowerShell', r: 'R', ruby: 'Ruby', rust: 'Rust',
  shell: 'Shell', latex: 'LaTeX', yaml: 'YAML',
};
