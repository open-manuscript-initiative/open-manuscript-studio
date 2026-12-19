export const languages = {
  text: ['txt'], python: ['py', 'pyw'], r: ['r'], julia: ['jl'], javascript: ['js', 'mjs', 'cjs'],
  typescript: ['ts', 'mts', 'cts'], jsx: ['jsx'], tsx: ['tsx'], php: ['php'], html: ['html', 'htm'],
  css: ['css'], xml: ['xml', 'jats', 'tei', 'xsl', 'xsd', 'svg'], json: ['json'], yaml: ['yaml', 'yml'],
  markdown: ['md', 'markdown'], latex: ['tex', 'sty', 'cls'], sql: ['sql'], shell: ['sh', 'bash'],
  powershell: ['ps1'], c: ['c', 'h'], cpp: ['cpp', 'cc', 'hpp'], csharp: ['cs'], java: ['java'],
  rust: ['rs'], go: ['go'], ruby: ['rb'], lua: ['lua'],
} as const;
export type CodeLanguage = keyof typeof languages;
export const codeLanguages = Object.keys(languages) as CodeLanguage[];
export const codeLimit = 2 * 1024 * 1024;

export function languageForFile(name: string): CodeLanguage {
  const extension = name.split('.').pop()?.toLowerCase();
  return codeLanguages.find(language => languages[language].some(value => value === extension)) ?? 'text';
}

export function codeFileName(name: string, language: CodeLanguage) {
  const base = name.replace(/[\\/:*?"<>|]/g, '_').trim().replace(/[. ]+$/, '') || 'source';
  return base.includes('.') && !base.endsWith('.') ? base : base + '.' + languages[language][0];
}
