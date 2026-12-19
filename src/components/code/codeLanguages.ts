import { StreamLanguage } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { php } from '@codemirror/lang-php';
import { json } from '@codemirror/lang-json';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { xml } from '@codemirror/lang-xml';
import { markdown } from '@codemirror/lang-markdown';
import { sql } from '@codemirror/lang-sql';
import { c, cpp, csharp, java } from '@codemirror/legacy-modes/mode/clike';
import { go } from '@codemirror/legacy-modes/mode/go';
import { julia } from '@codemirror/legacy-modes/mode/julia';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { powerShell as powershell } from '@codemirror/legacy-modes/mode/powershell';
import { r } from '@codemirror/legacy-modes/mode/r';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { rust } from '@codemirror/legacy-modes/mode/rust';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { yaml } from '@codemirror/legacy-modes/mode/yaml';
import type { CodeLanguage } from '../../editor/codeDocument';

export const languageNames: Record<CodeLanguage, string> = {
  text: 'Text', javascript: 'JavaScript', typescript: 'TypeScript', jsx: 'JSX', tsx: 'TSX',
  python: 'Python', php: 'PHP', html: 'HTML', xml: 'XML / JATS / TEI', json: 'JSON', css: 'CSS',
  markdown: 'Markdown', sql: 'SQL', c: 'C', cpp: 'C++', csharp: 'C#', java: 'Java', go: 'Go',
  julia: 'Julia', lua: 'Lua', powershell: 'PowerShell', r: 'R', ruby: 'Ruby', rust: 'Rust',
  shell: 'Shell', latex: 'LaTeX', yaml: 'YAML',
};

export function syntax(language: CodeLanguage) {
  switch (language) {
    case 'text': return [];
    case 'javascript': case 'typescript': case 'jsx': case 'tsx':
      return javascript({ typescript: language === 'typescript' || language === 'tsx', jsx: language.endsWith('x') });
    case 'python': return python();
    case 'php': return php();
    case 'html': return html();
    case 'xml': return xml();
    case 'json': return json();
    case 'css': return css();
    case 'markdown': return markdown();
    case 'sql': return sql();
    default: return StreamLanguage.define({ c, cpp, csharp, java, go, julia, lua, powershell, r, ruby, rust, shell, latex: stex, yaml }[language]);
  }
}
