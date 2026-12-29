import { packagePins } from './projectPackages';
export const languages = {
  text: ['txt'], python: ['py', 'pyw'], r: ['r'], julia: ['jl'], javascript: ['js', 'mjs', 'cjs'],
  typescript: ['ts', 'mts', 'cts'], jsx: ['jsx'], tsx: ['tsx'], php: ['php'], html: ['html', 'htm'],
  css: ['css'], xml: ['xml', 'jats', 'tei', 'xsl', 'xsd', 'svg'], json: ['json', 'ipynb'], yaml: ['yaml', 'yml'],
  markdown: ['md', 'markdown'], latex: ['tex', 'sty', 'cls', 'bib', 'ltx', 'def'], sql: ['sql'], shell: ['sh', 'bash'],
  powershell: ['ps1'], c: ['c', 'h'], cpp: ['cpp', 'cc', 'hpp'], csharp: ['cs'], java: ['java'],
  rust: ['rs'], go: ['go'], ruby: ['rb'], lua: ['lua'],
} as const;
export type CodeLanguage = keyof typeof languages;
export const codeLanguages = Object.keys(languages) as CodeLanguage[];
export const codeLimit = 2 * 1024 * 1024;

export const latexText = new RegExp('\\.(?:' + languages.latex.join('|') + ')$', 'i');

export function isLatexSource(language: unknown, name: unknown) {
  return language === 'latex' || (language === 'text' && typeof name === 'string' && latexText.test(name));
}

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

// Virtual paths never become OS paths. Keep download names single-component.
export function validProjectPath(name: string) {
  const parts = name.split('/');
  return name.length <= 255 && parts.length <= 9 && parts.every(part =>
    !!part && part.trim() === part && !part.endsWith('.') && !part.startsWith('.') && !/[\\:*?"<>|\p{Cc}\p{Cf}]/u.test(part));
}

export function projectFileName(name: string, language: CodeLanguage) {
  const at = name.lastIndexOf('/');
  return at < 0 || !validProjectPath(name) ? codeFileName(name, language)
    : name.slice(0, at + 1) + codeFileName(name.slice(at + 1), language);
}

export function relativePath(from: string, specifier: string) {
  const parts = from.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (!part || part.includes('\\')) return;
    if (part === '.') continue;
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else parts.push(part);
  }
  const path = parts.join('/');
  if (validProjectPath(path)) return path;
}

export function scriptKey(from: string, specifier: string) {
  if (!specifier.startsWith('.')) return specifier;
  if (!/^\.{1,2}\//.test(specifier)) return;
  const path = relativePath(from, specifier);
  return path && './' + path;
}

export function fileIndex(files: readonly { name: string; source?: string; language?: string }[]) {
  const pins = packagePins(files);
  const pythonPins = packagePins(files, true);
  const names = new Map<string, number[]>();
  files.forEach(({ name }, i) => {
    const key = name.normalize();
    const matches = names.get(key) ?? [];
    matches.push(i);
    names.set(key, matches);
  });
  const lookup = (name: string) => names.get(name.normalize()) ?? [];
  function script(specifier: string) {
    if (!specifier.startsWith('./')) {
      const pin = pins?.get(specifier);
      return pin ? ['.js', '.ts', '.mjs', '.cjs', '.mts', '.cts'].flatMap(ext => lookup(pin.path + ext)) : [];
    }
    const key = specifier.replace(/^(?:\.\/)+/, '');
    if (!validProjectPath(key)) return [];
    const exact = lookup(key);
    if (exact.length) return exact;
    // ES modules commonly spell the emitted .js extension in a TypeScript import.
    if (/\.mjs$/.test(key)) return lookup(key.slice(0, -4) + '.mts');
    if (/\.cjs$/.test(key)) return lookup(key.slice(0, -4) + '.cts');
    if (/\.jsx?$/.test(key)) return ['.ts', '.tsx'].flatMap(ext => lookup(key.replace(/\.jsx?$/, ext)));
    return ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs', '.json'].flatMap(ext => lookup(key + ext));
  }
  // Logical Python paths stay stable across version changes. Never select
  // an inactive vendor copy or silently shadow a same-named project module.
  function pythonPin(key: string) {
    if (!key.endsWith('.py')) return;
    return pythonPins?.get(key.split('/')[0]!.replace(/\.py$/, ''));
  }
  function pythonPath(name: string) {
    if (!name.startsWith('vendor/python/')) return name;
    const prefix = pythonPins?.get(name.split('/')[2]!)?.path;
    if (!prefix || !name.startsWith(prefix)) return;
    const key = name.slice(prefix.length);
    if (pythonPin(key)?.path === prefix && key.endsWith('.py')) return key;
  }
  function python(key: string) {
    const pin = pythonPin(key);
    if (!pin) return lookup(key);
    const vendor = lookup(pin.path + key);
    return vendor.length ? [...vendor, ...lookup(key)] : [];
  }
  return { lookup, script, pins, pythonPins, pythonPin, pythonPath, python };
}

// The path becomes a source literal. Accept only simple virtual paths,
// never arbitrary shell text, URLs, generated dependencies or vendor code.
export function localPath(from: string, name: string) {
  if (!validProjectPath(name) || !validProjectPath(from) ||
      !/^[\p{L}\p{N}_./-]+$/u.test(name) || /(?:^|\/)(?:vendor|node_modules)\//i.test(name)) return;
  const dir = from.split('/').slice(0, -1), path = name.split('/');
  while (dir.length && dir[0] === path[0]) { dir.shift(); path.shift(); }
  const spec = '../'.repeat(dir.length) + path.join('/');
  return relativePath(from, spec) === name ? spec : undefined;
}
