import { fileIndex, type CodeLanguage } from './codeFiles';
import { sha256HexSync } from './stateDigest';
import type { OmiCodeRun } from '../types/omi';

export const toolRuntimes = new Map([
  ['c', 'omi-code-tools:1 · GCC C17'], ['cpp', 'omi-code-tools:1 · GCC C++20'],
  ['rust', 'omi-code-tools:1 · rustc 2021 edition'], ['julia', 'omi-code-tools:1 · Julia 1.10'],
  ['java', 'omi-code-tools:1 · Java 17'], ['csharp', 'omi-code-tools:1 · C# 14 / .NET 10'],
  ['go', 'omi-code-tools:1 · Go 1.26'], ['php', 'omi-code-tools:1 · PHP 8.2'],
  ['ruby', 'omi-code-tools:1 · Ruby 3.1'], ['shell', 'omi-code-tools:1 · Bash 5.2'],
  ['powershell', 'omi-code-tools:1 · PowerShell 7.6.11'],
  ['jsx', 'omi-code-tools:1 · Node 24 / esbuild 0.28.2 / React 19.2.8'],
  ['tsx', 'omi-code-tools:1 · Node 24 / esbuild 0.28.2 / React 19.2.8'],
]);
const engines = new Map([
  ...toolRuntimes,
  ['r', 'R numeric subset 1 · python-wasi 3.12.0'], ['python', 'python-wasi 3.12.0'], ['lua', 'lua-wasi 5.4.6'], ['sql', 'sqlite-wasi 3.44.2'],
  ['javascript', 'quickjs-wasi 3.10.0'], ['typescript', 'quickjs-wasi 3.10.0 + sucrase 3.35.1'],
]);
export const runtimeName = (language: string) => engines.get(language);
export const validToolImage = (id: unknown): id is string =>
  typeof id === 'string' && /^sha256:[a-f0-9]{64}$/.test(id);
const toolRuntimePrefix = 'omi-code-tools:1 · ';
export function recordedRuntime(language: string, imageId?: string) {
  return toolRuntimes.has(language) && validToolImage(imageId)
    ? toolRuntimePrefix + imageId : runtimeName(language) ?? '';
}
// Historical tag-only records remain readable, but cannot demonstrate an
// identified paired runtime. Browser engine version checks remain unchanged.
export function runtimeMatches(language: string, runtime: string) {
  return toolRuntimes.has(language)
    ? runtime.startsWith(toolRuntimePrefix) && validToolImage(runtime.slice(toolRuntimePrefix.length))
    : runtimeName(language) === runtime;
}
type Input = { name: string; language: CodeLanguage; source: string };

export function runRecord(language: CodeLanguage, entry: string, digest: string, keys: string[] = [], files: Input[] = [], imageId?: string): OmiCodeRun {
  const index = fileIndex(files);
  const resolve = language.endsWith('script') ? index.script : language === 'python' ? index.python : index.lookup;
  const inputs = new Map<string, string>();
  const packages = new Set<string>();
  let parameters: string | undefined;
  for (const key of keys) {
    const matches = resolve(key);
    const file = matches.length === 1 && files[matches[0]!];
    if (!file || inputs.has(file.name)) continue;
    inputs.set(file.name, sha256HexSync(new TextEncoder().encode(file.source)));
    const pin = language === 'python' ? index.pythonPin(key) : index.pins?.get(key);
    if (pin) packages.add(pin.name + '@' + pin.version);
    if (file.name === 'omi.params.json' && file.language === 'json' && file.source.length <= 16384) parameters = file.source;
  }
  return { at: new Date().toISOString(), entry, language, runtime: recordedRuntime(language, imageId), digest,
    inputs: [...inputs].map(([path, hash]) => ({ path, digest: hash })), packages: [...packages],
    ...(parameters !== undefined && { parameters }) };
}

export function validRun(data?: OmiCodeRun): data is OmiCodeRun {
  const text = (value: unknown, length: number) => typeof value === 'string' && value.length <= length;
  const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  return !!data && text(data.at, 32) && Number.isFinite(Date.parse(data.at)) && text(data.entry, 512) &&
    text(data.language, 32) && text(data.runtime, 128) && hash(data.digest) &&
    (data.parameters === undefined || text(data.parameters, 16384)) &&
    Array.isArray(data.packages) && data.packages.length <= 256 && data.packages.every(v => text(v, 160)) &&
    Array.isArray(data.inputs) && data.inputs.length <= 256 &&
    data.inputs.every(row => !!row && text(row.path, 512) && hash(row.digest));
}
