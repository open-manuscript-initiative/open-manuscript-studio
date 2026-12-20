import { parser as python } from '@lezer/python';
import { javascriptLanguage, typescriptLanguage } from '@codemirror/lang-javascript';
import type { CodeLanguage } from '../../model/codeFiles';
import { fits } from './checks/project';

export type Cell = { from: number; to: number; start: number; line: number; label: string };
export const delimiter = (language: CodeLanguage) => language === 'python' || language === 'r' ? '# %%' :
  language.endsWith('script') ? '// %%' : '-- %%';

export function cells(source: string, language: CodeLanguage): Cell[] | undefined {
  if (!fits(source)) return;
  const prefix = delimiter(language);
  const tree = language === 'python' ? python.parse(source) :
    language.endsWith('script') ? (language === 'typescript' ? typescriptLanguage : javascriptLanguage).parser.parse(source) : undefined;
  const list: Cell[] = [];
  let from = 0, start = 0, line = 1, label = '';
  for (const match of source.matchAll(/^(?:#|\/\/|--) %%(?:[ \t]+([^\n]*))?$/gm)) {
    if (!match[0].startsWith(prefix)) continue;
    const at = match.index;
    if (tree && !['Comment', 'LineComment'].includes(tree.resolveInner(at, 1).name)) continue;
    if (list.length >= 50) return;
    if (at || list.length) list.push({ from, start, to: at, line, label });
    line += source.slice(from, at).split('\n').length - 1;
    from = at;
    start = Math.min(source.length, at + match[0].length + 1);
    label = match[1]?.trim().slice(0, 100) ?? '';
  }
  if (list.length >= 50) return;
  return [...list, { from, start, to: source.length, line, label }];
}
