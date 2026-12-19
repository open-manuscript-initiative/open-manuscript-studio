import ts from 'typescript';
import { checkLimit, issueLimit, type CheckInput, type Issue, type Report, type TypeRule } from './protocol';

const names = { javascript: 'source.js', typescript: 'source.ts', jsx: 'source.jsx', tsx: 'source.tsx' };
const runtime = [
  'declare const console: { log(...args: unknown[]): void; info(...args: unknown[]): void;',
  '  warn(...args: unknown[]): void; error(...args: unknown[]): void; debug(...args: unknown[]): void;',
  '  table(cells: unknown): void; chart(kind: string, cells: unknown, title?: string): void };',
  'declare function print(...args: unknown[]): void;',
  'declare namespace JSX { interface Element {} interface IntrinsicElements { [tag: string]: any } }',
].join('\n');

function ruleFor(code: number, token: string): TypeRule {
  switch (code) {
    case 2322: case 2345: case 2352: case 2362: case 2363: case 2365: case 2741: return 'typeMismatch';
    case 2339: case 2551: case 2353: return 'property';
    case 2591: return /^['"]node:/.test(token) ? 'external' : 'unknownName';
    case 2304: case 2552: case 2580: case 2584: return 'unknownName';
    case 2554: case 2555: case 2575: case 2769: return 'arguments';
    case 2531: case 2532: case 2533: case 18047: case 18048: case 18049: return 'nullish';
    case 2307: case 2792: case 2688: case 6053: case 2882: return 'external';
    default: return 'typeOther';
  }
}

// Every compiler read is a lookup in this worker's fixed memory map.
// Never resolve imports, fetch type packages, emit files or invoke the program.
export function createTypeCheck(declarations: Record<string, string>) {
  const libs = new Map<string, ts.SourceFile>();
  for (const [path, text] of Object.entries(declarations)) {
    const name = path.split('/').pop()!;
    if (!name.endsWith('.full.d.ts')) libs.set(name, ts.createSourceFile(name, text, ts.ScriptTarget.ES2022, true));
  }
  if (!libs.has('lib.es5.d.ts') || !libs.has('lib.es2022.d.ts')) throw new Error('Missing standard declarations');
  libs.set('studio.d.ts', ts.createSourceFile('studio.d.ts', runtime, ts.ScriptTarget.ES2022, true));

  return function check({ language, source }: CheckInput): Report {
    if (!Object.hasOwn(names, language) || source.length > checkLimit ||
      new TextEncoder().encode(source).length > checkLimit) throw new RangeError();
    const name = names[language as keyof typeof names];
    let entry: ts.SourceFile | undefined;
    const host: ts.CompilerHost = {
      getSourceFile: (path, options) => {
        if (path !== name) return libs.get(path);
        return entry ??= ts.createSourceFile(name, source, options, true);
      },
      fileExists: path => path === name || libs.has(path),
      readFile: path => path === name ? source : libs.get(path)?.text,
      getDefaultLibFileName: () => 'lib.es2022.d.ts', getCurrentDirectory: () => '',
      getCanonicalFileName: path => path, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n',
      resolveModuleNames: modules => modules.map(() => undefined),
      resolveTypeReferenceDirectives: refs => refs.map(() => undefined),
      writeFile: () => { throw new Error('Unexpected compiler output'); },
    };
    const program = ts.createProgram([name, ...libs.keys()], {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true, noResolve: true, noLib: true, types: [], skipLibCheck: true, strict: true,
      allowJs: true, checkJs: true, noImplicitAny: language === 'typescript' || language === 'tsx',
      jsx: ts.JsxEmit.Preserve, moduleDetection: ts.ModuleDetectionKind.Force,
    }, host);
    const file = program.getSourceFile(name);
    if (!file) throw new Error('Missing source file');
    const issues: Issue[] = [];
    for (const diagnostic of program.getSemanticDiagnostics(file)) {
      if (diagnostic.file !== file || diagnostic.start == null || diagnostic.category !== ts.DiagnosticCategory.Error) continue;
      if (issues.length === issueLimit) return { issues, truncated: true };
      const { code, start, length, messageText } = diagnostic;
      const to = start + (length ?? 0);
      const rule = ruleFor(code, source.slice(start, to));
      // Installing typings on the device cannot affect this in-memory host.
      const text = ts.flattenDiagnosticMessageText(messageText, ' ').split(' Do you need to install type definitions')[0]!;
      const detail = text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 320);
      issues.push({ rule, code, from: start, to, detail });
    }
    return { issues, truncated: false };
  };
}
