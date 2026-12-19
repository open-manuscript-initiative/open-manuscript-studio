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

// Bounded, editor-only import keys used to validate an existing result after
// reopening a project. Never execute these names or use them as host paths.
export function validInputs(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 512 &&
    value.every(key => typeof key === 'string' && key.length > 0 && key.length <= 512 && !key.includes('\0')) &&
    JSON.stringify(value).length <= 16384;
}

// Project source names are flat. Never normalize paths through the OS, use a
// package resolver, or choose an arbitrary file when a name is ambiguous.
export function fileIndex(files: readonly { name: string }[]) {
  const names = new Map<string, number[]>();
  files.forEach(({ name }, i) => {
    const key = name.normalize();
    const matches = names.get(key) ?? [];
    matches.push(i);
    names.set(key, matches);
  });
  const lookup = (name: string) => names.get(name.normalize()) ?? [];
  function script(specifier: string) {
    if (!specifier.startsWith('./')) return [];
    const key = specifier.replace(/^(?:\.\/)+/, '');
    if (key.includes('/') || key.includes('\\')) return [];
    const exact = lookup(key);
    if (exact.length) return exact;
    // ES modules commonly spell the emitted .js extension in a TypeScript import.
    if (/\.mjs$/.test(key)) return lookup(key.slice(0, -4) + '.mts');
    if (/\.cjs$/.test(key)) return lookup(key.slice(0, -4) + '.cts');
    if (/\.jsx?$/.test(key)) return ['.ts', '.tsx'].flatMap(ext => lookup(key.replace(/\.jsx?$/, ext)));
    return ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs', '.json'].flatMap(ext => lookup(key + ext));
  }
  return { lookup, script };
}
