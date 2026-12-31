const extensions = {
  python: ['py', 'pyw'], r: ['r'], julia: ['jl'], javascript: ['js', 'mjs', 'cjs'],
  typescript: ['ts', 'mts', 'cts'], jsx: ['jsx'], tsx: ['tsx'], php: ['php'], sql: ['sql'],
  shell: ['sh', 'bash'], powershell: ['ps1'], c: ['c'], cpp: ['cpp', 'cc'], csharp: ['cs'],
  java: ['java'], rust: ['rs'], go: ['go'], ruby: ['rb'], lua: ['lua'],
};

export const debugModes = Object.keys(extensions);
export const bundled = ['javascript', 'typescript', 'jsx', 'tsx'];
export function debugFile(language, path, entry = false) {
  if (!Object.hasOwn(extensions, language) || !path.includes('.')) return false;
  const ext = path.split('.').pop().toLowerCase();
  if (extensions[language].includes(ext)) return true;
  if (entry) return false;
  if (bundled.includes(language)) return bundled.some(id => extensions[id].includes(ext));
  return (language === 'c' && ext === 'h') || (language === 'cpp' && ['h', 'hpp'].includes(ext));
}
